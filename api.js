import {agentApi} from './agents.js';
import {backup,trends} from './operations.js';
import {adminExtra,customerExtra,templateData,providers} from './extras.js';
import {randomBytes,randomUUID} from 'node:crypto';
import {pool,hash,password,verify,transaction,privileged,positive,field,fail} from './db.js';
import {review,proof} from './billing.js';
import {reply} from './ai.js';
import * as wa from './whatsapp.js';
const token=()=>randomBytes(32).toString('hex');
const roles=['assistant','service','finance','support','sales','marketer'];
export const staff=r=>r==='admin'||roles.slice(0,-1).includes(r);
const rows=async(sql,args=[])=>(await pool.query(sql,args)).rows;
const one=async(sql,args)=>(await rows(sql,args))[0];
const audit=(db,a,action,id)=>db.query('insert into audit(actor,action,subject) values($1,$2,$3)',[a,action,id||null]);
const emailOf=v=>{v=field(v,254).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))fail(400,'البريد غير صالح');return v};
const secret=v=>{if(typeof v!=='string'||v.length<12||v.length>128)fail(400,'كلمة المرور من 12 إلى 128 حرفاً');return v};
const phone=v=>{v=field(v,22);if(!/^\+?[\d ()-]{7,21}$/.test(v))fail(400,'رقم الهاتف غير صالح');return v};
export async function identity(req){const raw=(req.headers.cookie||'').match(/(?:^|;\s*)radd=([a-f0-9]{64})(?:;|$)/)?.[1];return raw&&pool?one('select a.id,a.role,a.label,a.email,a.referral,a.employer,a.permissions from sessions s join accounts a on a.id=s.uid where s.token=$1 and s.expires>now() and a.active',[hash(raw)]):null}
const cookie=(v,age)=>'radd='+v+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+age+(process.env.RENDER||process.env.NODE_ENV==='production'?'; Secure':'');
export const defaultPlans=[['pro','الاحترافية',10000,2000,1,['orders','bookings','catalog','handoff','reports']],['vip','VIP',20000,5000,3,['orders','bookings','catalog','handoff','reports','staff','priority','custom']]].map(([id,name,price,quota,numbers,features])=>({id,name,price,quota,numbers,features}));
export async function api(action,b,u,res,req){
 if(action==='plans')return pool?rows('select * from plans where visible order by price'):defaultPlans;
 if(!pool)fail(503,'التسجيل والخدمات بانتظار ربط قاعدة بيانات ردّ');
 if(action==='contact'){await pool.query('insert into public_support(id,label,email,body) values($1,$2,$3,$4)',[randomUUID(),field(b.label),emailOf(b.email),field(b.body,2000)]);return {ok:true}}
 if(action==='register'||action==='affiliate-register'){
 const marketer=action==='affiliate-register';const mail=emailOf(b.email),pw=secret(b.password),label=field(b.label),mobile=phone(b.phone);
 if(pw!==b.confirm||b.terms!==true)fail(400,'راجع تأكيد كلمة المرور والموافقة على الشروط');
 const digest=await password(pw),id=randomUUID();
 await transaction(async db=>{await db.query('insert into accounts(id,email,password,role,label,phone,referral,referred_by) values($1,$2,$3,$4,$5,$6,$7,(select id from accounts where referral=$8 and active))',[id,mail,digest,marketer?'marketer':'customer',label,mobile,marketer?randomBytes(8).toString('hex'):null,marketer?null:b.ref||null]);
 if(!marketer)await db.query("insert into tenants(id,business,activity,whatsapp,plan,expires) values($1,$2,$3,$4,'pro',now()+interval '7 days')",[id,field(b.business),field(b.activity),phone(b.whatsapp)])});return {ok:true}
 }
 if(action==='login'){
 const a=await one('select * from accounts where email=$1',[emailOf(b.email)]);
 const dummy='0'.repeat(32)+':'+'0'.repeat(128);
 const valid=await verify(field(b.password,128),a?.password||dummy);
 if(!valid||!a?.active)fail(401,'تعذر تسجيل الدخول بهذه البيانات');
 const v=token();await pool.query("insert into sessions values($1,$2,now()+interval '12 hours')",[hash(v),a.id]);res.setHeader('Set-Cookie',cookie(v,43200));return {path:staff(a.role)?'/admin':a.role==='marketer'?'/affiliate':'/dashboard'}
 }
 if(action==='setup'){const digest=await password(secret(b.password));await transaction(async db=>{
 await db.query('select pg_advisory_xact_lock(993476)');
 const {rows:[invite]}=await db.query('delete from radd.owner_invites where token=$1 and expires>now() returning email',[hash(field(b.token))]);
 if(!invite)fail(403,'رابط إعداد غير صالح أو منتهي');
 if((await db.query("select 1 from accounts where role='admin'")).rowCount)fail(409,'يوجد مدير بالفعل');
 const owner=randomUUID();await db.query("insert into accounts(id,email,password,label,role) values($1,$2,$3,'المدير العام','admin')",[owner,invite.email,digest]);await audit(db,owner,'initial owner setup',owner)
 });return {ok:true}}
 if(action==='forgot'){
 if(!process.env.SMTP_URL||!process.env.MAIL_FROM)fail(503,'إرسال بريد الاستعادة بانتظار الإعداد');
 const email=emailOf(b.email),a=await one('select id from accounts where email=$1 and active',[email]);if(a){const raw=token();await pool.query("insert into resets values($1,$2,now()+interval '15 minutes')",[hash(raw),a.id]);const mail=(await import('nodemailer')).default;await mail.createTransport(process.env.SMTP_URL).sendMail({from:process.env.MAIL_FROM,to:email,subject:'RADD AI | استعادة الحساب',text:'https://radd-ai.onrender.com/reset#'+raw})}return {ok:true}
 }
 if(action==='reset'){const digest=await password(secret(b.password));await transaction(async db=>{const {rows:[r]}=await db.query('delete from resets where token=$1 and expires>now() returning uid',[hash(field(b.token))]);if(!r)fail(400,'رابط غير صالح');await db.query('update accounts set password=$2 where id=$1',[r.uid,digest]);await db.query('delete from sessions where uid=$1',[r.uid]);await db.query('delete from resets where uid=$1',[r.uid])});return {ok:true}}
 if(action==='visit'){await pool.query('insert into visits select referral,1 from accounts where referral=$1 and active on conflict(code) do update set total=visits.total+1',[field(b.ref)]);return {ok:true}}
 if(!u)fail(401,'سجل الدخول أولاً');
 if(action==='logout'){const raw=req.headers.cookie.match(/radd=([a-f0-9]{64})/)[1];await pool.query('delete from sessions where token=$1',[hash(raw)]);res.setHeader('Set-Cookie',cookie('',0));return {ok:true}}
 if(action==='me')return u;
 if(action.startsWith('admin-')){
 if(!staff(u.role))fail(403,'صلاحية غير متاحة');
 const extra=await adminExtra(action,b,u);if(extra!==undefined)return extra;
 const allow=(...perms)=>{if(!privileged(u.role,...perms))fail(403,'صلاحية غير متاحة')};
 if(action==='admin-backup'){allow();return backup(u.id,b.password)}
 if(action==='admin-public-support'){allow('assistant','service','support');return rows('select label,email,body from public_support order by created desc limit 100')}
 if(action==='admin-trends'){allow('assistant','finance');const ns=await rows('select id from numbers');const online=ns.filter(n=>wa.state(n.id).status==='online').length;return {series:await trends(),online,offline:ns.length-online}}
 if(action==='admin-customers'){allow('assistant','sales','service','support');return rows("select t.id,'RADD-'||lpad(t.code::text,greatest(4,length(t.code::text)), '0') code,a.label,a.phone,t.business,t.plan,t.expires,a.active from tenants t join accounts a on a.id=t.id where concat(a.label,a.phone,t.business,'RADD-',lpad(t.code::text,greatest(4,length(t.code::text)),'0')) ilike $1 order by t.code desc limit 100",['%'+String(b.search||'').slice(0,100)+'%'])}
 if(action==='admin-payments'){allow('assistant','finance');return rows('select p.id,t.business,p.amount,p.reference,p.status,p.created from payments p join tenants t on t.id=p.tenant order by p.created desc limit 100')}
 if(action==='admin-proof'){allow('assistant','finance');const p=await one('select mime,proof from payments where id=$1',[b.id]);if(!p)fail(404,'غير موجود');return {src:'data:'+p.mime+';base64,'+p.proof.toString('base64')}}
 if(action==='admin-review'){allow('assistant','finance');if(!['approve','reject'].includes(b.decision))fail(400,'قرار غير صالح');await transaction(db=>review(db,u.id,b.id,b.decision==='approve'));return {ok:true}}
 if(action==='admin-summary'){allow('assistant','finance');return one("select (select count(*) from tenants) customers,(select count(*) from tenants where expires>now()) active,(select count(*) from tenants where expires<=now()) expired,(select coalesce(sum(amount),0) from invoices where created>=date_trunc('month',now())) monthly_mills,(select coalesce(sum(amount),0) from invoices where created>=date_trunc('day',now())) daily_mills,(select coalesce(sum(tokens),0) from usage) tokens,(select coalesce(sum(cost_jod),0) from usage) ai_cost,(select coalesce(sum(amount),0) from commissions) commissions,(select count(*) from numbers) total_numbers")}
 if(action==='admin-plans'){allow('assistant');return rows('select * from plans order by price')}
 if(action==='admin-config'){allow();return one('select cliq,model,commission,materials,provider,input_cost,output_cost from config')}
 if(action==='admin-tickets'){allow('assistant','support','service');return rows("select id,tenant,title,detail,created from records where kind='support' order by created desc limit 100")}
 await transaction(async db=>{
 if(action==='admin-save-plan'){allow();const features=String(b.features||'').split(',').map(s=>s.trim()).filter(Boolean);if(features.some(f=>!['orders','bookings','catalog','handoff','reports','staff','priority','custom'].includes(f)))fail(400,'ميزة غير معروفة');await db.query('insert into plans values($1,$2,$3,$4,$5,$6,$7) on conflict(id) do update set name=excluded.name,price=excluded.price,quota=excluded.quota,numbers=excluded.numbers,features=excluded.features,visible=excluded.visible',[field(b.id,40),field(b.name),positive(b.price,true),positive(b.quota,true),positive(b.numbers),features,!!b.visible])}
 else if(action==='admin-settings'){allow();if(b.provider&&!Object.hasOwn(providers,b.provider))fail(400,'مزود غير صالح');await db.query('update config set provider=$1,input_cost=$2,output_cost=$3',[b.provider||'openai',Number(b.input_cost)||0,Number(b.output_cost)||0]);await db.query('update config set cliq=$1,model=$2,commission=$3,materials=$4',[String(b.cliq||'').slice(0,400),field(b.model),positive(b.commission,true),String(b.materials||'').slice(0,5000)])}
 else if(action==='admin-grant'){allow('assistant');const days=positive(b.days);await db.query("update tenants set plan=$2,expires=now()+$3::int*interval '1 day' where id=$1",[b.id,b.plan,days])}
 else if(action==='admin-access'){allow('assistant');await db.query("update accounts set active=$2 where id=$1 and role='customer'",[b.id,!!b.active]);await db.query("delete from sessions where uid=$1 and exists(select 1 from tenants where id=$1)",[b.id])}
 else if(action==='admin-staff'){allow();if(!roles.includes(b.role))fail(400,'دور غير صالح');await db.query('insert into accounts(id,email,password,role,label,referral) values($1,$2,$3,$4,$5,$6)',[randomUUID(),emailOf(b.email),await password(secret(b.password)),b.role,field(b.label),b.role==='marketer'?randomBytes(8).toString('hex'):null])}
 else if(action==='admin-audit'){allow();return}
 else fail(404,'غير موجود');
 if(action!=='admin-audit')await audit(db,u.id,action,b.id)
 });return action==='admin-audit'?rows('select * from audit order by id desc limit 100'):{ok:true}
 }
 if(u.role==='marketer'){
 if(action==='affiliate')return {code:u.referral,...await one("select (select count(*) from accounts where referred_by=$1) signups,(select count(distinct p.tenant) from payments p join accounts a on a.id=p.tenant where referred_by=$1 and p.status='approved') paid,(select coalesce(sum(amount),0) from commissions where marketer=$1) earnings,(select coalesce(sum(amount),0) from withdrawals where marketer=$1 and status<>'rejected') reserved,(select total from visits where code=$2) visits,(select materials from config) materials",[u.id,u.referral]),withdrawals:await rows('select amount,status,created from withdrawals where marketer=$1 order by created desc',[u.id])};
 if(action==='withdraw'){await transaction(async db=>{await db.query('select id from accounts where id=$1 for update',[u.id]);const {rows:[a]}=await db.query("select (select coalesce(sum(amount),0) from commissions where marketer=$1)-(select coalesce(sum(amount),0) from withdrawals where marketer=$1 and status<>'rejected') balance",[u.id]);const amount=positive(b.amount);if(amount>Number(a.balance))fail(409,'الرصيد غير كافٍ');await db.query('insert into withdrawals(id,marketer,amount,destination) values($1,$2,$3,$4)',[randomUUID(),u.id,amount,field(b.destination)])});return {ok:true}}
 }
 if(!['customer','employee'].includes(u.role))fail(403,'صلاحية غير متاحة');
 const id=u.employer||u.id,t=await one("select t.*,p.features,p.numbers as number_limit,(t.expires>now()) active from tenants t left join plans p on p.id=t.plan where t.id=$1",[id]);
 const need=f=>{if(!t.active||(f&&![...(t.features||[]),...t.extra].includes(f)))fail(403,'هذه العملية تحتاج اشتراكاً مناسباً وفعّالاً')};
 if(u.role==='employee'){
 need('staff');
 if(!(await one('select active from accounts where id=$1',[id]))?.active)fail(403,'الحساب معلق');
 if(action==='employee')return {permissions:u.permissions,records:await rows('select kind,title,detail from records where tenant=$1 and kind=any($2::text[]) order by created desc limit 100',[id,u.permissions]),chats:u.permissions.includes('handoff')?await rows('select id,jid,manual from chats where tenant=$1',[id]):[]};
 if(!(action==='record'&&u.permissions.includes(b.kind))&&!(u.permissions.includes('handoff')&&['history','handoff','send'].includes(action)))fail(403,'صلاحية غير متاحة')
 }else{const extra=await customerExtra(action,b,u,id,need);if(extra!==undefined)return extra}
 if(/^(agents$|agent-|meta-)/.test(action))return agentApi(action,b,id,need);
 if(action==='dashboard')return {tenant:t,template:await templateData(pool,t.activity),replies:await rows('select n.body,n.created,r.title from team_notes n join records r on r.id=n.ticket where r.tenant=$1 order by n.created desc limit 50',[id]),cliq:(await one('select cliq from config')).cliq,payments:await rows('select id,plan,amount,reference,status,created from payments where tenant=$1 order by created desc limit 50',[id]),invoices:await rows('select id,amount,created from invoices where tenant=$1 order by created desc',[id]),records:await rows('select * from records where tenant=$1 order by created desc limit 100',[id]),chats:await rows('select id,jid,manual from chats where tenant=$1 order by id limit 100',[id]),numbers:(await rows('select id from numbers where tenant=$1',[id])).map(n=>({...n,...wa.state(n.id)})),usage:await rows('select month,requests,tokens from usage where tenant=$1 order by month desc limit 12',[id])};
 if(action==='reports'){need('reports');return trends(id)}
 if(action==='settings'){const settings={name:field(b.name),dialect:field(b.dialect),tone:field(b.tone),knowledge:String(b.knowledge||'').slice(0,16000)};await pool.query('update tenants set settings=$2 where id=$1',[id,settings])}
 else if(action==='toggle'){if(b.enabled)need();await pool.query('update tenants set enabled=$2 where id=$1',[id,!!b.enabled])}
 else if(action==='payment'){const [image,mime]=proof(b.proof);const p=await one("select p.* from plans p cross join config c where p.id=$1 and p.visible and c.cliq<>''",[b.plan]);if(!p)fail(409,'بيانات كليك أو الباقة غير متاحة');await pool.query('insert into payments(id,tenant,plan,amount,reference,proof,mime) values($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),id,p.id,p.price,field(b.reference,100).toUpperCase(),image,mime])}
 else if(action==='record'){if(!['catalog','orders','bookings','support'].includes(b.kind))fail(400,'نوع غير صالح');if(b.kind!=='support')need(b.kind);await pool.query('insert into records(id,tenant,kind,title,detail) values($1,$2,$3,$4,$5)',[randomUUID(),id,b.kind,field(b.title),field(b.detail,4000)])}
 else if(action==='preview'){return {answer:await reply(id,[{role:'user',content:field(b.message,1500)}])}}
 else if(action==='wa-add'){need();wa.key();const n=randomUUID();await transaction(async db=>{await db.query('select id from tenants where id=$1 for update',[id]);const {rows:[p]}=await db.query('select numbers,(select count(*) from numbers where tenant=$1) used from plans where id=$2',[id,t.plan]);if(Number(p.used)>=p.numbers)fail(409,'وصلت لحد الأرقام');await db.query('insert into numbers(id,tenant) values($1,$2)',[n,id])});try{await wa.open(n)}catch(e){await pool.query('delete from numbers where id=$1',[n]);throw e}}
 else if(action.startsWith('wa-')){const n=await one('select id from numbers where tenant=$1 and id=$2',[id,b.id]);if(!n)fail(404,'غير موجود');if(action==='wa-remove'){await wa.stop(n.id);await pool.query('delete from numbers where id=$1',[n.id])}else if(action==='wa-connect'){need();wa.key();await wa.open(n.id,b.retry===true)}else if(action==='wa-state')return wa.state(n.id);else if(action==='wa-pair'){need();return wa.pair(n.id,field(b.phone,40))}else fail(404,'غير موجود')}
 else if(['history','handoff','send'].includes(action)){const c=await one('select * from chats where tenant=$1 and id=$2',[id,b.id]);if(!c)fail(404,'غير موجود');if(action==='history')return rows('select direction,body,created from messages where chat=$1 order by id desc limit 100',[c.id]);need('handoff');if(action==='handoff')await pool.query('update chats set manual=$2 where id=$1',[c.id,!!b.manual]);else{if(!c.manual)fail(409,'استلم المحادثة أولاً');await wa.send(c,field(b.message,3000))}}
 else fail(404,'غير موجود');return {ok:true}
}
