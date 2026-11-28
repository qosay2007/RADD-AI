// Pure SMS quotation helpers. No delivery is attempted by this module.
export function jordanMobile(input) {
 const n=String(input??'').replace(/[\s()-]/g,'').replace(/^00962/,'+962').replace(/^07/,'+9627');
 if(!/^\+9627[789]\d{7}$/.test(n)) throw new Error('Invalid Jordan mobile number');
 return n;
}
const basic=new Set(Array.from("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"));
const extended=new Set(Array.from("^{}\\[~]|€\f"));
export function smsSegments(message){
 if(typeof message!=='string'||!message.trim()||message.length>1000)throw new Error('Invalid message');
 const chars=Array.from(message);
 const gsm=chars.every(c=>basic.has(c)||extended.has(c));
 const units=gsm?chars.reduce((n,c)=>n+(extended.has(c)?2:1),0):message.length;
 return {encoding:gsm?'GSM-7':'Unicode',units,segments:units<=(gsm?160:70)?1:Math.ceil(units/(gsm?153:67))};
}
export function quoteSMS({message,recipients,priceFils}){
 if(!Array.isArray(recipients)||!recipients.length||recipients.length>1000)throw new Error('Invalid recipient list');
 if(!Number.isSafeInteger(priceFils)||priceFils<1||priceFils>1000)throw new Error('Invalid price');
 const numbers=[...new Set(recipients.map(jordanMobile))];
 const info=smsSegments(message);
 return {...info,recipients:numbers.length,billableSegments:numbers.length*info.segments,totalFils:numbers.length*info.segments*priceFils};
}
