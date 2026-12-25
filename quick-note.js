(function(root,factory){
  const api=factory(root);
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.RxQuickNote=api;
})(typeof window!=='undefined'?window:globalThis,function(root){
  'use strict';

  const LABELS={
    ambulatory:'NOTA MÉDICA AMBULATORIA',soap:'NOTA CLÍNICA SOAP',evolution:'NOTA DE EVOLUCIÓN',
    telemedicine:'NOTA DE TELECONSULTA',referral:'REFERENCIA / INTERCONSULTA'
  };
  const BLOCKS=[
    ['MOTIVO DE CONSULTA','reasonForVisit'],['PADECIMIENTO ACTUAL','currentIllness'],
    ['REVISIÓN POR SISTEMAS','reviewOfSystems'],['EXPLORACIÓN FÍSICA','physicalExam'],
    ['RESULTADOS RELEVANTES','relevantResults'],['RAZONAMIENTO / IMPRESIÓN CLÍNICA','assessment'],
    ['PLAN DIAGNÓSTICO','diagnosticPlan'],['TRATAMIENTO E INDICACIONES','plan'],
    ['PRONÓSTICO','prognosis'],['SIGNOS DE ALARMA','warningSigns'],
    ['SEGUIMIENTO','followUp'],['REFERENCIA / INTERCONSULTA','referral']
  ];
  let deps={},bound=false;
  const $=selector=>root?.document?.querySelector(selector);
  const clean=value=>String(value||'').replace(/\r/g,'').trim();

  function formatStandalone({sections={},noteType='ambulatory',ageLabel='',sex='',diagnoses=[],warnings=[],generatedAt=new Date()}={}){
    const lines=[LABELS[noteType]||LABELS.ambulatory];
    const context=[clean(ageLabel)&&`Edad: ${clean(ageLabel)}`,clean(sex)&&`Sexo registrado: ${clean(sex)}`].filter(Boolean);
    if(context.length)lines.push(context.join(' | '));
    lines.push(`Borrador generado: ${new Intl.DateTimeFormat('es-MX',{dateStyle:'medium',timeStyle:'short'}).format(new Date(generatedAt))}`,'');
    for(const [title,key] of BLOCKS){const value=clean(sections[key]);if(value)lines.push(title,value,'')}
    const dx=(diagnoses||[]).map(item=>clean(item?.text||item)).filter(Boolean);
    if(dx.length)lines.push('DIAGNÓSTICOS / PROBLEMAS',dx.map((item,index)=>`${index+1}. ${item}`).join('\n'),'');
    const review=(warnings||[]).map(clean).filter(Boolean);
    if(review.length)lines.push('PUNTOS PENDIENTES DE REVISIÓN',review.map(item=>`• ${item}`).join('\n'),'');
    lines.push('BORRADOR CLÍNICO — REQUIERE REVISIÓN, COMPLETADO Y FIRMA DEL PROFESIONAL.');
    return lines.join('\n').replace(/\n{3,}/g,'\n\n').trim();
  }


  const upper=v=>clean(v).toUpperCase().replace(/[ÁÉÍÓÚÜ]/g,c=>'AEIOUU'['ÁÉÍÓÚÜ'.indexOf(c)]).replace(/[•–—]/g,'-').replace(/[“”]/g,'"');
  const list=v=>(Array.isArray(v)?v:clean(v).split(/[\n;]+/)).map(x=>upper(x).replace(/^[-*]\s*/,'')).filter(Boolean);
  const warningTitle='SIGNOS DE ALARMA PARA ACUDIR A URGENCIAS:';
  const pending='SIGNOS DE ALARMA: EXPLICACION NO DOCUMENTADA.';
  function formatMX(input,model={},cie=''){
    const {ageLabel,sex,context:c}=input,local=!Object.keys(model).length;
    const s=root.RxClinicalAssistant.structureLocal(input.points.replace(/^(dx|diagn[oó]stico):/gim,'Impresión:'));
    const join=(...parts)=>[...new Set(parts.map(clean).filter(Boolean))].join('. ');
    const age=upper(ageLabel).match(/^(\d{1,3})(?:\s*(?:AÑOS?|ANOS?))?$/)?.[1];
    const years=ageLabel&&/^\d+$/.test(ageLabel)?ageLabel+' AÑOS':ageLabel;
    const hx=join(s.currentIllness?.startsWith(s.reasonForVisit)?'':s.reasonForVisit,s.currentIllness,c.symptoms,c.duration,c.pertinentNegatives,s.reviewOfSystems);
    const known=v=>upper(v)||'NO DOCUMENTADO';
    const lines=['PADECIMIENTO ACTUAL:',known(join(({M:'MASCULINO',F:'FEMENINO'})[sex],years,model.illness||hx||s.assessment,c.tests||s.relevantResults)),
      '','EXAMEN FISICO DIRIGIDO:',known(join(c.vitals,s.physicalExam||model.exam)),'',pending,'',
      'ANTECEDENTES PATOLOGICOS: '+known(c.history||model.history),
      'MEDICAMENTOS: '+known(c.medications||model.medications),
      'ALERGIAS: '+known(c.allergies||model.allergies)];
    if((sex==='F'&&age>=18&&age<=39)||c.pregnancy||model.pregnancy)lines.push('EMBARAZO O LACTANCIA: '+known(c.pregnancy||model.pregnancy));
    const diagnosis=s.assessment||model.diagnosis;
    lines.push('','IMPRESION DIAGNOSTICA: '+(upper(diagnosis)||'PENDIENTE DE VALORACION')+' (CIE-10: '+(upper(cie)||'POR CONFIRMAR')+').',
      'PLAN: '+known(join(s.diagnosticPlan,s.plan||model.plan,s.followUp,s.referral)));
    if(c.procedure)lines.push('','NOTA DE PROCEDIMIENTO: '+upper(c.procedure));
    const warnings=list(s.warningSigns||model.warnings),advice=list(model.advice);
    const block=(title,items)=>[title,...(items.length?items:['PENDIENTE DE COMPLETAR']).map(x=>'- '+x)].join('\n');
    return {note:lines.join('\n'),advice:block('INDICACIONES:',advice),warnings:block(warningTitle,warnings),
      reference:local?'Modo local. Completa indicaciones y alarmas; no se generaron propuestas farmacológicas.':
        ['Hipótesis: '+(model.probable||'Datos insuficientes'),model.review,model.therapy,model.missing].filter(Boolean).join('\n\n')};
  }
  let activeRequest=null,temporaryToken='',expires=0,alarmLine=pending;
  function cancelMx(){activeRequest?.abort();activeRequest=null}
  function resetMX(){
    cancelMx();alarmLine=pending;
    $('#mxBlocks').hidden=true;$('#mxAdvice').value='';$('#mxWarnings').value='';$('#mxReference').textContent='';
    $('#mxExplained').checked=false;$('#mxExplained').disabled=false;
  }
  function confirmWarnings(){
    const check=$('#mxExplained'),note=$('#quickNoteOutput'),warnings=list($('#mxWarnings').value).filter(x=>x!==warningTitle);
    if(!warnings.length||warnings.some(x=>x.includes('PENDIENTE DE COMPLETAR')))check.checked=false;
    const next=check.checked?'SIGNOS DE ALARMA EXPLICADOS AL PACIENTE/FAMILIAR ('+warnings.join('; ')+'), INDICANDO ACUDIR DE INMEDIATO A VALORACION DE URGENCIAS EN CASO DE PRESENTAR ALGUNO DE ELLOS.':pending;
    if(!note.value.split('\n').includes(alarmLine)){check.checked=false;return status('La línea de alarmas fue editada. Actualízala en la nota.')}
    note.value=note.value.split('\n').map(l=>l===alarmLine?next:l).join('\n');alarmLine=next;
  }
  async function mxToken(signal){
    if(!deps.localOnly)return deps.getToken?.();
    if(temporaryToken&&expires>Date.now())return temporaryToken;
    const cfg=root.RX_SUPABASE_CONFIG,email=clean($('#mxEmail').value),password=$('#mxPassword').value;
    $('#mxPassword').value='';$('#mxLogin').open=true;
    if(!email||!password)throw Error('Completa Acceso temporal para IA con tu cuenta autorizada.');
    const r=await fetch(cfg.url+'/auth/v1/token?grant_type=password',{method:'POST',signal,redirect:'error',credentials:'omit',cache:'no-store',headers:{apikey:cfg.publishableKey,'Content-Type':'application/json'},body:JSON.stringify({email,password})});
    if(!r.ok)throw Error('No se pudo autorizar la IA. Revisa el acceso temporal.');
    const body=await r.json();signal.throwIfAborted();
    if(!body.access_token)throw Error('Sesión sin autorización.');
    temporaryToken=body.access_token;expires=Date.now()+Math.min(1800,body.expires_in-30)*1000;
    $('#mxEmail').value='';$('#mxLogin').open=false;return temporaryToken;
  }
  async function makeMX(remote){
    const input={mode:'mx',...context(),points:points(),context:{...reasoningContext(),weight:clean($('#mxKg').value),procedure:clean($('#mxProcedure').value)}};
    if(!input.points&&!input.context.symptoms)return status('Indica síntomas o diagnóstico.');
    if(remote&&!$('#quickNoteConsent').checked)return status('Revisa el texto y autoriza este envío a IA.');
    $('#quickNoteConsent').checked=false;resetMX();output('');resetClinicalReview();
    activeRequest=new AbortController();
    const {signal}=activeRequest;
    let result={},cie='';
    try{
      if(remote){
        status('Preparando los tres bloques y la referencia médica…');
        const token=await mxToken(signal);signal.throwIfAborted();
        if(!token)throw Error('Inicia sesión con tu cuenta autorizada para usar IA.');
        const r=await fetch(root.ClinovyraRuntime.clinicalApiUrl(),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({...input,consent:true}),signal,credentials:'omit',redirect:'error',cache:'no-store'});
        const data=await r.json();
        if(!r.ok){if([401,403].includes(r.status))temporaryToken='';throw Error(data.error||'No se pudo generar la nota.')}
        result=data;
        if(result.code)try{
          const code=upper(result.code).replace('.',''),catalog=await (await fetch('./icd10-mx-inegi-2025.json',{signal})).json();
          cie=catalog.items.find(([k])=>k.replace('.','')===code)?.join(' ')||'';
        }catch{}
      }
      signal.throwIfAborted();
      const blocks=formatMX(input,result,cie);
      output(blocks.note);$('#mxAdvice').value=blocks.advice;$('#mxWarnings').value=blocks.warnings;
      $('#mxReference').textContent=blocks.reference;$('#mxBlocks').hidden=false;
      status('Borrador sin firmar. Verifica la nota y completa lo pendiente antes de copiar.',true);
    }catch(e){if(!signal.aborted)status(e.message+' Puedes estructurar localmente.')}
    finally{if(!signal.aborted)activeRequest=null}
  }
  function status(message,ok=false){const el=$('#quickNoteStatus');if(!el)return;el.textContent=message;el.classList.toggle('ok',ok)}
  function output(value){const el=$('#quickNoteOutput');if(!el)return;el.value=clean(value);const chip=$('#quickNoteState');if(chip)chip.textContent=el.value?'Borrador sin firmar':'Vacío'}
  function context(){return {noteType:$('#quickNoteType')?.value||'ambulatory',ageLabel:clean($('#quickNoteAge')?.value),sex:$('#quickNoteSex')?.value||''}}
  function points(){return clean($('#quickNotePoints')?.value)}
  function requirePoints(){const value=points();if(!value)status('Escribe o dicta los puntos clínicos que deseas organizar.');return value}
  function renderResult(result){output(formatStandalone({...context(),sections:result.sections||{},diagnoses:result.diagnoses||[],warnings:result.reviewWarnings||[]}))}
  function resetClinicalReview(){const area=$('#aiClinicalReview');if(area){area.replaceChildren();area.hidden=true}}
  function reviewGroup(parent,title,rows,render){
    const section=document.createElement('section'),heading=document.createElement('h4');heading.textContent=title;section.appendChild(heading);
    if(!rows?.length){const empty=document.createElement('p');empty.className='muted';empty.textContent='Sin datos aportados o propuestas en esta sección.';section.appendChild(empty)}
    else for(const item of rows){const card=document.createElement('article');card.className='ai-review-item';render(card,item);section.appendChild(card)}
    parent.appendChild(section);
  }
  function reviewText(parent,label,value){const p=document.createElement('p'),strong=document.createElement('strong');strong.textContent=`${label}: `;p.append(strong,document.createTextNode(clean(value)||'No documentado'));parent.appendChild(p)}
  function renderClinicalReview(result){
    const area=$('#aiClinicalReview');if(!area)return;area.replaceChildren();area.hidden=false;
    const header=document.createElement('div');header.className='assistant-head';header.innerHTML='<div><span class="eyebrow">ANÁLISIS SIN FIRMAR</span><h3>Revisión clínica sugerida</h3></div>';
    const notice=document.createElement('p');notice.className='quick-note-safety';notice.textContent='Estas son hipótesis, no diagnósticos confirmados. No se copiaron al expediente ni a la receta. Sin consulta de guías en tiempo real; verifica indicación, dosis, interacciones y referencias vigentes antes de decidir.';header.appendChild(notice);area.appendChild(header);
    reviewGroup(area,'1 · Urgencias y señales de alarma',result.urgentFindings,(card,item)=>{card.textContent=clean(item)});
    reviewGroup(area,'2 · Diagnósticos diferenciales',result.differential,(card,item)=>{const title=document.createElement('h5');title.textContent=`${clean(item.name)} · prioridad ${clean(item.priority)}`;card.appendChild(title);reviewText(card,'A favor',item.supporting);reviewText(card,'En contra o pendiente',item.against)});
    reviewGroup(area,'3 · Datos necesarios para decidir',result.missingData,(card,item)=>{card.textContent=clean(item)});
    reviewGroup(area,'4 · Estudios a considerar',result.workup,(card,item)=>{card.textContent=clean(item)});
    reviewGroup(area,'5 · Opciones terapéuticas condicionadas',result.treatmentOptions,(card,item)=>{const title=document.createElement('h5');title.textContent=clean(item.forDiagnosis);card.appendChild(title);reviewText(card,'Opción a valorar',item.option);reviewText(card,'Solo si',item.conditions);reviewText(card,'Seguridad',item.safety)});
    reviewGroup(area,'6 · Revisión adicional',result.reviewWarnings,(card,item)=>{card.textContent=clean(item)});
  }
  function reasoningContext(){
    const fields={symptoms:'#aiSymptoms',duration:'#aiDuration',pertinentNegatives:'#aiNegatives',vitals:'#aiVitals',history:'#aiHistory',allergies:'#aiAllergies',medications:'#aiMeds',renalHepatic:'#aiRenal',pregnancy:'#aiPregnancy',tests:'#aiTests'};
    return Object.fromEntries(Object.entries(fields).map(([key,selector])=>[key,clean($(selector)?.value)]));
  }
  async function analyzeClinical(){
    if(context().noteType==='mx')return makeMX(true);
    const clinical=reasoningContext();if(!clinical.symptoms)return status('Describe los síntomas principales para analizar el cuadro.');
    if(!$('#quickNoteConsent')?.checked)return status('Autoriza esta generación después de revisar que no haya identificadores.');
    const token=await deps.getToken?.();if(!token)return status('Conecta tu cuenta autorizada de Supabase para usar la IA.');
    const button=$('#aiReasoningBtn');button.disabled=true;status('Preparando hipótesis y opciones para revisión médica…');resetClinicalReview();
    try{
      const payload={mode:'clinical_reasoning',ageLabel:context().ageLabel,sex:context().sex,context:clinical};
      const response=await fetch(root.ClinovyraRuntime?.clinicalApiUrl()||'/api/clinical-note',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(payload)});
      const body=await response.json();if(!response.ok)throw new Error(body?.error||'No fue posible analizar el caso.');
      renderResult({sections:body.sections,reviewWarnings:body.reviewWarnings});renderClinicalReview(body);$('#quickNoteConsent').checked=false;
      status('Análisis temporal listo. Confirma diagnósticos, seguridad terapéutica y redacción antes de documentar o prescribir.',true);
    }catch(error){status(error?.message||'No se obtuvo análisis; el expediente no cambió.')}finally{button.disabled=false}
  }

  function structureLocal(){
    if(context().noteType==='mx')return makeMX(false);
    const value=requirePoints();if(!value)return;
    const assistant=root.RxClinicalAssistant;if(!assistant)return status('El estructurador clínico no está disponible.');
    resetClinicalReview();renderResult({sections:assistant.structureLocal(value)});
    status('Estructurado completamente en este dispositivo. Revisa y completa el borrador.',true);
  }

  async function generateAi(){
    if(context().noteType==='mx')return makeMX(true);
    const value=requirePoints();if(!value)return;
    if(!$('#quickNoteConsent')?.checked)return status('Marca el consentimiento de esta generación o usa el estructurador local.');
    const token=await deps.getToken?.();if(!token)return status('Conecta tu cuenta autorizada de Supabase para usar el endpoint protegido de IA.');
    const button=$('#quickNoteAiBtn');button.disabled=true;status('Generando un borrador clínico desidentificado…');
    try{
      const payload=root.RxClinicalAssistant.buildAiPayload(value,{},context());
      const response=await fetch(window.ClinovyraRuntime?.clinicalApiUrl()||'/api/clinical-note',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(payload)});
      const body=await response.json();if(!response.ok)throw new Error(body?.error||'No se pudo generar el borrador.');
      resetClinicalReview();renderResult(body);$('#quickNoteConsent').checked=false;
      status(`Borrador generado${body.model?` con ${body.model}`:''}. Revisa omisiones y exactitud antes de usarlo.`,true);
    }catch(error){status(error?.message||'No fue posible generar el borrador. No se guardó información.')}finally{button.disabled=false}
  }

  async function copyOutput(){const value=clean($('#quickNoteOutput')?.value);if(!value)return status('Primero genera o escribe un borrador.');try{await navigator.clipboard.writeText(value);deps.toast?.('Borrador copiado como texto plano')}catch{const el=$('#quickNoteOutput');el.focus();el.select();status('El navegador bloqueó el portapapeles. El texto quedó seleccionado para copiarlo manualmente.')}}
  function downloadOutput(){const value=clean($('#quickNoteOutput')?.value);if(!value)return status('Primero genera o escribe un borrador.');const blob=new Blob([value],{type:'text/plain;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`nota-clinica-borrador-${new Date().toISOString().slice(0,10)}.txt`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);deps.toast?.('Archivo .txt preparado')}
  async function shareOutput(){const value=clean($('#quickNoteOutput')?.value);if(!value)return status('Primero genera o escribe un borrador.');if(navigator.share)try{return await navigator.share({title:'Borrador de nota clínica',text:value})}catch(error){if(error?.name==='AbortError')return}await copyOutput();status('Compartir no está disponible; se intentó copiar el texto.')}
  function showReadMode(){const value=clean($('#quickNoteOutput')?.value);if(!value)return status('Primero genera o escribe un borrador.');$('#quickNoteReadText').textContent=value;$('#quickNoteReadDialog').showModal()}
  function printOutput(){const value=clean($('#quickNoteOutput')?.value);if(!value)return status('Primero genera o escribe un borrador.');const area=$('#printArea');area.classList.remove('manual-print-area');area.textContent='';const page=document.createElement('article'),pre=document.createElement('pre');page.className='quick-note-print';pre.textContent=value;page.appendChild(pre);area.appendChild(page);document.body.classList.add('printing-quick-note');setTimeout(()=>window.ClinovyraPrint.print('Medivorix - nota rápida').catch(e=>status(e.message)),80);setTimeout(()=>document.body.classList.remove('printing-quick-note'),window.Capacitor?.isNativePlatform?.()?60000:800)}
  function clearAll(){if((points()||clean($('#quickNoteOutput')?.value)||reasoningContext().symptoms)&&!confirm('¿Limpiar este borrador temporal? No se puede recuperar.'))return;$('#quickNoteForm')?.reset();resetMX();syncFormat();resetClinicalReview();output('');status('Borrador temporal limpio.',true)}
  function onLock(){temporaryToken="";expires=0;resetMX();if($('#quickNoteForm'))$('#quickNoteForm').reset();resetClinicalReview();output('');status('');$('#quickNoteReadText')&&( $('#quickNoteReadText').textContent='' );$('#quickNoteReadDialog')?.open&&$('#quickNoteReadDialog').close()}

  function syncFormat(){
    const mx=context().noteType==='mx';
    $('#mxInputs').hidden=!mx;
    $('#mxLogin').hidden=!deps.localOnly;
    $('#aiReasoningBtn').textContent=mx?'Generar 3 bloques + referencia médica':'Analizar cuadro clínico con IA';
    $('#quickNoteResultTitle').textContent=mx?'1 · Nota médica':'Texto listo para revisar';
  }
  function bind(){
    if(bound||!$('#quickNoteForm'))return;bound=true;
    $('#mxExplained').onchange=confirmWarnings;
    $('#mxWarnings').oninput=()=>{$('#mxExplained').checked=false;confirmWarnings()};
    $('#quickNoteForm').addEventListener('input',e=>{
      if(e.target.id==='quickNoteConsent')return;
      if(activeRequest){cancelMx();status('El caso cambió. Vuelve a generar el borrador.')}
      $('#quickNoteConsent').checked=false;
    });
    $('#quickNoteType').onchange=()=>{resetMX();syncFormat();resetClinicalReview();output('');status('')};
    for(const key of ['Advice','Warnings'])$('#mxCopy'+key).onclick=async()=>{
      const el=$('#mx'+key);
      try{await navigator.clipboard.writeText(el.value);deps.toast?.('Texto copiado')}catch{el.focus();el.select()}
    };
    $('#quickNoteForm').addEventListener('submit',event=>event.preventDefault());
    $('#quickNoteLocalBtn').addEventListener('click',structureLocal);$('#quickNoteAiBtn').addEventListener('click',generateAi);$('#aiReasoningBtn').addEventListener('click',analyzeClinical);
    $('#quickNoteCopyBtn').addEventListener('click',copyOutput);$('#quickNoteDownloadBtn').addEventListener('click',downloadOutput);$('#quickNoteShareBtn').addEventListener('click',shareOutput);$('#quickNotePrintBtn').addEventListener('click',printOutput);$('#quickNoteReadBtn').addEventListener('click',showReadMode);$('#quickNoteClearBtn').addEventListener('click',clearAll);
    $('#quickNoteReadCloseBtn').addEventListener('click',()=>$('#quickNoteReadDialog').close());$('#quickNoteReadCloseBottomBtn').addEventListener('click',()=>$('#quickNoteReadDialog').close());
    $('#quickNoteOutput').addEventListener('input',()=>{$('#quickNoteState').textContent=clean($('#quickNoteOutput').value)?'Editado · sin firmar':'Vacío'});
  }
  function init(nextDeps={}){deps={...deps,...nextDeps};bind();syncFormat()}
  return {init,onLock,formatStandalone,formatMX};
});

