import {randomUUID} from 'node:crypto';
import {transaction} from './db.js';
export async function intake(chat,text){
 return transaction(async db=>{
 const {rows:[c]}=await db.query("select c.flow,t.activity,t.extra,p.features from chats c join tenants t on t.id=c.tenant join plans p on p.id=t.plan join accounts a on a.id=t.id where c.id=$1 and t.enabled and not c.manual and t.expires>now() and a.active for update of c",[chat.id]);if(!c)return;
 const allowed=[...c.features,...c.extra],language=/[a-z]/i.test(text)&&!/[\u0600-\u06ff]/.test(text)?'en':'ar';
 let flow=c.flow;
 if(flow&&!allowed.includes(flow.kind)){await db.query('update chats set flow=null where id=$1',[chat.id]);return}
 if(!flow){const kind=/(بدي|عايز|أريد|اريد|أبغى|ابغى|ممكن)\s*(أ|ا)?حجز|احجز لي|book (an? |my )?(appointment|visit)|make a booking/i.test(text)?'bookings':/(بدي|عايز|أريد|اريد|أبغى|ابغى)\s*(أ|ا)?طلب|place an order|order (this|please)/i.test(text)?'orders':null;if(!kind||!allowed.includes(kind))return;
 flow={kind,language};await db.query('update chats set flow=$2 where id=$1',[chat.id,flow]);
 return kind==='bookings'?(language==='en'?'Which service, date and time would you prefer? We will check availability.':'شو الخدمة واليوم والوقت اللي بناسبك؟ بنسجّل طلب الموعد وبيراجعه الفريق.'):(language==='en'?'Please send the item, quantity, and any delivery details.':'ابعث اسم المنتج والكمية وتفاصيل التوصيل المطلوبة.');
 }
 const en=flow.language==='en';
 if(/^(إلغاء|الغاء|إلغي|cancel|لا)$/i.test(text.trim())){await db.query('update chats set flow=null where id=$1',[chat.id]);return en?'Request cancelled.':'تم إلغاء الطلب.'}
 if(!flow.detail){flow.detail=text.slice(0,1500);await db.query('update chats set flow=$2 where id=$1',[chat.id,flow]);return (en?'Review your request: ':'راجع التفاصيل: ')+flow.detail+(en?' — Reply CONFIRM to submit for staff review, or CANCEL.':' — اكتب «تأكيد» لإرسال الطلب لمراجعة الفريق، أو «إلغاء».')}
 if(!/^(تأكيد|تاكيد|confirm)$/i.test(text.trim()))return en?'Reply CONFIRM to submit, or CANCEL to start over.':'اكتب «تأكيد» لإرسال الطلب أو «إلغاء» للبدء من جديد.';
 await db.query('insert into records(id,tenant,kind,title,detail) values($1,$2,$3,$4,$5)',[randomUUID(),chat.tenant,flow.kind,'WhatsApp · '+chat.jid.split('@')[0],flow.detail]);await db.query('update chats set flow=null where id=$1',[chat.id]);return en?'Submitted for staff review. The team will confirm availability.':'وصل طلبك للفريق للمراجعة. الموظف بأكّد معك التوفر.';
 });
}
