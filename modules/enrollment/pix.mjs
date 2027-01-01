import QRCode from './vendor/qr/index.js';
import ECL from './vendor/qr/QRErrorCorrectLevel.js';
const invalid=()=>{throw Error('Invalid Pix configuration')};
const ascii=(v,max)=>{
 if(typeof v!=='string'||v.length>160)invalid();
 const t=v.normalize('NFD').replace(/\p{M}/gu,'').toUpperCase().replace(/[^A-Z0-9 .'-]/g,'').trim().replace(/\s+/g,' ');
 if(!t||t.length>max)invalid();return t;
};
export function pixConfig(b){
 let key=typeof b.key==='string'?b.key.trim():'';
 if(b.keyType==='cpf'||b.keyType==='cnpj')key=key.replace(/[.\/-]/g,'');
 if(b.keyType==='phone')key=key.replace(/[() -]/g,'');
 const forms={cpf:/^\d{11}$/,cnpj:/^\d{14}$/,phone:/^\+55\d{10,11}$/,email:/^[\x21-\x7e]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/,evp:/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i};
 if(!Object.hasOwn(forms,b.keyType)||key.length>77||!forms[b.keyType].test(key)||b.confirmed!==true)invalid();
 if(b.keyType==='email'||b.keyType==='evp')key=key.toLowerCase();
 if(b.keyType==='cpf'||b.keyType==='cnpj'){
  const digits=[...key].map(Number);if(new Set(digits).size===1)invalid();
  if(b.keyType==='cpf'){for(let n=9;n<=10;n++){const sum=digits.slice(0,n).reduce((s,d,i)=>s+d*(n+1-i),0);if((sum*10%11)%10!==digits[n])invalid()}}
  else{for(let n=12;n<=13;n++){const sum=digits.slice(0,n).reduce((s,d,i)=>s+d*((n-1-i)%8+2),0);if((sum%11<2?0:11-sum%11)!==digits[n])invalid()}}
 }
 return {key,keyType:b.keyType,name:ascii(b.name,25),city:ascii(b.city,15)};
}
function field(id,v){if(!/^[\x20-\x7e]+$/.test(v)||v.length>99)invalid();return id+String(v.length).padStart(2,'0')+v}
export function crc16(payload){let x=0xffff;for(const c of Buffer.from(payload,'ascii')){x^=c<<8;for(let i=0;i<8;i++)x=x&0x8000?(x<<1)^0x1021:x<<1;x&=0xffff}return x.toString(16).toUpperCase().padStart(4,'0')}
export function pixPayload(config,cents,txid){
 if(!Number.isSafeInteger(cents)||cents<1||cents>100000000||!(/^[A-Z0-9]{1,25}$/.test(txid)))invalid();
 const v=pixConfig({...config,confirmed:true});
 const body=field('00','01')+field('26',field('00','br.gov.bcb.pix')+field('01',v.key))+field('52','0000')+field('53','986')+field('54',(cents/100).toFixed(2))+field('58','BR')+field('59',v.name)+field('60',v.city)+field('62',field('05',txid))+'6304';
 return body+crc16(body);
}
export function pixQr(payload){
 const qr=new QRCode(-1,ECL.M);qr.addData(payload);qr.make();const n=qr.getModuleCount(),size=n+8;let d='';
 for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(qr.isDark(r,c))d+='M'+(c+4)+' '+(r+4)+'h1v1h-1z';
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+size+' '+size+'" width="320" height="320" shape-rendering="crispEdges"><path fill="white" d="M0 0h'+size+'v'+size+'H0z"/><path fill="black" d="'+d+'"/></svg>';
 return 'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64');
}
