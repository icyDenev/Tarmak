import fs from 'node:fs';
const D='.osm-cache/';
const only=process.argv[2];
for (const c of ['varna','sofia','nyc','miami','miami-beach']){
 const e=JSON.parse(fs.readFileSync(D+c+'-elevation.json')).data;
 for(const k in e){const g=e[k];const v=g.data.filter(x=>x!=null).sort((a,b)=>a-b);console.log('@',c,k,g.w,g.h,'null',g.data.length-v.length,'min',v[0],'p50',v[v.length>>1],'max',v.at(-1));
  const sy=Math.max(1,Math.floor(g.h/(c=='varna'?64:24)));const nx=c=='varna'?48:26;for(let y=Math.floor(sy/2);y<g.h;y+=sy)console.log('@'+Array.from({length:nx},(_,i)=>{const z=g.data[y*g.w+Math.floor((i+.5)*g.w/nx)];return z==null?'   .':String(Math.round(z)).padStart(4)}).join(''))}
 const d=JSON.parse(fs.readFileSync(D+c+'-detail.json')).data.elements;const n={};
 for(const x of d){const t=x.tags||{};const k=t.natural||t.barrier||(t.highway&&'hw:'+t.highway)||t.leisure||(t.shop&&'shop')||t.amenity||t.tourism||t.historic;n[k]=(n[k]||0)+1}
 console.log('@',c,JSON.stringify(n));
 const q=JSON.parse(fs.readFileSync(D+c+'-district.json')).data.elements.filter(x=>x.tags?.building);
 console.log('@ buildings',q.length,'height',q.filter(x=>x.tags.height).length,'levels only',q.filter(x=>!x.tags.height&&x.tags['building:levels']).length);
 const nm={};for(const x of d){const t=x.tags||{};if((t.shop||t.amenity||t.tourism)&&t.name)(nm[t.name]??=[0,t.shop||t.amenity||t.tourism,t.brand?'B':''])[0]++}
 const L=Object.entries(nm).sort((a,b)=>b[1][0]-a[1][0]);
 console.log('@ names',L.length);
 const pick=L.filter(([k,v])=>v[0]>1||v[2]);for(let i=0;i<pick.length;i+=12)console.log('@~'+pick.slice(i,i+12).map(([k,v])=>`${k}*${v[0]}(${v[1]})`).join(' | '));
 for(const x of d){const t=x.tags||{};const p=x.geometry?.[0]||(x.bounds&&{lat:x.bounds.minlat,lon:x.bounds.minlon})||x.members?.[0]?.geometry?.[0]||x;
  if(/swimming|sports_centre/.test(t.leisure||'')&&t.name)console.log('@',t.leisure,t.name,p.lat,p.lon);
  if(/иела|ciela/i.test(t.name||''))console.log('@',t.name,t.shop,p.lat,p.lon);
  if(c=='nyc'&&p.lat>40.7525&&p.lat<40.7548&&p.lon>-73.9855&&p.lon<-73.9815&&(t.name||t.leisure||t.amenity))console.log('@BP',x.type,JSON.stringify(t).slice(0,160),p.lat,p.lon);
  if(c=='varna'&&p.lat>43.2015&&p.lat<43.2040&&p.lon>27.918&&p.lon<27.923&&t.name)console.log('@FK',x.type,JSON.stringify(t).slice(0,200),p.lat,p.lon)}
}
