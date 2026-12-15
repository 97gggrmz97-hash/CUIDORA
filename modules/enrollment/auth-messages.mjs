export function authMessage(code,action){
 const key=String(code||'').split(' : ')[0];
 if(key==='EMAIL_EXISTS')return 'Este e-mail já possui uma conta. Use Já confirmei: enviar cadastro, ou Esqueci minha senha.';
 if(['INVALID_LOGIN_CREDENTIALS','INVALID_PASSWORD','EMAIL_NOT_FOUND','INVALID_EMAIL'].includes(key))return 'Não foi possível entrar com este e-mail e senha. Confira os dados ou use Esqueci minha senha. Se ainda não tem conta, crie uma.';
 if(key==='USER_DISABLED')return 'Conta indisponível. Entre em contato com a administração.';
 if(key==='TOO_MANY_ATTEMPTS_TRY_LATER'||key==='QUOTA_EXCEEDED')return 'Limite temporário de tentativas atingido. Tente novamente mais tarde.';
 if(key==='OPERATION_NOT_ALLOWED')return 'Este método de autenticação está indisponível. Contate a administração.';
 if(key==='WEAK_PASSWORD'||key==='PASSWORD_DOES_NOT_MEET_REQUIREMENTS')return 'Escolha uma senha que atenda aos requisitos de segurança.';
 if(key==='EMAIL_NOT_VERIFIED')return 'Confirme seu e-mail antes de enviar o cadastro.';
 if(key==='INVALID_ID_TOKEN'||key==='TOKEN_EXPIRED')return 'Sessão expirada. Entre novamente.';
 return action==='sendOobCode'?'Não foi possível solicitar o e-mail. Confira a conexão e tente novamente.':'Não foi possível autenticar. Tente novamente ou contate a administração.';
}
