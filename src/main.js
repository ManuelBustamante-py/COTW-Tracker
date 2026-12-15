window.GNR=window.GNR||{};
import { readSaveFile } from './adf.js';
import { DIAMOND_TROPHY_SCORES } from './trophy_scores.js';
import { trackAnimalMovement } from './live_movement.js';

const SP={
 scimitar_horned_oryx:{n:'Órix de cimitarra',c:6,go:1,cal:'7mm Magnum / .270'},
 plains_bison:{n:'Bisonte de las llanuras',c:9,cal:'.338 / .470'},
 blackbuck:{n:'Antílope negro',c:3,cal:'.243'},
 prong_horn:{n:'Berrendo',c:3,cal:'.243'},
 axis_deer:{n:'Venado axis',c:3,cal:'.243'},
 fallow_deer:{n:'Gamo',c:4,go:1,cal:'.243 / .270'},
 barasingha:{n:'Barasingha',c:6,cal:'7mm Magnum / .270'},
 pere_davids_deer:{n:'Venado del Padre David',c:6,cal:'7mm Magnum / .270'},
 rio_grande_turkey:{n:'Pavo de Río Grande',c:1,cal:'Escopeta / .22'},
 desert_bighorn_sheep:{n:'Borrego cimarrón',c:5,cal:'.270 / 7mm Magnum'},
 nilgai:{n:'Nilgó',c:6,cal:'7mm Magnum / .270'},
 rockymountain_elk:{n:'Uapití de las Rocosas',c:7,cal:'7mm Magnum / .338'},
 whitetail_deer:{n:'Venado de cola blanca',c:4,go:1,cal:'.243 / .270'},
 wild_hog:{n:'Jabalí salvaje',c:5,cal:'.270 / 7mm Magnum'},
 sambar:{n:'Venado sambar',c:7,cal:'7mm Magnum / .338'},
 ankole_watusi:{n:'Ankole-watusi',c:8,cal:'.338 / .300 Canning'}
};
const TN={F:'Come',D:'Bebe',R:'Descansa'};
const $=id=>document.getElementById(id)||(window.GNR_PIP&&!window.GNR_PIP.closed?window.GNR_PIP.document.getElementById(id):null);
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const f1=n=>n.toLocaleString('es-CL',{maximumFractionDigits:1,minimumFractionDigits:1});
const hh=h=>{let m=Math.floor(h*60+1e-6)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')};
let pickCb=null,popBuf=null;
let Z=null,save=null,player=null,gameHour=null,sel=null,playing=null;
let liveAnimals=[],lastLiveSnapshot=null,lastLiveSnapshotAt=0,liveSnapshotStale=false;
const liveMovementState={movementById:new Map(),lastMovementSampleAt:null};
const K='gnr-app-v2',KM='gnr-map-v1';
let ui={sp:'scimitar_horned_oryx',h:21.5,lHerds:1,lAll:0,lSpawn:0,lMe:1,lMarks:1,lGrid:0,lNext:1,lRoads:1,adv:1,vel:1,nav:null,autoClk:1,sort:'best',base:'relief'};
try{Object.assign(ui,JSON.parse(localStorage.getItem(K)||'{}'))}catch(e){}
let marks={m:[]};try{marks=Object.assign(marks,JSON.parse(localStorage.getItem(KM)||'{}'))}catch(e){}
const saveUi=()=>{try{localStorage.setItem(K,JSON.stringify(ui))}catch(e){}};
const saveMarks=()=>{try{localStorage.setItem(KM,JSON.stringify(marks))}catch(e){}};

const liveFrame=$('liveViewFrame');
const LIVE_API_BASE='http://127.0.0.1:8765';
let requestLiveRefresh=null;
let lastPostedHerdEstimate='';
let liveFollowQueue=Promise.resolve();
function forwardLiveFollow(request){
  liveFollowQueue=liveFollowQueue.then(async()=>{
    let responsePayload={requestId:request.requestId,enabled:request.enabled,ok:false};
    try{
      const response=await fetch(`${LIVE_API_BASE}/api/follow`,{
        method:'POST',
        cache:'no-store',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          enabled:request.enabled,
          id:request.enabled?request.id:null,
          identity:request.enabled?request.identity:null
        })
      });
      const payload=await response.json();
      responsePayload={...responsePayload,tracking:payload.tracking};
      if(!response.ok||payload.ok!==true)throw new Error(payload.error||`HTTP ${response.status}`);
      responsePayload.ok=true;
    }catch(error){
      responsePayload.error=error instanceof TypeError
        ? `No se pudo contactar al lector local. Comprueba que esté abierto y permite el acceso a 127.0.0.1 para ${location.origin}; en Chrome/Brave 145+ activa “Apps en el dispositivo”.`
        : error.message||'No se pudo cambiar el seguimiento local.';
    }
    if(liveFrame?.contentWindow){
      liveFrame.contentWindow.postMessage({type:'cotw-live-follow-status',payload:responsePayload},location.origin);
    }
  });
}
async function forwardLiveFollowStatus(requestId){
  let payload={requestId,ok:false};
  try{
    const response=await fetch(`${LIVE_API_BASE}/api/follow`,{cache:'no-store'});
    const result=await response.json();
    if(!response.ok||result.ok!==true)throw new Error(result.error||`HTTP ${response.status}`);
    payload={...result,requestId,ok:true};
  }catch(error){
    payload.error=error instanceof TypeError
      ? `No se pudo contactar al lector local. Comprueba que esté abierto y permite el acceso a 127.0.0.1 para ${location.origin}; en Chrome/Brave 145+ activa “Apps en el dispositivo”.`
      : error.message||'No se pudo consultar el seguimiento local.';
  }
  if(liveFrame?.contentWindow){
    liveFrame.contentWindow.postMessage({type:'cotw-live-follow-state',payload},location.origin);
  }
}
window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==liveFrame?.contentWindow)return;
  if(event.data?.type==='cotw-live-refresh-request')requestLiveRefresh?.();
  if(event.data?.type==='cotw-live-follow-request'){
    const request=event.data.payload;
    if(
      request
      && Number.isInteger(request.requestId)
      && typeof request.enabled==='boolean'
      && (!request.enabled||Number.isInteger(request.id))
    )forwardLiveFollow(request);
  }
  if(event.data?.type==='cotw-live-follow-status-request'){
    const requestId=event.data.payload?.requestId;
    if(Number.isInteger(requestId))forwardLiveFollowStatus(requestId);
  }
});
function postLiveSnapshot(){
  if(!liveFrame||!liveFrame.contentWindow)return;
  if(lastLiveSnapshot)liveFrame.contentWindow.postMessage({type:'cotw-live-snapshot',payload:lastLiveSnapshot},location.origin);
  postHerdEstimate(true);
}
function setLiveSnapshot(snapshot){
  if(!snapshot||!Array.isArray(snapshot.animals))return;
  lastLiveSnapshot=snapshot;
  lastLiveSnapshotAt=Date.now();
  liveSnapshotStale=false;
  liveAnimals=snapshot.animals;
  $('liveStatus').textContent=snapshot.ok===false
    ? `Sin conexión (${snapshot.error||'lector no disponible'}).`
    : `Conectado · ${snapshot.count||liveAnimals.length} posiciones leídas.`;
  draw();
  postLiveSnapshot();
}
function setLivePlayerPosition(position){
  if(!position||!Number.isFinite(position.x)||!Number.isFinite(position.z)){
    if(player?.live){
      player={...player,live:false};
      draw();
      if(window.GNR.trackSessionPosition)window.GNR.trackSessionPosition();
    }
    return;
  }
  const when=Number.isFinite(position.updated)?position.updated*1000:Date.now();
  if(player?.live&&Math.round(player.x)===Math.round(position.x)&&Math.round(player.z)===Math.round(position.z)){
    player={...player,when};
    return;
  }
  player={...(player||{}),x:position.x,z:position.z,when,live:true};
  draw();
  if(window.GNR.trackSessionPosition)window.GNR.trackSessionPosition();
}
function setManualPlayerPosition(position){
  if(!position||!Number.isFinite(position.x)||!Number.isFinite(position.z))return;
  player={...(player||{}),x:position.x,z:position.z,when:Date.now(),live:false};
  draw();
}
setInterval(()=>{
  const session=window.GNR.getSessionInfo&&window.GNR.getSessionInfo();
  if(
    !session
    || !session.code
    || session.host
    || !liveAnimals.length
    || !lastLiveSnapshotAt
    || liveSnapshotStale
    || Date.now()-lastLiveSnapshotAt<10000
  )return;
  setLiveSnapshot({
    ok:false,
    count:0,
    updated:Math.floor(Date.now()/1000),
    animals:[],
    player:null,
    player_error:'',
    error:'Sin actualizaciones recientes del anfitrión.',
    fallStateAuthoritative:true,
  });
  liveSnapshotStale=true;
},2000);
function setLocalLiveSnapshot(snapshot){
  if(snapshot.fallStateAuthoritative!==true)trackAnimalMovement(snapshot.animals,liveMovementState);
  setLivePlayerPosition(snapshot.player);
  setLiveSnapshot({...snapshot,fallStateAuthoritative:true});
}
if(liveFrame){
  liveFrame.addEventListener('load',postLiveSnapshot);
  window.addEventListener('message',event=>{
    if(event.origin!==location.origin||event.source!==liveFrame.contentWindow)return;
    if(event.data?.type==='cotw-live-ready')postLiveSnapshot();
  });
}
const liveViewToggle=$('toggleLiveView');
if(liveViewToggle){
  liveViewToggle.addEventListener('click',()=>{
    const active=document.body.classList.toggle('live-view');
    liveViewToggle.setAttribute('aria-pressed',String(active));
    liveViewToggle.textContent=active?'Vista 1 · Manadas':'Vista 2 · En vivo';
    if(active&&liveFrame.dataset.loaded!=='true'){
      liveFrame.src='/tools/live_panel.html';
      liveFrame.dataset.loaded='true';
    }
    if(active)postLiveSnapshot();
  });
}

