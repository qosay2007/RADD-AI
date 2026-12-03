import {createHmac, randomUUID, timingSafeEqual} from 'node:crypto';
import {pool, transaction, fail, field, inTenant} from './db.js';
import {reply} from './ai.js';
import {seal, unseal} from './whatsapp.js';

const platforms = ['whatsapp', 'instagram', 'facebook'];
const rows = async (sql, args) => (await pool.query(sql, args)).rows;
const assetId = value => typeof value === 'string' && /^[0-9]{1,32}$/.test(value);
const agentFields = 'id,name,dialect,tone,knowledge,enabled';
const context = ({name,dialect,tone,knowledge}) => ({name,dialect,tone,knowledge});

function metaConfig() {
 const {META_APP_SECRET, META_VERIFY_TOKEN, META_GRAPH_VERSION} = process.env;
 if (!META_APP_SECRET || !META_VERIFY_TOKEN || !/^v[0-9]+\.[0-9]+$/.test(META_GRAPH_VERSION || '')) return;
 return {secret:META_APP_SECRET, verifyToken:META_VERIFY_TOKEN, version:META_GRAPH_VERSION};
}

function equal(left, right) {
 if (typeof left !== 'string') return false;
 const a = Buffer.from(left), b = Buffer.from(right);
 return a.length === b.length && timingSafeEqual(a,b);
}

async function graph(path, token, body) {
 const config = metaConfig();
 if (!config) fail(503,'ربط Meta يحتاج إعداد التطبيق الرسمي');
 const url = new URL('https://graph.facebook.com/'+config.version+'/'+path);
 url.searchParams.set('appsecret_proof',createHmac('sha256',config.secret).update(token).digest('hex'));
 const response = await fetch(url,{
  method:body ? 'POST' : 'GET',
  headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
  body:body ? JSON.stringify(body) : undefined,
  signal:AbortSignal.timeout(10000)
 });
 const result = await response.json();
 if (!response.ok || result.error) fail(502,'رفضت Meta طلب الربط أو الإرسال. تحقق من الأذونات ومعرّف الأصل.');
 return result;
}

export async function agentApi(action, b, tenant, need) {
 if (action==='agents') return {
  ready:!!metaConfig(),
  agents:await rows('select '+agentFields+' from agents where tenant=$1 order by name,id',[tenant]),
  channels:await rows('select id,agent,platform,asset from meta_channels where tenant=$1 order by platform,asset',[tenant]),
  inbox:await rows('select c.platform,c.asset,m.sender,m.body,m.answer,m.received,m.status from meta_inbox m join meta_channels c on c.id=m.channel where m.tenant=$1 order by m.id desc limit 50',[tenant])
 };
 if (action==='meta-disconnect') {
  const result = await pool.query('delete from meta_channels where tenant=$1 and id=$2',[tenant,b.id]);
  if (!result.rowCount) fail(404,'القناة غير موجودة');
  return {ok:true};
 }
 if (action==='agent-save') {
  need();
  const data = [field(b.name),field(b.dialect),field(b.tone),b.knowledge ?? '',b.enabled===true];
  if (typeof data[3]!=='string'||data[3].length>16000) fail(400,'حد التدريب 16000 حرف');
  if (b.id) {
   const [agent] = await rows('update agents set name=$3,dialect=$4,tone=$5,knowledge=$6,enabled=$7 where tenant=$1 and id=$2 returning id',[tenant,b.id,...data]);
   if (!agent) fail(404,'الوكيل غير موجود');
   return agent;
  }
  return transaction(async db=>{
   await db.query('select id from tenants where id=$1 for update',[tenant]);
   const {rows:[{used}]} = await db.query('select count(*) used from agents where tenant=$1',[tenant]);
   if (Number(used)>=20) fail(409,'الحد الأقصى 20 وكيلاً');
   const id = randomUUID();
   await db.query('insert into agents(tenant,id,name,dialect,tone,knowledge,enabled) values($1,$2,$3,$4,$5,$6,$7)',[tenant,id,...data]);
   return {id};
  });
 }
 const [agent] = await rows('select '+agentFields+' from agents where tenant=$1 and id=$2',[tenant,b.id]);
 if (!agent) fail(404,'الوكيل غير موجود');
 if (action==='agent-delete') {
  await pool.query('delete from agents where tenant=$1 and id=$2',[tenant,agent.id]);
  return {ok:true};
 }
 need();
 if (action==='agent-preview') return {answer:await reply(tenant,[{role:'user',content:field(b.message,1500)}],context(agent))};
 if (action==='meta-connect') {
  if (!platforms.includes(b.platform)||!assetId(b.asset)) fail(400,'تحقق من القناة ومعرّف الأصل في Meta');
  const token = field(b.token,4000);
  const id = randomUUID();
  const encrypted = seal(token,'meta-channel:'+tenant+':'+b.platform+':'+b.asset);
  const original = await graph(b.asset+'?fields=id',token);
  if (String(original.id)!==b.asset) fail(400,'معرّف أصل Meta غير مطابق');
  return transaction(async db=>{
   const {rows:[channel]} = await db.query('update meta_channels set token=$5 where tenant=$1 and platform=$2 and asset=$3 and agent=$4 returning id',[tenant,b.platform,b.asset,agent.id,encrypted]);
   if (channel) return channel;
   await db.query('insert into meta_channels(id,tenant,agent,platform,asset,token) values($1,$2,$3,$4,$5,$6)',[id,tenant,agent.id,b.platform,b.asset,encrypted]);
   return {id};
  });
 }
 fail(404,'غير موجود');
}

