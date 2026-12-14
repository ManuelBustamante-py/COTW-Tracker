window.GNR=window.GNR||{};
import { readSaveFile } from './adf.js';

const SP={
 scimitar_horned_oryx:{n:'Órix de cimitarra',c:6,dia:153.49,go:1,cal:'7mm Magnum / .270'},
 plains_bison:{n:'Bisonte de las llanuras',c:9,dia:183.5,cal:'.338 / .470'},
 blackbuck:{n:'Antílope negro',c:3,dia:132.26,cal:'.243'},
 prong_horn:{n:'Berrendo',c:3,dia:108,cal:'.243'},
 axis_deer:{n:'Venado axis',c:3,dia:217.29,cal:'.243'},
 fallow_deer:{n:'Gamo',c:4,dia:249.99,go:1,cal:'.243 / .270'},
 barasingha:{n:'Barasingha',c:6,dia:226.05,cal:'7mm Magnum / .270'},
 pere_davids_deer:{n:'Venado del Padre David',c:6,dia:425.21,cal:'7mm Magnum / .270'},
 rio_grande_turkey:{n:'Pavo de Río Grande',c:1,dia:4.62,cal:'Escopeta / .22'},
 desert_bighorn_sheep:{n:'Borrego cimarrón',c:5,dia:196.93,cal:'.270 / 7mm Magnum'},
 nilgai:{n:'Nilgó',c:6,dia:94.89,cal:'7mm Magnum / .270'},
 rockymountain_elk:{n:'Uapití de las Rocosas',c:7,dia:481.41,cal:'7mm Magnum / .338'},
 whitetail_deer:{n:'Venado de cola blanca',c:4,dia:255.09,go:1,cal:'.243 / .270'},
 wild_hog:{n:'Jabalí salvaje',c:5,dia:144.25,cal:'.270 / 7mm Magnum'},
 sambar:{n:'Venado sambar',c:7,dia:166.43,cal:'7mm Magnum / .338'},
 ankole_watusi:{n:'Ankole-watusi',c:8,dia:467.8,cal:'.338 / .300 Canning'}
};
const TN={F:'Come',D:'Bebe',R:'Descansa'};
const $=id=>document.getElementById(id);
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const f1=n=>n.toLocaleString('es-CL',{maximumFractionDigits:1,minimumFractionDigits:1});
const hh=h=>{let m=Math.floor(h*60+1e-6)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')};
let pickCb=null,popBuf=null;
let Z=null,save=null,player=null,gameHour=null,sel=null,playing=null;
const K='gnr-app-v2',KM='gnr-map-v1';
let ui={sp:'scimitar_horned_oryx',h:21.5,lHerds:1,lAll:0,lSpawn:0,lMe:1,lMarks:1,lGrid:0,lNext:1,sort:'best',base:'relief'};
try{Object.assign(ui,JSON.parse(localStorage.getItem(K)||'{}'))}catch(e){}
let marks={m:[]};try{marks=Object.assign(marks,JSON.parse(localStorage.getItem(KM)||'{}'))}catch(e){}
const saveUi=()=>{try{localStorage.setItem(K,JSON.stringify(ui))}catch(e){}};
const saveMarks=()=>{try{localStorage.setItem(KM,JSON.stringify(marks))}catch(e){}};

$('sp').innerHTML=Object.entries(SP).sort((a,b)=>a[1].n.localeCompare(b[1].n)).map(([k,v])=>`<option value="${k}">${v.n}${v.go?' (Gran Uno)':''}</option>`).join('');

// ---- map view ----
const vp=$('vp'),world=$('world'),ov=$('ov');
const V={k:1,x:0,y:0};
const apply=()=>{world.style.transform=`translate(${V.x}px,${V.y}px) scale(${V.k})`;draw()};
function fit(){const w=vp.clientWidth,h=vp.clientHeight;V.k=Math.min(w/1058,h/939);V.x=(w-1058*V.k)/2;V.y=(h-939*V.k)/2;apply()}
function zoomAt(f,cx,cy){const k=Math.max(0.3,Math.min(12,V.k*f));f=k/V.k;V.x=cx-(cx-V.x)*f;V.y=cy-(cy-V.y)*f;V.k=k;apply()}
vp.addEventListener('wheel',e=>{e.preventDefault();const r=vp.getBoundingClientRect();zoomAt(Math.exp(-e.deltaY*0.0015),e.clientX-r.left,e.clientY-r.top)},{passive:false});
const ptrs=new Map();let pinch=null,moved=0,addMode=false;
vp.addEventListener('pointerdown',e=>{if(e.button===2||e.target.closest('.zb,.ctx'))return;closeCtx();vp.setPointerCapture(e.pointerId);ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});moved=0;vp.classList.add('grab');if(ptrs.size===2){const[a,b]=[...ptrs.values()];pinch={d:Math.hypot(a.x-b.x,a.y-b.y)}}});
vp.addEventListener('pointermove',e=>{const p=ptrs.get(e.pointerId);if(!p)return;const dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY;
  if(ptrs.size===2&&pinch){const[a,b]=[...ptrs.values()];const d=Math.hypot(a.x-b.x,a.y-b.y);const r=vp.getBoundingClientRect();zoomAt(d/pinch.d,(a.x+b.x)/2-r.left,(a.y+b.y)/2-r.top);pinch.d=d;moved+=10;return}
  moved+=Math.abs(dx)+Math.abs(dy);V.x+=dx;V.y+=dy;world.style.transform=`translate(${V.x}px,${V.y}px) scale(${V.k})`});
