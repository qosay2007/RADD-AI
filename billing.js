import {fail} from './db.js';
export async function review(db,actor,id,approve){
  const {rows:[p]}=await db.query('select * from payments where id=$1 for update',[id]);
  if(!p)fail(404,'الدفعة غير موجودة');
  if(p.status!=='pending')fail(409,'سبق اتخاذ قرار بشأن الدفعة');
  await db.query('update payments set status=$2,reviewed=now() where id=$1',[id,approve?'approved':'rejected']);
  if(approve){
    await db.query("update tenants set expires=greatest(now(),coalesce(expires,now()))+interval '1 month',plan=$2 where id=$1",[p.tenant,p.plan]);
    await db.query('insert into invoices(payment,tenant,amount) values($1,$2,$3)',[id,p.tenant,p.amount]);
    await db.query('insert into commissions(payment,marketer,amount) select $1,a.referred_by,round($3::numeric*c.commission/100)::int from accounts a cross join config c where a.id=$2 and a.referred_by is not null',[id,p.tenant,p.amount]);
  }
  await db.query('insert into audit(actor,action,subject) values($1,$2,$3)',[actor,approve?'approve payment':'reject payment',id]);
}
export function proof(value){
  const match=/^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(value||'');
  if(!match)fail(400,'ارفع صورة JPG أو PNG');
  const bytes=Buffer.from(match[2],'base64'), png=match[1]==='png';
  if(bytes.length>2*1024*1024||!bytes.subarray(0,png?8:3).equals(Buffer.from(png?'89504e470d0a1a0a':'ffd8ff','hex')))fail(400,'صورة غير صالحة أو أكبر من 2 ميغابايت');
  return [bytes,'image/'+match[1]];
}
