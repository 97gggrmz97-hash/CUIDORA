const status=document.getElementById('clinical-status');
try{
 const response=await fetch('/api/patient-records',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'portal_status'}),cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error('status');
 const result=await response.json();
 status.textContent=result.enabled===true?'Ambiente clínico habilitado. O acesso depende da aprovação do profissional e da autenticação em duas etapas.':'Atendimento clínico ainda bloqueado para revisão de segurança. O cadastro e a gestão da conta profissional permanecem disponíveis.';
}catch{status.textContent='Não foi possível confirmar a liberação clínica. Consulte a situação ao entrar na sua conta. Não insira dados de pacientes até a confirmação.';}