vp.addEventListener('pointermove',e=>{if(!Z)return;const r=vp.getBoundingClientRect();const[x,z]=toWorld((e.clientX-r.left-V.x)/V.k,(e.clientY-r.top-V.y)/V.k);let t=fmtXZ(x,z);if(measMode&&meas&&meas.length===1){const d=Math.hypot(x-meas[0][0],z-meas[0][1]);t+=` · ${Math.round(d)} m`}$('coord').textContent=t});
vp.addEventListener('pointerup',e=>{if(e.button===2||e.target.closest('.ctx'))return;ptrs.delete(e.pointerId);if(ptrs.size<2)pinch=null;vp.classList.remove('grab');
  if(moved<6&&!e.target.closest('.zb')){const r=vp.getBoundingClientRect();const ix=(e.clientX-r.left-V.x)/V.k,iy=(e.clientY-r.top-V.y)/V.k;
    const hit=vp.ownerDocument.elementFromPoint(e.clientX,e.clientY)||vp;const herdEl=hit.closest('[data-h]'),mkEl=hit.closest('[data-mk]');
    if(pickCb){const cb=pickCb;pickCb=null;vp.classList.remove('add');cb(toWorld(ix,iy))}
    else if(measMode){const w=toWorld(ix,iy);if(!meas||meas.length===2)meas=[w];else{meas.push(w);const d=Math.hypot(meas[1][0]-meas[0][0],meas[1][1]-meas[0][1]);$('coordMsg').textContent=`Distancia: ${Math.round(d)} m (${(d/1000).toFixed(2)} km)`}draw()}
    else if(addMode){const mk={id:Date.now().toString(36),k:$('markKind').value,x:+(ix/1058*100).toFixed(2),y:+(iy/939*100).toFixed(2),note:''};marks.m.push(mk);saveMarks();draw();document.dispatchEvent(new CustomEvent('gnr-mark',{detail:mk}))}
    else if(herdEl){sel=+herdEl.dataset.h;renderHerds();draw()}
    else if(mkEl){const id=mkEl.dataset.mk;const m=marks.m.find(m=>m.id===id);if(m&&window.confirmDel!==id){window.confirmDel=id;msg('Toca de nuevo el punto para borrarlo')}else{marks.m=marks.m.filter(m=>m.id!==id);saveMarks();draw()}}
    else if(sel!==null){sel=null;renderHerds();draw()}}
  moved=0});
// clic derecho (o pulsación larga): menú para copiar las coordenadas de ese punto
let ctxEl=null;
function closeCtx(){if(ctxEl){ctxEl.remove();ctxEl=null}}
vp.addEventListener('contextmenu',e=>{if(!Z||e.target.closest('.zb'))return;e.preventDefault();closeCtx();
  const r=vp.getBoundingClientRect();const[x,z]=toWorld((e.clientX-r.left-V.x)/V.k,(e.clientY-r.top-V.y)/V.k);const X=Math.round(x),Zc=Math.round(z),txt=`X ${X}, Z ${Zc}`;
  const d=player?Math.round(Math.hypot(x-player.x,z-player.z)):null;
  const el=vp.ownerDocument.createElement('div');el.className='ctx';el.setAttribute('role','menu');
  el.innerHTML=`<div class="ctxT">${txt}${d!==null?`<small> · a ${d} m de ti</small>`:''}</div><button type="button" role="menuitem">📋 Copiar coordenadas</button>`;
  vp.appendChild(el);ctxEl=el;
  const w=el.offsetWidth,h=el.offsetHeight;el.style.left=Math.max(4,Math.min(e.clientX-r.left,vp.clientWidth-w-4))+'px';el.style.top=Math.max(4,Math.min(e.clientY-r.top,vp.clientHeight-h-4))+'px';
  const b=el.querySelector('button');b.focus();
  b.onclick=async()=>{try{await vp.ownerDocument.defaultView.navigator.clipboard.writeText(txt);b.textContent='✓ Copiado'}catch(err){$('gx').value=X;$('gz').value=Zc;b.textContent='Puesto en «Ir a coordenadas»'}setTimeout(closeCtx,900)};
  el.onkeydown=ev=>{if(ev.key==='Escape')closeCtx()}});
vp.addEventListener('wheel',closeCtx,{passive:true});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeCtx()});
$('zin').onclick=()=>zoomAt(1.5,vp.clientWidth/2,vp.clientHeight/2);
$('zout').onclick=()=>zoomAt(1/1.5,vp.clientWidth/2,vp.clientHeight/2);
$('zfit').onclick=fit;
new ResizeObserver(()=>{if(!V.init){V.init=1;fit()}}).observe(vp);