$('sp').innerHTML=Object.entries(SP).sort((a,b)=>a[1].n.localeCompare(b[1].n)).map(([k,v])=>`<option value="${k}">${v.n}${v.go?' (Gran Uno)':''}</option>`).join('');

// ---- map view ----
const vp=$('vp'),world=$('world'),ov=$('ov');
const V={k:1,x:0,y:0};
// el fondo (relief_bg.jpg) cubre el encuadre 1058x939 más PAD px por lado: no dejar ver más allá de él
const PAD=270,BX=[102,940],BY=[20,890];
const bgOn=()=>ui.base!=='game';
const minK=()=>bgOn()?Math.max(vp.clientWidth/(1058+2*PAD),vp.clientHeight/(939+2*PAD)):0.3;
function clampView(){if(!bgOn())return;const w=vp.clientWidth,h=vp.clientHeight,k=V.k;
  const cl=(p,lo,hi,mid)=>lo>hi?mid:Math.min(hi,Math.max(lo,p));
  V.x=cl(V.x,w-(1058+PAD)*k,PAD*k,(w-1058*k)/2);V.y=cl(V.y,h-(939+PAD)*k,PAD*k,(h-939*k)/2)}
const apply=()=>{clampView();world.style.transform=`translate(${V.x}px,${V.y}px) scale(${V.k})`;draw()};
// encuadra la reserva (su borde), no la imagen completa, para que ocupe todo el espacio posible
function fit(){const w=vp.clientWidth,h=vp.clientHeight;if(!w||!h)return;const m=14,bw=BX[1]-BX[0]+2*m,bh=BY[1]-BY[0]+2*m;
  V.k=Math.max(minK(),Math.min(w/bw,h/bh));V.x=w/2-(BX[0]+BX[1])/2*V.k;V.y=h/2-(BY[0]+BY[1])/2*V.k;V.user=0;apply()}
function zoomAt(f,cx,cy){V.user=1;const k=Math.max(minK(),Math.min(12,V.k*f));f=k/V.k;V.x=cx-(cx-V.x)*f;V.y=cy-(cy-V.y)*f;V.k=k;apply()}
vp.addEventListener('wheel',e=>{e.preventDefault();const r=vp.getBoundingClientRect();zoomAt(Math.exp(-e.deltaY*0.0015),e.clientX-r.left,e.clientY-r.top)},{passive:false});
const ptrs=new Map();let pinch=null,moved=0,addMode=false;
vp.addEventListener('pointerdown',e=>{if(e.button===2||e.target.closest('.zb,.ctx,.navb'))return;closeCtx();vp.setPointerCapture(e.pointerId);ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});moved=0;vp.classList.add('grab');if(ptrs.size===2){const[a,b]=[...ptrs.values()];pinch={d:Math.hypot(a.x-b.x,a.y-b.y)}}});
vp.addEventListener('pointermove',e=>{const p=ptrs.get(e.pointerId);if(!p)return;const dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY;
  if(ptrs.size===2&&pinch){const[a,b]=[...ptrs.values()];const d=Math.hypot(a.x-b.x,a.y-b.y);const r=vp.getBoundingClientRect();zoomAt(d/pinch.d,(a.x+b.x)/2-r.left,(a.y+b.y)/2-r.top);pinch.d=d;moved+=10;return}
  moved+=Math.abs(dx)+Math.abs(dy);if(moved>6)V.user=1;V.x+=dx;V.y+=dy;clampView();world.style.transform=`translate(${V.x}px,${V.y}px) scale(${V.k})`});
vp.addEventListener('pointermove',e=>{if(!Z)return;const r=vp.getBoundingClientRect();const[x,z]=toWorld((e.clientX-r.left-V.x)/V.k,(e.clientY-r.top-V.y)/V.k);let t=fmtXZ(x,z);if(measMode&&meas&&meas.length===1){const d=Math.hypot(x-meas[0][0],z-meas[0][1]);t+=` · ${Math.round(d)} m`}$('coord').textContent=t});
vp.addEventListener('pointerup',e=>{if(e.button===2||e.target.closest('.ctx,.navb'))return;ptrs.delete(e.pointerId);if(ptrs.size<2)pinch=null;vp.classList.remove('grab');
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
  el.innerHTML=`<div class="ctxT">${txt}${d!==null?`<small> · a ${fmtDist(d)} de ti</small>`:''}</div><button type="button" role="menuitem" data-a="copy">📋 Copiar coordenadas</button><button type="button" role="menuitem" data-a="nav">🧭 Navegar aquí</button>${ui.nav?'<button type="button" role="menuitem" data-a="off">✕ Quitar navegación</button>':''}`;
  vp.appendChild(el);ctxEl=el;
  const w=el.offsetWidth,h=el.offsetHeight;el.style.left=Math.max(4,Math.min(e.clientX-r.left,vp.clientWidth-w-4))+'px';el.style.top=Math.max(4,Math.min(e.clientY-r.top,vp.clientHeight-h-4))+'px';
  const b=el.querySelector('[data-a=copy]');b.focus();
  el.querySelector('[data-a=nav]').onclick=()=>{setNav(x,z);closeCtx()};const off=el.querySelector('[data-a=off]');if(off)off.onclick=()=>{clearNav();closeCtx()};
  b.onclick=async()=>{try{await vp.ownerDocument.defaultView.navigator.clipboard.writeText(txt);b.textContent='✓ Copiado'}catch(err){$('gx').value=X;$('gz').value=Zc;b.textContent='Puesto en «Ir a coordenadas»'}setTimeout(closeCtx,900)};
  el.onkeydown=ev=>{if(ev.key==='Escape')closeCtx()}});
vp.addEventListener('wheel',closeCtx,{passive:true});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeCtx()});
$('zin').onclick=()=>zoomAt(1.5,vp.clientWidth/2,vp.clientHeight/2);
$('zout').onclick=()=>zoomAt(1/1.5,vp.clientWidth/2,vp.clientHeight/2);
$('zfit').onclick=fit;
// si cambia el tamaño del mapa (ventana, fuentes, móvil girado, overlay): reencuadrar la reserva completa,
// o, si el usuario ya movió o acercó el mapa, mantener el mismo punto en el centro
let vpW=0,vpH=0;
new ResizeObserver(()=>{const w=vp.clientWidth,h=vp.clientHeight;if(!w||!h||(w===vpW&&h===vpH))return;
  if(!V.user||!vpW)fit();else{V.x+=(w-vpW)/2;V.y+=(h-vpH)/2;apply()}vpW=w;vpH=h}).observe(vp);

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
// hora "efectiva": las manadas llegan a la zona antes de la hora oficial (ui.adv horas de juego)
const effH=h=>((h+(+ui.adv||0))%24+24)%24;
const wrap=h=>((h%24)+24)%24;
const DIRS=['N','NE','E','SE','S','SO','O','NO'];
// rumbo desde el norte (arriba del mapa = −Z), en grados, como la brújula del juego
const bearing=(dx,dz)=>{const a=(Math.atan2(dx,-dz)*180/Math.PI+360)%360;return{a:Math.round(a)%360,d:DIRS[Math.round(a/45)%8]}};
const agoTxt=ms=>{const s=Math.max(0,Math.round((Date.now()-ms)/1000));return s<60?`${s} s`:s<3600?`${Math.round(s/60)} min`:`${Math.round(s/3600)} h`};
const fmtDist=d=>d>=1000?(d/1000).toFixed(2).replace('.',',')+' km':Math.round(d)+' m';
// flecha recta acortada en los extremos; con mid la punta va a la mitad del tramo
function arrowSvg(x1,y1,x2,y2,q,c,op,w,mid){const dx=x2-x1,dy=y2-y1,L=Math.hypot(dx,dy);if(L<16*q)return'';const ux=dx/L,uy=dy/L,p=10*q,hs=3.2*q*Math.max(1,w);
  const ax=x1+ux*p,ay=y1+uy*p,bx=x2-ux*p,by=y2-uy*p;const tx=mid?(x1+x2)/2+ux*hs:bx,ty=mid?(y1+y2)/2+uy*hs:by;
  const head=`${tx},${ty} ${tx-ux*hs*1.8-uy*hs},${ty-uy*hs*1.8+ux*hs} ${tx-ux*hs*1.8+uy*hs},${ty-uy*hs*1.8-ux*hs}`;
  return`<g opacity="${op}"><line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="${c}" stroke-width="${(w*q).toFixed(2)}" stroke-linecap="round"/><polygon points="${head}" fill="${c}"/></g>`}
