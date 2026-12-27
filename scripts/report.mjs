import fs from 'node:fs';
import { CITIES } from './osm/cities.mjs';
import { roofEstimator } from './osm/terrain.mjs';
import { projector } from './osm/geo.mjs';
for (const c of CITIES.filter((c)=>c.elevation==='global')) {
  const rd=(k)=>JSON.parse(fs.readFileSync(`.osm-cache/${c.id}-${k}.json`)).data;
  const est=roofEstimator(c,rd('elevation'),1); const {toLocal}=projector(c.center);
  const b={};
  for(const e of rd('district').elements){const t=e.tags||{};const l=parseFloat(t['building:levels']);if(!t.building||!l||!e.geometry||l>12)continue;
    const p=e.geometry.map(q=>toLocal(q.lon,q.lat));const x=p.reduce((s,q)=>s+q[0],0)/p.length,y=p.reduce((s,q)=>s+q[1],0)/p.length;if(Math.abs(x)>1000||Math.abs(y)>1000)continue;
    let a=0;for(let i=1;i<p.length;i++)a+=p[i-1][0]*p[i][1]-p[i][0]*p[i-1][1];if(Math.abs(a)/2<100)continue;(b[l]??=[]).push(est(x,y));}
  for(const l in b){const v=b[l].sort((x,y)=>x-y);console.log('@',c.id,'levels',l,'n',v.length,'true h',l*3.3+1,'est p25/50/75',[.25,.5,.75].map(q=>v[Math.floor(v.length*q)].toFixed(1)).join(' '));}
}