const toImg=(x,z)=>[Z.cal.ox+(x-Z.cal.x0)*Z.cal.sx,Z.cal.oz+(z-Z.cal.z0)*Z.cal.sz];
const toWorld=(u,v)=>[Z.cal.x0+(u-Z.cal.ox)/Z.cal.sx,Z.cal.z0+(v-Z.cal.oz)/Z.cal.sz];
const fmtXZ=(x,z)=>`X ${Math.round(x)}, Z ${Math.round(z)}`;
let gotoPin=null,meas=null,measMode=false;
let idx={};
function zoneIndex(sp){if(idx[sp])return idx[sp];const m=new Map();for(const t of'FDR')for(const a of Z.sp[sp][t])m.set(a[0],{t,x:a[1],z:a[2],a});return idx[sp]=m}
// forma real de una zona: casillas de 32 m (zones.json → grid y a[4..6]); se guarda en caché por zona
const shapes=new WeakMap();
function zoneShape(z){const a=z.a,g=Z.grid;if(!g||!a||a.length<7)return null;let o=shapes.get(a);if(o)return o;
  const T=[],has=new Set();for(let i=0;i<a[6].length;i+=2){const c=a[4]+parseInt(a[6][i],36),f=a[5]+parseInt(a[6][i+1],36);T.push([c,f]);has.add(c*4096+f)}
  const P=(c,f)=>toImg(g.x0+c*g.s,g.z0+f*g.s).map(v=>v.toFixed(1)).join(' ');let fill='',edge='';
  for(const[c,f]of T){fill+=`M${P(c,f)}L${P(c+1,f)}L${P(c+1,f+1)}L${P(c,f+1)}Z`;
    if(!has.has(c*4096+f-1))edge+=`M${P(c,f)}L${P(c+1,f)}`;if(!has.has(c*4096+f+1))edge+=`M${P(c,f+1)}L${P(c+1,f+1)}`;
    if(!has.has((c-1)*4096+f))edge+=`M${P(c,f)}L${P(c,f+1)}`;if(!has.has((c+1)*4096+f))edge+=`M${P(c+1,f)}L${P(c+1,f+1)}`}
  o={fill,edge};shapes.set(a,o);return o}
// dibuja el área de una zona: relleno suave y borde (punteado si es la siguiente)
function areaSvg(z,r,op,dash){const sh=zoneShape(z);if(!sh)return'';const c=`var(--${z.t})`;
  return`<path d="${sh.fill}" fill="${c}" fill-opacity="${op}" shape-rendering="crispEdges"/><path d="${sh.edge}" fill="none" stroke="${c}" stroke-width="${r(dash?1.6:2)}" stroke-linecap="square"${dash?` stroke-dasharray="${r(4)} ${r(3)}"`:''}/>`}
const nextSlot=(sp,si)=>{const n=Z.sp[sp].slots.length;return si<0?-1:(si+1)%n};
const realMin=gh=>{const m=Math.max(0,Math.round(gh*15));return m<60?`${m} min`:`${Math.floor(m/60)} h ${m%60} min`};
const slotAt=(sp,h)=>Z.sp[sp].slots.findIndex(s=>h>=s[1]&&h<s[2]);
const centerOn=(ix,iy,k)=>{V.k=Math.max(V.k,k||2.5);V.x=vp.clientWidth/2-ix*V.k;V.y=vp.clientHeight/2-iy*V.k;apply()};

