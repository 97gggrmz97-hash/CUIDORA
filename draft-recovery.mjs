// Explicit trusted-device opt-in. No plaintext, credentials or key are stored on disk.
const bytes=s=>new TextEncoder().encode(s),decode=b=>new TextDecoder().decode(b),b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))),un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
export async function draftRecovery(api,context){
 const {key,scope}=await api('recovery_key');
 const label=JSON.stringify([scope,context]),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(label))),x=>x.toString(16).padStart(2,'0')).join('');
 const name='cuidora-recovery-v1:'+hash,keyObject=await crypto.subtle.importKey('raw',un64(key),'AES-GCM',false,['encrypt','decrypt']);
 let enabled=false,tail=Promise.resolve();
 function clear(){tail=tail.catch(()=>{}).then(()=>localStorage.removeItem(name));return tail}
 async function read(version){
  const raw=localStorage.getItem(name);if(!raw)return null;
  try{const r=JSON.parse(raw);if(!Number.isFinite(r.expires)||r.expires<Date.now()){await clear();return null}
   const data=JSON.parse(decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(r.iv),additionalData:bytes(label)},keyObject,un64(r.data))));
   if(data.version!==version){return null} // Never replace a newer server version.
   if(confirm('Recuperar alterações não sincronizadas salvas neste dispositivo?')){enabled=true;return data.value}
  }catch{await clear()}return null;
 }
 function write(version,value){if(!enabled)return Promise.resolve();const snapshot=JSON.stringify({version,value});tail=tail.catch(()=>{}).then(async()=>{
  const iv=crypto.getRandomValues(new Uint8Array(12)),encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes(label)},keyObject,bytes(snapshot));
  // Convert in chunks to avoid stack overflow for long clinical forms.
  const raw=new Uint8Array(encrypted);let str='';for(let i=0;i<raw.length;i+=8192)str+=String.fromCharCode(...raw.subarray(i,i+8192));
  localStorage.setItem(name,JSON.stringify({iv:b64(iv),data:btoa(str),expires:Date.now()+86400000}));
 });return tail}
 function control(root,onEnable){const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=enabled;label.append(input,document.createTextNode('Recuperação criptografada por 24 horas neste dispositivo particular'));root.append(label);input.onchange=()=>{enabled=input.checked;if(enabled)onEnable();else clear().catch(()=>{})}}
 return {read,write,clear,control};
}