const entries = value => Array.isArray(value) ? value : [];
export function incoming(payload) {
 const platform = {whatsapp_business_account:'whatsapp',instagram:'instagram',page:'facebook'}[payload?.object];
 if (!platforms.includes(platform)) return [];
 const events = [];
 const add = (asset,sender,id,body,time) => {
  const received = new Date(Number(time));
  if (assetId(asset)&&assetId(sender)&&typeof id==='string'&&id.length>0&&id.length<=500&&
      typeof body==='string'&&body.trim()&&Number.isFinite(+received)&&Math.abs(Date.now()-received)<86400000) {
   events.push({platform,asset,sender,id,body:body.trim().slice(0,3000),received});
  }
 };
 for (const entry of entries(payload.entry)) {
  if (platform==='whatsapp') {
   for (const change of entries(entry?.changes)) {
    if (change?.field!=='messages') continue;
    const value = change.value;
    for (const message of entries(value?.messages)) {
     if (message?.type==='text') add(value.metadata?.phone_number_id,message.from,message.id,message.text?.body,Number(message.timestamp)*1000);
    }
   }
  } else {
   for (const event of entries(entry?.messaging)) {
    if (!event?.message || event.message.is_echo || event.message.is_deleted ||
        event.recipient?.id!==entry.id || event.sender?.id===entry.id) continue;
    add(entry.id,event.sender?.id,event.message.mid,event.message.text,event.timestamp);
   }
  }
 }
 return events;
}