// ---- save ----
function herdsOf(sp){
  if(!save)return[];const pop=save.byHash[sp];if(!pop)return[];
  return pop.Groups.map((g,i)=>{const males=g.Animals.filter(a=>a.Gender===1);const best=males.reduce((b,a)=>a.Score>(b?b.Score:-1)?a:b,null);
    return{i,g,n:g.Animals.length,m:males.length,best,dia:males.filter(a=>a.Score>=SP[sp].dia).length}});
}
async function loadFiles(files,opt={}){
  const out=[];let ok=0;
  for(const f of files){
    try{const buf=await f.arrayBuffer();
      if(/animal_population/i.test(f.name)){popBuf={buf,name:f.name,when:f.lastModified};
        if(!/_22$/.test(f.name))out.push(`${f.name} es de otra reserva: Goodnight Ranch es animal_population_22.`);
        const d=await readSaveFile(buf,['HuntingPressureMap','RepopulateData']);
        const byHash={};for(const p of d.Populations){const id=Z.hash[String(p.NameHashId)];if(id)byHash[id]=p}
        if(!Object.keys(byHash).length){out.push(`${f.name} no tiene especies de Goodnight Ranch.`);continue}
        save={byHash,name:f.name,when:f.lastModified};ok++;if(!opt.noStore)storeFile('pop',buf,f.name,f.lastModified);
      }else if(/playerinformation/i.test(f.name)){
        const d=await readSaveFile(buf);const c=(d.LastPlayerPositions_Memory&&d.LastPlayerPositions_Memory.ChainMemory||[]).find(c=>c.Key===22);
        player=c?{x:c.Value.X,z:c.Value.Z,when:f.lastModified}:null;gameHour=typeof d.TimeOfDay==='number'?d.TimeOfDay:null;ok++;if(!opt.noStore)storeFile('player',buf,f.name,f.lastModified);
        if(!c)out.push('Tu partida no tiene una posición guardada en Goodnight Ranch.');
      }else out.push(`No reconozco ${f.name}.`);
    }catch(e){out.push(`No pude leer ${f.name}.`)}
  }
  if(!opt.keepSel)sel=null;refresh();if(ok&&!out.length)out.push('Partida cargada.');if(!opt.silent||out.length>1||!ok)msgSave(out.join(' '));return ok;
}
function msgSave(t){$('saveMsg').textContent=t}
function msg(t){$('status').textContent=t;$('status').hidden=false;clearTimeout(msg.t);msg.t=setTimeout(()=>{$('status').hidden=true},3500)}
$('file').onchange=e=>{loadFiles([...e.target.files]);e.target.value=''};
const drop=$('drop');['dragenter','dragover'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.add('over')}));
['dragleave','drop'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.remove('over')}));
drop.addEventListener('drop',e=>loadFiles([...e.dataTransfer.files]));
// keep last save in this browser
const dbp=new Promise(res=>{try{const r=indexedDB.open('gnr-save',1);r.onupgradeneeded=()=>r.result.createObjectStore('f');r.onsuccess=()=>res(r.result);r.onerror=()=>res(null)}catch(e){res(null)}});
async function storeFile(k,buf,name,when){const d=await dbp;if(!d)return;try{d.transaction('f','readwrite').objectStore('f').put({buf,name,when},k)}catch(e){}}
async function restore(){const d=await dbp;if(!d)return;const get=k=>new Promise(r=>{try{const q=d.transaction('f').objectStore('f').get(k);q.onsuccess=()=>r(q.result);q.onerror=()=>r(null)}catch(e){r(null)}});
  const files=[];for(const k of['pop','player']){const v=await get(k);if(v)files.push(new File([v.buf],v.name,{lastModified:v.when}))}
  if(files.length){await loadFiles(files);const t=save?new Date(save.when).toLocaleString('es-CL',{dateStyle:'medium',timeStyle:'short'}):'';msgSave(`Usando la partida guardada en este navegador${t?' ('+t+')':''}. Cárgala de nuevo para actualizar.`)}}

