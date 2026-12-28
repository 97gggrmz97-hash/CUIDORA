import {addDays} from '/modules/enrollment/agenda.mjs';
const day=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
const money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const labels={pending:'Pendente',paid:'Recebido / pago',cancelled:'Cancelado',review:'Conferir estorno'};
const methods={pix:'Pix',cash:'Dinheiro',card:'Cartão',transfer:'Transferência',other:'Outro',mercado_pago:'Mercado Pago'};
export async function realFinancePanel({root,api,owner=false,patients=[],patientId='',loadPatients}){
 const e=(tag,text,cls)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cls)x.className=cls;return x};
 const section=e('section',null,'work-card'),feedback=e('p',null,'work-status'),rows=e('div');feedback.setAttribute('role','status');let busy=false;
 const button=(t,fn)=>{const b=e('button',t,'secondary');b.type='button';b.onclick=async()=>{if(busy)return;busy=true;b.disabled=true;feedback.textContent='';try{await fn()}catch(err){feedback.textContent=err.message}finally{busy=false;b.disabled=false}};return b};
 const input=(type,v='')=>{const n=e('input');n.type=type;n.value=v;return n};
 const label=(t,n)=>{const l=e('label',t);l.append(n);return l};
 const select=opts=>{const n=e('select');for(const [v,t] of opts){const o=e('option',t);o.value=v;n.append(o)}return n};
 const from=input('date',day().slice(0,7)+'-01'),to=input('date',addDays(day(),90));
 const scope=()=>({from:from.value,to:to.value});const listAction=owner?'finance_list_real':'portal_finance_list';let last=[];
 section.append(e('h2',owner?'Financeiro':'Pagamentos e comprovantes'),feedback,label('De',from),label('Até',to),button('Atualizar',refresh));
 if(owner){
  const pix=e('details');pix.append(e('summary','Pix — conta bancária própria (opcional)'));const pixStatus=e('p'),keyType=select([['evp','Chave aleatória (recomendada)'],['email','E-mail'],['phone','Telefone com +55'],['cpf','CPF'],['cnpj','CNPJ']]),key=input('password'),pixName=input('text'),pixCity=input('text');key.autocomplete='off';key.maxLength=77;pixName.maxLength=25;pixCity.maxLength=15;
  const pixCheck=async()=>{const x=await api('finance_pix_status');pixStatus.textContent=x.active?'Chave cadastrada: '+x.masked+' • '+x.name+' • titularidade declarada; confira no banco.':'Pix não configurado.'};
  pix.append(e('p','Use uma chave Pix já registrada no banco escolhido. O código é gerado localmente e o dinheiro vai para a conta vinculada à chave. A CUIDORA não cria chaves bancárias nem confirma pagamentos sem conferência.'),pixStatus,label('Tipo de chave',keyType),label('Chave Pix',key),label('Nome do recebedor (até 25 caracteres)',pixName),label('Cidade (até 15 caracteres)',pixCity),button('Salvar chave Pix',async()=>{if(!confirm('Confirmo que esta chave pertence à minha conta e autorizo sua apresentação aos pacientes vinculados.'))return;try{await api('finance_pix_save',{keyType:keyType.value,key:key.value,name:pixName.value,city:pixCity.value,confirmed:true});await pixCheck();await refresh()}finally{key.value=''}}),button('Desativar Pix',async()=>{if(!confirm('Desativar novos códigos Pix? Códigos já compartilhados ainda podem ser pagos.'))return;await api('finance_pix_disable',{confirmed:true});await pixCheck();await refresh()}));section.append(pix);pixCheck().catch(err=>pixStatus.textContent=err.message);
  const config=e('details');config.append(e('summary','Recebimento online — conta individual Mercado Pago'));
  const status=e('p');config.append(status);const token=input('password'),webhook=input('password');token.autocomplete=webhook.autocomplete='off';
  config.append(label('Access Token de produção da sua conta Mercado Pago',token),label('Segredo de assinatura Webhook (opcional; mantenha em branco para conservar)',webhook),e('p','Configure notificações de Orders no Mercado Pago com o endereço '+location.origin+'/api/finance-reconcile. A conferência também é executada automaticamente.'),button('Conectar / atualizar conta',async()=>{if(!confirm('Vincular esta conta para receber pagamentos dos seus próprios atendimentos?'))return;try{await api('finance_provider_connect',{accessToken:token.value,webhookSecret:webhook.value,confirmed:true});status.textContent='Conta de recebimento conferida pela API Mercado Pago.'}finally{token.value=webhook.value=''}}));
  config.append(button('Validar conta de recebimento agora (sem cobrança)',async()=>{const x=await api('finance_provider_validate');status.textContent='Conta confirmada pelo Mercado Pago em '+new Date(x.verifiedAt).toLocaleString('pt-BR')+(x.webhookConfigured?' • Webhook configurado':' • Webhook ainda não configurado')}));section.append(config);api('finance_provider_status').then(x=>status.textContent=x.connected?'Conta conectada: '+x.merchantId+(x.webhookConfigured?' • Webhook configurado':' • Webhook ainda não configurado')+(x.verifiedAt?' • Última validação '+new Date(x.verifiedAt).toLocaleString('pt-BR'):' • Validação pendente'):'Nenhuma conta conectada.').catch(err=>status.textContent=err.message);
  const kind=select([['income','Receita'],['expense','Despesa']]),patient=select([['','Selecione']]),value=input('number'),date=input('date',day()),due=input('date',day()),category=input('text');
  value.min='0.01';value.max='1000000';value.step='0.01';category.maxLength=100;
  const populate=()=>{const prior=patient.value||patientId;patient.replaceChildren();for(const [v,t] of [['','Selecione'],...patients.map(p=>[p.id,p.displayName||p.name])]){const o=e('option',t);o.value=v;patient.append(o)}patient.value=prior};populate();
  let requestId=crypto.randomUUID(),prior='';
  const add=e('details');add.append(e('summary','Novo lançamento'),label('Tipo',kind),label('Paciente (receita)',patient),label('Categoria',category),label('Valor em reais',value),label('Data',date),label('Vencimento',due));
  if(loadPatients)add.append(button('Carregar mais pacientes',async()=>{patients=await loadPatients();populate()}));
  add.append(button('Registrar lançamento',async()=>{
   if(!value.reportValidity()||!value.value||!category.value.trim())throw Error('Informe valor e categoria.');
   const payload={kind:kind.value,patientId:patient.value,category:category.value,cents:Math.round(Number(value.value)*100),date:date.value,dueDate:due.value};
   if(JSON.stringify(payload)!==prior){prior=JSON.stringify(payload);requestId=crypto.randomUUID()}
   await api('finance_add_real',{...payload,operationId:requestId});category.value=value.value='';prior='';feedback.textContent='Lançamento registrado.';await refresh();
  }));section.append(add);
  const clinic=e('details');clinic.append(e('summary','Consolidado financeiro da clínica — somente totais autorizados'));
  const email=input('email'),reference=input('text'),days=input('number','30'),grants=e('div'),aggregate=e('p');
  clinic.append(e('p','Cada profissional autoriza explicitamente outro profissional da mesma clínica. Nenhum nome de paciente ou lançamento individual é compartilhado.'),label('E-mail do profissional destinatário',email),label('Referência da autorização',reference),label('Prazo (dias; máximo 90)',days),button('Autorizar consulta de totais',async()=>{if(!confirm('Autoriza o compartilhamento de totais financeiros?'))return;await api('finance_report_grant',{email:email.value,reference:reference.value,days:Number(days.value),confirmed:true});await showGrants()}),button('Atualizar autorizações',()=>showGrants()),grants,button('Consultar consolidado no período',async()=>{const d=await api('finance_clinic_report',scope());aggregate.textContent=d.ownerCount+' profissional(is) • Recebido: '+money(d.totals.receipts)+' • Pago: '+money(d.totals.expenses)+' • A receber: '+money(d.totals.receivable)+' • A pagar: '+money(d.totals.payable)+' • Em conferência: '+money(d.totals.review)}),aggregate);
  async function showGrants(){const d=await api('finance_report_grants');grants.replaceChildren();for(const g of d.grants.filter(x=>x.active)){const row=e('p',g.recipientUid+' até '+g.expiresAt.slice(0,10));row.append(button('Revogar',async()=>{await api('finance_report_revoke',{recipientUid:g.recipientUid});await showGrants()}));grants.append(row)}}
  section.append(clinic);
  section.append(button('Exportar relatório CSV',()=>{
   const esc=v=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';
   const csv=[['Data','Vencimento','Tipo','Paciente','Categoria','Valor em R$','Situação','Método'],...last.map(x=>[x.date,x.dueDate,x.kind,x.patientName,x.category,(x.cents/100).toFixed(2),labels[x.status],methods[x.method]])].map(r=>r.map(esc).join(';')).join('\n');
   download('relatorio-financeiro.csv',csv,'text/csv;charset=utf-8');
  }));
 }
 section.append(rows);root.append(section);
 function download(name,data,type){const url=URL.createObjectURL(new Blob([data],{type})),a=e('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 async function receipt(id){
  const {receipt:r}=await api(owner?'finance_receipt_real':'portal_finance_receipt',{id});const print=e('section',null,'print-home');
  print.append(e('h1','Comprovante de pagamento'),e('p','Identificador: '+r.number),e('p','Paciente: '+r.patientName),e('p','Profissional: '+r.professionalName),e('p','Valor recebido: '+money(r.cents)),e('p','Data: '+new Date(r.paidAt).toLocaleString('pt-BR')),e('p','Meio: '+(methods[r.method]||r.method)),e('p','Comprovante de registro financeiro. Não substitui documento fiscal ou recibo fiscal aplicável.'));
  document.body.append(print);try{window.print()}finally{print.remove()}
 }
 async function refresh(){
  const d=await api(listAction,scope());last=d.items.filter(x=>!patientId||x.patientId===patientId);
  rows.replaceChildren();
  const sum=(kind,status)=>last.filter(x=>x.kind===kind&&x.status===status).reduce((a,x)=>a+x.cents,0);
  rows.append(e('p',owner?'Recebido: '+money(sum('income','paid'))+' • Despesas pagas: '+money(sum('expense','paid'))+' • Saldo: '+money(sum('income','paid')-sum('expense','paid')):'A receber: '+money(sum('income','pending'))));
  if(owner)rows.append(e('p','A receber: '+money(sum('income','pending'))+' • Vencido: '+money(last.filter(x=>x.kind==='income'&&x.status==='pending'&&x.dueDate<day()).reduce((n,x)=>n+x.cents,0))+' • A pagar: '+money(sum('expense','pending'))));
  if(!last.length)rows.append(e('p','Nenhum lançamento no período.'));
  for(const x of last){
   const row=e('article',null,'draft');row.append(e('strong',money(x.cents)+' • '+labels[x.status]),e('p',[x.date,x.patientName,x.category,x.kind==='expense'?'Despesa':'Receita','Vencimento '+x.dueDate].filter(Boolean).join(' • ')));
   if(owner&&x.status==='pending'&&(!x.checkout||x.checkout.status==='closed')){
    const method=select(Object.entries(methods).filter(([v])=>v!=='mercado_pago')),ref=input('text');ref.maxLength=200;
    row.append(label('Forma de pagamento',method),label('Referência / comprovante conferido',ref),button('Registrar pagamento conferido',async()=>{if(!ref.value.trim()||!confirm('Confirma que o pagamento foi realmente efetuado?'))return;await api('finance_settle_real',{id:x.id,version:x.version,method:method.value,reference:ref.value,confirmed:true});await refresh()}));
    if(!x.appointmentId)row.append(button('Cancelar lançamento',async()=>{const reason=prompt('Motivo do cancelamento');if(!reason)return;await api('finance_cancel_real',{id:x.id,version:x.version,reference:reason,confirmed:true});await refresh()}));
   }
   if(d.payments?.pix&&x.kind==='income'&&x.status==='pending'&&(!x.checkout||x.checkout.status==='closed'))row.append(button(owner?'Gerar Pix do lançamento':'Pagar por Pix',async()=>{
    const v=await api(owner?'finance_pix_payload':'portal_finance_pix_payload',{id:x.id});const box=e('div'),qr=e('img');qr.src=v.qr;qr.alt='QR Code Pix para '+money(v.cents);qr.width=260;qr.height=260;qr.className='pix-qr';const code=e('textarea');code.readOnly=true;code.value=v.payload;code.rows=4;box.append(e('p','Confira o recebedor no aplicativo do banco: '+v.name+' • '+money(v.cents)),qr,label('Chave Pix cadastrada',input('text',v.key)),label('Pix copia e cola',code),button('Copiar código Pix',async()=>{await navigator.clipboard.writeText(v.payload);feedback.textContent='Código copiado.'}),e('p','A emissão do código não confirma o pagamento. O profissional fará a conferência do recebimento.'));row.append(box);
   }));
   if(!owner&&x.status==='pending'&&d.payments?.online)row.append(button('Pagar online',async()=>{
    if(!confirm('Abrir pagamento de '+money(x.cents)+' no Mercado Pago?'))return;
    const d=await api('portal_finance_checkout',{id:x.id});const a=e('a','Abrir checkout seguro');a.href=d.url;a.target='_blank';a.rel='noopener noreferrer';row.append(a);
   }),button('Consultar pagamento',async()=>{await api('portal_finance_verify',{id:x.id});await refresh()}));
   if(owner&&x.checkout?.orderId)row.append(button('Conferir no provedor',async()=>{await api('finance_checkout_verify',{id:x.id});await refresh()}));
   if(x.status==='paid'&&x.kind==='income'){
    row.append(button('Imprimir comprovante não fiscal',()=>receipt(x.id)));
    if(owner){
     const fiscal=e('details');fiscal.append(e('summary','Documento fiscal • '+({issued:'Emissão informada pelo profissional',cancelled:'Cancelamento registrado',not_recorded:'Sem registro'}[x.fiscalStatus]||'Sem registro')));
     const data=e('div');fiscal.append(button('Consultar / registrar documento oficial',async()=>{
      const d=await api('finance_fiscal_read',{id:x.id});data.replaceChildren(e('p','Pagamento: '+money(d.payment.cents)+' • '+d.payment.patientName+(d.payment.patientCpf?' • CPF do beneficiário: '+d.payment.patientCpf:'')),e('p','Fonoaudiólogo pessoa física: emita o Receita Saúde a cada pagamento, mesmo sem solicitação do paciente. Pessoa jurídica: siga a emissão de NFS-e aplicável. Confirme o CPF de quem pagou. O registro abaixo não emite documento fiscal.'));
      const a=e('a','Receita Federal — Receita Saúde');a.href='https://www.gov.br/receitafederal/pt-br';a.target='_blank';a.rel='noopener noreferrer';data.append(a);
      const type=select([['receita_saude','Receita Saúde'],['nfse','NFS-e']]),ref=input('text',d.fiscal?.reference||''),date=input('date',d.fiscal?.issuedDate||day());
      if(d.fiscal)type.value=d.fiscal.documentType;
      data.append(label('Documento oficial emitido',type),label('Número / identificador oficial',ref),label('Data da emissão',date));
      const issued=d.fiscal?.status==='issued';for(const n of [type,ref,date])n.disabled=issued;
      data.append(button(issued?'Registrar cancelamento efetuado no canal oficial':'Registrar emissão já efetuada',async()=>{if(!confirm('Confirmo que a operação já foi realizada no sistema fiscal oficial.'))return;await api('finance_fiscal_record',{id:x.id,version:x.version,documentType:type.value,reference:ref.value,issuedDate:date.value,status:issued?'cancelled':'issued',confirmed:true});await refresh()}));
     }),data);row.append(fiscal);
    }
   }
   rows.append(row);
  }
 }
 try{await refresh()}catch(err){feedback.textContent=err.message}
}

