const e=(tag,content,cls)=>{const n=document.createElement(tag);if(content!=null)n.textContent=content;if(cls)n.className=cls;return n;};
const types={anamnesis:'Anamnese',assessment:'Avaliação',evolution:'Evolução',exam:'Exame',abfw:'ABFW',protocol:'Protocolo personalizado',clinical_plan:'Plano terapêutico'};
const date=x=>String(x||'').slice(0,10).split('-').reverse().join('/');
export async function clinicalReportPanel({root,api,active,registerAutosave}){
 const message=e('p');message.setAttribute('role','status');const history=e('div'),compose=e('section'),historyRows=e('div');history.append(e('h3','Relatórios finalizados'),historyRows);root.append(message,compose,history);
 const btn=(label,fn)=>{const b=e('button',label);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn()}catch(err){message.textContent=err.message}finally{b.disabled=false}};return b};
 const selected=new Set(),sourceBox=e('div'),sources=new Set(),reports=new Set(),more=e('div');let cursor=null,dirty=false,saving=false,operationId=crypto.randomUUID();
 function field(label,type,max){
  const l=e('label',label),n=e(type);n.maxLength=max;n.required=true;n.addEventListener('input',()=>{dirty=true});l.append(n);compose.append(l);return n;
 }
 function print(r){
  if(!confirm('Este relatório contém informações sigilosas. Imprima ou salve em local autorizado.'))return;
  const doc=e('section',undefined,'print-home');doc.append(e('h1',r.title),e('p','Paciente: '+r.patientName),e('p','Nascimento: '+date(r.birthDate)),e('p','Emissão: '+date(r.createdAt)));
  for(const [title,value] of [['Finalidade',r.purpose],['Síntese clínica',r.summary],['Conclusão profissional',r.conclusion],['Recomendações',r.recommendations]])if(value)doc.append(e('h3',title),e('p',value));
  if(r.sourceReferences?.length){doc.append(e('h3','Registros clínicos de referência'));for(const x of r.sourceReferences)doc.append(e('p',(types[x.kind]||x.kind)+' • '+date(x.date)+' • '+x.id));}
  doc.append(e('p','Profissional: '+r.authorName+' — '+r.authorRegistration),e('p','Registro: '+r.id),e('p','_________________________________'),e('p','Assinatura do profissional responsável'));
  document.body.append(doc);try{window.print()}finally{doc.remove()}
 }
 async function load(after){
  const d=await api('report_list',after?{after}:{});cursor=d.next;more.replaceChildren();
  for(const r of d.reports){if(reports.has(r.id))continue;reports.add(r.id);const box=e('article',undefined,'draft');box.append(e('h4',r.title),e('p',date(r.createdAt)+' • '+r.authorName),e('p',r.summary),btn('Imprimir / salvar PDF',()=>print(r)));historyRows.append(box)}
  for(const r of d.sources){if(sources.has(r.id))continue;sources.add(r.id);const l=e('label'),x=e('input');x.type='checkbox';x.onchange=()=>{dirty=true;if(x.checked)selected.add(r.id);else selected.delete(r.id)};l.append(x,document.createTextNode(' '+(types[r.kind]||r.kind)+' • '+date(r.date||r.createdAt)));sourceBox.append(l)}
  if(cursor)more.append(btn('Carregar registros anteriores',()=>load(cursor)));
 }
 const title=active?field('Título do relatório','input',160):null,purpose=active?field('Finalidade','textarea',1000):null,summary=active?field('Síntese clínica conferida','textarea',12000):null,conclusion=active?field('Conclusão profissional','textarea',6000):null,recommendations=active?field('Recomendações (opcional)','textarea',6000):null;
 if(active){
  recommendations.required=false;compose.prepend(e('h3','Emitir relatório clínico'),e('p','Selecione registros finalizados e redija o relatório. O documento será preservado no histórico, com autoria e referências.'));
  compose.append(e('h4','Registros de referência'),sourceBox,more);
  const save=btn('Finalizar relatório no prontuário',async()=>{
   for(const field of [title,purpose,summary,conclusion])if(!field.reportValidity())return;
   if(!selected.size||selected.size>30)throw Error('Selecione de 1 a 30 registros finalizados.');
   if(!confirm('Confirma que conferiu as fontes, o conteúdo e assume a responsabilidade profissional? O relatório será finalizado sem sobrescrever os anteriores.'))return;
   saving=true;try{await api('report_save',{title:title.value,purpose:purpose.value,summary:summary.value,conclusion:conclusion.value,recommendations:recommendations.value,sourceIds:[...selected],confirmed:true,operationId});
   for(const node of [title,purpose,summary,conclusion,recommendations])node.value='';for(const node of sourceBox.querySelectorAll('input'))node.checked=false;selected.clear();dirty=false;operationId=crypto.randomUUID();message.textContent='Relatório registrado.';await load();}finally{saving=false}
  });compose.append(save);
  registerAutosave?.({flush:async()=>{if(saving)throw Error('Aguarde a finalização do relatório.');if(dirty&&!confirm('Há um relatório não finalizado. Descartar as alterações?'))throw Error('Finalize o relatório ou confirme o descarte.');dirty=false},close:()=>{}});
 }else{compose.hidden=true;history.append(more);}
 await load();
}