// ---- draw ----
function draw(){
  if(!Z)return;const sp=ui.sp,h=ui.h,k=V.k,r=v=>(v/Math.sqrt(k)).toFixed(2);let s='';
  if(ui.base!=='game'&&Z.riv)s+=`<g stroke="#4c9be0" stroke-width="${r(2.2)}" stroke-linecap="round" opacity=".9">${Z.riv.map(q=>`<line x1="${q[0]}" y1="${q[1]}" x2="${q[2]}" y2="${q[3]}"/>`).join('')}</g>`;
  if(ui.lSpawn)for(const a of Z.sp[sp].S){const[x1,y1]=toImg(a[1]-a[3]/2,a[2]-a[4]/2),[x2,y2]=toImg(a[1]+a[3]/2,a[2]+a[4]/2);s+=`<rect x="${x1}" y="${y1}" width="${x2-x1}" height="${y2-y1}" fill="#ffffff14" stroke="#fff" stroke-dasharray="4 3" stroke-width="${r(1.2)}"/>`}
  const si=slotAt(sp,h),st=Z.sp[sp].slots[si];
  if(ui.lAll&&st){for(const a of Z.sp[sp][st[0]]){const[x,y]=toImg(a[1],a[2]);s+=`<circle cx="${x}" cy="${y}" r="${r(2.4)}" fill="var(--${st[0]})" opacity=".55"/>`}}
  const H=herdsOf(sp),zi=zoneIndex(sp);
  if(sel!==null&&H[sel])for(const id of new Set(H[sel].g.NeedZonePathGuids)){const z=zi.get(id);if(z)s+=areaSvg(z,r,.18,false)}
  if(sel!==null&&H[sel]){const g=H[sel].g,pts=g.NeedZonePathGuids.map(id=>zi.get(id)).filter(Boolean).map(z=>toImg(z.x,z.z));
    s+=`<polyline points="${pts.map(p=>p.join(',')).join(' ')}" fill="none" stroke="#fff" stroke-width="${r(2)}" stroke-dasharray="6 4" opacity=".9"/>`;
    g.NeedZonePathGuids.forEach((id,j)=>{const z=zi.get(id);if(!z)return;const[x,y]=toImg(z.x,z.z),sl=Z.sp[sp].slots[j];s+=`<circle cx="${x}" cy="${y}" r="${r(6)}" fill="var(--${z.t})" stroke="#fff" stroke-width="${r(1.5)}"/><text x="${x+8/Math.sqrt(k)}" y="${y-6/Math.sqrt(k)}" style="font-size:${r(11)}px">${hh(sl[1])}</text>`})}
  if(ui.lHerds&&st){const at=new Map(),ni=nextSlot(sp,si);
    H.forEach(o=>{const id=o.g.NeedZonePathGuids[si];const z=zi.get(id);if(!z)return;const key=id;(at.get(key)||at.set(key,{z,list:[]}).get(key)).list.push(o)});
    if(ui.lNext&&ni>=0){const nx=new Map();H.forEach(o=>{const id=o.g.NeedZonePathGuids[ni],cur=o.g.NeedZonePathGuids[si];if(id===cur)return;const z=zi.get(id),c=zi.get(cur);if(!z||!c)return;const e=nx.get(id)||{z,from:new Set()};e.from.add(cur);nx.set(id,e)});
      s+=`<defs><marker id="nxa" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#fff"/></marker></defs>`;
      for(const{z,from}of nx.values()){s+=areaSvg(z,r,.1,true);const[x2,y2]=toImg(z.x,z.z);for(const f of from){const c=zi.get(f),[x1,y1]=toImg(c.x,c.z);s+=`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#fff" stroke-opacity="${sel!==null?.3:.75}" stroke-width="${r(1.4)}" stroke-dasharray="${r(5)} ${r(4)}" marker-end="url(#nxa)"/>`}
        s+=`<circle cx="${x2}" cy="${y2}" r="${r(3.5)}" fill="none" stroke="var(--${z.t})" stroke-width="${r(1.6)}"/>`}}
    for(const{z}of at.values())s+=areaSvg(z,r,.38,false);
    for(const{z,list}of at.values()){const[x,y]=toImg(z.x,z.z);const best=list.reduce((b,o)=>(o.best&&(!b||o.best.Score>b.best.Score))?o:b,null);const dia=list.some(o=>o.dia);const isSel=list.some(o=>o.i===sel);
      const lab=best&&best.best?f1(best.best.Score):'';const target=(best||list[0]).i;
      s+=`<g data-h="${target}" style="cursor:pointer"><circle cx="${x}" cy="${y}" r="${r(isSel?10:7.5)}" fill="var(--${z.t})" stroke="${dia?'var(--gold)':'#fff'}" stroke-width="${r(dia?3:1.5)}"/>${list.length>1?`<text x="${x}" y="${y+3.5/Math.sqrt(k)}" text-anchor="middle" style="font-size:${r(10)}px">${list.length}</text>`:''}</g>`;
      if(k>1.6&&lab)s+=`<text x="${x+10/Math.sqrt(k)}" y="${y+4/Math.sqrt(k)}" style="font-size:${r(11)}px">${lab}${dia?' ◆':''}</text>`}}
  if(ui.lGrid){const st=1000;for(let x=Math.ceil(-11800/st)*st;x<=-3400;x+=st){const[a]=toImg(x,0);s+=`<line x1="${a}" y1="0" x2="${a}" y2="939" stroke="#fff" stroke-opacity=".25" stroke-width="${r(1)}"/><text x="${a+3}" y="${12/Math.sqrt(k)+4}" style="font-size:${r(10)}px">X ${x}</text>`}for(let z=Math.ceil(4900/st)*st;z<=13300;z+=st){const[,b]=toImg(0,z);s+=`<line x1="0" y1="${b}" x2="1058" y2="${b}" stroke="#fff" stroke-opacity=".25" stroke-width="${r(1)}"/><text x="4" y="${b-3}" style="font-size:${r(10)}px">Z ${z}</text>`}}
  if(gotoPin){const[x,y]=toImg(gotoPin[0],gotoPin[1]);const q=10/Math.sqrt(k);s+=`<circle cx="${x}" cy="${y}" r="${q}" fill="none" stroke="#ff3b3b" stroke-width="${r(3)}"/><line x1="${x-q*1.6}" y1="${y}" x2="${x+q*1.6}" y2="${y}" stroke="#ff3b3b" stroke-width="${r(2)}"/><line x1="${x}" y1="${y-q*1.6}" x2="${x}" y2="${y+q*1.6}" stroke="#ff3b3b" stroke-width="${r(2)}"/><text x="${x+q*1.8}" y="${y-q}" style="font-size:${r(12)}px">${fmtXZ(gotoPin[0],gotoPin[1])}</text>`}
  if(meas){const P=meas.map(w=>toImg(w[0],w[1]));P.forEach(p=>{s+=`<circle cx="${p[0]}" cy="${p[1]}" r="${r(5)}" fill="#fff" stroke="#000" stroke-width="${r(1.5)}"/>`});if(P.length===2){const d=Math.hypot(meas[1][0]-meas[0][0],meas[1][1]-meas[0][1]);s+=`<line x1="${P[0][0]}" y1="${P[0][1]}" x2="${P[1][0]}" y2="${P[1][1]}" stroke="#fff" stroke-width="${r(2.5)}" stroke-dasharray="6 4"/><text x="${(P[0][0]+P[1][0])/2+6}" y="${(P[0][1]+P[1][1])/2-6}" style="font-size:${r(13)}px">${Math.round(d)} m</text>`}}
  if(ui.lMarks)for(const m of marks.m){const x=m.x/100*1058,y=m.y/100*939;const lab=(m.k||'').slice(0,2).toUpperCase();s+=`<g data-mk="${esc(m.id)}" style="cursor:pointer"><rect x="${x-9/Math.sqrt(k)}" y="${y-9/Math.sqrt(k)}" width="${18/Math.sqrt(k)}" height="${18/Math.sqrt(k)}" rx="${r(4)}" fill="#1f3a8a" stroke="#fff" stroke-width="${r(1.5)}"/><text x="${x}" y="${y+4/Math.sqrt(k)}" text-anchor="middle" style="font-size:${r(9)}px">${esc(lab)}</text></g>`}
  if(ui.lMe&&player){const[x,y]=toImg(player.x,player.z);const q=11/Math.sqrt(k);s+=`<polygon points="${x},${y-q} ${x+q*.85},${y+q*.7} ${x-q*.85},${y+q*.7}" fill="var(--acc)" stroke="#fff" stroke-width="${r(2)}"/><text x="${x+q}" y="${y-q*.4}" style="font-size:${r(12)}px">Tú</text>`}
  if(window.GNR&&window.GNR.extraSvg){try{s+=window.GNR.extraSvg({toImg,k,r})}catch(e){}}
  ov.innerHTML=s;
}