// etiquetas sin superponerse: prueba a los lados, arriba, abajo y en diagonal; si no cabe, la omite
function placeLabels(L,obs,q){const fs=11*q,boxes=obs.slice(),out=[];L.sort((a,b)=>b.pri-a.pri);
  for(const l of L){const w=l.t.length*fs*.6,h=fs*1.15,g=(l.g||9)*q;
    for(const[bx,by]of[[l.x+g,l.y-h/2],[l.x-g-w,l.y-h/2],[l.x-w/2,l.y-g-h],[l.x-w/2,l.y+g],[l.x+g*.7,l.y-g*.7-h],[l.x+g*.7,l.y+g*.7],[l.x-g*.7-w,l.y-g*.7-h],[l.x-g*.7-w,l.y+g*.7]]){
      if(boxes.some(b=>bx<b[2]&&bx+w>b[0]&&by<b[3]&&by+h>b[1]))continue;
      boxes.push([bx,by,bx+w,by+h]);out.push(`<text x="${bx.toFixed(1)}" y="${(by+h*.8).toFixed(1)}"${l.cls?` class="${l.cls}"`:''} style="font-size:${fs.toFixed(2)}px">${esc(l.t)}</text>`);break}}
  return out.join('')}
// ---- trayecto: dónde va la manada entre una zona y la siguiente ----
// Llega a la zona siguiente a la hora oficial menos ui.adv; sale con el tiempo justo para recorrer la distancia
// en línea recta a ui.vel m/s (reales; 1 h de juego = 900 s reales). Devuelve su posición estimada a la hora h.
function herdPos(sp,o,h){const sl=Z.sp[sp].slots,seq=o.g.NeedZonePathGuids,zi=zoneIndex(sp),n=sl.length,adv=+ui.adv||0;
  const si=slotAt(sp,effH(h));if(si<0)return null;const A=zi.get(seq[si]);if(!A)return null;const ni=(si+1)%n,B=zi.get(seq[ni]);
  const p={si,ni,A,B,x:A.x,z:A.z,mov:false};if(!B||B===A)return p;
  const dist=Math.hypot(B.x-A.x,B.z-A.z),slotLen=wrap(sl[si][2]-sl[si][1])||24,T=Math.min(dist/((+ui.vel||1)*900),slotLen*.9);
  const arr=wrap(sl[ni][1]-adv),until=wrap(arr-h);Object.assign(p,{dist,T,arr,dep:wrap(arr-T)});
  if(until<=T){const f=T?1-until/T:1;Object.assign(p,{mov:true,f,x:A.x+(B.x-A.x)*f,z:A.z+(B.z-A.z)*f})}
  return p}
function selectedHerdEstimate(){
  if(!Z||!save||sel===null)return null;
  const herds=herdsOf(ui.sp),herd=herds[sel];
  if(!herd)return null;
  const position=herdPos(ui.sp,herd,ui.h);
  if(!position)return null;
  const slot=Z.sp[ui.sp].slots[position.si];
  return{
    species:ui.sp,
    herdNumber:herd.i+1,
    animalCount:herd.n,
    herdCount:herds.length,
    populationCount:herds.reduce((total,item)=>total+item.n,0),
    bestWeight:Number.isFinite(herd.best?.Weight)?Math.round(herd.best.Weight):null,
    bestScore:Number.isFinite(herd.best?.Score)?herd.best.Score:null,
    x:Number(position.x.toFixed(2)),
    z:Number(position.z.toFixed(2)),
    moving:position.mov===true,
    hour:Number(wrap(ui.h).toFixed(2)),
    activity:slot?TN[slot[0]]:'',
    clockFollowing:!!live,
  };
}
function postHerdEstimate(force=false){
  if(!liveFrame||!liveFrame.contentWindow)return;
  const estimate=selectedHerdEstimate();
  const serialized=JSON.stringify(estimate);
  if(!force&&serialized===lastPostedHerdEstimate)return;
  lastPostedHerdEstimate=serialized;
  liveFrame.contentWindow.postMessage({type:'cotw-herd-estimate',payload:estimate},location.origin);
}
// trayecto que termina en el turno j (de la zona del turno anterior a la del turno j): salida, llegada y duración
function leg(sp,o,j){const sl=Z.sp[sp].slots,n=sl.length,seq=o.g.NeedZonePathGuids,zi=zoneIndex(sp),i=(j-1+n)%n,A=zi.get(seq[i]),B=zi.get(seq[j]);
  if(!A||!B||A===B)return null;const dist=Math.hypot(B.x-A.x,B.z-A.z),slotLen=wrap(sl[i][2]-sl[i][1])||24,T=Math.min(dist/((+ui.vel||1)*900),slotLen*.9),arr=wrap(sl[j][1]-(+ui.adv||0));
  return{A,B,T,arr,dep:wrap(arr-T)}}
// dónde cruzarla: en sus próximos trayectos (hasta 12 h de juego), el punto más cercano a ti al que todavía no ha llegado
function intercept(p,h,sp,o){if(!p||!player)return null;const n=Z.sp[sp].slots.length;let best=null;
  for(let k=1;k<=n;k++){const j=(p.si+k)%n,L=leg(sp,o,j);if(!L||!L.T)continue;const toDep=wrap(L.dep-h),moving=p.mov&&k===1;if(!moving&&toDep>12)break;
    const{A,B}=L,dx=B.x-A.x,dz=B.z-A.z,L2=dx*dx+dz*dz;let t=Math.max(0,Math.min(1,((player.x-A.x)*dx+(player.z-A.z)*dz)/L2));
    if(moving&&t<=p.f+.02)continue;                       // ya pasó por ahí
    const x=A.x+dx*t,z=A.z+dz*t,d=Math.hypot(x-player.x,z-player.z),when=wrap(L.dep+t*L.T),inH=moving?wrap(when-h):toDep+t*L.T;
    if(!best||d<best.d-50)best={x,z,t,when,inH,d}}
  return best}
const realMin=gh=>{const m=Math.max(0,Math.round(gh*15));return m<60?`${m} min`:`${Math.floor(m/60)} h ${m%60} min`};
const slotAt=(sp,h)=>Z.sp[sp].slots.findIndex(s=>h>=s[1]&&h<s[2]);
const centerOn=(ix,iy,k)=>{V.user=1;V.k=Math.max(V.k,k||2.5);V.x=vp.clientWidth/2-ix*V.k;V.y=vp.clientHeight/2-iy*V.k;apply()};

