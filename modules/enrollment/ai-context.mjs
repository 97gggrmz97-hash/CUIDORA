// The provider receives only controlled vocabulary descriptors and temporary R1... aliases.
// Free text, patient names, exact dates, IDs, age, contact details and actual record contents never leave the application.
export const aiContextScope='structured_clinical_context_v1';
export const aiDomains={language:'Linguagem oral e compreensão',speech:'Produção dos sons da fala',fluency:'Fluência',voice:'Voz',communication:'Comunicação funcional',orofacial:'Motricidade orofacial',hearing:'Habilidades auditivas',feeding:'Alimentação/deglutição — avaliação presencial necessária',learning:'Aprendizagem e habilidades linguísticas',other:'Outro domínio clínico / informação insuficiente'};
export const aiObservations={difficulty:'Dificuldade observada no objetivo trabalhado',assisted:'Realização com pistas ou assistência',independent:'Realização independente',variable:'Desempenho variável',improved:'Melhora observada em comparação ao registro anterior',stable:'Desempenho estável',not_assessed:'Dados insuficientes para concluir evolução'};
export function structuredContext(sources){
 if(!Array.isArray(sources)||sources.length<1||sources.length>12||new Set(sources.map(x=>x?.id)).size!==sources.length)throw Error('Invalid plan sources');
 return sources.map((s,i)=>{
  if(!s||Object.keys(s).some(k=>!['id','domain','observation'].includes(k))||typeof s.id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(s.id)||!Object.hasOwn(aiDomains,s.domain)||!Object.hasOwn(aiObservations,s.observation))throw Error('Invalid structured clinical context');
  return {id:'R'+(i+1),text:'Domínio: '+aiDomains[s.domain]+'. Observação profissional: '+aiObservations[s.observation]+'.',status:'finalized'};
 });
}