// ---- panels ----
function renderClock(){if(sel!==null&&Z&&slotAt(ui.sp,ui.h)!==renderDetail.si)renderDetail();const sp=ui.sp,i=slotAt(sp,ui.h),sl=Z?Z.sp[sp].slots[i]:null;$('clock').textContent=hh(ui.h);$('hour').value=ui.h;
  const ns=sl?Z.sp[sp].slots[nextSlot(sp,i)]:null;const dl=$('detLeft');if(dl&&sl)dl.textContent=realMin(((sl[2]-ui.h)%24+24)%24);
  $('doing').innerHTML=sl?`<span class="pill" style="background:var(--${sl[0]})">${TN[sl[0]]}</span> <small>${hh(sl[1])}–${hh(sl[2])}</small>${ns?`<br><small class="mute">Luego ${TN[ns[0]].toLowerCase()} · cambia en ${realMin(((sl[2]-ui.h)%24+24)%24)} reales</small>`:''}`:''}
function renderDetail(){
  const box=$('detail');const H=herdsOf(ui.sp);const o=sel!==null?H[sel]:null;if(!o){box.hidden=true;return}
  const sp=ui.sp,zi=zoneIndex(sp),sl=Z.sp[sp].slots,si=slotAt(sp,ui.h);const cur=zi.get(o.g.NeedZonePathGuids[si]);
  const rows=o.g.NeedZonePathGuids.map((id,j)=>{const z=zi.get(id);if(!z)return'';const t=sl[j];return`<tr class="${j===si?'now':''}"><td>${hh(t[1])}–${hh(t[2])}</td><td><span class="pill" style="background:var(--${t[0]});font-size:12px">${TN[t[0]]}</span></td><td>${fmtXZ(z.x,z.z)}</td><td><button type="button" data-copy="${Math.round(z.x)} ${Math.round(z.z)}">Copiar</button></td></tr>`}).join('');
  const an=[...o.g.Animals].sort((a,b)=>b.Score-a.Score).map(a=>`<li>${a.Gender===1?'♂ macho':'♀ hembra'} · ${Math.round(a.Weight)} kg${a.Gender===1?` · ${f1(a.Score)}${a.Score>=SP[sp].dia?' <b class="dia">◆ diamante</b>':''}`:''}</li>`).join('');
  renderDetail.si=si;box.hidden=false;
  box.innerHTML=`<div class="row" style="justify-content:space-between"><h3 style="margin:0">${esc(SP[sp].n)} · manada #${o.i+1}</h3><button type="button" id="detClose" aria-label="Cerrar ficha">✕</button></div>
  ${cur?`<p style="margin:8px 0 0">Ahora (${hh(sl[si][1])}–${hh(sl[si][2])}) está en <b>${fmtXZ(cur.x,cur.z)}</b> <button type="button" data-copy="${Math.round(cur.x)} ${Math.round(cur.z)}">Copiar</button></p>`:''}
  ${(()=>{const ni=nextSlot(sp,si);if(ni<0||!cur)return'';const nz=zi.get(o.g.NeedZonePathGuids[ni]),t=sl[ni];if(!nz)return'';const same=nz===cur;const d=Math.round(Math.hypot(nz.x-cur.x,nz.z-cur.z));
    return`<p style="margin:6px 0 0">Luego (${hh(t[1])}–${hh(t[2])}, en <span id="detLeft">${realMin(((sl[si][2]-ui.h)%24+24)%24)}</span> reales) <span class="pill" style="background:var(--${t[0]});font-size:12px">${TN[t[0]]}</span> ${same?'en la misma zona':`en <b>${fmtXZ(nz.x,nz.z)}</b>, a ${d} m <button type="button" data-copy="${Math.round(nz.x)} ${Math.round(nz.z)}">Copiar</button>`}</p>`})()}
  <table class="zt">${rows}</table>
  <details style="margin-top:8px"><summary>${o.n} ${o.n===1?'animal':'animales'} (${o.m} ♂)</summary><ul class="ani">${an}</ul></details>`;
}
$('detail').onclick=async e=>{if(e.target.id==='detClose'){sel=null;renderHerds();draw();return}
  const b=e.target.closest('[data-copy]');if(!b)return;const [x,z]=b.dataset.copy.split(' ');const txt=`X ${x}, Z ${z}`;
  try{await navigator.clipboard.writeText(txt);b.textContent='Copiado'}catch(err){$('gx').value=x;$('gz').value=z;b.textContent='En «Ir»'}setTimeout(()=>{b.textContent='Copiar'},1500)};
