import {randomUUID} from 'node:crypto';
import {connect,pool,password} from '../db.js';
const {RADD_ADMIN_EMAIL:email,RADD_ADMIN_PASSWORD:secret}=process.env;
if(!email?.includes('@')||!secret||secret.length<14||secret.length>128)throw Error('Set owner email and a unique 14–128 character password in the process environment.');
if(!await connect())throw Error('DATABASE_URL required');
try{
const r=await pool.query("insert into accounts(id,email,password,role,label) values($1,$2,$3,'admin','المدير العام') on conflict(email) do nothing",[randomUUID(),email.trim().toLowerCase(),await password(secret)]);
if(!r.rowCount)throw Error('Email already registered. No privileges changed.');
console.log('Admin created.');
}finally{await pool.end()}
