// Remove whitespace/comments only outside literals; preserve their contents.
export function normalizePolicy(source){
 return source.match(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[^\s]/g)?.filter(x=>!x.startsWith('//')&&!x.startsWith('/*')).join('')||'';
}
// Scoped receipt of the exact active policy independently inspected in Firebase Console.
export function validateManualPolicyReview(raw,{project,commit,digest,now}){
 if(typeof raw!=='string'||!raw||raw.length>2048||!Number.isFinite(now))return false;
 let r;try{r=JSON.parse(raw)}catch{return false}
 if(!r||r.kind!=='firebase-console-exact-policy-review'||r.project!==project||project!=='cuidora-99c77'||!/^([a-f0-9]{40})$/.test(commit||'')||r.commit!==commit||!(/^[a-f0-9]{64}$/.test(digest||''))||r.digest!==digest)return false;
 if(typeof r.activeVersion!=='string'||r.activeVersion.length<10||r.activeVersion.length>100)return false;
 const reviewed=Date.parse(r.reviewedAt),expires=Date.parse(r.expiresAt);
 return Number.isFinite(reviewed)&&Number.isFinite(expires)&&reviewed<=now&&now<expires&&expires-reviewed<=20*60*1000;
}
