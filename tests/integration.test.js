import {processMetaMessage} from '../agents.js';
import {unpack} from '../operations.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,randomBytes,createHmac} from 'node:crypto';
import {useTestPool,password} from '../db.js';
import {server} from '../server.js';
import {intake} from '../intake.js';
import {pendingPairing,pairingPhone,chatLink,seal,unseal} from '../whatsapp.js';
test('tenant lifecycle, payments, permissions and restart persistence',async testContext=>{
 process.env.NODE_ENV='test';
 const dir=await mkdtemp(join(tmpdir(),'radd-test-'));let db=new PGlite(dir);
 const schema=await readFile(new URL('../schema.sql',import.meta.url),'utf8');await db.exec('create schema radd; set search_path=radd,pg_catalog');await db.exec(schema);await db.exec(await readFile(new URL('../tenant-security.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../agents.sql',import.meta.url),'utf8'));
 const query=async(sql,args=[])=>{const r=await db.query(sql,args);return {rows:r.rows,rowCount:r.affectedRows||r.rows.length}};
 useTestPool({query,connect:async()=>({query,release(){}})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 async function call(action,b={},cookie='',expected=200){const r=await fetch(origin+'/api/'+action,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(b)});const result=await r.json();assert.equal(r.status,expected,action+': '+JSON.stringify(result));return {result,cookie:r.headers.get('set-cookie')?.split(';')[0]}}
 try{
 const credentials={password:'For-Testing-Only-123',confirm:'For-Testing-Only-123',label:'test',business:'business',phone:'0790000000',whatsapp:'0790000000',activity:'shop',terms:true};
 const affiliateEmail='affiliate@example.test';await call('affiliate-register',{...credentials,email:affiliateEmail});const affiliate=(await call('login',{...credentials,email:affiliateEmail})).cookie;
 const ref=(await call('affiliate',{},affiliate)).result.code;
 const register=async(email)=>{await call('register',{...credentials,email,ref});return (await call('login',{email,password:credentials.password})).cookie};
 const first=await register('one@example.test'),second=await register('two@example.test');
 await call('admin-customers',{},first,403);await call('dashboard',{},'',401);
 const trial=(await call('dashboard',{},first)).result;
 assert.equal(trial.tenant.plan,'pro');assert.equal(trial.tenant.active,true);assert.equal(trial.invoices.length,0);
 const days=(Date.parse(trial.tenant.expires)-Date.now())/86400000;assert.ok(days>6.99&&days<=7.001);
 const plans=(await call('plans',{})).result;assert.equal(Math.min(...plans.map(p=>p.price)),10000);
 await call('team',{},first,403);
 const actor=randomUUID();await db.query("insert into accounts(id,label,email,role,password) values($1,'Owner','admin@example.test','admin',$2)",[actor,await password(credentials.password)]);
 const admin=(await call('login',{...credentials,email:'admin@example.test'})).cookie;
 await call('admin-settings',{cliq:'TEST ONLY',model:'test',commission:20},admin);
 await call('admin-staff',{label:'support',role:'support',email:'support@example.test',password:credentials.password},admin);
 const support=(await call('login',{...credentials,email:'support@example.test'})).cookie;await call('admin-payments',{},support,403);
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNxkAAAAASUVORK5CYII=';
 await call('payment',{plan:'pro',reference:'test-transfer',proof:image},first);
 await call('payment',{plan:'pro',reference:'test-transfer',proof:image},first,409);
 const payment=(await call('admin-payments',{},admin)).result[0];await call('admin-review',{id:payment.id,decision:'approve'},admin);
 await call('admin-review',{id:payment.id,decision:'approve'},admin,409);
 for(const kind of ['catalog','orders','bookings'])await call('record',{kind,title:'private',detail:'private'},first);
 const dash=(await call('dashboard',{},first)).result;
 assert.equal(dash.invoices.length,1);assert.equal(dash.tenant.active,true);
 const number=randomUUID(),chat={id:randomUUID(),tenant:dash.tenant.id,jid:'1234@s.whatsapp.net'};
 await db.query('insert into numbers(id,tenant) values($1,$2)',[number,chat.tenant]);
 await db.query('insert into chats(id,tenant,number,jid) values($1,$2,$3,$4)',[chat.id,chat.tenant,number,chat.jid]);
 await call('toggle',{enabled:true},first);
 for(const [start,detail] of [['بدي احجز','صبغة يوم الخميس'],['بدي اطلب','وجبتين']]){
 assert.ok(await intake(chat,start));assert.ok(await intake(chat,detail));assert.match(await intake(chat,'تأكيد'),/وصل/)}
 await call('handoff',{id:chat.id,manual:true},first);assert.equal(await intake(chat,'بدي احجز'),undefined);
 await call('history',{id:chat.id},second,404);
 const other=(await call('dashboard',{},second)).result;assert.equal(other.records.length,0);assert.equal(other.invoices.length,0);
 await db.exec('begin;set local role radd_tenant');await db.query("select set_config('radd.tenant',$1,true)",[other.tenant.id]);assert.equal((await db.query('select * from records')).rows.length,0);await db.exec('rollback');
 assert.equal(Number((await call('affiliate',{},affiliate)).result.earnings),2000);
 await call('withdraw',{amount:1500,destination:'test'},affiliate);await call('withdraw',{amount:1500,destination:'test'},affiliate,409);
 await call('preview',{message:'hi'},first,503);
 await call('admin-grant',{id:dash.tenant.id,plan:'vip',days:1},admin);
 await call('team-add',{email:'employee@example.test',label:'Reception',password:credentials.password,permissions:'bookings'},first);
 const employee=(await call('login',{email:'employee@example.test',password:credentials.password})).cookie;
 await call('employee',{},employee);await call('dashboard',{},employee,403);
 await call('record',{kind:'bookings',title:'Visit',detail:'Tuesday'},employee);
 await call('record',{kind:'orders',title:'Order',detail:'private'},employee,403);
 const agentData={name:'Sales',dialect:'Jordanian Arabic',tone:'Friendly',knowledge:'Private number 42',enabled:true};
 const {result:agent}=await call('agent-save',agentData,first);
 await call('agent-save',{...agentData,id:agent.id},second,404);
 await call('agent-delete',{id:agent.id},second,404);
 await call('agents',{},employee,403);
 assert.equal((await call('agents',{},second)).result.agents.length,0);
 await call('agent-save',{...agentData,knowledge:'a'.repeat(16001)},first,400);
 process.env.META_APP_SECRET='test-app-secret';
 process.env.META_VERIFY_TOKEN='test-webhook-token';
 process.env.META_GRAPH_VERSION='v24.0';
 process.env.AI_API_KEY='test-ai-key';
 process.env.WA_SESSION_KEY=randomBytes(32).toString('base64');
 const liveFetch=globalThis.fetch;
 const deliveries=[];
 const mock=testContext.mock.method(globalThis,'fetch',async (input,options)=>{
  const target=new URL(input);
  if(target.hostname==='api.openai.com'){
   const {messages}=JSON.parse(options.body);
   assert.match(messages[0].content,/Private number 42/);
   return Response.json({choices:[{message:{content:'Verified reply'}}]});
  }
  if(target.hostname==='graph.facebook.com'){
   assert.equal(options.headers.Authorization,'Bearer test-channel-token');
   if(options.method==='GET')return Response.json({id:target.pathname.split('/').at(-1)});
   deliveries.push([target.pathname,JSON.parse(options.body)]);
   return Response.json({message_id:'outgoing'});
  }
  return liveFetch(input,options);
 });
 try {
  assert.equal((await call('agent-preview',{id:agent.id,message:'hello'},first)).result.answer,'Verified reply');
  for(const [platform,asset] of [['whatsapp','11'],['instagram','12'],['facebook','13']]){
   await call('meta-connect',{id:agent.id,platform,asset,token:'test-channel-token'},first);
  }
  await call('meta-connect',{id:agent.id,platform:'whatsapp',asset:'11',token:'test-channel-token'},second,404);
  const another=(await call('agent-save',{...agentData,name:'Another agent'},first)).result;
  await call('meta-connect',{id:another.id,platform:'whatsapp',asset:'11',token:'test-channel-token'},first,409);
  await call('meta-connect',{id:agent.id,platform:'whatsapp',asset:'11',token:'test-channel-token'},first);
  const otherAgent=(await call('agent-save',{...agentData,name:'Other workspace'},second)).result;
  await call('meta-connect',{id:otherAgent.id,platform:'whatsapp',asset:'11',token:'test-channel-token'},second,409);
  const settings=(await call('agents',{},first)).result;
  assert.equal(settings.channels.length,3);
  assert.ok(!JSON.stringify(settings).includes('test-channel-token'));
  assert.equal((await fetch(origin+'/webhooks/meta?hub.mode=subscribe&hub.verify_token=test-webhook-token&hub.challenge=verified')).status,200);
  assert.equal((await fetch(origin+'/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=verified')).status,403);
  const waEvent={object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:'11'},messages:[{id:'wamid.test',type:'text',from:'55',timestamp:Math.floor(Date.now()/1000),text:{body:'hello'}}]}}]}]};
  const messageEvent=(object,id)=>({object,entry:[{id,messaging:[{sender:{id:'55'},recipient:{id},timestamp:Date.now(),message:{mid:'1',text:'hello'}},{sender:{id:'55'},recipient:{id},timestamp:Date.now(),message:{mid:'echo',text:'echo',is_echo:true}}]}]});
  async function webhook(event,valid=true){
   const body=JSON.stringify(event);
   const signature=createHmac('sha256',valid?process.env.META_APP_SECRET:'bad').update(body).digest('hex');
   return fetch(origin+'/webhooks/meta',{method:'POST',headers:{'X-Hub-Signature-256':'sha256='+signature},body});
  }
  assert.equal((await webhook(waEvent,false)).status,403);
  for(const event of [waEvent,waEvent,messageEvent('instagram','12'),messageEvent('page','13')]){
   assert.equal((await webhook(event)).status,200);
  }
  for(let i=0;i<3;i++)assert.equal(await processMetaMessage(),true);
  assert.equal(await processMetaMessage(),false);
  assert.deepEqual(deliveries.map(([path])=>path),['/v24.0/11/messages','/v24.0/12/messages','/v24.0/13/messages']);
  assert.equal(deliveries[0][1].text.body,'Verified reply');
  assert.equal(deliveries[2][1].messaging_type,'RESPONSE');
  assert.equal((await call('agents',{},first)).result.inbox.filter(m=>m.status==='sent').length,3);
  assert.deepEqual((await call('agents',{},second)).result.inbox,[]);
  await call('meta-disconnect',{id:settings.channels[0].id},second,404);
  await call('meta-disconnect',{id:settings.channels[0].id},first);
  assert.equal((await call('agents',{},first)).result.inbox.length,2);
 } finally {
  mock.mock.restore();
  for(const name of ['META_APP_SECRET','META_VERIFY_TOKEN','META_GRAPH_VERSION','AI_API_KEY'])delete process.env[name];
 }
 await db.query("update tenants set expires=now()-interval '1 minute' where id=$1",[dash.tenant.id]);await call('toggle',{enabled:true},first,403);
 process.env.WA_SESSION_KEY=randomBytes(32).toString('base64');const encrypted=seal('private','scope');assert.equal(unseal(encrypted,'scope'),'private');assert.throws(()=>unseal(encrypted,'other'));
 await db.close();db=new PGlite(dir);await db.exec('set search_path=radd,pg_catalog');assert.equal((await call('dashboard',{},first)).result.invoices.length,1);
 const {result:archive}=await call('admin-backup',{password:'radd-qa-archive-phrase'},admin);
 const recovered=await unpack(Buffer.from(archive.archive,'base64'),'radd-qa-archive-phrase');assert.equal(recovered.tables.invoices.length,1);
 assert.equal((await call('admin-trends',{},admin)).result.series.length,7);
 await call('logout',{},first);await call('dashboard',{},first,401);
 }finally{await new Promise(r=>server.close(r));await db.close();await rm(dir,{recursive:true,force:true})}
});

test('chat links use the connected phone number, never a device id or LID',()=>{
 assert.equal(chatLink('962790000000:3@s.whatsapp.net'),'https://wa.me/962790000000');
 assert.equal(chatLink('962790000000@s.whatsapp.net'),'https://wa.me/962790000000');
 for(const jid of [null,'123456789@lid','123456789@g.us','abc@s.whatsapp.net'])assert.equal(chatLink(jid),null);
});

test('pairing accepts international and Jordanian phone formats',()=>{for(const n of ['+962 79 123 4567','٠٧٩١٢٣٤٥٦٧','00962791234567'])assert.equal(pairingPhone(n),'962791234567');assert.throws(()=>pairingPhone('abc'));});

test('restore does not reuse incomplete phone pairing as an authenticated login',()=>{assert.equal(pendingPairing({pairingCode:'example',me:{id:'test'}}),true);assert.equal(pendingPairing({pairingCode:'example',account:{}}),false);assert.equal(pendingPairing({signalIdentities:[{}]}),false)});
