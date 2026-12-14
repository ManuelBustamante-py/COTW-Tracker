// Lector ADF (Apex Engine) para partidas de theHunter: Call of the Wild. Se ejecuta en el navegador.
const PRIM={0x0ca2821d:['u8',1],0x580d0a62:['i8',1],0x86d152bd:['u16',2],0xd13fcf93:['i16',2],0x075e4e4f:['u32',4],0x192fe633:['i32',4],0xa139e01f:['u64',8],0xaf41354f:['i64',8],0x7515a207:['f32',4],0xc609f663:['f64',8]};
async function unpackSave(buf){
  let u=new Uint8Array(buf);
  if(u[0]===83&&u[1]===65&&u[2]===86&&u[3]===69){
    const ds=new DecompressionStream('deflate');
    const out=await new Response(new Blob([u.slice(32)]).stream().pipeThrough(ds)).arrayBuffer();
    u=new Uint8Array(out);
  }
  for(let i=0;i<u.length-4;i++){if(u[i]===32&&u[i+1]===70&&u[i+2]===68&&u[i+3]===65)return u.slice(i)}
  throw new Error('No es un archivo ADF');
}
function parseADF(u){
  const dv=new DataView(u.buffer,u.byteOffset,u.byteLength);
  const U=o=>dv.getUint32(o,true),Q=o=>Number(dv.getBigUint64(o,true));
  const ninst=U(8),oinst=U(12),ntype=U(16),otype=U(20),nname=U(32),oname=U(36);
  const names=[];let p=oname+nname;const td=new TextDecoder('latin1');
  for(let i=0;i<nname;i++){const L=u[oname+i];names.push(td.decode(u.subarray(p,p+L)));p+=L+1}
  const types=new Map();p=otype;
  for(let i=0;i<ntype;i++){
    const meta=U(p),size=U(p+4),th=U(p+12),name=names[Q(p+16)],eth=U(p+28),elen=U(p+32);p+=36;
    const cnt=U(p);p+=4;const t={meta,size,name,eth,elen};
    if(meta===1){t.m=[];for(let k=0;k<cnt;k++){t.m.push({n:names[Q(p)],th:U(p+8),off:U(p+16)&0xffffff});p+=32}}
    else if(meta===8){p+=cnt*12}
    types.set(th,t);
  }
  const esz=th=>PRIM[th]?PRIM[th][1]:types.get(th).size;
  function prim(th,o){switch(PRIM[th][0]){case'u8':return u[o];case'i8':return dv.getInt8(o);case'u16':return dv.getUint16(o,true);case'i16':return dv.getInt16(o,true);case'u32':return U(o);case'i32':return dv.getInt32(o,true);case'u64':return Q(o);case'i64':return Number(dv.getBigInt64(o,true));case'f32':return dv.getFloat32(o,true);case'f64':return dv.getFloat64(o,true)}}
  function read(th,base,off,skip){
    if(PRIM[th])return prim(th,base+off);
    const t=types.get(th);if(!t)return null;
    if(t.meta===1){const o={};for(const m of t.m){const mt=types.get(m.th);if(skip&&skip.has(m.n)){o[m.n]=null;continue}o[m.n]=(mt&&mt.meta===7)?null:read(m.th,base,off+m.off,skip)}return o}
    if(t.meta===3){const ao=U(base+off),n=Q(base+off+8),s=esz(t.eth),a=new Array(n);for(let k=0;k<n;k++)a[k]=read(t.eth,base,ao+k*s,skip);return a}
    if(t.meta===4){const s=esz(t.eth),a=[];for(let k=0;k<t.elen;k++)a.push(read(t.eth,base,off+k*s,skip));return a}
    if(t.meta===8||t.meta===9)return U(base+off);
    return null;
  }
  const insts=[];p=oinst;for(let i=0;i<ninst;i++){insts.push({th:U(p+4),off:U(p+8)});p+=24}
  return skip=>read(insts[0].th,insts[0].off,0,skip);
}
async function readSaveFile(buf,skip){return parseADF(await unpackSave(buf))(skip?new Set(skip):null)}
export { readSaveFile };
