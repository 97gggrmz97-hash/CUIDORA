const origin='https://0dqptdth7lbzpcni.private.blob.vercel-storage.com';
const cache=new Map();
export function createAbfwLibrary({token=process.env.BLOB_READ_WRITE_TOKEN,request=fetch}={}){
 return async(mode,index)=>{
  if(mode!=='naming'||!Number.isInteger(index)||index<0||index>=34||!token)return null;
  const key=String(index).padStart(2,'0');
  if(cache.has(key)&&request===fetch)return cache.get(key);
  const r=await request(origin+'/abfw/naming/'+key+'.jpg',{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(6000)});
  if(r.status===404)return null;
  if(!r.ok||!r.headers.get('content-type')?.startsWith('image/jpeg'))throw Error('ABFW library unavailable');
  const bytes=Buffer.from(await r.arrayBuffer());if(bytes.length<100||bytes.length>63750||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)throw Error('ABFW library unavailable');
  const jpeg=bytes.toString('base64');if(request===fetch)cache.set(key,jpeg);return jpeg;
 };
}