function renderHerds(){renderDetail();
  const sp=ui.sp,H=herdsOf(sp);$('herdHint').textContent=save?(H.length?`${H.length} manadas de ${SP[sp].n}. Diamante desde ${f1(SP[sp].dia)}.`:'Esta especie no aparece en la partida cargada.'):'Carga tu partida para ver tus manadas.';
  const L=[...H].sort(ui.sort==='n'?(a,b)=>b.n-a.n:ui.sort==='i'?(a,b)=>a.i-b.i:(a,b)=>(b.best?b.best.Score:-1)-(a.best?a.best.Score:-1));
  $('herds').innerHTML=L.map(o=>`<button type="button" class="herd${o.i===sel?' sel':''}" data-herd="${o.i}"><b class="n">#${o.i+1}</b><span>${o.n} ${o.n===1?'animal':'animales'} · ${o.m} ♂${o.best?`<br><small>mejor ♂ ${Math.round(o.best.Weight)} kg</small>`:''}</span><span class="sc${o.dia?' dia':''}">${o.best?f1(o.best.Score):'—'}${o.dia?'<br><small class="dia">◆ diamante</small>':''}</span></button>`).join('');
}
$('herds').onclick=e=>{const b=e.target.closest('[data-herd]');if(!b)return;sel=+b.dataset.herd;renderHerds();const o=herdsOf(ui.sp)[sel],si=slotAt(ui.sp,ui.h),z=zoneIndex(ui.sp).get(o.g.NeedZonePathGuids[si]);if(z){const[x,y]=toImg(z.x,z.z);$('coordMsg').textContent=`Manada #${o.i+1} ahora: ${fmtXZ(z.x,z.z)}`;centerOn(x,y,3)}else draw()};
function renderTrophies(){
  $('trophyHint').hidden=!!save;
  $('tt').innerHTML=Object.entries(SP).map(([k,v])=>{const H=herdsOf(k);const all=H.flatMap(o=>o.g.Animals);const males=all.filter(a=>a.Gender===1);const best=males.reduce((b,a)=>a.Score>(b?b.Score:-1)?a:b,null);const nd=males.filter(a=>a.Score>=v.dia).length;const pct=best?Math.min(100,best.Score/v.dia*100):0;
    return`<tr><td><b>${v.n}</b>${v.go?'<span class="go">Gran Uno</span>':''}</td><td class="num">${save?H.length:'—'}</td><td class="num">${save?all.length:'—'}</td><td>${best?`<b>${f1(best.Score)}</b> <small>· ${Math.round(best.Weight)} kg</small><div class="bar"><i style="width:${pct}%;${pct>=100?'background:var(--gold)':''}"></i></div>`:'—'}</td><td class="num">${f1(v.dia)}</td><td class="num">${save?(nd?`<b class="dia">◆ ${nd}</b>`:'0'):'—'}</td></tr>`}).join('')}
function renderSched(){if(!Z)return;
  $('st').innerHTML=Object.entries(SP).sort((a,b)=>a[1].n.localeCompare(b[1].n)).map(([k,v])=>{const sl=Z.sp[k].slots;const bars=sl.map(s=>`<i title="${TN[s[0]]} ${hh(s[1])}–${hh(s[2])}" style="position:absolute;left:${s[1]/24*100}%;width:${(s[2]-s[1])/24*100}%;top:0;bottom:0;background:var(--${s[0]});border-right:1px solid var(--panel)"></i>`).join('');
    const d=sl.filter(s=>s[0]==='D');return`<tr><td><b>${v.n}</b></td><td class="num">${v.c}</td><td><div style="position:relative;height:16px;border-radius:4px;overflow:hidden;background:var(--line)">${bars}</div></td><td>${d.length?d.map(s=>hh(s[1])+'–'+hh(s[2])).join(', '):'No bebe'}</td><td>${v.cal}</td></tr>`}).join('')}
function refresh(){renderClock();renderHerds();renderTrophies();draw();
}