export async function metaWebhook(req,res,url) {
 const config = metaConfig();
 if (!config || !pool) fail(503,'ربط Meta غير مهيأ');
 if (req.method==='GET') {
  const challenge = url.searchParams.get('hub.challenge');
  if (url.searchParams.get('hub.mode')!=='subscribe'||!challenge||
      !equal(url.searchParams.get('hub.verify_token'),config.verifyToken)) fail(403,'طلب غير مصرح');
  res.setHeader('Content-Type','text/plain; charset=utf-8');
  return res.end(challenge);
 }
 if (req.method!=='POST') fail(405,'طريقة غير متاحة');
 const chunks = [];
 let size = 0;
 for await (const chunk of req) {
  size += chunk.length;
  if (size>1048576) fail(413,'الطلب كبير');
  chunks.push(chunk);
 }
 const body = Buffer.concat(chunks);
 const signature = 'sha256='+createHmac('sha256',config.secret).update(body).digest('hex');
 if (!equal(req.headers['x-hub-signature-256'],signature)) fail(403,'طلب غير مصرح');
 let payload;
 try {payload=JSON.parse(body)} catch {fail(400,'طلب غير صالح')}
 const events = incoming(payload);
 if (events.length) await transaction(async db=>{
  for (const e of events) {
   await db.query(`insert into meta_inbox(tenant,channel,sender,external_id,body,received)
    select tenant,id,$3,$4,$5,$6 from meta_channels where platform=$1 and asset=$2
    on conflict(channel,external_id) do nothing`,[e.platform,e.asset,e.sender,e.id,e.body,e.received]);
  }
 });
 return res.end('EVENT_RECEIVED');
}

export async function processMetaMessage() {
 await pool.query("update meta_inbox set status='failed' where status='processing' and started<now()-interval '3 minutes'");
 const [job] = await rows(`with next as (
  select m.id from meta_inbox m where m.status='queued' and not exists (
   select 1 from meta_inbox earlier where earlier.channel=m.channel and earlier.sender=m.sender
   and earlier.id<m.id and earlier.status in ('queued','processing'))
  order by m.id for update skip locked limit 1
 ) update meta_inbox m set status='processing',started=now() from next where m.id=next.id returning m.*`);
 if (!job) return false;
 const finish = (status,answer=null) => pool.query("update meta_inbox set status=$2,answer=$3 where id=$1 and status='processing'",[job.id,status,answer]);
 try {
  const [route] = await rows(`select c.platform,c.asset,c.token,c.agent,a.name,a.dialect,a.tone,a.knowledge
   from meta_channels c join agents a on a.id=c.agent and a.tenant=c.tenant
   join tenants t on t.id=c.tenant join accounts u on u.id=t.id
   where c.id=$1 and a.enabled and t.expires>now() and u.active`,[job.channel]);
  if (!route || Date.now()-Date.parse(job.received)>=23*3600000) {
   await finish('skipped');
   return true;
  }
  const previous = await rows("select body,answer from meta_inbox where channel=$1 and sender=$2 and id<$3 and status='sent' order by id desc limit 4",[job.channel,job.sender,job.id]);
  const history = previous.reverse().flatMap(m=>[{role:'user',content:m.body},{role:'assistant',content:m.answer}]);
  history.push({role:'user',content:job.body});
  const answer = Array.from(await inTenant(job.tenant,()=>reply(job.tenant,history,context(route)))).slice(0,1000).join('');
  const [current] = await rows(`select c.id from meta_channels c join agents a on a.id=c.agent
   join tenants t on t.id=c.tenant join accounts u on u.id=t.id
   where c.id=$1 and c.agent=$2 and c.token=$3 and a.enabled and t.expires>now() and u.active`,[job.channel,route.agent,route.token]);
  if (!current) {
   await finish('skipped');
   return true;
  }
  const token = unseal(route.token,'meta-channel:'+job.tenant+':'+route.platform+':'+route.asset);
  const body = route.platform==='whatsapp'
   ? {messaging_product:'whatsapp',to:job.sender,type:'text',text:{body:answer}}
   : {recipient:{id:job.sender},...(route.platform==='facebook'?{messaging_type:'RESPONSE'}:{}),message:{text:answer}};
  await graph(route.asset+'/messages',token,body);
  await finish('sent',answer);
 } catch {
  await finish('failed');
 }
 return true;
}

export function startMetaWorker() {
 if (!metaConfig()) return;
 const run = async () => {
  let processed = false;
  try {processed=await processMetaMessage()} catch {console.error('Meta inbox processing unavailable')}
  setTimeout(run,processed ? 25 : 2500).unref();
 };
 void run();
}
