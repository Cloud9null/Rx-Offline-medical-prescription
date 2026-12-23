(function(){
'use strict';
const $=s=>document.querySelector(s),enc=new TextEncoder();
function esc(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function b64ToBytes(s){const x=atob(s),a=new Uint8Array(x.length);for(let i=0;i<x.length;i++)a[i]=x.charCodeAt(i);return a}
function unb64url(s){let x=s.replace(/-/g,'+').replace(/_/g,'/');while(x.length%4)x+='=';return b64ToBytes(x)}
function bytesToB64url(bytes){let s='';for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function fmtDateTime(iso){try{return new Intl.DateTimeFormat('es-MX',{day:'2-digit',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(iso))}catch{return iso}}
async function sha256Bytes(data){return new Uint8Array(await crypto.subtle.digest('SHA-256',data instanceof Uint8Array?data:enc.encode(data)))}
async function keyFingerprint(publicJwk){const d=await sha256Bytes(`${publicJwk.x}.${publicJwk.y}`);return Array.from(d.slice(0,8)).map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase().match(/.{1,4}/g).join('-')}
function supabaseConfigured(){const c=window.RX_SUPABASE_CONFIG||{};return /^https:\/\/.+\.supabase\.co$/i.test(String(c.url||''))&&String(c.publishableKey||'').length>20&&!String(c.publishableKey).includes('PASTE_')}
async function decodeToken(raw){if(raw.startsWith('z.')){const bytes=unb64url(raw.slice(2));if(!('DecompressionStream' in window))throw new Error('Este navegador no puede descomprimir el paquete de verificación. Usa Safari, Chrome o Brave actualizado.');const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));return JSON.parse(new TextDecoder().decode(new Uint8Array(await new Response(stream).arrayBuffer())))}if(raw.startsWith('j.'))return JSON.parse(new TextDecoder().decode(unb64url(raw.slice(2))));return JSON.parse(new TextDecoder().decode(unb64url(raw)))}
function expandPacket(packet){if(packet?.v===3||packet?.v===4){const d=packet.d||[],p=packet.p||[],e=packet.e||[];const canonical={v:1,id:packet.i,issuedAt:packet.t,doctor:{name:d[0]||'',role:d[1]||'',license:d[2]||'',university:d[3]||'',address:d[4]||'',phone:d[5]||'',email:d[6]||''},patient:{id:p[0]||'',name:p[1]||'',dob:p[2]||'',age:p[3]??null,sex:p[4]||'',allergies:p[5]||'',weight:p[6]||''},medications:(packet.m||[]).map(x=>({name:x[0]||'',brand:x[1]||'',strength:x[2]||'',dose:x[3]||'',route:x[4]||'',frequency:x[5]||'',duration:x[6]||'',instructions:x[7]||''})),general:packet.g||'',signatureImageSha256:packet.h||'',design:packet.v===4?e:{theme:e[0]||'',primary:e[1]||'',secondary:e[2]||''}};const publicJwk={kty:'EC',crv:'P-256',x:packet.k?.[0]||'',y:packet.k?.[1]||'',ext:true};return {canonical,signature:packet.s||'',publicJwk,algorithm:'ECDSA-P256-SHA256'}}if(packet?.canonical&&packet?.seal)return {canonical:packet.canonical,signature:packet.seal.signature,publicJwk:packet.seal.publicJwk,algorithm:packet.seal.algorithm||'ECDSA-P256-SHA256',claimedHash:packet.seal.hash,claimedFingerprint:packet.seal.keyFingerprint};throw new Error('El enlace no contiene un paquete de verificación válido.')}
async function verifyPacket(packet){const x=expandPacket(packet),canonicalJson=JSON.stringify(x.canonical),calcHash=bytesToB64url(await sha256Bytes(canonicalJson));if(x.claimedHash&&x.claimedHash!==calcHash)return {...x,ok:false,hashOk:false,signatureOk:false,calcHash,fingerprint:await keyFingerprint(x.publicJwk),registryMatch:null,cloud:false};const pub=await crypto.subtle.importKey('jwk',x.publicJwk,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);const signatureOk=await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pub,unb64url(x.signature),enc.encode(canonicalJson));const fingerprint=await keyFingerprint(x.publicJwk);return {...x,ok:signatureOk,hashOk:true,signatureOk,calcHash,fingerprint,registryMatch:null,cloud:false,status:'issued'}}
function status(kind,title,detail,hash){
  $('#statusBox').className='status '+kind;$('#statusBox').textContent=title;
  $('#statusDetail').textContent=detail;
  if(hash&&/^[A-Za-z0-9_-]{43}$/.test(hash)){
    $('#techCard').style.display='block';$('#vHash').textContent=hash;
  }
}
async function init(){
  const raw=location.hash.slice(1);
  history.replaceState(null,'',location.pathname);
  try{
    if(/^t=[A-Za-z0-9_-]{24,128}$/.test(raw)){
      const c=window.RX_SUPABASE_CONFIG;
      const r=await fetch(c.url+'/rest/v1/rpc/verify_prescription',{method:'POST',headers:{apikey:c.publishableKey,'Content-Type':'application/json'},body:JSON.stringify({p_token:raw.slice(2)}),cache:'no-store',credentials:'omit',redirect:'error'});
      if(!r.ok)throw Error();
      const data=await r.json();
      if(!data?.found)return status('warn','Sin registro confirmado','Puede faltar la sincronización. Consulta al emisor.');
      if(data.status==='void')return status('bad','Receta anulada','Consulta al emisor.');
      if(data.registered!==true||data.status!=='issued')throw Error();
      return status('ok','Sello registrado','El resumen coincide con el registro de una clave activa.',data.hash);
    }
    if(/^l(?:[.][A-Za-z0-9_-]{43}){3}[.][A-Za-z0-9_-]{86}$/.test(raw)){
      const [,hash,x,y,sig]=raw.split('.');
      const key=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x,y},{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
      if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,unb64url(sig),enc.encode('medivorix-local:'+hash)))throw Error();
      return status('warn','Sello local válido','Sin registro en la nube. No se confirma la identidad del emisor ni posibles anulaciones.',hash);
    }
    if(/^[jz][.]/.test(raw)){
      const result=await verifyPacket(await decodeToken(raw));
      if(result.ok)return status('warn','Sello anterior válido','Sin confirmación de identidad o anulación.',result.calcHash);
    }
    throw Error();
  }catch{status('bad','No se pudo verificar','Revisa el código, la conexión o consulta al emisor.')}
}
init();
})();
