(function(){
'use strict';
const cfg=window.RX_SUPABASE_CONFIG||{};
const SESSION_KEY='rxOfflineSupabaseSessionV1';
const PRIVATE_BUCKET='rx-emr-private-v1';
let currentUser=null;
let session=null;
let refreshInFlight=null;
let isolated=false;
function isolate(){suspend();isolated=true}
function configured(){return !isolated&&/^https:\/\/.+\.supabase\.co$/i.test(String(cfg.url||''))&&String(cfg.publishableKey||'').length>20&&!String(cfg.publishableKey).includes('PASTE_')}
function base(){return String(cfg.url||'').replace(/\/$/,'')}
function emitAuth(){window.dispatchEvent(new CustomEvent('rx-cloud-auth',{detail:{user:currentUser}}))}
let storageKey=null,epoch=0,revision=0;
const BOX=SESSION_KEY+'.sealed';
function suspend(){
  epoch++;revision++;session=null;currentUser=null;storageKey=null;refreshInFlight=null;
}
function saveSession(s){
  if(isolated)return;
  session=s||null;currentUser=s?.user||null;
  const version=++revision;
  if(!s){try{localStorage.removeItem(BOX);localStorage.removeItem(SESSION_KEY)}catch{}}
  else if(storageKey){
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const plain=new TextEncoder().encode(JSON.stringify(s));
    crypto.subtle.encrypt({name:'AES-GCM',iv},storageKey,plain).then(bytes=>{
      if(version!==revision)return;
      localStorage.setItem(BOX,JSON.stringify({iv:[...iv],data:[...new Uint8Array(bytes)]}));
      localStorage.removeItem(SESSION_KEY);
    }).catch(()=>console.warn('Sesión disponible solo en memoria.'));
  }
  emitAuth();
}
async function unlockSession(key){
  if(isolated)return;
  const generation=epoch;
  const seed=await crypto.subtle.importKey('raw',await crypto.subtle.exportKey('raw',key),'HKDF',false,['deriveKey']);
  const derived=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:new Uint8Array(32),info:new TextEncoder().encode('medivorix-local-auth-v1')},seed,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  if(generation!==epoch)return;
  storageKey=derived;
  if(session){saveSession(session);return}
  try{
    let previous;
    const sealed=JSON.parse(localStorage.getItem(BOX)||'null');
    if(sealed){
      const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(sealed.iv)},derived,new Uint8Array(sealed.data));
      previous=JSON.parse(new TextDecoder().decode(raw));
    }else previous=JSON.parse(localStorage.getItem(SESSION_KEY)||'null');
    if(generation===epoch&&previous?.access_token&&previous?.refresh_token)saveSession(previous);
  }catch{/* No readable session: allow the local vault and require cloud login. */}
}
function apiHeaders(accessToken=null,extra={}){const h={'apikey':cfg.publishableKey,'Accept':'application/json',...extra};if(accessToken)h.Authorization='Bearer '+accessToken;return h}
async function parseResponse(r){const text=await r.text();let body=null;if(text){try{body=JSON.parse(text)}catch{body=text}}if(!r.ok){const detail=body?.details||body?.hint||body?.message||body?.msg||body?.error_description||body?.error||`HTTP ${r.status}`;const code=body?.code?` [${body.code}]`:'';const e=new Error(`${detail}${code}`);e.status=r.status;e.body=body;throw e}return body}
async function request(url,options={}){if(isolated)throw Error('Espacio sin conexión a la nube.');try{return await parseResponse(await fetch(url,{...options,credentials:'omit',cache:'no-store',redirect:'error'}))}catch(err){if(err instanceof TypeError){let endpoint='Supabase';try{endpoint=new URL(url).pathname}catch{}throw new Error(`No se pudo alcanzar ${endpoint}. La bóveda local sigue funcionando.`)}throw err}}
function refreshSession(){
  if(refreshInFlight)return refreshInFlight;
  const generation=epoch;const job=(async()=>{if(!session?.refresh_token)throw new Error('La sesión de Supabase expiró. Inicia sesión otra vez.');const data=await request(base()+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:apiHeaders(null,{'Content-Type':'application/json'}),body:JSON.stringify({refresh_token:session.refresh_token})});const next={...data,expires_at:Date.now()+Number(data.expires_in||3600)*1000};if(generation!==epoch)throw Error('Sesión bloqueada');saveSession(next);return next})();
  refreshInFlight=job;job.finally(()=>{if(refreshInFlight===job)refreshInFlight=null}).catch(()=>{});return job;
}
async function ensureSession(){if(!session)return null;currentUser=session.user||currentUser;const exp=Number(session.expires_at||0);if(exp&&Date.now()>exp-60000){try{await refreshSession()}catch(err){if(!navigator.onLine||!session||![400,401,403].includes(err.status))throw err;saveSession(null);throw err}}return session}
async function accessToken(){const s=await ensureSession();return s?.access_token||null}
async function authUser(retried=false){const token=await accessToken();if(!token)return null;try{const u=await request(base()+'/auth/v1/user',{headers:apiHeaders(token)});if(session?.access_token!==token)throw Error('La sesión cambió');currentUser=u||null;if(session&&u){session.user=u;saveSession(session)}return currentUser}catch(err){if(!retried&&err.status===401&&session?.refresh_token){if(session?.access_token===token)await refreshSession();return authUser(true)}throw err}}
async function init(){if(!configured())return {configured:false,user:null};currentUser=session?.user||null;if(session&&navigator.onLine){try{await authUser()}catch(err){console.warn('Supabase session:',err.message)}}return {configured:true,user:currentUser}}
async function signIn(email,password){const generation=epoch;if(!configured())throw new Error('Supabase todavía no está configurado.');const data=await request(base()+'/auth/v1/token?grant_type=password',{method:'POST',headers:apiHeaders(null,{'Content-Type':'application/json'}),body:JSON.stringify({email,password})});if(!data?.access_token)throw new Error('Supabase no devolvió una sesión válida.');data.expires_at=Date.now()+Number(data.expires_in||3600)*1000;if(generation!==epoch)throw Error('Sesión bloqueada');saveSession(data);return currentUser}
async function signOut(scope='local'){
  if(!['local','others','global'].includes(scope))throw new Error('Alcance de cierre de sesión inválido.');
  try{const token=await accessToken();if(token&&navigator.onLine)await request(`${base()}/auth/v1/logout?scope=${scope}`,{method:'POST',headers:apiHeaders(token)});
  }finally{if(scope!=='others'){epoch++;saveSession(null)}}
}
async function user(){if(!configured())return null;if(!session)return null;if(!navigator.onLine){currentUser=session.user||null;return currentUser}return authUser()}
async function authorizeUser(){
  if(!navigator.onLine)throw new Error('La primera autorización de este dispositivo requiere internet.');
  const u=await authUser(),token=await accessToken();if(!u||!token)throw new Error('Inicia sesión con la cuenta autorizada.');
  const rows=await request(`${base()}/rest/v1/app_authorized_users?select=role,enabled&user_id=eq.${encodeURIComponent(u.id)}&enabled=eq.true&limit=1`,{headers:apiHeaders(token,{'Cache-Control':'no-store'})});
  if(!rows?.[0]?.enabled){const err=new Error('Esta cuenta no está autorizada para Rx Offline EMR.');err.status=403;throw err}
  return {user:u,role:rows[0].role||'authorized',sessionId:currentSessionId()};
}
function jwtPayload(){try{const token=session?.access_token||'';const raw=token.split('.')[1]?.replace(/-/g,'+').replace(/_/g,'/');if(!raw)return null;return JSON.parse(atob(raw+'='.repeat((4-raw.length%4)%4)))}catch{return null}}
function currentSessionId(){return jwtPayload()?.session_id||null}
async function rpc(name,params={},requireAuth=true){let token=requireAuth?await accessToken():null;if(requireAuth&&!token)throw new Error('Inicia sesión en Supabase primero.');const doCall=t=>request(base()+'/rest/v1/rpc/'+encodeURIComponent(name),{method:'POST',headers:apiHeaders(t,{'Content-Type':'application/json'}),body:JSON.stringify(params)});try{return await doCall(token)}catch(err){if(requireAuth&&err.status===401&&session?.refresh_token){await refreshSession();token=await accessToken();return doCall(token)}throw err}}
function encodePath(path){return String(path||'').split('/').map(encodeURIComponent).join('/')}
async function storagePut(path,value,{upsert=false}={}){const token=await accessToken();if(!token)throw new Error('Inicia sesión en Supabase primero.');return request(`${base()}/storage/v1/object/${PRIVATE_BUCKET}/${encodePath(path)}`,{method:'POST',headers:apiHeaders(token,{'Content-Type':'application/json','x-upsert':upsert?'true':'false'}),body:JSON.stringify(value)})}
async function storageGet(path){const token=await accessToken();if(!token)throw new Error('Inicia sesión en Supabase primero.');return request(`${base()}/storage/v1/object/authenticated/${PRIVATE_BUCKET}/${encodePath(path)}`,{headers:apiHeaders(token,{'Cache-Control':'no-store'})})}
function ownerPath(suffix){if(!currentUser?.id)throw new Error('Sesión Supabase requerida.');return `${currentUser.id}/${suffix}`}
async function saveRecoveryEnvelope(envelope){const token=await accessToken();if(!token||!currentUser?.id)throw new Error('Inicia sesión en Supabase primero.');const rows=await request(`${base()}/rest/v1/vault_key_envelopes?on_conflict=user_id`,{method:'POST',headers:apiHeaders(token,{'Content-Type':'application/json','Prefer':'resolution=merge-duplicates,return=representation'}),body:JSON.stringify({user_id:currentUser.id,key_id:envelope.keyId,envelope,updated_at:new Date().toISOString()})});return rows?.[0]||null}
async function hasRecovery(){
  const token=await accessToken();
  if(!token)throw Error('Inicia sesión para consultar la recuperación.');
  const rows=await request(base()+'/rest/v1/vault_key_envelopes?select=key_id&limit=1',{headers:apiHeaders(token)});
  if(!Array.isArray(rows))throw Error('No se pudo consultar la recuperación.');
  return rows.length>0;
}
async function loadRecoveryEnvelope(){const token=await accessToken();if(!token)throw new Error('Inicia sesión en Supabase primero.');const rows=await request(`${base()}/rest/v1/vault_key_envelopes?select=key_id,envelope,updated_at&limit=1`,{headers:apiHeaders(token,{'Cache-Control':'no-store'})});if(!rows?.[0]?.envelope)throw new Error('Esta cuenta todavía no tiene recuperación cifrada configurada.');return rows[0].envelope}
async function uploadVaultSecret(envelope){return storagePut(ownerPath('vault/secret.json'),envelope,{upsert:true})}
async function downloadVaultSecret(){return storageGet(ownerPath('vault/secret.json'))}
async function syncDocumentUploads(vault){
  const docs=vault.emr?.documents||[];let uploaded=0;
  for(const doc of docs){if(!doc?.encryptedContent||doc.objectPath)continue;const path=ownerPath(`documents/${doc.id}.json`);try{await storagePut(path,doc.encryptedContent,{upsert:false})}catch(err){const duplicate=err.status===409||/already.?exists|duplicate/i.test(`${err.message||''} ${JSON.stringify(err.body||{})}`);if(!duplicate)throw err}doc.objectPath=path;doc.storage='cloud_e2ee_v1';doc.cloudUpdatedAt=new Date().toISOString();doc.updatedAt=doc.updatedAt||doc.createdAt;uploaded++}
  return uploaded;
}
async function syncDocumentDownloads(vault){
  const docs=vault.emr?.documents||[];let downloaded=0;
  for(const doc of docs){if(doc?.encryptedContent||!doc?.objectPath)continue;try{doc.encryptedContent=await storageGet(doc.objectPath);doc.storage='cloud_e2ee_v1';downloaded++}catch(err){doc.downloadError=err.message||String(err)}}
  return downloaded;
}
function stripProfile(vault){const profile={...(vault.profile||{})};delete profile.signature;return profile}
function localPatientTime(p){return Date.parse(p?.updatedAt||p?.createdAt||0)||0}
function mergeBundle(vault,bundle){
  if(bundle?.profile){const sig=vault.profile?.signature||null;vault.profile={...vault.profile,...bundle.profile,signature:sig}}
  const byPatient=new Map((vault.patients||[]).map(p=>[p.id,p]));
  for(const remote of bundle?.patients||[]){if(!remote?.id)continue;const local=byPatient.get(remote.id);if(!local){vault.patients.push(remote);byPatient.set(remote.id,remote)}else if(localPatientTime(remote)>localPatientTime(local)){Object.assign(local,remote)}}
  const byRecipe=new Map((vault.recipes||[]).map(r=>[r.id,r]));
  for(const remote of bundle?.recipes||[]){if(!remote?.id)continue;let local=byRecipe.get(remote.id);if(!local){local=remote;vault.recipes.push(local);byRecipe.set(remote.id,local)}else if(remote.status==='void'){local.status='void';local.voidedAt=remote.voidedAt||local.voidedAt;local.voidReason=remote.voidReason||local.voidReason||''}if(local?.seal?.publicToken)local.seal.cloudRegistered=true}
  vault.recipes.sort((a,b)=>String(b.issuedAt||'').localeCompare(String(a.issuedAt||'')));
}
function emrBundle(vault){
  const src=vault.emr||{};
  const names=['encounters','clinicalNotes','noteVersions','diagnoses','observations','allergies','medications','orders','documents','consents','prescriptionLinks','auditEvents'];
  const out={};for(const name of names)out[name]=Array.isArray(src[name])?src[name]:[];
  out.documents=out.documents.map(d=>{const safe={...d};delete safe.dataUrl;delete safe.encryptedContent;delete safe.downloadError;safe.updatedAt=safe.updatedAt||safe.createdAt;return safe});
  return out;
}
function mergeEmrBundle(vault,bundle){
  if(!vault.emr||!bundle)return;
  const merge=window.RxEmrCore?.mergeCollection||((a,b)=>{const m=new Map((a||[]).map(x=>[x.id,x]));for(const x of b||[])if(x?.id&&!m.has(x.id))m.set(x.id,x);return Array.from(m.values())});
  const localNotes=new Map((vault.emr.clinicalNotes||[]).map(x=>[x.id,x]));
  vault.emr.conflicts=Array.isArray(vault.emr.conflicts)?vault.emr.conflicts:[];
  for(const remote of bundle.clinicalNotes||[]){const local=localNotes.get(remote.id);if(local?.status==='final'&&remote.status==='final'&&local.canonicalText&&remote.canonicalText&&local.canonicalText!==remote.canonicalText){if(!vault.emr.conflicts.some(c=>c.entityId===local.id&&c.status==='open'))vault.emr.conflicts.push({id:crypto.randomUUID(),entityType:'clinical_note',entityId:local.id,status:'open',detectedAt:new Date().toISOString(),localHash:local.seal?.hash||'',remoteHash:remote.seal?.hash||'',remoteRecord:remote,resolution:'manual_review_required'});continue}localNotes.set(remote.id,merge(local?[local]:[],[remote])[0])}
  vault.emr.clinicalNotes=Array.from(localNotes.values());
  for(const name of ['encounters','noteVersions','diagnoses','observations','allergies','medications','orders','documents','consents','prescriptionLinks','auditEvents'])vault.emr[name]=merge(vault.emr[name]||[],bundle[name]||[]);
}
function setEmrQueue(vault,status,error=''){
  if(!vault.emr)return;vault.emr.syncQueue=Array.isArray(vault.emr.syncQueue)?vault.emr.syncQueue:[];
  let item=vault.emr.syncQueue.find(x=>x.id==='emr-bundle');if(!item){item={id:'emr-bundle',kind:'emr_bundle',attempts:0};vault.emr.syncQueue.push(item)}
  item.status=status;item.updatedAt=new Date().toISOString();item.lastError=error||'';if(status==='syncing')item.attempts=(item.attempts||0)+1;if(status==='synced'){item.syncedAt=item.updatedAt;item.attempts=0}
}
async function syncEmr(vault){
  if(!vault.emr)return {available:false,skipped:true};setEmrQueue(vault,'syncing');
  try{const bundle=await rpc('emr_sync_bundle',{p_bundle:emrBundle(vault)},true);if(!bundle?.ok)throw new Error('El backend EMR no confirmó la sincronización.');mergeEmrBundle(vault,bundle);setEmrQueue(vault,'synced');return {available:true,bundle}}
  catch(err){setEmrQueue(vault,'error',err.message||String(err));if(err.status===404||/emr_sync_bundle|function.*not found|PGRST202/i.test(err.message||''))return {available:false,migrationRequired:true};throw err}
}
function isEmptyLocalVault(vault){return !(vault.profile?.name||vault.profile?.license)&&(vault.patients||[]).length===0&&(vault.recipes||[]).length===0}
async function bootstrapRemoteVault(vault,{mergeProfile=true}={}){
  const token=await accessToken();if(!token)throw new Error('Authentication required');
  const headers=apiHeaders(token),[profiles,patients,recipes]=await Promise.all([
    request(base()+'/rest/v1/profiles?select=profile,updated_at&limit=1',{headers}),
    request(base()+'/rest/v1/patients?select=payload,updated_at&order=updated_at.desc',{headers}),
    request(base()+'/rest/v1/prescriptions?select=payload,updated_at&order=updated_at.desc',{headers})
  ]);
  mergeBundle(vault,{profile:mergeProfile?(profiles?.[0]?.profile||null):null,patients:(patients||[]).map(x=>x.payload),recipes:(recipes||[]).map(x=>x.payload)});
}
async function healthcheck(){const u=await user();if(!u)throw new Error('Inicia sesión en Supabase primero.');const data=await rpc('rx_cloud_healthcheck',{},true);if(!data?.ok)throw new Error('El backend respondió, pero la sesión no quedó autenticada.');return data}
async function syncVault(vault,canonicalFactory){
  if(!navigator.onLine)throw new Error('Sin conexión. Los cambios permanecen en la bóveda local.');
  const u=await user();if(!u)throw new Error('Inicia sesión en Supabase primero.');
  try{await healthcheck()}catch(err){throw new Error(`Backend Supabase: ${err.message}. Si ves “function not found”, ejecuta FINAL_REPAIR_AND_SYNC_V2_3_4.sql en SQL Editor.`)}
  // Even if the physician filled in a new profile, recover remote clinical records before the first write.
  if(!(vault.patients||[]).length&&!(vault.recipes||[]).length){try{await bootstrapRemoteVault(vault,{mergeProfile:isEmptyLocalVault(vault)})}catch(err){throw new Error(`Protección de restauración: no se pudo leer la nube antes de escribir (${err.message}). No se envió una bóveda vacía.`)}}
  const recipes=(vault.recipes||[]).filter(r=>r?.seal?.publicToken).map(rec=>({rec,canonical_text:JSON.stringify(canonicalFactory(rec))}));
  const params={
    p_profile:stripProfile(vault),
    p_public_jwk:vault.signing?.publicJwk||{},
    p_fingerprint:vault.signing?.keyFingerprint||'',
    p_patients:vault.patients||[],
    p_recipes:recipes
  };
  let bundle;
  try{bundle=await rpc('rx_sync_bundle',params,true)}catch(err){throw new Error(`Sincronización RPC: ${err.message}`)}
  if(!bundle?.ok)throw new Error('Supabase respondió sin confirmar la sincronización.');
  mergeBundle(vault,bundle);
  // Keep the confirmed patient/recipe merge even if the second (EMR) RPC fails.
  // The caller persists it and reports that the clinical part is still pending.
  let emrResult,documentsUploaded=0,documentsDownloaded=0;
  try{documentsUploaded=await syncDocumentUploads(vault);emrResult=await syncEmr(vault);documentsDownloaded=await syncDocumentDownloads(vault)}
  catch(err){emrResult={available:false,error:err.message||String(err)}}
  return {user:u,bundle,emrResult,documentsUploaded,documentsDownloaded};
}
async function syncRecipe(rec,vault,canonicalFactory){return syncVault(vault,canonicalFactory)}
async function listSessions(){const rows=await rpc('rx_list_my_sessions',{},true);return Array.isArray(rows)?rows:[]}
async function revokeSession(sessionId){if(!sessionId)throw new Error('Sesión inválida.');return rpc('rx_revoke_my_session',{p_session_id:sessionId},true)}
async function signOutOthers(){return signOut('others')}
window.RxCloud={isolate,unlockSession,suspend,hasRecovery,configured,init,signIn,signOut,signOutOthers,user,authorizeUser,currentSessionId,listSessions,revokeSession,accessToken,healthcheck,syncVault,syncRecipe,syncEmr,saveRecoveryEnvelope,loadRecoveryEnvelope,uploadVaultSecret,downloadVaultSecret,syncDocumentUploads,syncDocumentDownloads,config:()=>({url:cfg.url||'',configured:configured()})};
})();

