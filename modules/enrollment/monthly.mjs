export const assessmentScenarios=Object.freeze({
 language:'Linguagem: cenário fictício de dificuldade na articulação de R e L, sem resultados padronizados.',
 fluency:'Fluência: cenário fictício de disfluências iniciais, sem diagnóstico.',
 voice:'Voz: cenário fictício de queixa de fadiga vocal, sem exame laríngeo.',
 hearing:'Audiologia: cenário fictício de queixa auditiva, sem audiometria realizada.',
 orofacial:'Motricidade orofacial: cenário fictício de necessidade de avaliação funcional, sem conclusão diagnóstica.',
 swallowing:'Deglutição: cenário fictício de queixa alimentar; avaliação presencial necessária, sem indicação de exercícios.',
 breastfeeding:'Amamentação: cenário fictício de dificuldade relatada na pega; avaliação presencial necessária.',
 autism:'Comunicação: cenário fictício de necessidade de apoio à comunicação funcional, sem inferir diagnóstico.'
});
export const demoDocuments=Object.freeze({attendance:'Declaração de comparecimento — exemplo fictício, sem validade',report:'Relatório de acompanhamento — exemplo fictício, sem validade',home:'Orientações domiciliares — exemplo fictício, sem validade'});
export function validateCycle({month,frequency,duration,sessionCount}){
 if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!Number.isInteger(frequency)||frequency<1||frequency>5||!Number.isInteger(duration)||duration<15||duration>120||!Number.isInteger(sessionCount)||sessionCount<1||sessionCount>20)throw Error('Invalid cycle');
 return {month,frequency,duration,sessionCount};
}
export function validateProposal(raw,n,sourceIds){
 if(!raw||!Array.isArray(raw.sessions)||raw.sessions.length!==n||!Array.isArray(raw.home)||!Array.isArray(raw.limitations))throw Error('Invalid monthly output');
 const str=x=>typeof x==='string'&&x.trim().length>0&&x.length<=1800;
 if(!raw.sessions.every(s=>s&&str(s.objective)&&str(s.activities)&&str(s.criteria))||![raw.home,raw.limitations].every(a=>a.length<=12&&a.every(str))||!Array.isArray(raw.sourceIds)||!raw.sourceIds.length||raw.sourceIds.some(id=>!sourceIds.includes(id)))throw Error('Invalid monthly output');
 return {sessions:raw.sessions.map(({objective,activities,criteria})=>({objective,activities,criteria})),home:raw.home,limitations:raw.limitations,sourceIds:[...new Set(raw.sourceIds)]};
}
export function applyProposal(old,proposal,revision){
 const prior=old?.sessions||[];
 const finished=prior.filter(s=>s.status==='completed');
 if(revision&&finished.length+proposal.sessions.length!==prior.length)throw Error('Invalid monthly output');
 let i=0;
 const build=(s,number)=>({number,...s,status:'planned'});
 const sessions=revision?prior.map(s=>s.status==='completed'?s:build(proposal.sessions[i++],s.number)):proposal.sessions.map((s,i)=>build(s,i+1));
 return {sessions,home:proposal.home,limitations:proposal.limitations,sourceIds:proposal.sourceIds};
}
