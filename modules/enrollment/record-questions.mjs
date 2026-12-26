import {child,adult} from './clinical-templates.mjs';
export function questions(type){
 const groups=type==='child'?child:type==='adult'?adult:[];
 return groups.map((g,i)=>({title:g.title,fields:g.fields.map((f,j)=>({key:'question_'+type+'_'+i+'_'+j,label:f.label,email:/^E-mail (da mãe|do pai)$/i.test(f.label)}))}));
}
export const allQuestions=[...questions('child'),...questions('adult')].flatMap(g=>g.fields);
