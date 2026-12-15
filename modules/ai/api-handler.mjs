const ACTIONS=new Set(['bootstrap_test_admin','register_professional','submit_professional','activate_professional','professional_directory','professional_decision','whoami','patients','patient_create','patient_configure','records','record_add','drafts','generate','review']);
function send(res,status,data){res.status(status).json(data);}
function safeError(e){
 if(e?.message==='Unauthorized')return [401,'Acesso não autorizado'];
 if(e?.message==='Forbidden: Bootstrap email unverified')return [403,'Confirmação de e-mail ainda não reconhecida pelo servidor'];
 if(e?.message==='Forbidden: Bootstrap missing document')return [403,'Documento do UID autenticado não encontrado nas clínicas de teste permitidas'];
 if(e?.message==='Forbidden: Bootstrap ambiguous membership')return [403,'Vínculo duplicado em clínicas de teste'];
 if(e?.message==='Forbidden: Bootstrap invalid role')return [403,'Campo role não corresponde a clinic_admin'];
 if(e?.message==='Forbidden: Bootstrap inactive membership')return [403,'Campo active não é boolean true'];
 if(e?.message==='Forbidden: Bootstrap membership unavailable')return [403,'Vínculo administrativo ativo não encontrado na clínica de teste'];
 if(e?.message==='Forbidden: Bootstrap identity mismatch')return [403,'Identidade da conta não confirmada'];
 if(e?.message==='Forbidden: Bootstrap conflicting role')return [403,'Conta vinculada a outro perfil'];
 if(e?.message==='Forbidden: Professional pending')return [403,'Cadastro aguardando aprovação ou acesso suspenso'];
 if(e?.message==='Invalid professional profile')return [422,'Confira os dados profissionais, conselho, registro e estado'];
 if(e?.message==='Invalid duplicate registration')return [422,'Registro profissional já vinculado nesta clínica'];
 if(e?.message==='Forbidden')return [403,'Acesso negado'];
 if(e?.message==='Invalid session timing')return [422,'Informe uma data válida e término posterior ao início da sessão'];
 if(e?.message==='Invalid clinical context')return [422,'Registre uma evolução com resumo revisado para Claude'];
 if(e?.message==='Invalid AI output')return [502,'Claude retornou resposta fora do formato esperado'];
 if(e?.message==='Claude HTTP 401'||e?.message==='Claude HTTP 403')return [503,'Claude recusou a credencial da API'];
 if(e?.message==='Claude HTTP 400')return [503,'Claude recusou a solicitação: verifique modelo e saldo da API'];
 if(e?.message==='Claude HTTP 404')return [503,'Modelo Claude indisponível para esta chave'];
 if(e?.message==='Claude HTTP 429')return [503,'Limite de uso da Claude atingido'];
 if(/^Claude HTTP [0-9]{3}$/.test(e?.message||''))return [503,'Claude indisponível temporariamente'];
 if(e?.message==='Daily AI limit reached')return [429,'Limite diário de IA da CUIDORA atingido'];
 if(e?.name==='TimeoutError'||e?.name==='AbortError')return [504,'Tempo de resposta da Claude excedido'];
 if(/Invalid|Missing|empty|too large|Draft unavailable|Context mismatch/.test(e?.message||''))return [422,'Dados inválidos ou desatualizados'];
 if(e?.message==='Clinical AI not configured'||e?.message==='Clinical Firebase not configured'||e?.message==='Clinical Firebase identity mismatch')return [503,'Serviço clínico indisponível'];
 return [503,'Operação indisponível'];
}
export function createClinicalApi({loadService}){
 return async function handler(req,res){
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='POST')return send(res,405,{error:'Método não permitido'});
  if(!req.headers['content-type']?.toLowerCase().startsWith('application/json'))return send(res,415,{error:'JSON necessário'});
  if(Number(req.headers['content-length']||0)>70000)return send(res,413,{error:'Solicitação muito grande'});
  const token=/^Bearer ([^\s]+)$/.exec(req.headers.authorization||'')?.[1];
  if(!token)return send(res,401,{error:'Acesso não autorizado'});
  try{
   const body=typeof req.body==='string'?JSON.parse(req.body):req.body;
   if(!body||Array.isArray(body)||typeof body!=='object'||JSON.stringify(body).length>70000||!ACTIONS.has(body.action))throw Error('Invalid request');
   const {store,generate,review}=await loadService();
   if(body.action==='bootstrap_test_admin')return send(res,200,{result:await store.bootstrapTestAdmin(token)});
   if(body.action==='register_professional')return send(res,200,{result:await store.requestRegistration(token,{displayName:body.displayName,professionalRegistration:body.professionalRegistration})});
   if(body.action==='submit_professional')return send(res,200,{result:await store.submitProfessional(token,body.profile||{})});
   if(body.action==='activate_professional')return send(res,200,{result:await store.activateProfessional(token)});
   const actor=await store.authenticate(token);
   let result;
   switch(body.action){
    case 'whoami':result={role:actor.role,tenantId:actor.tenantId};break;
    case 'professional_directory':result=await store.professionalDirectory(actor);break;
    case 'professional_decision':result=await store.decideProfessional(actor,body);break;
    case 'patients':result=await store.listPatients(actor);break;
    case 'patient_create':result=await store.createPatient(actor,{displayName:body.displayName});break;
    case 'patient_configure':result=await store.configurePatient(actor,body.patientId,{professionalUids:body.professionalUids,aiEnabled:body.aiEnabled,authorizationReference:body.authorizationReference});break;
    case 'records':result=await store.listRecords(actor,body.patientId);break;
    case 'record_add':result=await store.addRecord(actor,body.patientId,body.text,body.aiSummary,body.session);break;
    case 'drafts':result=await store.listDrafts(actor,body.patientId);break;
    case 'generate':result=await generate({actor,patientId:body.patientId,kind:body.kind});break;
    case 'review':result=await review({actor,patientId:body.patientId,draftId:body.draftId,version:body.version,decision:body.decision,edited:body.edited});break;
   }
   return send(res,200,{result});
  } catch(e){const [status,error]=safeError(e);return send(res,status,{error});}
 };
}
