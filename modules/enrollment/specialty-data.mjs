// Original observation/measurement schema. No diagnostic thresholds or normative scores.
const text=(label)=>({label,type:'text'});
const num=(label,min,max,unit='')=>({label,type:'number',min,max,unit});
const choice=(label,options)=>({label,type:'choice',options});
const ear=(prefix)=>Object.fromEntries(['right','left'].flatMap(side=>[...['air','bone'].flatMap(route=>[125,250,500,1000,2000,3000,4000,6000,8000].map(hz=>[side+'_'+route+'_'+hz,num(prefix+' '+(side==='right'?'OD':'OE')+' '+(route==='air'?'VA':'VO')+' '+hz+' Hz',-20,140,'dB HL')]))]));
const bilateral=(fields)=>Object.fromEntries(['right','left'].flatMap(side=>Object.entries(fields).map(([k,v])=>[side+'_'+k,{...v,label:(side==='right'?'OD':'OE')+' — '+v.label}])));
export const specialtySchemas={
 language:{sample:text('Contexto e amostra de comunicação'),receptive:text('Compreensão e respostas'),expressive:text('Expressão oral, gestual e/ou CAA'),pragmatics:text('Pragmática e turnos'),literacy:text('Linguagem escrita, se aplicável'),participation:text('Participação nos diferentes ambientes')},
 phonology:{sample:text('Amostra de fala e contexto'),inventory:text('Inventário fonético/fonológico observado'),intelligibility:text('Inteligibilidade e impacto funcional'),stimulability:text('Resposta às pistas e condições de avaliação')},
 autism:{communication:text('Comunicação espontânea e intencional'),aac:text('Recursos de CAA e preferências'),interaction:text('Interação, interesses e participação'),sensory:text('Regulação e acessibilidade'),supports:text('Apoios, barreiras e contexto familiar/escolar')},
 orofacial:{structures:text('Estruturas e postura em repouso'),mobility:text('Mobilidade observada'),chewing:text('Mastigação'),breathing:text('Respiração'),speech:text('Articulação'),swallow:text('Deglutição observada')},
 fluency:{sample:text('Amostra, duração e condições'),frequency:text('Frequência e tipos observados'),impact:text('Impacto comunicativo e participação')},
 voice:{sample:text('Condição de gravação e tarefa vocal'),perceptual:text('Observações perceptivo-auditivas'),mpt:num('Tempo máximo de fonação',0,180,'s'),f0:num('Frequência fundamental',20,2000,'Hz'),impact:text('Impacto funcional e autorrelato')},
 swallowing:{method:text('Método, condições e limites da avaliação'),foods:text('Consistências efetivamente avaliadas'),observations:text('Sinais observados, segurança e tolerância'),referrals:text('Encaminhamentos e cuidados definidos pelo profissional')},
 hearing:{history:text('Histórico, dispositivos e condições de escuta'),functional:text('Escuta funcional e participação'),equipment:text('Equipamento e condições de avaliação')},
 breastfeeding:{context:text('Contexto mãe/bebê, queixa e histórico'),position:text('Posicionamento e pega observados'),suction:text('Sucção e coordenação observadas'),comfort:text('Conforto, sinais e limites da avaliação'),support:text('Orientações e encaminhamentos definidos pelo profissional')},
 tonal:{...ear('Limiar'),masking:text('Mascaramento, limites do equipamento e respostas ausentes (NR)'),equipment:text('Transdutor, calibração e condições')},
 vocal:bilateral({srt:num('Limiar de reconhecimento de fala',-20,140,'dB HL'),sdt:num('Limiar de detecção de fala',-20,140,'dB HL'),wr:num('Reconhecimento de palavras',0,100,'%'),level:num('Nível de apresentação',-20,140,'dB HL'),conditions:text('Material, mascaramento e condições')}),
 immittance:bilateral({volume:num('Volume do meato',0,15,'mL'),peak:num('Pressão de pico',-600,400,'daPa'),admittance:num('Admitância',0,15,'mL'),probe:num('Frequência da sonda',100,2000,'Hz'),reflex:text('Reflexos e demais observações')}),
 oae:bilateral({method:text('Método, frequências e parâmetros'),response:choice('Resultado registrado',['presente','ausente','inconclusivo','não realizado']),details:text('Respostas, ruído, condições e limitações')}),
 ear:bilateral({method:text('Método e condições'),result:choice('Resultado do equipamento',['passou','referir','inconclusivo','não realizado']),details:text('Observações e seguimento')}),
 bera:{...bilateral({waveI:num('Latência onda I',0,20,'ms'),waveIII:num('Latência onda III',0,20,'ms'),waveV:num('Latência onda V',0,20,'ms'),threshold:num('Limiar de resposta',0,120,'dB nHL'),stimulus:text('Estímulo, intensidade, polaridade e replicação'),response:text('Ausência de resposta, condições e limitações')}),equipment:text('Equipamento, calibração e protocolo')},
 tongue:{edition:text('Protocolo, edição e método utilizado'),anatomy:text('Aspectos anatômicos observados'),function:text('Aspectos funcionais observados'),professionalScore:text('Escore conforme manual, quando aplicável'),followup:text('Interpretação, limites e encaminhamento profissional')},
 other:{method:text('Método e protocolo'),measurement:text('Medidas, unidades e condições'),limits:text('Limites e interpretação profissional')}
};
export function validateMeasurements(specialty,values={}){
 const schema=specialtySchemas[specialty];
 if(!schema||!values||typeof values!=='object'||Array.isArray(values))throw Error('Invalid measurements');
 const result={};
 for(const [k,v] of Object.entries(values)){
  if(!Object.hasOwn(schema,k))throw Error('Invalid measurements');
  if(v===null||v==='')continue;
  const f=schema[k];
  if(f.type==='number'){if(typeof v!=='number'||!Number.isFinite(v)||v<f.min||v>f.max)throw Error('Invalid measurements');}
  else if(f.type==='choice'){if(!f.options.includes(v))throw Error('Invalid measurements');}
  else if(typeof v!=='string'||v.length>3000)throw Error('Invalid measurements');
  result[k]=v;
 }
 return result;
}
