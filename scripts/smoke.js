import {randomUUID,randomBytes} from 'node:crypto';
import {pool,transaction} from '../db.js';
import {stop} from '../whatsapp.js';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
export async function smoke(port,run){
 if(!/^[a-f\d-]{36}$/.test(run))return;
 const verifyAI=Boolean(process.env.GROQ_API_KEY);
 if(verifyAI)run+=':preview-v1';
 const claimed=await transaction(async c=>{
 await c.query('select pg_advisory_xact_lock(704422)');
 if((await c.query("select 1 from audit where action='release smoke' and subject=$1",[run])).rowCount)return false;
 await c.query("insert into audit(action,subject) values('release smoke',$1)",[run]);return true;
 });if(!claimed)return;
 const origin='http://127.0.0.1:'+port,email='release-'+randomUUID()+'@example.invalid',password=randomBytes(24).toString('hex');
 let cookie='',id,number;
 async function post(name,b={}){
 const r=await fetch(origin+'/api/'+name,{method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(b)});
 if(!r.ok)throw Error(name+' HTTP '+r.status);
 if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return r.json();
 }
 try{
 await post('register',{email,password,confirm:password,label:'Release verification',business:'Temporary internal verification',phone:'0000000000',whatsapp:'0000000000',activity:'QA',terms:true});
 id=(await pool.query('select id from accounts where email=$1',[email])).rows[0].id;
 await post('login',{email,password});const d=await post('dashboard');if(d.tenant.id!==id)throw Error('Wrong tenant');
 const admin=await fetch(origin+'/admin',{redirect:'manual',headers:{Cookie:cookie}});if(admin.status!==403)throw Error('Admin isolation');
 console.log('Release verification: production registration, session, customer dashboard, admin denial passed.');
 await pool.query("update tenants set plan='basic',expires=now()+interval '5 minutes' where id=$1",[id]);
 if(verifyAI){
 await post('settings',{name:'صالون التجربة',dialect:'الأردنية',tone:'ودود',knowledge:'سعر قص الشعر 5 دنانير أردنية.'});
 const {answer}=await post('preview',{message:'مرحبا، كم سعر قص الشعر عندكم؟ جاوبني بجملة قصيرة.'});
 if(!/5|٥|خمس/.test(answer))throw Error('Unexpected price in AI response');
 console.log('AI preview verified for synthetic salon:',JSON.stringify(answer.slice(0,180)));
 return;
 }
 await post('wa-add');number=(await post('dashboard')).numbers[0].id;
 for(let i=0;i<20;i++){const s=await post('wa-state',{id:number});if(s.qr?.startsWith('data:image/png;base64,')){console.log('Release verification: real Baileys QR received. Device remains unpaired.');return}await delay(1500)}
 console.log('Release verification: QR did not arrive in 30 seconds.');
 }catch(e){console.log('Release verification failed:',String(e.message).slice(0,120))}
 finally{
 if(number)await stop(number).catch(()=>{});
 if(id)await transaction(async c=>{await c.query('delete from numbers where tenant=$1',[id]);await c.query('delete from sessions where uid=$1',[id]);await c.query('delete from usage where tenant=$1',[id]);await c.query('delete from tenants where id=$1',[id]);await c.query('delete from accounts where id=$1 and email=$2',[id,email])});
 }
}