// ---- controls ----
const bindChk=id=>{$(id).checked=!!ui[id];$(id).onchange=e=>{ui[id]=e.target.checked?1:0;saveUi();draw()}};
['lHerds','lNext','lAll','lSpawn','lMe','lMarks','lGrid'].forEach(bindChk);
const applyBase=()=>{$('base').value=ui.base;$('map').style.display=ui.base==='relief'?'none':'';$('map').style.opacity=ui.base==='mix'?'.5':'1';$('relief').style.display=ui.base==='game'?'none':''};
$('base').onchange=e=>{ui.base=e.target.value;saveUi();applyBase();draw()};applyBase();
$('sp').value=ui.sp;$('sp').onchange=e=>{ui.sp=e.target.value;sel=null;saveUi();refresh()};
$('sort').value=ui.sort;$('sort').onchange=e=>{ui.sort=e.target.value;saveUi();renderHerds()};
$('hour').oninput=e=>{ui.h=+e.target.value;if(live){live={h0:ui.h,t0:Date.now()};ui.live=live}saveUi();renderClock();draw()};
let live=null,liveT=null,lastSlot=-1;
function tickLive(){if(!live)return;ui.h=((live.h0+(Date.now()-live.t0)/1000*4/3600)%24+24)%24;renderClock();const si=slotAt(ui.sp,ui.h);if(si!==lastSlot){lastSlot=si;draw()}}
$('live').onclick=(ev,resume)=>{if(live&&!resume){live=null;ui.live=null;clearInterval(liveT);$('live').classList.remove('on');$('live').textContent='⏱ Seguir la hora del juego';saveUi();return}
  if(playing)$('play').click();clearInterval(liveT);live=resume||{h0:ui.h,t0:Date.now()};ui.live=live;saveUi();lastSlot=-1;$('live').classList.add('on');$('live').textContent='⏱ Siguiendo el juego (×4)';liveT=setInterval(tickLive,1000);tickLive()};
$('play').onclick=()=>{if(live)$('live').click();if(playing){clearInterval(playing);playing=null;$('play').textContent='▶ Pasar el día';return}$('play').textContent='❚❚ Pausa';playing=setInterval(()=>{ui.h=(ui.h+0.25)%24;renderClock();draw()},350)};
$('goto').onclick=()=>{const p=s=>parseFloat(String(s).replace('−','-').replace(/[^\d.-]/g,''));const x=p($('gx').value),z=p($('gz').value);if(!isFinite(x)||!isFinite(z)){$('coordMsg').textContent='Escribe X y Z, por ejemplo -5540 y 7750.';return}gotoPin=[x,z];const[u,v]=toImg(x,z);$('coordMsg').textContent=(u<0||u>1058||v<0||v>939)?'Esas coordenadas quedan fuera de Goodnight Ranch.':'';centerOn(u,v,3)};
['gx','gz'].forEach(id=>$(id).addEventListener('keydown',e=>{if(e.key==='Enter')$('goto').click()}));
$('measure').onclick=()=>{measMode=!measMode;if(addMode&&measMode)$('addMode').click();$('measure').classList.toggle('on',measMode);vp.classList.toggle('add',measMode);if(!measMode){meas=null;$('coordMsg').textContent='';draw()}else $('coordMsg').textContent='Haz clic en dos puntos del mapa.'};
$('addMode').onclick=()=>{if(measMode)$('measure').click();addMode=!addMode;$('addMode').classList.toggle('on',addMode);vp.classList.toggle('add',addMode);msg(addMode?'Haz clic en el mapa para dejar un punto':'Listo')};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&addMode)$('addMode').click()});

// ---- load data ----
(async()=>{
  try{
    const r=await fetch('/data/zones.json');const total=+r.headers.get('content-length')||0;const rd=r.body.getReader();const parts=[];let got=0;
    for(;;){const{done,value}=await rd.read();if(done)break;parts.push(value);got+=value.length;$('status').textContent=`Cargando zonas… ${(got/1e6).toFixed(1)} MB`}
    Z=JSON.parse(await new Blob(parts).text());$('status').hidden=true;
    renderSched();refresh();if(ui.live&&ui.live.t0)$('live').onclick(null,ui.live);if(!window.GNR_DESKTOP)await restore();
    Object.assign(window.GNR,{loadFiles,msgSave,draw,ui,refresh,
      setLive:on=>{if(on&&!live)$('live').onclick();if(!on&&live)$('live').onclick()},isLive:()=>!!live,getLive:()=>live,
      setClock:(st)=>{ if(st.live){if(live)clearInterval(liveT);$('live').onclick(null,{h0:st.h0,t0:st.t0})}else{if(live)$('live').onclick();ui.h=st.h;renderClock();draw()} },
      getPopBuf:()=>popBuf,getPlayer:()=>player,pick:cb=>{pickCb=cb;vp.classList.add('add')},toImg,centerOn,
      ready:true});document.dispatchEvent(new Event('gnr-ready'));
  }catch(e){$('status').textContent='No se pudieron cargar las zonas del mapa. Recarga la página.'}
})();
