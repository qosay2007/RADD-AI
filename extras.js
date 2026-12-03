import {randomUUID} from 'node:crypto';
import {pool,password,positive,field,fail,transaction,privileged} from './db.js';
import {templates} from './templates.js';
export const providers={openai:{base:'https://api.openai.com/v1',key:'AI_API_KEY'},groq:{base:'https://api.groq.com/openai/v1',key:'GROQ_API_KEY'}};
export async function templateData(db,activity){
 const {rows:[override]}=await db.query('select * from industry_templates where activity=$1',[activity]);if(override)return override;
 const row=templates.find(r=>r[0]===activity);return row?{activity:row[0],instructions:row[4]+' · '+row[6],faq:row[2]}:{activity,instructions:'',faq:''}
}
export async function adminExtra(action,b,u){
 const allow=(...p)=>{if(!privileged(u.role,...p))fail(403,'صلاحية غير متاحة')};
 if(action==='admin-ledger'){allow('finance','assistant');return (await pool.query('select w.id,a.label,w.amount,w.destination,w.status,w.transfer_ref from withdrawals w join accounts a on a.id=w.marketer order by w.created desc limit 100')).rows}
 if(action==='admin-affiliates'){allow('assistant','sales','finance');return (await pool.query("select a.label,a.email,a.referral,(select coalesce(sum(amount),0) from commissions where marketer=a.id) earned from accounts a where a.role='marketer' order by a.created desc limit 100")).rows}
 if(action==='admin-list-staff'){allow();return (await pool.query("select label,email,role,active from accounts where role in ('admin','assistant','finance','service','support','sales') order by created desc")).rows}
 if(action==='admin-templates'){allow('assistant');return Promise.all(templates.map(r=>templateData(pool,r[0])))}
 if(action==='admin-invoices'){allow('finance','assistant');return (await pool.query('select i.id,t.business,i.amount,i.created from invoices i join tenants t on t.id=i.tenant order by i.id desc limit 100')).rows}
 if(!['admin-payout','admin-template','admin-ticket-reply','admin-entitlements'].includes(action))return;
 await transaction(async db=>{
 if(action==='admin-payout'){allow('finance');if(!['paid','rejected'].includes(b.status))fail(400,'حالة غير صالحة');const r=await db.query("update withdrawals set status=$2,transfer_ref=$3 where id=$1 and status='pending'",[b.id,b.status,b.status==='paid'?field(b.reference,100):null]);if(!r.rowCount)fail(409,'سبق اتخاذ قرار')}
 if(action==='admin-template'){allow();if(!templates.some(r=>r[0]===b.activity))fail(400,'نشاط غير صالح');await db.query('insert into industry_templates values($1,$2,$3) on conflict(activity) do update set instructions=excluded.instructions,faq=excluded.faq',[b.activity,field(b.instructions,2000),field(b.faq,2000)])}
 if(action==='admin-ticket-reply'){allow('assistant','support','service');const r=await db.query("insert into team_notes select $1,id,$3,$4,now() from records where id=$2 and kind='support'",[randomUUID(),b.id,u.id,field(b.body,2000)]);if(!r.rowCount)fail(404,'التذكرة غير موجودة')}
 if(action==='admin-entitlements'){allow();const allowed=['orders','bookings','catalog','handoff','reports','staff','priority','custom'];const features=String(b.features||'').split(',').map(x=>x.trim()).filter(Boolean);if(features.some(x=>!allowed.includes(x)))fail(400,'ميزة غير صالحة');await db.query('update tenants set extra=$2 where id=$1',[b.id,features])}
 await db.query('insert into audit(actor,action,subject) values($1,$2,$3)',[u.id,action,b.id||b.activity]);
 });return {ok:true}
}
export async function customerExtra(action,b,u,id,need){
 if(action==='team'){need('staff');return (await pool.query('select id,label,email,active,permissions from accounts where employer=$1',[id])).rows}
 if(action==='team-add'){need('staff');const perms=String(b.permissions||'').split(',').map(s=>s.trim()).filter(Boolean);
 if(perms.some(x=>!['orders','bookings','catalog','handoff'].includes(x)))fail(400,'صلاحية غير صالحة');
 if(typeof b.password!=='string'||b.password.length<12||b.password.length>128||!/^\S+@\S+\.\S+$/.test(b.email))fail(400,'راجع البريد وكلمة المرور');
 await pool.query("insert into accounts(id,label,email,password,role,employer,permissions) values($1,$2,$3,$4,'employee',$5,$6)",[randomUUID(),field(b.label),field(b.email,254).toLowerCase(),await password(b.password),id,perms]);return {ok:true}}
 if(action==='team-disable'){need('staff');await transaction(async db=>{await db.query('update accounts set active=false where employer=$1 and id=$2',[id,b.id]);await db.query('delete from sessions where uid in (select id from accounts where employer=$1 and id=$2)',[id,b.id])});return {ok:true}}
 if(action==='export'){const select=async(sql)=>(await pool.query(sql,[id])).rows;return {profile:await select('select email,label,phone from accounts where id=$1'),business:await select('select * from tenants where id=$1'),agents:await select('select * from agents where tenant=$1'),metaChannels:await select('select id,agent,platform,asset from meta_channels where tenant=$1'),metaMessages:await select('select channel,sender,body,answer,received,status from meta_inbox where tenant=$1'),records:await select('select * from records where tenant=$1'),messages:await select('select c.jid,m.body,m.direction,m.created from messages m join chats c on c.id=m.chat where c.tenant=$1'),invoices:await select('select * from invoices where tenant=$1'),payments:await select('select id,amount,reference,status,created from payments where tenant=$1')}}
 if(action==='account'){await pool.query('update accounts set label=$2,phone=$3 where id=$1',[id,field(b.label),field(b.phone,25)]);return {ok:true}}
 if(action==='erase'){const {verify}=await import('./db.js');const a=(await pool.query('select password from accounts where id=$1',[id])).rows[0];if(!await verify(field(b.password,128),a.password))fail(403,'تحقق من كلمة المرور');
 await transaction(async db=>{await db.query('delete from sessions where uid=$1 or uid in(select id from accounts where employer=$1)',[id]);await db.query('delete from resets where uid=$1 or uid in(select id from accounts where employer=$1)',[id]);await db.query('delete from agents where tenant=$1',[id]);await db.query('delete from numbers where tenant=$1',[id]);await db.query('delete from records where tenant=$1',[id]);await db.query("update accounts set active=false,email=id::text||'@deleted.invalid',label='Deleted',phone='',password='' where id=$1 or employer=$1",[id]);await db.query("update tenants set business='Deleted',activity='',whatsapp='',settings='{}',enabled=false where id=$1",[id]);await db.query("update payments set proof=''::bytea where tenant=$1",[id]);await db.query('insert into audit(actor,action) values($1,$2)',[id,'customer erasure'])});return {ok:true}}
}
