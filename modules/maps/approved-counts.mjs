import {cities} from './municipalities.mjs';
const normalize=s=>String(s??'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const canonical=new Map(cities.map(city=>[normalize(city),city]));
// No individual data or small cells leave the server. Each professional counted once per municipality.
export function approvedCounts(profiles,{minimum=5}={}){
 if(!Number.isInteger(minimum)||minimum<5)throw Error('Invalid threshold');
 const groups=new Map(), seen=new Set();
 for(const p of profiles){
  if(!p||p.environment!=='production'||p.status!=='approved'||typeof p.uid!=='string'||seen.has(p.uid)||typeof p.profession!=='string'||!p.profession.trim())continue;
  seen.add(p.uid);
  const specialty=p.profession.trim();
  const locations=new Set((Array.isArray(p.locations)?p.locations:[]).filter(x=>x?.state==='ES').map(x=>canonical.get(normalize(x.city))).filter(Boolean));
  for(const city of locations)for(const sp of ['Todas',specialty]){
   const key=JSON.stringify([city,sp]);const previous=groups.get(key);
   groups.set(key,{uf:'ES',city,specialty:sp,count:(previous?.count??0)+1});
  }
 }
 const rows=[...groups.values()].filter(x=>x.count>=minimum);return {rows,specialties:[...new Set(rows.map(x=>x.specialty).filter(x=>x!=='Todas'))].sort((a,b)=>a.localeCompare(b,'pt-BR'))};
}
