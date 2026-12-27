import {createHash} from 'node:crypto';
import {pack,unpack} from './clinical-storage.mjs';
export const reportActions=new Set(['report_list','report_save']);
const kinds=new Set(['anamnesis','assessment','evolution','exam','abfw','protocol','clinical_plan']);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const text=(x,max,required=true)=>{if(typeof x!=='string'||x.length>max||required&&!x.trim())throw Error('Invalid report');return x.trim()};
export function reportContent(b){
 if(b.confirmed!==true||!id(b.operationId)||b.operationId.length<16||!Array.isArray(b.sourceIds)||b.sourceIds.length<1||b.sourceIds.length>30||new Set(b.sourceIds).size!==b.sourceIds.length||b.sourceIds.some(x=>!id(x)))throw Error('Invalid report');
 return {title:text(b.title,160),purpose:text(b.purpose,1000),summary:text(b.summary,12000),conclusion:text(b.conclusion,6000),recommendations:text(b.recommendations||'',6000,false),sourceIds:b.sourceIds};
}
export async function clinicalReports({db,uid,ref,permission,check,now,log},b){
 if(!reportActions.has(b.action))throw Error('Forbidden');
 const records=ref.collection('records'),at=()=>now().toISOString();
 return db.runTransaction(async tx=>{
  const p=await permission(tx),[a]=await check(tx);
  if(b.action==='report_list'){
   let q=records.orderBy('createdAt','desc');
   if(b.after){if(!id(b.after))throw Error('Invalid cursor');const prior=await tx.get(records.doc(b.after));if(!prior.exists)throw Error('Invalid cursor');q=q.startAfter(prior)}
   const snap=await tx.get(q.limit(101)),page=snap.docs.slice(0,100),sources=[],reports=[];
   for(const d of page){const x=d.data();if(!x.protectedV1||x.status!=='finalized')continue;
    if(kinds.has(x.kind)){const r=unpack(d.ref.path,x);sources.push({id:d.id,kind:r.kind,createdAt:r.createdAt,date:r.session?.date||null});}
    else if(x.kind==='clinical_report'){const r=unpack(d.ref.path,x);reports.push({id:d.id,createdAt:r.createdAt,...r.report,authorName:r.authorName,authorRegistration:r.authorRegistration,patientName:r.patientName,birthDate:r.birthDate});}
   }
   log(tx,'clinical_reports_read',ref.id);return {sources,reports,next:snap.docs.length>100?page.at(-1).id:null};
  }
  if(p.status!=='active')throw Error('Invalid status');
  const report=reportContent(b),fingerprint=hash(report),record=records.doc(hash([uid,ref.id,b.operationId,'clinical-report']));
  const existing=await tx.get(record);
  if(existing.exists){if(existing.data().requestHash!==fingerprint)throw Error('Invalid request');return {id:record.id};}
  const sources=await Promise.all(report.sourceIds.map(x=>tx.get(records.doc(x))));
  if(sources.some(s=>!s.exists||!s.data().protectedV1||s.data().status!=='finalized'||!kinds.has(s.data().kind)))throw Error('Invalid report sources');
  const profile=a.data(),stamp=at(),sourceReferences=sources.map(s=>{const r=unpack(s.ref.path,s.data());return {id:s.id,kind:r.kind,date:r.session?.date||r.createdAt.slice(0,10)}});
  tx.create(record,{kind:'clinical_report',recordType:'clinical_report',status:'finalized',authorUid:uid,createdAt:stamp,requestHash:fingerprint,...pack(record.path,{report:{...report,sourceReferences},patientName:p.name,birthDate:p.birthDate,authorName:profile.displayName||'',authorRegistration:[profile.council,profile.region,profile.registration].filter(Boolean).join(' '),fields:{'Título':report.title,'Finalidade':report.purpose,'Síntese':report.summary,'Conclusão profissional':report.conclusion,'Recomendações':report.recommendations}})});
  tx.update(ref,{updatedAt:stamp,lastRecordAt:stamp});log(tx,'clinical_report_finalized',ref.id,{recordId:record.id});return {id:record.id};
 });
}