// ---- save ----
function herdsOf(sp){
  if(!save)return[];const pop=save.byHash[sp];if(!pop)return[];
  return pop.Groups.map((g,i)=>{const males=g.Animals.filter(a=>a.Gender===1);const best=males.reduce((b,a)=>a.Score>(b?b.Score:-1)?a:b,null);
    return{i,g,n:g.Animals.length,m:males.length,best,dia:males.filter(a=>a.Score>=DIAMOND_TROPHY_SCORES[sp]).length}});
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
      }else if(/found_need_zones/i.test(f.name)){const d=await readSaveFile(buf);applyFound(d);ok++;if(!opt.noStore)storeFile('nz',buf,f.name,f.lastModified);
      }else out.push(`No reconozco ${f.name}.`);
    }catch(e){out.push(`No pude leer ${f.name}.`)}
  }
  autoSyncClock();
  if(!opt.keepSel)sel=null;refresh();if(ok&&!out.length)out.push('Partida cargada.');if(!opt.silent||out.length>1||!ok)msgSave(out.join(' '));return ok;
}
// found_need_zones_adf trae la hora exacta de cada zona que descubriste en el juego: se compara con el horario de la app
// y, si difiere, se usa la del juego para esa especie y ese tramo
const baseSlots={};let calib=null;
function applyFound(d){const res=(d.NZData||[]).find(r=>r.ReserveId===22);const list=res?res.NeedZoneData:[];let n=0;const diff=[];
  for(const nz of list){const id=nz.NeedZoneId>>>0,si=nz.NeedZoneScheduleIndex,a=nz.NeedZoneStartTimeHours;let b=nz.NeedZoneEndTimeHours;if(b<=a)b+=24;
    for(const sp in Z.sp){if(!zoneIndex(sp).has(id))continue;const cur=Z.sp[sp].slots;if(!cur[si])continue;const base=(baseSlots[sp]||=cur.map(x=>x.slice()));n++;
      if(Math.abs(base[si][1]-a)>.01||Math.abs(base[si][2]-b)>.01){diff.push(`${SP[sp].n} ${hh(base[si][1])}–${hh(base[si][2])} → ${hh(a)}–${hh(b%24)}`);
        cur[si]=[cur[si][0],a,Math.min(b,24)];if(si>0)cur[si-1][2]=a;if(si<cur.length-1)cur[si+1][1]=Math.min(b,24)}}}
  calib={n,diff:[...new Set(diff)]};renderSched()}
// reloj automático: cuando el juego guarda tu posición también guarda la hora (TimeOfDay); se toma si el guardado es reciente
let lastSync=0;
function autoSyncClock(){if(!ui.autoClk||gameHour==null||!player||player.when===lastSync)return;if(Date.now()-player.when>30*60e3)return;
  lastSync=player.when;if(playing)$('play').click();$('live').onclick(null,{h0:gameHour,t0:player.when})}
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
  const files=[];for(const k of['pop','player','nz']){const v=await get(k);if(v)files.push(new File([v.buf],v.name,{lastModified:v.when}))}
  if(files.length){await loadFiles(files);const t=save?new Date(save.when).toLocaleString('es-CL',{dateStyle:'medium',timeStyle:'short'}):'';msgSave(`Usando la partida guardada en este navegador${t?' ('+t+')':''}. Cárgala de nuevo para actualizar.`)}}

