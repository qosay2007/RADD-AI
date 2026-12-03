import {metaWebhook,startMetaWorker} from './agents.js';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {connect,fail,pool,inTenant} from './db.js';
import {api,identity,staff,defaultPlans} from './api.js';
import {page} from './pages.js';
import {restore} from './whatsapp.js';
const limits=new Map();
setInterval(()=>{for(const [k,v] of limits)if(v.until<Date.now())limits.delete(k)},60000).unref();
function limit(key,max){let v=limits.get(key);if(!v||v.until<Date.now()){v={n:0,until:Date.now()+60000};limits.set(key,v)}if(++v.n>max)fail(429,'محاولات كثيرة، انتظر دقيقة')}
const paths=['/','/admin','/dashboard','/affiliate','/setup','/login','/register','/affiliates/register','/forgot','/reset','/support','/terms','/privacy','/refund'];
export const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
 const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))};
 try{
 const url=new URL(req.url,'http://localhost'),p=url.pathname;
 if(p==='/health')return json(200,{status:'ok',database:!!pool});
 if(p==='/webhooks/meta')return await metaWebhook(req,res,url);
 if(req.method==='GET'&&['/style.css','/app.js'].includes(p)){res.setHeader('Content-Type',p.endsWith('js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8');return res.end(await readFile(new URL('./public'+p,import.meta.url)))}
 if(req.method==='POST'&&p.startsWith('/api/')){
 const origin=req.headers.origin;
 if(!origin||new URL(origin).host!==req.headers.host||req.headers['content-type']?.split(';')[0]!=='application/json')fail(403,'طلب غير مصرح');
 const action=p.slice(5);const ip=process.env.RENDER?String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',').at(-1).trim():req.socket.remoteAddress;limit(ip,['login','register','forgot','reset','affiliate-register'].includes(action)?100:240);
 let size=0,parts=[];for await(const chunk of req){size+=chunk.length;if(size>(action==='payment'?2900000:50000))fail(413,'الملف كبير');parts.push(chunk)}
 let body;try{body=JSON.parse(Buffer.concat(parts).toString());if(!body||Array.isArray(body)||typeof body!=='object')throw Error()}catch{fail(400,'طلب غير صالح')}
 if(['contact','setup','login','forgot','register','affiliate-register'].includes(action)){limit(action+'|'+ip,15);limit(action+'|'+String(body.email).toLowerCase().slice(0,254),10)}
 const u=await identity(req);const handler=()=>api(action,body,u,res,req);const scoped=['customer','employee'].includes(u?.role)&&!['wa-add','wa-connect','wa-remove'].includes(action);return json(200,await (scoped?inTenant(u.employer||u.id,handler):handler()));
 }
 if(req.method!=='GET'&&req.method!=='HEAD')fail(405,'طريقة غير متاحة');
 const alias={'/dashboard.html':'/dashboard','/admin-preview.html':'/admin','/index.html':'/','/contact':'/support','/pricing':'/#plans','/features':'/#plans','/templates':'/#templates'};
 const redirect=to=>{res.writeHead(303,{Location:to});res.end()};
 if(alias[p])return redirect(alias[p]);if(!paths.includes(p))fail(404,'الصفحة غير موجودة');
 const en=url.searchParams.get('lang')==='en';let user=null;
 if(['/admin','/dashboard','/affiliate'].includes(p)){
 user=await identity(req);if(!user)return redirect('/login'+(en?'?lang=en':''));
 const own=staff(user.role)?'/admin':user.role==='marketer'?'/affiliate':'/dashboard';if(own!==p)fail(403,'هذه اللوحة غير متاحة لهذا الحساب');
 }
 res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(page(p,en,p==='/'?(pool?await api('plans',{}):defaultPlans):[],user));
 }catch(e){const code=e.status||(e.code==='23505'?409:['22P02','23514','23503'].includes(e.code)?400:500);if(code===500)console.error('request failed',e.code||e.name);json(code,{error:e.status?e.message:code===409?'السجل أو الرقم المرجعي مستخدم سابقاً':code===400?'بيانات غير صالحة':'تعذر إتمام العملية'})}
});
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){await connect();server.listen(process.env.PORT||3000,'0.0.0.0',async()=>{if(pool&&process.env.RADD_SMOKE_RUN){try{const {smoke}=await import('./scripts/smoke.js');await smoke(server.address().port,process.env.RADD_SMOKE_RUN)}catch{console.error('Release verification unavailable')}}});if(pool)startMetaWorker();if(pool)restore().catch(()=>console.error('WhatsApp restore unavailable'))}
