import {randomBytes,scrypt as derive,createCipheriv,createDecipheriv} from 'node:crypto';
import {promisify} from 'node:util';
import {gzipSync,gunzipSync} from 'node:zlib';
import {transaction,pool,fail} from './db.js';
const keyFrom=promisify(derive);
const names=['accounts','plans','tenants','records','payments','invoices','commissions','withdrawals','visits','numbers','wa_keys','chats','messages','usage','config','audit','industry_templates','team_notes','public_support','agents','meta_channels','meta_inbox'];
export async function backup(actor,phrase){
 if(typeof phrase!=='string'||phrase.length<16||phrase.length>128)fail(400,'اختر كلمة تشفير من 16 إلى 128 حرفاً');
 const data=await transaction(async db=>{
 await db.query('set transaction isolation level repeatable read');
 const out={version:1,created:new Date().toISOString(),tables:{}};let total=0;
 for(const name of names){total+=Number((await db.query('select coalesce(sum(octet_length(to_jsonb(t)::text)),0) n from radd.'+name+' t')).rows[0].n);if(total>16777216)fail(413,'استخدم pg_dump للنسخ الكبيرة');out.tables[name]=(await db.query('select to_jsonb(t) entry from radd.'+name+' t')).rows.map(r=>r.entry)}
 await db.query("insert into audit(actor,action) values($1,'encrypted backup')",[actor]);return out});
 const salt=randomBytes(16),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',await keyFrom(phrase,salt,32),iv);
 const body=Buffer.concat([cipher.update(gzipSync(JSON.stringify(data))),cipher.final()]);return {archive:Buffer.concat([Buffer.from('RADD01'),salt,iv,cipher.getAuthTag(),body]).toString('base64')};
}
export async function unpack(bytes,phrase){if(bytes.subarray(0,6).toString()!=='RADD01')throw Error('Invalid archive');const dec=createDecipheriv('aes-256-gcm',await keyFrom(phrase,bytes.subarray(6,22),32),bytes.subarray(22,34));dec.setAuthTag(bytes.subarray(34,50));return JSON.parse(gunzipSync(Buffer.concat([dec.update(bytes.subarray(50)),dec.final()])).toString())}
export async function trends(tenant){const scope=tenant?' and c.tenant=$1':'';return (await pool.query("select d.bucket::date::text as day,(select count(*) from messages m join chats c on c.id=m.chat where m.created>=d.bucket and m.created<d.bucket+interval '1 day' and m.direction='in'"+scope+") inbound,(select count(*) from messages m join chats c on c.id=m.chat where m.created>=d.bucket and m.created<d.bucket+interval '1 day' and m.direction='out'"+scope+") outbound from generate_series(current_date-6,current_date,interval '1 day') as d(bucket) order by d.bucket",tenant?[tenant]:[])).rows}
