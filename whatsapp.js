import {intake} from './intake.js';
import {randomUUID,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {pool,fail,transaction} from './db.js';
import {reply} from './ai.js';
const live=new Map(),timers=new Map();
export function key(){const k=Buffer.from(process.env.WA_SESSION_KEY||'','base64');if(k.length!==32)fail(503,'يلزم إعداد مفتاح تشفير جلسات واتساب');return k}
export function seal(data,scope){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(),iv);c.setAAD(Buffer.from(scope));const body=Buffer.concat([c.update(data),c.final()]);return Buffer.concat([iv,c.getAuthTag(),body])}
export function unseal(blob,scope){const d=createDecipheriv('aes-256-gcm',key(),blob.subarray(0,12));d.setAAD(Buffer.from(scope));d.setAuthTag(blob.subarray(12,28));return Buffer.concat([d.update(blob.subarray(28)),d.final()]).toString()}
const eligible="select n.*,t.enabled from numbers n join tenants t on t.id=n.tenant join accounts a on a.id=t.id join plans p on p.id=t.plan where n.id=$1 and a.active and t.expires>now() and (select count(*) from numbers n2 where n2.tenant=t.id and n2.id<=n.id)<=p.numbers";
export function pendingPairing(creds){return Boolean(creds?.pairingCode && !creds.account && !creds.signalIdentities?.length)}
export async function open(id,retry=false){
 const previous=live.get(id);
 if(previous){
   if(!retry||previous.status!=='connecting'||Date.now()-previous.started<25000)return;
   live.delete(id);previous.sock?.end();
 }
 clearTimeout(timers.get(id));timers.delete(id);
 const item={status:'connecting',qr:null,started:Date.now()};live.set(id,item);
 try{
 const {rows:[n]}=await pool.query(eligible,[id]);if(!n)fail(403,'تحقق من الاشتراك وحد الأرقام');
 const lib=await import('@whiskeysockets/baileys'),QR=(await import('qrcode')).default,logger=(await import('pino')).default({level:'silent'});
 const make=lib.makeWASocket||lib.default.default||lib.default;
 const encode=(v,s)=>seal(JSON.stringify(v,lib.BufferJSON.replacer),id+s);
 const decode=(v,s)=>JSON.parse(unseal(v,id+s),lib.BufferJSON.reviver);
 const saved=n.auth?decode(n.auth,'creds'):null;
 const creds=saved&&!pendingPairing(saved)?saved:lib.initAuthCreds();
 const keys={
 get:async(type,ids)=>{const out={};for(const k of ids){const name=type+':'+k;const {rows:[r]}=await pool.query('select value from wa_keys where number=$1 and key=$2',[id,name]);if(r){const v=decode(r.value,name);out[k]=type==='app-state-sync-key'?lib.proto.Message.AppStateSyncKeyData.fromObject(v):v}}return out},
 set:data=>transaction(async db=>{for(const [type,entries] of Object.entries(data))for(const [k,v] of Object.entries(entries)){const name=type+':'+k;if(v)await db.query('insert into wa_keys values($1,$2,$3) on conflict(number,key) do update set value=excluded.value',[id,name,encode(v,name)]);else await db.query('delete from wa_keys where number=$1 and key=$2',[id,name])}})};
 const latest=await lib.fetchLatestWaWebVersion({timeout:6000});const version=latest.isLatest?latest.version:(await lib.fetchLatestBaileysVersion({timeout:6000})).version;
 if(live.get(id)!==item)return;
 const sock=make({version,browser:lib.Browsers.ubuntu('Chrome'),auth:{creds,keys},logger,markOnlineOnConnect:false,syncFullHistory:false});item.sock=sock;
 sock.ev.on('creds.update',()=>pool.query('update numbers set auth=$2 where id=$1',[id,encode(creds,'creds')]).catch(()=>sock.end()));
 sock.ev.on('connection.update',async u=>{try{
 if(live.get(id)!==item)return;
 if(u.qr){item.qr=await QR.toDataURL(u.qr);item.status='qr'}
 if(u.connection==='open'){item.status='online';item.qr=null}
 if(u.connection==='close'){const reason=u.lastDisconnect?.error?.output?.statusCode;console.info('WhatsApp pilot connection closed',Number(reason)||0);live.delete(id);if(![401,403,405,440].includes(reason)){const timer=setTimeout(()=>{timers.delete(id);open(id).catch(()=>{})},6000);timers.set(id,timer)}}
 }catch{sock.end()}});
 let queue=Promise.resolve();
 sock.ev.on('messages.upsert',e=>{if(e.type==='notify')for(const msg of e.messages)queue=queue.then(()=>inbound(n,sock,msg)).catch(()=>{})});
 }catch(e){if(live.get(id)===item)live.delete(id);throw e}
}
async function inbound(n,sock,m){
 const jid=m.key.remoteJid;
 if(m.key.fromMe||!m.key.id||!/@(s\.whatsapp\.net|lid)$/.test(jid||'')||!m.message)return;
 if(!(await pool.query(eligible,[n.id])).rowCount)return;
 const body=m.message.conversation||m.message.extendedTextMessage?.text||m.message.imageMessage?.caption;
 const media=!body&&(m.message.imageMessage||m.message.audioMessage);
 if(!body&&!media)return;
 const {rows:[chat]}=await pool.query('insert into chats(id,tenant,number,jid) values($1,$2,$3,$4) on conflict(number,jid) do update set jid=excluded.jid returning *',[randomUUID(),n.tenant,n.id,jid]);
 const inserted=await pool.query("insert into messages(chat,external,direction,body) values($1,$2,'in',$3) on conflict do nothing",[chat.id,m.key.id,body||'مرفق يحتاج مراجعة موظف']);
 if(!inserted.rowCount||chat.manual)return;
 if(media||/موظف|human agent/i.test(body)){await pool.query('update chats set manual=true where id=$1',[chat.id]);return}
 if(!(await pool.query(eligible,[n.id])).rows[0]?.enabled)return;
 const intakeAnswer=await intake(chat,body);
 if(intakeAnswer){if((await pool.query(eligible,[n.id])).rows[0]?.enabled)await send(chat,intakeAnswer);return}
 const {rows}=await pool.query('select direction,body from messages where chat=$1 order by id desc limit 10',[chat.id]);
 const answer=await reply(n.tenant,rows.reverse().map(r=>({role:r.direction==='in'?'user':'assistant',content:r.body})));
 if(!(await pool.query(eligible,[n.id])).rows[0]?.enabled||(await pool.query('select manual from chats where id=$1',[chat.id])).rows[0]?.manual!==false)return;
 await send(chat,answer);
}
export async function send(chat,body){const sock=live.get(chat.number);if(sock?.status!=='online')fail(409,'الرقم غير متصل');await sock.sock.sendMessage(chat.jid,{text:body});await pool.query("insert into messages(chat,direction,body) values($1,'out',$2)",[chat.id,body])}
export function chatLink(jid){
 const match=typeof jid==='string'&&/^([1-9]\d{6,14})(?::\d+)?@s\.whatsapp\.net$/.exec(jid);
 return match?'https://wa.me/'+match[1]:null;
}
export function state(id){let s=live.get(id);return {retryable:!s||(s.status==='connecting'&&Date.now()-s.started>=25000),status:s?.status||'offline',qr:s?.qr||null,chatUrl:s?.status==='online'?chatLink(s.sock?.user?.id):null}}
export async function stop(id){clearTimeout(timers.get(id));timers.delete(id);const item=live.get(id);live.delete(id);if(item?.sock){try{await item.sock.logout()}finally{item.sock.end()}}}
export async function restore(){if(!process.env.WA_SESSION_KEY)return;const {rows}=await pool.query('select id from numbers where auth is not null');for(const n of rows)await open(n.id).catch(()=>{})}

export function pairingPhone(input){
 let value=String(input).trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[\s()-]/g,'').replace(/^(\+|00)/,'');
 if(/^07\d{8}$/.test(value))value='962'+value.slice(1);
 if(!/^[1-9]\d{7,14}$/.test(value))fail(400,'أدخل رقم واتساب مع مفتاح الدولة، أو رقمك الأردني ابتداءً من 07');
 return value;
}
export async function pair(id,phone){const item=live.get(id);if(!item?.sock||item.status!=='qr')fail(409,'انتظر حتى يصبح الرقم جاهزاً لطلب كود الاقتران');return {code:await item.sock.requestPairingCode(pairingPhone(phone))}}
