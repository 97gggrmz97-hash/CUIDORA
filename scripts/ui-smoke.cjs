const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve('public');
const patient={id:'synthetic',name:'Paciente fictício para teste',birthDate:'1990-01-01',status:'active',version:0,modalities:['therapy','assessment','exam','consult'],exams:['audiometry','bera'],areas:['language']};
const mock={list:{patients:[patient],shared:[],next:null},registration_get:{version:0,draft:null},detail:{patient,records:[],guardians:[],shares:[],readOnly:false,next:null},draft_get:{version:0,draft:null},intake_list:{items:[]},agenda_list:{appointments:[]},real_portal_slots:{slots:[]},real_portal_bookings:{bookings:[]},reception_grants:{grants:[]},finance_provider_status:{connected:false},finance_list_real:{items:[]},audit_page:{events:[],next:null},abfw_load:{licensed:false},protocol_list:{templates:[]},ai_real_list:{enabled:false,authorized:false,plans:[],sources:[]},documents_list:{documents:[],links:[]},consent_list:{terms:[]},therapy_readiness:{ready:false},portal_status:{enabled:false},recovery_key:{scope:'fictitious',key:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='},real_portal_list:{slots:[],bookings:[]}};
const html='<!doctype html><html lang="pt-BR"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/cadastro.css"><link rel="stylesheet" href="/registry.css"><link rel="stylesheet" href="/account.css"><body data-mode="professional" class="workspace-active"><button id="logout" hidden> Sair</button><div id="root"></div><script type="module">import {renderDemo} from "/demo-panel.mjs";await renderDemo(document.querySelector("#root"),"synthetic-test",{clinicalEnabled:true});window.ready=true;</script>';
(async()=>{
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost');if(u.pathname==='/__test'){res.setHeader('Content-Type','text/html');return res.end(html)}
const p=path.resolve(root,'.'+u.pathname);if(!p.startsWith(root+'/')||!fs.existsSync(p)||!fs.statSync(p).isFile()){res.statusCode=404;return res.end('Not found')}
res.setHeader('Content-Type',p.endsWith('.mjs')?'text/javascript':p.endsWith('.css')?'text/css':'text/html');fs.createReadStream(p).pipe(res)});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;let browser;try{browser=await chromium.launch({headless:true,args:['--no-sandbox']})}catch(e){server.close();throw e}
try{for(const [width,height] of [[320,736],[390,844],[768,1024],[1366,900]]){
const page=await browser.newPage({viewport:{width,height}}),errors=[],unknown=new Set();page.on('pageerror',e=>errors.push(e.message));
await page.route('**/api/**',async r=>{let action;try{action=r.request().postDataJSON().action}catch{};if(!mock[action])unknown.add(action);await r.fulfill({json:mock[action]||{}})});
const check=async name=>{await page.waitForTimeout(60);const metrics=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,body:document.body.scrollWidth}));assert(metrics.width<=width+1&&metrics.body<=width+1,name+' '+JSON.stringify(metrics));console.log(width,name,'OK');};
for(const file of ['index.html','cadastro.html','painel-profissional.html','portal-paciente.html','gestao-profissionais.html']){await page.goto(url+'/'+file);await check(file)}
await page.goto(url+'/__test');await page.waitForFunction(()=>window.ready);await check('Área de trabalho');
async function nav(title){if(width<=900)await page.getByRole('button',{name:'☰ Menu',exact:true}).click();await page.locator('nav').getByRole('button',{name:title,exact:true}).click();await page.waitForTimeout(150);assert.equal(await page.locator('.work-module-heading h2').textContent(),title==='Início'?'Área de trabalho':title);await check(title)}
for(const name of ['Agenda','Recepção','Financeiro','Portal do paciente','Auditoria','Pacientes'])await nav(name);
await page.getByRole('button',{name:/Paciente fictício para teste/}).click();await page.waitForTimeout(150);await check('Dados');
for(const name of ['Responsáveis','Anamnese','Avaliações','Exames e testes','ABFW','Protocolos personalizados','Plano terapêutico','Evoluções','Histórico','Documentos e termos','Compartilhamento','Portal do paciente']){
await page.locator('.work-tabs').getByRole('button',{name,exact:true}).click();await page.waitForTimeout(120);await page.locator('.work-tabs').getByRole('button',{name,exact:true}).getAttribute('aria-pressed').then(v=>assert.equal(v,'true'));await check(name)}
assert.equal(errors.length,0,errors.join(';'));assert.equal(unknown.size,0,'Missing mock: '+Array.from(unknown).join(','));await page.close();
}}finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
