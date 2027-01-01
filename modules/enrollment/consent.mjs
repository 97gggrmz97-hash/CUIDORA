export const consentVersion='1.0';
export const consentTitle='TERMO DE CONSENTIMENTO E COMPROMISSO FONOAUDIOLÓGICO';
export const clauses=[
'Declaro que recebi esclarecimentos da profissional responsável sobre os procedimentos fonoaudiológicos propostos, seus objetivos, benefícios esperados, possíveis desconfortos, riscos e alternativas.',
'Os atendimentos visam à promoção, prevenção, habilitação e reabilitação da comunicação, linguagem, fala, voz, audição e deglutição, podendo envolver avaliações, terapias e recursos sensoriais, motores ou tecnológicos conforme indicação profissional.',
'Estou ciente de que os resultados dependem das condições individuais, do quadro clínico, da frequência aos atendimentos e da adesão às orientações, sem garantia de resultados específicos.',
'Autorizo os procedimentos propostos e o registro das informações necessárias ao prontuário, respeitados o sigilo profissional e a legislação aplicável.',
'Comprometo-me a comunicar alterações de saúde, intercorrências, medicamentos e demais condições relevantes ao atendimento.',
'Declaro ter tido oportunidade de esclarecer dúvidas e manifestar livremente meu consentimento. Posso solicitar esclarecimentos adicionais ou revogar meu consentimento para procedimentos futuros.'
];
export function consentFields(b){const str=(k,n)=>{const s=b[k];if(typeof s!=='string'||!s.trim()||s.length>n)throw Error('Invalid consent field');return s.trim();};const cpf=str('cpf',20).replace(/[^0-9]/g,'');if(cpf.length!==11)throw Error('Invalid CPF');const place=str('place',120),date=str('date',10);if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw Error('Invalid date');if(!['patient','guardian'].includes(b.signerType))throw Error('Invalid signer');return {cpf,place,date,signerType:b.signerType,guardianId:b.signerType==='guardian'?str('guardianId',128):null,address:str('address',300),phone:str('phone',40),procedures:str('procedures',2000)};}
