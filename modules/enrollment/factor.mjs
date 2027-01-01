async function request(key,path,body){
 const r=await fetch('https://identitytoolkit.googleapis.com/v2/accounts/'+path+'?key='+key,{
  method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(body)
 });
 const data=await r.json();
 if(!r.ok)throw Error(path.endsWith(':start')?'Ativação indisponível. Entre novamente ou peça ao administrador para verificar o TOTP no Firebase.':'Código inválido ou sessão expirada. Entre novamente.');
 return data;
}
function code(){
 const n=prompt('Digite o código de 6 dígitos do aplicativo autenticador.')?.trim();
 if(!/^\d{6}$/.test(n||''))throw Error('Verificação não concluída.');
 return n;
}
export async function authenticate(key,d){
 if(d.idToken)return d;
 const f=d.mfaInfo?.find(x=>x.totpInfo!=null);
 if(!d.mfaPendingCredential||!f)throw Error('Não foi possível validar o segundo fator.');
 const out=await request(key,'mfaSignIn:finalize',{mfaPendingCredential:d.mfaPendingCredential,mfaEnrollmentId:f.mfaEnrollmentId,totpVerificationInfo:{verificationCode:code()}});
 if(!out.idToken)throw Error('Verificação não concluída.');
 return out;
}
export async function enroll(key,idToken){
 const {totpSessionInfo:s}=await request(key,'mfaEnrollment:start',{idToken,totpEnrollmentInfo:{}});
 if(!s?.sharedSecretKey||!s.sessionInfo)throw Error('Verificação indisponível.');
 const n=prompt('No aplicativo autenticador, adicione uma chave por tempo para CUIDORA. Guarde a chave em local seguro e não a compartilhe.\n\n'+s.sharedSecretKey+'\n\nDigite o código do aplicativo para ativar.')?.trim();
 if(!/^\d{6}$/.test(n||''))throw Error('Ativação cancelada.');
 await request(key,'mfaEnrollment:finalize',{idToken,displayName:'CUIDORA',totpVerificationInfo:{sessionInfo:s.sessionInfo,verificationCode:n}});
}
