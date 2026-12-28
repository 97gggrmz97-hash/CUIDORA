// Descriptive recording of clinician-coded observations. No normative tables,
// standardized prompts, or automatic classification are supplied by this module.
export const observationModes=['pragmatics','fluency'];
export const isObservation=mode=>observationModes.includes(mode);
export const pragmaticChannels=['verbal','vocal','gestural'];
export const fluencyKinds=['common','stuttering'];
const blankCounts=keys=>Object.fromEntries(keys.map(k=>[k,null]));
export function observationDraft(mode){
 const base={duration:null,context:'',transcription:'',interpretation:'',manualChecked:false};
 return mode==='pragmatics'?{...base,childActs:null,partnerActs:null,channels:blankCounts(pragmaticChannels),functions:[]}:{...base,words:null,syllables:null,disfluencies:[],commonTotal:null,stutteringTotal:null};
}
const bad=()=>{throw Error('Invalid ABFW observation')};
const count=(v,max=100000)=>v===null?null:Number.isInteger(v)&&v>=0&&v<=max?v:bad();
const string=(v,max)=>typeof v==='string'&&v.length<=max?v:bad();
const list=(a,allowed)=>{if(!Array.isArray(a)||a.length>40)bad();const seen=new Set();return a.map(x=>{if(!x||typeof x!=='object')bad();const label=string(x.label,120).trim(),n=count(x.count);const kind=allowed?x.kind:null;if(allowed&&!allowed.includes(kind))bad();const key=(kind||'')+':'+label.toLocaleLowerCase('pt-BR');if(label&&seen.has(key))bad();if(label)seen.add(key);return {...(allowed?{kind}:{}),label,count:n};});};
export function validateObservation(mode,rows,final=false){
 if(!isObservation(mode)||!Array.isArray(rows)||rows.length!==1)bad();
 const x=rows[0];if(x===null&&!final)return [null];if(!x||typeof x!=='object'||Array.isArray(x))bad();
 const out={duration:count(x.duration,86400),context:string(x.context,1000),transcription:string(x.transcription,30000),interpretation:string(x.interpretation,6000),manualChecked:x.manualChecked===true};
 if(final&&(!out.duration||!out.context.trim()||!out.interpretation.trim()||!out.manualChecked))bad();
 if(mode==='pragmatics'){
  out.childActs=count(x.childActs);out.partnerActs=count(x.partnerActs);
  if(!x.channels||typeof x.channels!=='object'||Array.isArray(x.channels))bad();
  out.channels=Object.fromEntries(pragmaticChannels.map(k=>[k,count(x.channels[k])]));
  out.functions=list(x.functions);
  if(final){
   if(out.childActs===null||out.partnerActs===null||Object.values(out.channels).some(n=>n===null||n>out.childActs)||out.functions.some(f=>!f.label||f.count===null)||out.functions.reduce((a,f)=>a+f.count,0)!==out.childActs)bad();
  }
 }else{
  out.words=count(x.words);out.syllables=count(x.syllables);out.commonTotal=count(x.commonTotal);out.stutteringTotal=count(x.stutteringTotal);
  out.disfluencies=list(x.disfluencies,fluencyKinds);
  if(final){
   if(!out.syllables||!out.words||out.words>out.syllables||out.commonTotal===null||out.stutteringTotal===null||out.disfluencies.some(f=>!f.label||f.count===null))bad();
   for(const k of fluencyKinds)if(out.disfluencies.filter(f=>f.kind===k).reduce((a,f)=>a+f.count,0)!==out[k+'Total'])bad();
  }
 }
 return [out];
}
const ratio=(n,d,m=100)=>Number.isFinite(n)&&Number.isFinite(d)&&d>0?Math.round(n/d*m*100)/100:null;
export function observationSummary(mode,rows){
 const x=rows[0]||observationDraft(mode);const duration=x.duration;
 if(mode==='pragmatics'){
  const total=Number.isFinite(x.childActs)&&Number.isFinite(x.partnerActs)?x.childActs+x.partnerActs:null;
  return {duration,childActs:x.childActs,partnerActs:x.partnerActs,actsPerMinute:ratio(x.childActs,duration,60),participation:ratio(x.childActs,total),channels:Object.fromEntries(pragmaticChannels.map(k=>[k,{count:x.channels[k],percent:ratio(x.channels[k],x.childActs)}])),functions:x.functions.filter(f=>f.label).map(f=>({...f,percent:ratio(f.count,x.childActs)}))};
 }
 const total=Number.isFinite(x.commonTotal)&&Number.isFinite(x.stutteringTotal)?x.commonTotal+x.stutteringTotal:null;
 return {duration,words:x.words,syllables:x.syllables,commonTotal:x.commonTotal,stutteringTotal:x.stutteringTotal,total,wordsPerMinute:ratio(x.words,duration,60),syllablesPerMinute:ratio(x.syllables,duration,60),discontinuity:ratio(total,x.syllables),stutteringFrequency:ratio(x.stutteringTotal,x.syllables),disfluencies:x.disfluencies.filter(f=>f.label)};
}