// ---- draw ----
function draw(){
  if(!Z)return;const sp=ui.sp,k=V.k,q=1/Math.sqrt(k),r=v=>(v*q).toFixed(2);let s='';const labels=[],obs=[];
  ov.style.setProperty('--hw',(2.6*q).toFixed(2)+'px');
  // ríos aproximados (unen zonas de bebida) y caminos reales del juego; sobre la captura del juego no hacen falta
  // ríos reales (trazados desde capturas del mapa del juego): ancho real con un mínimo visible; tramos aproximados solo donde faltan
  if(ui.base!=='game'&&Z.rivers){const mw=1.3*q;
    s+=`<g fill="none" stroke="#3a7fb8" stroke-linecap="round" stroke-linejoin="round">${Z.rivers.map(([w,p])=>{let d='';for(let i=0;i<p.length;i+=2)d+=(i?'L':'M')+p[i]+' '+p[i+1];return`<path d="${d}" stroke-width="${Math.max(w*.8,mw).toFixed(2)}"/>`}).join('')}</g>`}
  if(ui.base!=='game'&&Z.riv)s+=`<g stroke="#3f86c4" stroke-width="${r(1.4)}" stroke-linecap="round" opacity=".55">${Z.riv.map(q=>`<line x1="${q[0]}" y1="${q[1]}" x2="${q[2]}" y2="${q[3]}"/>`).join('')}</g>`;
  if(ui.base!=='game'&&ui.lRoads&&Z.roads){const RS={m:[2.6,'#2a1c12',''],r:[1.8,'#3a2819',''],d:[1.5,'#3a2819',''],t:[1.2,'#3a2819',`${r(4)} ${r(3)}`]};
    for(const c of'tdrm'){const st=RS[c],ps=Z.roads.filter(q=>q[0]===c);if(!ps.length)continue;
      s+=`<g fill="none" stroke="${st[1]}" stroke-width="${r(st[0])}" stroke-linecap="round" stroke-linejoin="round" opacity=".85"${st[2]?` stroke-dasharray="${st[2]}"`:''}>${ps.map(q=>{let d='';for(let i=0;i<q[1].length;i+=2)d+=(i?'L':'M')+q[1][i]+' '+q[1][i+1];return`<path d="${d}"/>`}).join('')}</g>`}}
  // borde de la reserva: sombra oscura + línea clara, en vectores para que se vea nítido a cualquier zoom
  if(Z.border){const b=Z.border,pts=b.map((v,i)=>i%2?v+' ':v+',').join('');
    s+=`<g fill="none" stroke-linejoin="round" pointer-events="none"><polygon points="${pts}" stroke="#000" stroke-opacity=".6" stroke-width="${r(6)}"/><polygon points="${pts}" stroke="#f6e2c8" stroke-width="${r(2)}"/></g>`}
  if(ui.lSpawn)for(const a of Z.sp[sp].S){const[x1,y1]=toImg(a[1]-a[3]/2,a[2]-a[4]/2),[x2,y2]=toImg(a[1]+a[3]/2,a[2]+a[4]/2);s+=`<rect x="${x1}" y="${y1}" width="${x2-x1}" height="${y2-y1}" fill="#ffffff14" stroke="#fff" stroke-dasharray="4 3" stroke-width="${r(1.2)}"/>`}
  const eh=effH(ui.h),si=slotAt(sp,eh),st=Z.sp[sp].slots[si];
  if(ui.lAll&&st){for(const a of Z.sp[sp][st[0]]){const[x,y]=toImg(a[1],a[2]);s+=`<circle cx="${x}" cy="${y}" r="${r(2.4)}" fill="var(--${st[0]})" opacity=".55"/>`}}
  if(liveAnimals.length&&ui.lHerds){
    let live=0;
    for(const a of liveAnimals){
      if(a.species!==sp||!Number.isFinite(a.x)||!Number.isFinite(a.z))continue;
      if(player&&Math.hypot(a.x-player.x,a.z-player.z)>3000)continue;
      const[x,y]=toImg(a.x,a.z);
      s+=`<circle cx="${x}" cy="${y}" r="${r(1.8)}" fill="#fff" fill-opacity=".72" stroke="#111" stroke-width="${r(.7)}"/>`;
      if(++live>=400)break;
    }
  }
  const H=herdsOf(sp),zi=zoneIndex(sp),selH=sel!==null&&H[sel]?H[sel]:null,ni=nextSlot(sp,si);
  // manadas agrupadas por su zona actual y zonas a las que van después
  const P=new Map(H.map(o=>[o,herdPos(sp,o,ui.h)]));
  const at=new Map();if(st)H.forEach(o=>{if(P.get(o)&&P.get(o).mov)return;const id=o.g.NeedZonePathGuids[si];const z=zi.get(id);if(!z)return;(at.get(id)||at.set(id,{z,list:[]}).get(id)).list.push(o)});
  const nx=new Map();if(ui.lHerds&&ui.lNext&&st&&ni>=0)H.forEach(o=>{if(selH&&o!==selH)return;const id=o.g.NeedZonePathGuids[ni],cur=o.g.NeedZonePathGuids[si];if(id===cur)return;const z=zi.get(id),c=zi.get(cur);if(!z||!c)return;const e=nx.get(id)||{z,from:new Set()};e.from.add(cur);nx.set(id,e)});
  // 1) áreas: recorrido de la elegida, zonas siguientes (punteadas) y zonas actuales
  if(selH)for(const id of new Set(selH.g.NeedZonePathGuids)){const z=zi.get(id);if(z)s+=areaSvg(z,r,.14,false)}
  if(ui.lHerds){for(const{z}of nx.values())s+=areaSvg(z,r,.1,true);for(const{z,list}of at.values())s+=areaSvg(z,r,selH&&!list.includes(selH)?.12:.38,false)}
  // 2) flechas hacia la zona siguiente (solo sin manada elegida, para no recargar)
  if(!selH)for(const{z,from}of nx.values()){const[x2,y2]=toImg(z.x,z.z);for(const f of from){const c=zi.get(f),[x1,y1]=toImg(c.x,c.z);s+=arrowSvg(x1,y1,x2,y2,q,'#fff',.6,1.1,false)}}
  // 3) recorrido del día de la manada elegida: tramos con flecha y una etiqueta por zona con todas sus horas
  if(selH){const seq=selH.g.NeedZonePathGuids,stops=new Map();
    seq.forEach((id,j)=>{const z=zi.get(id);if(!z)return;(stops.get(id)||stops.set(id,{z,h:[]}).get(id)).h.push(hh(Z.sp[sp].slots[j][1]))});
    for(let j=0;j<seq.length;j++){const p=zi.get(seq[j]),n=zi.get(seq[(j+1)%seq.length]);if(!p||!n||p===n)continue;const[x1,y1]=toImg(p.x,p.z),[x2,y2]=toImg(n.x,n.z);s+=arrowSvg(x1,y1,x2,y2,q,'#fff',.85,1.6,true)}
    for(const{z,h}of stops.values()){const[x,y]=toImg(z.x,z.z);s+=`<circle cx="${x}" cy="${y}" r="${r(5)}" fill="var(--${z.t})" stroke="#fff" stroke-width="${r(1.5)}"/>`;obs.push([x-5*q,y-5*q,x+5*q,y+5*q]);labels.push({x,y,t:h.join(' · '),pri:50})}}
  // 4) manadas a esta hora (las demás se atenúan si hay una elegida)
  if(ui.lHerds&&st)for(const{z,list}of at.values()){const[x,y]=toImg(z.x,z.z);const best=list.reduce((b,o)=>(o.best&&(!b||o.best.Score>b.best.Score))?o:b,null);const dia=list.some(o=>o.dia);const isSel=!!selH&&list.includes(selH),dim=!!selH&&!isSel;
    const target=(best||list[0]).i,rr=isSel?10:7.5;
    s+=`<g data-h="${target}" style="cursor:pointer"${dim?' opacity=".35"':''}><circle cx="${x}" cy="${y}" r="${r(rr)}" fill="var(--${z.t})" stroke="${dia?'var(--gold)':'#fff'}" stroke-width="${r(dia?3:1.5)}"/>${list.length>1?`<text x="${x}" y="${y+3.5*q}" text-anchor="middle" style="font-size:${r(10)}px">${list.length}</text>`:''}</g>`;
    obs.push([x-rr*q,y-rr*q,x+rr*q,y+rr*q]);
    if(!dim&&best&&best.best&&(k>1.4||isSel||dia))labels.push({x,y,t:f1(best.best.Score)+(dia?' ◆':''),pri:isSel?100:(dia?40:10)+best.best.Score/1e4,cls:dia?'dia':'',g:rr+3})}
  // 5) manadas en camino: en su posición estimada, con una flecha hacia la zona a la que van
  if(ui.lHerds&&st)for(const o of H){const p=P.get(o);if(!p||!p.mov)continue;const isSel=o===selH,dim=!!selH&&!isSel;
    const[x,y]=toImg(p.x,p.z),[bx,by]=toImg(p.B.x,p.B.z),L=Math.hypot(bx-x,by-y)||1,ux=(bx-x)/L,uy=(by-y)/L,rr=isSel?9:6,dia=!!o.dia;
    s+=`<g data-h="${o.i}" style="cursor:pointer"${dim?' opacity=".35"':''}>${isSel?`<circle cx="${x}" cy="${y}" r="${r(16)}" fill="var(--${p.B.t})" opacity=".25"/>`:''}<circle cx="${x}" cy="${y}" r="${r(rr)}" fill="var(--${p.B.t})" stroke="${dia?'var(--gold)':'#fff'}" stroke-width="${r(dia?3:1.5)}" stroke-dasharray="${r(3)} ${r(2)}"/>${arrowSvg(x+ux*rr*q,y+uy*rr*q,x+ux*(rr+26)*q,y+uy*(rr+26)*q,q,'#fff',.95,1.4,false)}</g>`;
    obs.push([x-rr*q,y-rr*q,x+rr*q,y+rr*q]);
    if(!dim&&(isSel||(o.best&&(k>1.4||dia))))labels.push({x,y,t:isSel?'ahora (estimado)':f1(o.best.Score)+(dia?' ◆':''),pri:isSel?100:(dia?40:10),cls:dia&&!isSel?'dia':'',g:rr+3})}
  // 6) manada elegida: dónde cruzarla en su próximo trayecto
  if(selH){const ic=intercept(P.get(selH),ui.h,sp,selH);if(ic&&ic.d>40){const[x,y]=toImg(ic.x,ic.z),[px,py]=player?toImg(player.x,player.z):[x,y];
    s+=`<line x1="${px}" y1="${py}" x2="${x}" y2="${y}" stroke="#fff" stroke-opacity=".7" stroke-width="${r(1.4)}" stroke-dasharray="${r(3)} ${r(4)}"/><rect x="${x-5*q}" y="${y-5*q}" width="${10*q}" height="${10*q}" transform="rotate(45 ${x} ${y})" fill="#fff" stroke="#000" stroke-width="${r(1.2)}"/>`;
    obs.push([x-6*q,y-6*q,x+6*q,y+6*q]);labels.push({x,y,t:'cruce ~'+hh(ic.when),pri:90})}}
  if(ui.lGrid){const st=1000;for(let x=Math.ceil(-11800/st)*st;x<=-3400;x+=st){const[a]=toImg(x,0);s+=`<line x1="${a}" y1="0" x2="${a}" y2="939" stroke="#fff" stroke-opacity=".25" stroke-width="${r(1)}"/><text x="${a+3}" y="${12/Math.sqrt(k)+4}" style="font-size:${r(10)}px">X ${x}</text>`}for(let z=Math.ceil(4900/st)*st;z<=13300;z+=st){const[,b]=toImg(0,z);s+=`<line x1="0" y1="${b}" x2="1058" y2="${b}" stroke="#fff" stroke-opacity=".25" stroke-width="${r(1)}"/><text x="4" y="${b-3}" style="font-size:${r(10)}px">Z ${z}</text>`}}
  if(gotoPin){const[x,y]=toImg(gotoPin[0],gotoPin[1]);const q=10/Math.sqrt(k);s+=`<circle cx="${x}" cy="${y}" r="${q}" fill="none" stroke="#ff3b3b" stroke-width="${r(3)}"/><line x1="${x-q*1.6}" y1="${y}" x2="${x+q*1.6}" y2="${y}" stroke="#ff3b3b" stroke-width="${r(2)}"/><line x1="${x}" y1="${y-q*1.6}" x2="${x}" y2="${y+q*1.6}" stroke="#ff3b3b" stroke-width="${r(2)}"/><text x="${x+q*1.8}" y="${y-q}" style="font-size:${r(12)}px">${fmtXZ(gotoPin[0],gotoPin[1])}</text>`}
  if(meas){const P=meas.map(w=>toImg(w[0],w[1]));P.forEach(p=>{s+=`<circle cx="${p[0]}" cy="${p[1]}" r="${r(5)}" fill="#fff" stroke="#000" stroke-width="${r(1.5)}"/>`});if(P.length===2){const d=Math.hypot(meas[1][0]-meas[0][0],meas[1][1]-meas[0][1]);s+=`<line x1="${P[0][0]}" y1="${P[0][1]}" x2="${P[1][0]}" y2="${P[1][1]}" stroke="#fff" stroke-width="${r(2.5)}" stroke-dasharray="6 4"/><text x="${(P[0][0]+P[1][0])/2+6}" y="${(P[0][1]+P[1][1])/2-6}" style="font-size:${r(13)}px">${Math.round(d)} m</text>`}}
  if(ui.lMarks)for(const m of marks.m){const x=m.x/100*1058,y=m.y/100*939;const lab=(m.k||'').slice(0,2).toUpperCase();s+=`<g data-mk="${esc(m.id)}" style="cursor:pointer"><rect x="${x-9/Math.sqrt(k)}" y="${y-9/Math.sqrt(k)}" width="${18/Math.sqrt(k)}" height="${18/Math.sqrt(k)}" rx="${r(4)}" fill="#1f3a8a" stroke="#fff" stroke-width="${r(1.5)}"/><text x="${x}" y="${y+4/Math.sqrt(k)}" text-anchor="middle" style="font-size:${r(9)}px">${esc(lab)}</text></g>`}
  // navegación: línea desde tu posición hasta el destino
  if(ui.nav){const[tx,ty]=toImg(ui.nav.x,ui.nav.z);if(player){const[px,py]=toImg(player.x,player.z);s+=`<line x1="${px}" y1="${py}" x2="${tx}" y2="${ty}" stroke="var(--acc)" stroke-width="${r(2.6)}" stroke-linecap="round" stroke-dasharray="${r(9)} ${r(5)}"/>`}
    s+=`<circle cx="${tx}" cy="${ty}" r="${r(10)}" fill="none" stroke="var(--acc)" stroke-width="${r(3)}"/><circle cx="${tx}" cy="${ty}" r="${r(2.6)}" fill="var(--acc)"/>`}
  if(ui.lMe&&player){const[x,y]=toImg(player.x,player.z);const q=11/Math.sqrt(k);s+=`<polygon points="${x},${y-q} ${x+q*.85},${y+q*.7} ${x-q*.85},${y+q*.7}" fill="var(--acc)" stroke="#fff" stroke-width="${r(2)}"/><text x="${x+q}" y="${y-q*.4}" style="font-size:${r(12)}px">Tú</text>`}
  if(window.GNR&&window.GNR.extraSvg){try{s+=window.GNR.extraSvg({toImg,k,r})}catch(e){}}
  s+=placeLabels(labels,obs,q);
  ov.innerHTML=s;updNav();postHerdEstimate();
}

