// Publish only files reachable from the browser entry pages; server code and fixtures stay private.
import {readFile,mkdir,copyFile,rm} from 'node:fs/promises';
import {resolve,dirname,relative,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),out=resolve(root,'public');
const entries=['index.html','cadastro.html','gestao-profissionais.html','painel-profissional.html','portal-paciente.html','mapa-es.html','painel-homologacao.html','portal-homologacao.html'];
const permittedModules=new Set(['abfw','account-ui','agenda','anamnesis-fields','assessment-guidance','auth-messages','clinical-templates','consent','details','factor','home-plan','modalities','record-questions','specialty-data','session-table']);
const seen=new Set();
async function include(path){
 const rel=relative(root,path).replaceAll('\\','/');
 if(seen.has(rel))return;
 if(rel.startsWith('../')||rel.includes('/.')||!['.html','.css','.mjs'].includes(extname(rel))||
    (rel.includes('/')&&!(/^modules\/enrollment\/[\w-]+\.mjs$/.test(rel)&&permittedModules.has(rel.split('/').at(-1).slice(0,-4)))&&!/^modules\/maps\/(live|indicators|regional)\.mjs$/.test(rel)))throw Error('Unapproved static dependency: '+rel);
 seen.add(rel);
 const content=await readFile(path,'utf8');
 const links=extname(rel)==='.html'?[...content.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map(x=>x[1]):extname(rel)==='.mjs'?[...content.matchAll(/\b(?:from\s*|import\s*(?:\(\s*)?)['"]([^'"]+)['"]/g)].map(x=>x[1]):[];
 for(const link of links){
  if(!link.startsWith('/')&&!link.startsWith('.'))throw Error('Unexpected dependency: '+rel);
  const src=link.split('?')[0];
  await include(resolve(src.startsWith('/')?root:dirname(path),src.replace(/^\//,'')));
 }
 await mkdir(dirname(resolve(out,rel)),{recursive:true});await copyFile(path,resolve(out,rel));
}
await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});
for(const file of entries)await include(resolve(root,file));
console.log('CUIDORA_CHECK STATIC_ALLOWLIST_OK '+seen.size);

