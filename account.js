// Password recovery is deliberately isolated from RxCloud and vault authorization.
(()=>{
'use strict';
const $=id=>document.getElementById(id),cfg=window.RX_SUPABASE_CONFIG;
const base=cfg.url.replace(/\/$/,'')+'/auth/v1';
const panel=$('resetPanel'),form=$('resetForm'),message=$('resetMessage'),button=$('resetSend');
let target='',pending=false;
function status(text){message.textContent=text}
function close(){
  panel.hidden=true;form.reset();form.hidden=true;target='';status('');
  $('forgotAccess').setAttribute('aria-expanded','false');
}
$('forgotAccess').onclick=()=>{
  if(pending)return;
  if(!panel.hidden){close();return}
  $('accessPassword').value='';panel.hidden=false;
  $('forgotAccess').setAttribute('aria-expanded','true');
  if(!$('accessEmail').value)$('accessEmail').focus();
};
$('accessForm').addEventListener('submit',event=>{
  if(pending){event.preventDefault();event.stopImmediatePropagation()}else close();
},true);
async function call(path,body,token,method='POST'){
  const headers={apikey:cfg.publishableKey,'Content-Type':'application/json'};
  if(token)headers.Authorization='Bearer '+token;
  const res=await fetch(base+path,{method,body:JSON.stringify(body),headers,cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(25000)});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(res.status===429?'Espera unos minutos antes de volver a intentarlo.':
    path==='/recover'?'No se pudo solicitar el correo. Comprueba la conexión o el servicio de correo.':
    path==='/user'?'No se pudo cambiar la contraseña. Solicita otro enlace y elige una contraseña distinta.':
    'El enlace caducó o ya se usó. Solicita uno nuevo.');
  return data;
}
async function run(job){
  if(pending)return;
  pending=true;button.disabled=true;$('resetSave').disabled=true;
  try{await job()}catch(e){status(e instanceof TypeError||e.name==='TimeoutError'?'No se confirmó la operación. Revisa tu conexión antes de reintentar.':e.message)}
  finally{pending=false;button.disabled=false;$('resetSave').disabled=false}
}
button.onclick=()=>run(async()=>{
  const field=$('accessEmail');
  if(!field.reportValidity())return;
  target=field.value.trim().toLowerCase();form.reset();form.hidden=true;
  status('Solicitando enlace seguro…');
  // PKCE prevents an unintended browser redirect from carrying a bearer session.
  // Verification below uses Supabase's POST token_hash flow, with no navigation.
  const random=crypto.getRandomValues(new Uint8Array(32));
  const challenge=btoa(String.fromCharCode(...random)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  await call('/recover',{email:target,code_challenge:challenge,code_challenge_method:'s256'});
  status('Si la cuenta existe, recibirás un correo. Revisa también el spam.');
  form.hidden=false;button.textContent='Solicitar otro enlace';
});
form.onsubmit=e=>{
  e.preventDefault();
  run(async()=>{
    let url;
    try{url=new URL($('resetLink').value.trim())}catch{}
    if(!url||url.origin!==new URL(base).origin||url.username||url.password||
       url.pathname!=='/auth/v1/verify'||url.searchParams.get('type')!=='recovery'||!url.searchParams.get('token'))
      return status('Copia el enlace original de recuperación de Supabase sin abrirlo. No se aceptan otros enlaces.');
    const password=$('resetNext').value;
    if(password.length<12||password!==$('resetAgain').value)return status('Las contraseñas deben coincidir y tener al menos 12 caracteres.');
    status('Verificando el enlace…');
    let token;
    try{
      const data=await call('/verify',{type:'recovery',token_hash:url.searchParams.get('token')});
      token=data.access_token;
      if(!token||!target||data.user?.email?.toLowerCase()!==target)throw Error('El enlace no corresponde al correo indicado. Solicita otro.');
      await call('/user',{password},token,'PUT');
      close();$('accessEmail').value=data.user.email;$('accessPassword').value='';
      $('accessStatus').textContent='Contraseña actualizada. Inicia sesión aquí o en tu Xiaomi con la nueva contraseña. Tu PIN sigue igual.';
      $('accessPassword').focus();
    }finally{
      form.reset();
      if(token)await call('/logout?scope=local',{},token).catch(()=>{});
    }
  });
};
})();