// ---- navegación ----
function setNav(x,z){ui.nav={x:Math.round(x),z:Math.round(z)};saveUi();draw();msg('Navegando a '+fmtXZ(x,z))}
function clearNav(){ui.nav=null;saveUi();draw()}
function updNav(){const b=$('navb');if(!b)return;if(!ui.nav){b.hidden=true;return}b.hidden=false;
  const off='<button type="button" data-navoff aria-label="Quitar navegación" title="Quitar navegación">✕</button>';
  if(!player){b.innerHTML=`<span class="navd">🧭 ${fmtXZ(ui.nav.x,ui.nav.z)}</span><small>Carga tu posición (playerinformation_adf) para ver distancia y rumbo.</small>${off}`;return}
  const dx=ui.nav.x-player.x,dz=ui.nav.z-player.z,d=Math.hypot(dx,dz),br=bearing(dx,dz);
  b.innerHTML=`<span class="navd">🧭 ${d<40?'Llegaste':`${fmtDist(d)} · ${br.a}° ${br.d}`}</span><small>Desde tu posición de hace ${agoTxt(player.when)}</small>${off}`}
setInterval(updNav,5000);

// ---- panels ----
function renderClock(){const eh=effH(ui.h),adv=+ui.adv||0;if(sel!==null&&Z&&slotAt(ui.sp,eh)!==renderDetail.si)renderDetail();const sp=ui.sp,i=Z?slotAt(sp,eh):-1,sl=Z?Z.sp[sp].slots[i]:null;$('clock').textContent=hh(ui.h);$('hour').value=ui.h;const hi=$('hourIn');if(hi&&hi.ownerDocument.activeElement!==hi)hi.value=hh(ui.h);
  const ns=sl?Z.sp[sp].slots[nextSlot(sp,i)]:null;const left=sl?wrap(sl[2]-eh):0;const dl=$('detLeft');if(dl&&sl)dl.textContent=realMin(left);updEta();renderGameClk();
  $('doing').innerHTML=sl?`<span class="pill" style="background:var(--${sl[0]})">${TN[sl[0]]}</span> <small>${hh(sl[1])}–${hh(sl[2])}</small>${ns?`<br><small class="mute">Luego ${TN[ns[0]].toLowerCase()}${adv?` (llegan ~${hh(wrap(ns[1]-adv))})`:''} · en ${realMin(left)} reales</small>`:''}`:''}
// la hora que guardó el juego en playerinformation_adf, proyectada a ahora (×4); el usuario decide si usarla
function renderGameClk(){const el=$('gameClk');if(!el)return;if(gameHour==null||!player||Date.now()-player.when>3*3600e3){el.hidden=true;return}el.hidden=false;
  const est=wrap(gameHour+(Date.now()-player.when)/1000*4/3600);$('gcTxt').innerHTML=`El juego guardó las <b>${hh(gameHour)}</b> hace ${agoTxt(player.when)}: ahora serían ≈ <b>${hh(est)}</b>.`}
// ¿estás dentro de esta zona? (casillas de 32 m con un margen; sin forma, distancia al centro)
function inZone(z,x,zc,m){const a=z.a,g=Z.grid;if(!g||!a||a.length<7)return Math.hypot(x-z.x,zc-z.z)<=m+60;
  for(let i=0;i<a[6].length;i+=2){const c=a[4]+parseInt(a[6][i],36),f=a[5]+parseInt(a[6][i+1],36);const x0=g.x0+c*g.s,z0=g.z0+f*g.s;
    const dx=Math.max(x0-x,0,x-(x0+g.s)),dz=Math.max(z0-zc,0,zc-(z0+g.s));if(Math.hypot(dx,dz)<=m)return true}return false}
// si estás en una zona del recorrido de la manada elegida: cuánto falta (tiempo real) para que llegue y a qué distancia está
function updEta(){const el=$('detEta');if(!el)return;el.classList.remove('soft');const o=sel!==null?herdsOf(ui.sp)[sel]:null;if(!o||!player){el.hidden=true;return}
  const sp=ui.sp,zi=zoneIndex(sp),sl=Z.sp[sp].slots,seq=o.g.NeedZonePathGuids,n=seq.length,adv=+ui.adv||0,eh=effH(ui.h),si=slotAt(sp,eh);if(si<0){el.hidden=true;return}
  const cur=zi.get(seq[si]),hp=herdPos(sp,o,ui.h)||cur;const d=hp?Math.round(Math.hypot(hp.x-player.x,hp.z-player.z)):null;const M=50;
  if(cur&&!(hp&&hp.mov)&&inZone(cur,player.x,player.z,M)){el.hidden=false;el.innerHTML=`📍 Estás en la zona donde debería estar la manada #${o.i+1} ahora (hasta ~${hh(wrap(sl[si][2]-adv))} del juego, ${realMin(wrap(sl[si][2]-eh))} reales).`;return}
  for(let k=1;k<n;k++){const j=(si+k)%n,z=zi.get(seq[j]);if(!z||z===cur||!inZone(z,player.x,player.z,M))continue;
    const left=wrap(sl[j][1]-adv-ui.h);el.hidden=false;
    el.innerHTML=`📍 La manada #${o.i+1} está a <b>${realMin(left)} reales</b> de llegar a donde estás (llega ~${hh(wrap(sl[j][1]-adv))} del juego, a ${({F:'comer',D:'beber',R:'descansar'})[z.t]}) y ahora está a <b>${fmtDist(d)}</b> de ti.`;return}
  el.hidden=false;el.classList.add('soft');el.innerHTML=`<span>Párate en una de sus zonas para ver cuánto falta para que llegue. Ahora está a ${fmtDist(d)} de ti.</span>`}
// ficha: dónde va ahora (si está en camino) y dónde cruzarla
const actBtns=(x,z)=>`<span class="acts"><button type="button" data-copy="${Math.round(x)} ${Math.round(z)}" title="Copiar coordenadas" aria-label="Copiar coordenadas">📋</button><button type="button" data-nav="${Math.round(x)} ${Math.round(z)}" title="Navegar aquí" aria-label="Navegar aquí">🧭</button></span>`;
function updPos(){const el=$('detPos');if(!el)return;const o=sel!==null?herdsOf(ui.sp)[sel]:null;if(!o){el.innerHTML='';return}
  const p=herdPos(ui.sp,o,ui.h);if(!p){el.innerHTML='';return}let s='';
  const nl=$('detNowL');if(nl){nl.textContent=p.mov?'Salió de aquí':'Ahora';$('detNow').classList.toggle('left',!!p.mov)}
  if(p.mov)s+=`<div class="zline move"><div><small>En camino · ${Math.round(p.f*100)} % del trayecto · llega ~${hh(p.arr)} (en ${realMin(wrap(p.arr-ui.h))} reales)</small><span class="pill" style="background:var(--${p.B.t})">Va a ${({F:'comer',D:'beber',R:'descansar'})[p.B.t]}</span> <b>≈ ${fmtXZ(p.x,p.z)}</b>${player?` · a ${fmtDist(Math.hypot(p.x-player.x,p.z-player.z))} de ti`:''}</div>${actBtns(p.x,p.z)}</div>`;
  const ic=intercept(p,ui.h,ui.sp,o);
  if(ic)s+=ic.d<=40?`<p class="eta">🎯 Estás sobre su ruta: pasa por aquí ~${hh(ic.when)} del juego (en ${realMin(ic.inH)} reales).</p>`
    :`<div class="zline icpt"><div><small>Para cruzarla · ${ic.t<=.01?'sale de esa zona':ic.t>=.99?'llega a esa zona':'pasa'} ~${hh(ic.when)} del juego (en ${realMin(ic.inH)} reales)</small><b>${fmtXZ(ic.x,ic.z)}</b> · a ${fmtDist(ic.d)} de ti</div>${actBtns(ic.x,ic.z)}</div>`;
  el.innerHTML=s}
