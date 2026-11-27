import {readFile} from 'node:fs/promises';
import {randomBytes, scrypt as derive, timingSafeEqual, createHash} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(derive);
export const hash=v=>createHash('sha256').update(v).digest('hex');
export async function password(value,salt=randomBytes(16).toString('hex')){
  return salt+':'+(await scrypt(value,salt,64)).toString('hex');
}
export async function verify(value,stored){
  return timingSafeEqual(Buffer.from(await password(value,stored.split(':')[0])),Buffer.from(stored));
}
export let pool;
export async function connect(){
  if(!process.env.DATABASE_URL)return false;
  const {Pool}=await import('pg');
  pool=new Pool({connectionString:process.env.DATABASE_URL,max:5,connectionTimeoutMillis:8000,options:"-c search_path=radd,pg_catalog"});
  await transaction(async client=>{
    await client.query('create schema if not exists radd');
    await client.query('revoke all on schema radd from public');
    await client.query('select pg_advisory_xact_lock(773902)');
    await client.query(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
  });
  return true;
}
export async function transaction(fn){
  const client=await pool.connect();
  try{await client.query('begin');const result=await fn(client);await client.query('commit');return result}
  catch(e){await client.query('rollback');throw e}finally{client.release()}
}
export function fail(status,message){throw Object.assign(new Error(message),{status})}
export const privileged=(role,...permissions)=>role==='admin'||permissions.includes(role);
export function field(value,max=200){
  if(typeof value!=='string'||!value.trim()||value.trim().length>max)fail(400,'تحقق من الحقول المطلوبة');
  return value.trim();
}
export function positive(value,allowZero=false){
  if(!Number.isSafeInteger(value)||value<(allowZero?0:1)||value>100000000)fail(400,'القيمة غير صالحة');
  return value;
}

export function useTestPool(adapter){if(process.env.NODE_ENV!=='test'||pool)throw Error('Test adapter unavailable');pool=adapter}
