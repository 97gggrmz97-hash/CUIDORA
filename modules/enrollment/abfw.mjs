export const words={naming:'Palhaço|Bolsa|Tesoura|Cadeira|Galinha|Vassoura|Cebola|Xícara|Mesa|Navio|Livro|Sapo|Tambor|Sapato|Balde|Faca|Fogão|Peixe|Relógio|Cama|Anel|Milho|Cachorro|Blusa|Garfo|Trator|Prato|Pasta|Dedo|Braço|Girafa|Zebra|Planta|Cruz'.split('|'),imitation:'Peteca|Bandeja|Tigela|Doce|Cortina|Gato|Foguete|Vinho|Selo|Zero|Chuva|Jacaré|Machado|Nata|Lama|Lápis|Prego|Café|Alface|Raposa|Borracha|Abelha|Carro|Branco|Travessa|Droga|Cravo|Grosso|Fraco|Plástico|Bloco|Clube|Globo|Flauta|Pastel|Porco|Nariz|Amor|Roupa'.split('|')};
export const keys=['correct','omission','substitution','distortion'];
export function validateRows(mode,rows,final=false){if(!Object.hasOwn(words,mode)||!Array.isArray(rows)||rows.length!==words[mode].length)throw Error('Invalid ABFW');return rows.map((r,i)=>{if(r===null&&!final)return null;if(!r||typeof r.transcription!=='string'||r.transcription.length>200||typeof r.notes!=='string'||r.notes.length>300||!['produced','not_produced'].includes(r.status)||!keys.every(k=>Number.isInteger(r[k])&&r[k]>=0&&r[k]<=30))throw Error('Invalid ABFW item '+(i+1));const total=keys.reduce((a,k)=>a+r[k],0);if(r.status==='not_produced'?total!==0:!r.transcription.trim()||total===0)throw Error('Invalid ABFW item '+(i+1));return {status:r.status,transcription:r.transcription,notes:r.notes,...Object.fromEntries(keys.map(k=>[k,r[k]]))};});}
export function summarize(rows){const counts=Object.fromEntries(keys.map(k=>[k,rows.reduce((a,r)=>a+(r?.[k]||0),0)]));const total=Object.values(counts).reduce((a,n)=>a+n,0);return {counts,total,answered:rows.filter(Boolean).length,notProduced:rows.filter(r=>r?.status==='not_produced').length,pcc:total?Math.round(counts.correct/total*10000)/100:null};}

export const vocabulary=[
['Vestuário','bota|casaco|vestido|boné|calça|pijama|camisa|tênis|sapato|bolsa'],
['Animais','passarinho|coruja|gato|pintinho|vaca|cachorro|pato|galinha|cavalo|porco|galo|urso|elefante|leão|coelho'],
['Alimentos','queijo|ovo|carne|salada|sanduíche|sopa|macarrão|verdura|pipoca|maçã|banana|cenoura|cebola|abacaxi|melancia'],
['Meios de transporte','barco|navio|viatura|carro|helicóptero|avião|foguete|caminhão|bicicleta|ônibus|trem'],
['Móveis e utensílios','cama|cadeira|cômoda|ferro de passar|tábua de passar|abajur|geladeira|sofá|fogão|mesa|telefone|privada|pia|xícara|garfo|copo|faca|frigideira|panela|prato|colher|pente|pasta de dente|toalha'],
['Profissões','barbeiro|dentista|médico|fazendeiro|bombeiro|carteiro|enfermeira|guarda|professora|palhaço'],
['Locais','montanha|igreja|sala de aula|rua|prédio|cidade|estátua|estádio|loja|jardim|floresta|rio'],
['Formas e cores','preto|azul|vermelho|verde|amarelo|marrom|quadrado|círculo|triângulo|retângulo'],
['Brinquedos e instrumentos musicais','casinha|tambor|violão|corda|piano|robô|gangorra|patins|escorregador|balança|apito']
].map(([group,items])=>({group,items:items.split('|')}));
export const modes=['naming','imitation','vocabulary'];
export const modeItems=mode=>mode==='vocabulary'?vocabulary.flatMap(x=>x.items.map(word=>({word,group:x.group}))):(words[mode]||[]).map(word=>({word}));
export function validateAssessment(mode,rows,final=false){
 if(mode!=='vocabulary')return validateRows(mode,rows,final);
 if(!Array.isArray(rows)||rows.length!==118)throw Error('Invalid ABFW vocabulary');
 return rows.map((r,i)=>{if(r===null&&!final)return null;if(!r||!['DVU','ND','PS'].includes(r.category)||typeof r.transcription!=='string'||r.transcription.length>200||typeof r.typology!=='string'||r.typology.length>200||typeof r.notes!=='string'||r.notes.length>300||r.category==='PS'&&(!r.typology.trim()||!r.transcription.trim()))throw Error('Invalid ABFW item '+(i+1));return {category:r.category,transcription:r.transcription,typology:r.typology,notes:r.notes};});
}
const refs={4:[[50,10,40],[40,20,40],[60,20,20],[50,5,45],[60,5,35],[20,40,40],[50,25,25],[30,10,60],[40,20,40]],5:[[65,5,30],[60,15,25],[70,15,15],[60,0,40],[60,5,35],[35,25,40],[70,10,20],[70,10,20],[55,10,35]],6:[[80,0,20],[70,20,10],[90,5,5],[70,5,25],[65,5,30],[45,25,30],[70,5,25],[85,5,10],[70,10,20]]};
export function ageMonths(birth,date){if(!/^\d{4}-\d{2}-\d{2}$/.test(birth||'')||!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return null;const b=new Date(birth+'T00:00:00Z'),d=new Date(date+'T00:00:00Z');const m=(d.getUTCFullYear()-b.getUTCFullYear())*12+d.getUTCMonth()-b.getUTCMonth()-(d.getUTCDate()<b.getUTCDate()?1:0);return Number.isFinite(m)&&m>=0?m:null;}
export function assessmentSummary(mode,rows,months=null){if(mode!=='vocabulary')return summarize(rows);let start=0;const age=months===null?null:Math.floor(months/12);return {answered:rows.filter(Boolean).length,groups:vocabulary.map((g,i)=>{const rr=rows.slice(start,start+=g.items.length);const answered=rr.filter(Boolean).length;const counts=Object.fromEntries(['DVU','ND','PS'].map(k=>[k,rr.filter(x=>x?.category===k).length]));return {group:g.group,total:g.items.length,answered,counts,percent:Object.fromEntries(Object.entries(counts).map(([k,n])=>[k,answered===g.items.length?Math.round(n/answered*10000)/100:null])),reference:refs[age]?.[i]??null,typologies:rr.filter(x=>x?.category==='PS').map(x=>x.typology)};})};}
