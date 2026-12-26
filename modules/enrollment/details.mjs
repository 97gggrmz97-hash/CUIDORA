export const optional={
 phone:['Telefone','tel',20],whatsapp:['WhatsApp','tel',20],office:['Clínica ou consultório','text',100],
 address:['Endereço profissional','text',180],cep:['CEP','text',9],cnpj:['CNPJ','text',18],
 cpf:['CPF','text',14],birth:['Data de nascimento','date',10]
};
export const modes=['Presencial','Domiciliar','Online'];
export function details(input={},privateAllowed=false){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid details');
 const out={};
 for(const [name,[,,max]] of Object.entries(optional)){
  if(!input[name])continue;
  if(!privateAllowed&&['cpf','birth'].includes(name))throw Error('Invalid private');
  if(typeof input[name]!=='string'||input[name].length>max)throw Error('Invalid details');
  const v=input[name].trim();
  if(!v)continue;
  if(name==='birth'){
   const d=new Date(v);
   if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==v||v<'1900-01-01'||d>=new Date())throw Error('Invalid details');
  }
  const ranges={cpf:[11,11],cnpj:[14,14],cep:[8,8],phone:[10,13],whatsapp:[10,13]};
  if(ranges[name]){
   const n=v.replace(/\D/g,'').length;
   if(!/^[\d +()./-]+$/.test(v)||n<ranges[name][0]||n>ranges[name][1])throw Error('Invalid details');
  }
  out[name]=v;
 }
 const list=input.modes||[];
 if(!Array.isArray(list)||list.some(x=>!modes.includes(x)))throw Error('Invalid details');
 out.modes=[...new Set(list)];
 return out;
}
