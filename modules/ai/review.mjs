export function createReviewService({authorize,transaction}) {
 if(typeof authorize!=='function'||typeof transaction!=='function') throw Error('Missing adapters');
 return async ({actor,patientId,draftId,version,decision,edited})=>{
  if(!['approve','discard'].includes(decision)||!Number.isSafeInteger(version)||version<0||typeof draftId!=='string'||!draftId) throw Error('Invalid request');
  const scope=await authorize(actor,patientId,'clinical_ai_review');
  if(!scope?.tenantId||scope.patientId!==patientId||!scope.actorId) throw Error('Forbidden');
  return transaction(async tx=>{
   await tx.assertPermission(scope,'clinical_ai_review');
   const draft=await tx.getDraft(scope,draftId);
   if(!draft||draft.tenantId!==scope.tenantId||draft.patientId!==patientId||draft.status!=='pending_review'||draft.version!==version) throw Error('Draft unavailable or stale');
   const content=edited??{summary:draft.summary,suggestions:draft.suggestions,limitations:draft.limitations};
   if(decision==='approve'){
    if(typeof content.summary!=='string'||!content.summary.trim()||!['suggestions','limitations'].every(k=>Array.isArray(content[k])&&content[k].every(v=>typeof v==='string'))||JSON.stringify(content).length>60000) throw Error('Invalid content');
    await tx.appendRecord(scope,{kind:draft.kind,summary:content.summary,suggestions:content.suggestions,limitations:content.limitations,sourceIds:draft.sourceIds,originDraftId:draftId,authorId:scope.actorId,status:'finalized'});
   }
   await tx.updateDraft(scope,draftId,{status:decision==='approve'?'approved':'discarded',version:version+1,reviewerId:scope.actorId});
   await tx.audit(scope,{action:'clinical_ai_'+decision,draftId,version});
   return {status:decision==='approve'?'approved':'discarded'};
  });
 };
}