function renderDetail(){
  const box=$('detail');const H=herdsOf(ui.sp);const o=sel!==null?H[sel]:null;if(!o){box.hidden=true;return}
  const sp=ui.sp,zi=zoneIndex(sp),sl=Z.sp[sp].slots,eh=effH(ui.h),adv=+ui.adv||0,si=slotAt(sp,eh);const cur=zi.get(o.g.NeedZonePathGuids[si]);
  const rows=o.g.NeedZonePathGuids.map((id,j)=>{const z=zi.get(id);if(!z)return'';const t=sl[j];return`<tr class="${j===si?'now':''}"><td>${hh(t[1])}–${hh(t[2])}<br><span class="pill" style="background:var(--${t[0]});font-size:11px;padding:0 8px">${TN[t[0]]}</span></td><td>X ${Math.round(z.x)}<br>Z ${Math.round(z.z)}</td><td><button type="button" data-copy="${Math.round(z.x)} ${Math.round(z.z)}" title="Copiar coordenadas" aria-label="Copiar coordenadas">📋</button> <button type="button" data-nav="${Math.round(z.x)} ${Math.round(z.z)}" title="Navegar aquí" aria-label="Navegar aquí">🧭</button></td></tr>`}).join('');
  const an=[...o.g.Animals].sort((a,b)=>b.Score-a.Score).map(a=>`<li>${a.Gender===1?'♂ macho':'♀ hembra'} · ${Math.round(a.Weight)} kg${a.Gender===1?` · ${f1(a.Score)}${a.Score>=DIAMOND_TROPHY_SCORES[sp]?' <b class="dia">◆ diamante</b>':''}`:''}</li>`).join('');
  renderDetail.si=si;box.hidden=false;
  box.innerHTML=`<div class="row" style="justify-content:space-between;flex-wrap:nowrap;align-items:flex-start"><h3 style="margin:0;flex:1">${esc(SP[sp].n)} · manada #${o.i+1}</h3><button type="button" id="detClose" aria-label="Cerrar ficha">✕</button></div>
  ${cur?`<div class="zline now" id="detNow"><div><small><span id="detNowL">Ahora</span> · ${hh(sl[si][1])}–${hh(sl[si][2])}</small><span class="pill" style="background:var(--${sl[si][0]})">${TN[sl[si][0]]}</span> <b>${fmtXZ(cur.x,cur.z)}</b></div><span class="acts"><button type="button" data-copy="${Math.round(cur.x)} ${Math.round(cur.z)}" title="Copiar coordenadas" aria-label="Copiar coordenadas">📋</button><button type="button" data-nav="${Math.round(cur.x)} ${Math.round(cur.z)}" title="Navegar aquí" aria-label="Navegar aquí">🧭</button></span></div>`:''}
  <div id="detPos"></div>
  ${(()=>{const ni=nextSlot(sp,si);if(ni<0||!cur)return'';const nz=zi.get(o.g.NeedZonePathGuids[ni]),t=sl[ni];if(!nz)return'';const same=nz===cur;const d=Math.round(Math.hypot(nz.x-cur.x,nz.z-cur.z));
    return`<div class="zline"><div><small>Luego · ${hh(t[1])}–${hh(t[2])}${adv?` · llegan ~${hh(wrap(t[1]-adv))}`:''} · en <span id="detLeft">${realMin(wrap(sl[si][2]-eh))}</span> reales</small><span class="pill" style="background:var(--${t[0]})">${TN[t[0]]}</span> ${same?'en la misma zona':`<b>${fmtXZ(nz.x,nz.z)}</b> · a ${fmtDist(d)}`}</div>${same?'':`<span class="acts"><button type="button" data-copy="${Math.round(nz.x)} ${Math.round(nz.z)}" title="Copiar coordenadas" aria-label="Copiar coordenadas">📋</button><button type="button" data-nav="${Math.round(nz.x)} ${Math.round(nz.z)}" title="Navegar aquí" aria-label="Navegar aquí">🧭</button></span>`}</div>`})()}
  <p id="detEta" class="eta" hidden></p>
  <table class="zt">${rows}</table>
  <details style="margin-top:8px"><summary>${o.n} ${o.n===1?'animal':'animales'} (${o.m} ♂)</summary><ul class="ani">${an}</ul></details>`;
  updPos();updEta();
}
$('detail').onclick=async e=>{if(e.target.id==='detClose'){sel=null;renderHerds();draw();return}
  const nv=e.target.closest('[data-nav]');if(nv){const[x,z]=nv.dataset.nav.split(' ').map(Number);setNav(x,z);return}
  const b=e.target.closest('[data-copy]');if(!b)return;const [x,z]=b.dataset.copy.split(' ');const txt=`X ${x}, Z ${z}`;
  const t0=b.dataset.t||(b.dataset.t=b.textContent);try{await navigator.clipboard.writeText(txt);b.textContent='✓'}catch(err){$('gx').value=x;$('gz').value=z;b.textContent='En «Ir»'}setTimeout(()=>{b.textContent=t0},1500)};
function renderHerds(){renderDetail();
  const sp=ui.sp,H=herdsOf(sp),populationCount=H.reduce((total,o)=>total+o.n,0);$('herdHint').textContent=save?(H.length?`${H.length} manadas · ${populationCount} ejemplares guardados de ${SP[sp].n}. Diamante desde ${f1(DIAMOND_TROPHY_SCORES[sp])}.`:'Esta especie no aparece en la partida cargada.'):'Carga tu partida para ver tus manadas.';
  const L=[...H].sort(ui.sort==='n'?(a,b)=>b.n-a.n:ui.sort==='i'?(a,b)=>a.i-b.i:(a,b)=>(b.best?b.best.Score:-1)-(a.best?a.best.Score:-1));
  $('herds').innerHTML=L.map(o=>`<button type="button" class="herd${o.i===sel?' sel':''}" data-herd="${o.i}"><b class="n">#${o.i+1}</b><span>${o.n} ${o.n===1?'animal':'animales'} · ${o.m} ♂${o.best?`<br><small>mejor ♂ ${Math.round(o.best.Weight)} kg</small>`:''}</span><span class="sc${o.dia?' dia':''}">${o.best?f1(o.best.Score):'—'}${o.dia?'<br><small class="dia">◆ diamante</small>':''}</span></button>`).join('');
}
$('herds').onclick=e=>{const b=e.target.closest('[data-herd]');if(!b)return;sel=+b.dataset.herd;renderHerds();postHerdEstimate(true);const o=herdsOf(ui.sp)[sel],z=herdPos(ui.sp,o,ui.h);if(z){const[x,y]=toImg(z.x,z.z);$('coordMsg').textContent=`Manada #${o.i+1} ahora${z.mov?' (en camino)':''}: ${fmtXZ(z.x,z.z)}`;centerOn(x,y,3)}else draw()};
function renderTrophies(){
  $('trophyHint').hidden=!!save;
  $('tt').innerHTML=Object.entries(SP).map(([k,v])=>{const H=herdsOf(k);const all=H.flatMap(o=>o.g.Animals);const males=all.filter(a=>a.Gender===1);const threshold=DIAMOND_TROPHY_SCORES[k];const best=males.reduce((b,a)=>a.Score>(b?b.Score:-1)?a:b,null);const nd=males.filter(a=>a.Score>=threshold).length;const pct=best?Math.min(100,best.Score/threshold*100):0;
    return`<tr><td><b>${v.n}</b>${v.go?'<span class="go">Gran Uno</span>':''}</td><td class="num">${save?H.length:'—'}</td><td class="num">${save?all.length:'—'}</td><td>${best?`<b>${f1(best.Score)}</b> <small>· ${Math.round(best.Weight)} kg</small><div class="bar"><i style="width:${pct}%;${pct>=100?'background:var(--gold)':''}"></i></div>`:'—'}</td><td class="num">${f1(threshold)}</td><td class="num">${save?(nd?`<b class="dia">◆ ${nd}</b>`:'0'):'—'}</td></tr>`}).join('')}
