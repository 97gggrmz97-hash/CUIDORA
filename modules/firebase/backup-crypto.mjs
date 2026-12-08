const enc=new TextEncoder(), dec=new TextDecoder('utf-8',{fatal:true});
const aad=enc.encode('CUIDORA:firestore:synthetic:v1');
const b64=b=>btoa(String.fromCharCode(...b));
const un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
function valid(p){return p?.version===1&&p?.project==='cuidora-99c77'&&p?.scope==='synthetic-only'&&p?.fields?.kind?.stringValue==='synthetic'&&['created','updated'].includes(p?.fields?.state?.stringValue)&&Object.keys(p.fields).length===2&&typeof p.uid==='string'&&typeof p.source==='string';}
async function derive(pass,salt){
 if(typeof pass!=='string'||pass.length<16)throw Error('Use uma frase de backup com pelo menos 16 caracteres.');
 const k=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},k,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(payload,pass){
 if(!valid(payload))throw Error('Dados de teste inválidos.');
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const key=await derive(pass,salt),cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},key,enc.encode(JSON.stringify(payload)));
 return {version:1,algorithm:'AES-256-GCM',kdf:'PBKDF2-SHA256-600000',salt:b64(salt),iv:b64(iv),ciphertext:b64(new Uint8Array(cipher))};
}
export async function unseal(envelope,pass){
 if(envelope?.version!==1||envelope?.algorithm!=='AES-256-GCM'||envelope?.kdf!=='PBKDF2-SHA256-600000'||typeof envelope.ciphertext!=='string'||envelope.ciphertext.length>16000)throw Error('Formato de backup inválido.');
 const salt=un64(envelope.salt),iv=un64(envelope.iv),cipher=un64(envelope.ciphertext);
 if(salt.length!==16||iv.length!==12||cipher.length<16)throw Error('Formato de backup inválido.');
 const key=await derive(pass,salt);
 const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},key,cipher);
 const payload=JSON.parse(dec.decode(plain));if(!valid(payload))throw Error('Conteúdo fora do escopo de teste.');
 return payload;
}
