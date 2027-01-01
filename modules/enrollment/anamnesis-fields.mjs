// Demonstration only: bounded text for fictional cases; never enter real patient data.
const yn=['Não informado','Sim','Não','Não se aplica'];
const education=['Não informado','Sem escolaridade','Ensino fundamental incompleto','Ensino fundamental completo','Ensino médio incompleto','Ensino médio completo','Ensino superior incompleto','Ensino superior completo','Pós-graduação'];
const binary=new Set(['Tem babá?','Pré-natal','Uso de fumo','Uso de álcool','Intercorrência perinatal','Internação superior a uma semana','UTI','Oxigênio','Incubadora','Sucção do seio nos três primeiros dias','Otite','Alergias','Convulsões','Engatinhou','Andou antes de 18 meses','Corre sem cair','Pula','Sobe escadas alternando pés','Realiza rotação','Controle urinário','Controle de esfíncteres','Percepção familiar da audição','Orienta cabeça ao som','Foi bebê sonoro','Primeira palavra com um ano','Frases de duas palavras','Compreensão','Gestos','Repetição de sons ou palavras','Narrativas e experiências','Dificuldade de relacionamento','Preferência por brincar sozinho','Comportamento com outras crianças','Atraso do desenvolvimento','Distúrbios de linguagem','Dificuldade de aprendizagem','Problemas neurológicos','Deficiência intelectual','Síndromes','Mastigação','Ronco','Dor na garganta','Falhas na voz','Afonia','Rouquidão','Iniciativa própria','Demonstra vontades']);
export function fieldSpec(label){
 const choice=options=>({type:'select',options});
 if(label==='Sexo')return choice(['Não informado','Feminino','Masculino','Outro']);
 if(label==='Filiação biológica ou adotiva')return choice(['Não informado','Biológica','Adotiva','Não se aplica']);
 if(label.startsWith('Escolaridade'))return choice(education);
 if(label==='Tipo de parto')return choice(['Não informado','Vaginal','Cesárea','Outro']);
 if(label==='Turno'||label==='Período na escola')return choice(['Não informado','Matutino','Vespertino','Integral','Não se aplica']);
 if(label==='Sono agitado ou tranquilo')return choice(['Não informado','Agitado','Tranquilo','Variável']);
 if(label.startsWith('Especialidade indicada'))return {type:'multi',options:['Audiologia','Voz','Motricidade orofacial','Linguagem']};
 if(binary.has(label))return choice(yn);
 if(label==='Semanas de gestação ao nascer')return {type:'number',min:15,max:45,step:1,unit:'semanas'};
 if(label==='Peso ao nascer')return {type:'number',min:100,max:9000,step:1,unit:'g ou kg',example:'3200 g'};
 if(label==='Idade materna na concepção')return {type:'number',min:10,max:80,step:1,unit:'anos'};
 if(label==='Horas de sono')return {type:'number',min:0,max:24,step:.5,unit:'horas'};
 if(label==='Idade de ingresso')return {type:'number',min:0,max:18,step:.5,unit:'anos'};
 if(label==='Data')return {type:'date'};
 if(['E-mail da mãe','E-mail do pai'].includes(label))return {type:'conditionalEmail',options:['','Sim','Não','Não se aplica'],example:'exemplo@example.invalid'};
 if(/E-mail/i.test(label))return {type:'email',example:'exemplo@example.invalid'};
 if(/Celular|Telefone/.test(label))return {type:'tel',example:'(00) 00000-0000'};
 if(/CPF/.test(label))return {type:'text',example:'000.000.000-00'};
 if(/^(Nome|Profissão|Naturalidade|Endereço|Escola ou creche|Local|Referência da assinatura)/.test(label))return {type:'text',example:label.startsWith('Nome')?'Pessoa Exemplo':'Exemplo fictício'};
 return {type:'textarea',example:'Informação fictícia para teste.'};
}
export function syntheticAnswer(label,value){const s=fieldSpec(label);if(value===''||value===null)return '';if(s.type==='conditionalEmail'){if(typeof value==='string'){value=['Não','Não se aplica'].includes(value)?{status:value,email:''}:{status:'Sim',email:value};}if(typeof value!=='object'||Array.isArray(value)||!s.options.includes(value.status)||typeof value.email!=='string'||(value.status==='Sim'?value.email!==''&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)||value.email.length>254):value.email!==''))throw Error('Invalid anamnesis');return {status:value.status,email:value.email};}if(s.type==='select'){if(!s.options.includes(value))throw Error('Invalid anamnesis');return value;}if(s.type==='multi'){if(!Array.isArray(value)||value.some(v=>!s.options.includes(v)))throw Error('Invalid anamnesis');return [...new Set(value)];}if(s.type==='number'){if(value==='Não informado')return value;const raw=String(value).trim();let n;if(label==='Peso ao nascer'){const m=/^(\d+(?:[.,]\d+)?)\s*(kg|g)?$/i.exec(raw);if(!m)throw Error('Invalid anamnesis');n=Number(m[1].replace(',','.'));if(m[2]?.toLowerCase()==='kg'||(!m[2]&&n>0&&n<10))n=Math.round(n*1000);}else{if(!/^\d+(?:[.,]\d+)?$/.test(raw))throw Error('Invalid anamnesis');n=Number(raw.replace(',','.'));}if(!Number.isFinite(n)||n<s.min||n>s.max||Math.abs(n/s.step-Math.round(n/s.step))>1e-8)throw Error('Invalid anamnesis');return String(n);}if(s.type==='date'){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)throw Error('Invalid anamnesis');return value;}if(typeof value!=='string'||value.length>(s.type==='textarea'?1500:200)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw Error('Invalid anamnesis');if(s.type==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))throw Error('Invalid anamnesis');if(s.type==='tel'&&!/^[+\d() .-]{5,30}$/.test(value))throw Error('Invalid anamnesis');return value;}

export function familyDetail(value){if(value===''||value==null)return '';if(typeof value!=='string'||value.length>160||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw Error('Invalid family detail');return value;}