function renderSched(){if(!Z)return;const sn=$('schedNote');if(sn)sn.innerHTML=!calib?'Para comprobar estos horarios con tu partida, carga también <b>found_need_zones_adf</b> (la lectura automática lo hace sola).':!calib.n?'Todavía no descubres zonas en Goodnight Ranch: cuando el juego marque una en el mapa, la app comprobará su horario.':calib.diff.length?`Comprobado con ${calib.n} zonas descubiertas. Se corrigieron con la hora del juego: ${esc(calib.diff.join('; '))}.`:`✓ Comprobado con ${calib.n} zonas descubiertas en tu partida: los horarios coinciden.`;
  $('st').innerHTML=Object.entries(SP).sort((a,b)=>a[1].n.localeCompare(b[1].n)).map(([k,v])=>{const sl=Z.sp[k].slots;const bars=sl.map(s=>`<i title="${TN[s[0]]} ${hh(s[1])}–${hh(s[2])}" style="position:absolute;left:${s[1]/24*100}%;width:${(s[2]-s[1])/24*100}%;top:0;bottom:0;background:var(--${s[0]});border-right:1px solid var(--panel)"></i>`).join('');
    const d=sl.filter(s=>s[0]==='D');return`<tr><td><b>${v.n}</b></td><td class="num">${v.c}</td><td><div style="position:relative;height:16px;border-radius:4px;overflow:hidden;background:var(--line)">${bars}</div></td><td>${d.length?d.map(s=>hh(s[1])+'–'+hh(s[2])).join(', '):'No bebe'}</td><td>${v.cal}</td></tr>`}).join('')}
function refresh(){renderClock();renderHerds();renderTrophies();draw();
}

// ---- controls ----
const bindChk=id=>{$(id).checked=!!ui[id];$(id).onchange=e=>{ui[id]=e.target.checked?1:0;saveUi();draw()}};
['lHerds','lNext','lRoads','lAll','lSpawn','lMe','lMarks','lGrid'].forEach(bindChk);
const applyBase=()=>{$('base').value=ui.base;$('map').style.display=ui.base==='relief'?'none':'';$('map').style.opacity=ui.base==='mix'?'.5':'1';$('relief').style.display=$('reliefBg').style.display=ui.base==='game'?'none':'';if(Z)apply()};
$('base').onchange=e=>{ui.base=e.target.value;saveUi();applyBase();draw()};applyBase();
$('sp').value=ui.sp;$('sp').onchange=e=>{ui.sp=e.target.value;sel=null;saveUi();refresh()};
$('sort').value=ui.sort;$('sort').onchange=e=>{ui.sort=e.target.value;saveUi();renderHerds()};
function setHour(v){ui.h=wrap(v);if(live){live={h0:ui.h,t0:Date.now()};ui.live=live;lastSlot=-1}saveUi();renderClock();draw()}
$('hour').oninput=e=>setHour(+e.target.value);
// hora exacta escrita a mano (HH:MM); si el reloj sigue al juego, sigue avanzando desde ahí
$('hourIn').onchange=e=>{const m=/^(\d{1,2}):(\d{2})/.exec(e.target.value);if(m)setHour(+m[1]+ +m[2]/60)};
let live=null,liveT=null,lastSlot=-1,lastDraw=0;
$('adv').value=String(+ui.adv||0);$('adv').onchange=e=>{ui.adv=+e.target.value;saveUi();refresh()};
$('vel').value=String(+ui.vel||1);$('vel').onchange=e=>{ui.vel=+e.target.value;saveUi();refresh()};
$('autoClk').checked=!!ui.autoClk;$('autoClk').onchange=e=>{ui.autoClk=e.target.checked?1:0;saveUi();if(ui.autoClk){lastSync=0;autoSyncClock()}};
$('useGameClk').onclick=()=>{if(gameHour==null||!player)return;if(playing)$('play').click();$('live').onclick(null,{h0:gameHour,t0:player.when});msg('Reloj ajustado a la hora guardada por el juego')};
$('navb').onclick=e=>{if(e.target.closest('[data-navoff]'))clearNav()};
function tickLive(){if(!live)return;ui.h=((live.h0+(Date.now()-live.t0)/1000*4/3600)%24+24)%24;renderClock();const si=slotAt(ui.sp,effH(ui.h));if(si!==lastSlot||Date.now()-lastDraw>5000){lastSlot=si;lastDraw=Date.now();draw();if(sel!==null)updPos()}}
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
    let livePollTimer=null,livePollInFlight=false,livePollPending=false,livePollForceRefresh=false;
    const pollLive=async()=>{
      if(livePollInFlight){livePollPending=true;return}
      livePollTimer=null;
      livePollInFlight=true;
      const forceRefresh=livePollForceRefresh;
      livePollForceRefresh=false;
      try{
        const session=window.GNR.getSessionInfo&&window.GNR.getSessionInfo();
        if(session&&session.code&&!session.host){
          try{
            const url=`${LIVE_API_BASE}/api/live${forceRefresh?'?refresh=1':''}`;
            const r=await fetch(url,{cache:'no-store'});
            if(!r.ok)throw new Error(`HTTP ${r.status}`);
            const d=await r.json();
            if(!d.ok)throw new Error(d.error||'Lectura local no disponible');
            setLivePlayerPosition(d.player);
          }catch(e){
            setLivePlayerPosition(null);
          }
          if(!liveAnimals.length&&!lastLiveSnapshot)$('liveStatus').textContent='Esperando los animales en vivo del anfitrión…';
          return;
        }
        try{
          const url=`${LIVE_API_BASE}/api/live${forceRefresh?'?refresh=1':''}`;
          const r=await fetch(url,{cache:'no-store'});
          if(!r.ok)throw new Error(`HTTP ${r.status}`);
          const d=await r.json();
          if(!d.ok)throw new Error(d.error||'Lectura no disponible');
          const snapshot={ok:true,count:d.count,updated:d.updated,animals:Array.isArray(d.animals)?d.animals:[],fallStateAuthoritative:d.fallStateAuthoritative===true,player:d.player||null,player_error:d.player_error||''};
          setLocalLiveSnapshot(snapshot);
          if(window.GNR.publishLiveSnapshot){
            Promise.resolve(window.GNR.publishLiveSnapshot(snapshot)).catch(error=>{
              console.error('No se pudo compartir la lectura de animales:',error);
              $('liveStatus').textContent='Lectura local activa, pero no se pudo compartir con la sesión.';
            });
          }
        }catch(e){
          const detail=e instanceof TypeError
            ? `No se pudo conectar al lector. Comprueba que esté abierto y permite el acceso a 127.0.0.1 para ${location.origin}; en Chrome/Brave 145+ activa “Apps en el dispositivo” (no basta “Red local”).`
            : `${e.message||'Lector no disponible'}; ejecuta tools\\live_animals.bat`;
          const snapshot={ok:false,count:0,updated:Math.floor(Date.now()/1000),animals:[],player:null,player_error:'',error:detail};
          setLocalLiveSnapshot(snapshot);
          if(window.GNR.publishLiveSnapshot){
            Promise.resolve(window.GNR.publishLiveSnapshot(snapshot)).catch(error=>{
              console.error('No se pudo compartir el estado del lector:',error);
            });
          }
        }
      }finally{
        livePollInFlight=false;
        const delay=livePollPending?0:1500;
        livePollPending=false;
        livePollTimer=setTimeout(pollLive,delay);
      }
    };
    requestLiveRefresh=()=>{
      livePollForceRefresh=true;
      if(livePollTimer)clearTimeout(livePollTimer);
      if(livePollInFlight){livePollPending=true;return}
      pollLive();
    };
    pollLive();
    Object.assign(window.GNR,{loadFiles,msgSave,draw,ui,refresh,
      setLive:on=>{if(on&&!live)$('live').onclick();if(!on&&live)$('live').onclick()},isLive:()=>!!live,getLive:()=>live,
      setClock:(st)=>{ if(st.live){if(live)clearInterval(liveT);$('live').onclick(null,{h0:st.h0,t0:st.t0})}else{if(live)$('live').onclick();ui.h=st.h;renderClock();draw()} },
      receiveLiveSnapshot:setLiveSnapshot,
      refreshLiveSnapshot:requestLiveRefresh,
      getPopBuf:()=>popBuf,getPlayer:()=>player,setLivePlayerPosition,setManualPlayerPosition,pick:cb=>{pickCb=cb;vp.classList.add('add')},toImg,centerOn,
      ready:true});document.dispatchEvent(new Event('gnr-ready'));
  }catch(e){$('status').textContent='No se pudieron cargar las zonas del mapa. Recarga la página.'}
})();
