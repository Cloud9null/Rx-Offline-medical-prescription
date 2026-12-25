const test=require('node:test');
const assert=require('node:assert/strict');
const Quick=require('../quick-note.js');

test('standalone note is legible, explicitly a draft and contains no invented identifier',()=>{
  const text=Quick.formatStandalone({noteType:'evolution',ageLabel:'42 años',sex:'F',generatedAt:'2026-09-10T12:00:00Z',sections:{reasonForVisit:'Dolor abdominal',currentIllness:'Ocho horas de evolución',physicalExam:'Hallazgos documentados',plan:'Revaloración indicada'},diagnoses:[{text:'Dolor abdominal en estudio'}],warnings:['Confirmar signos vitales']});
  assert.match(text,/NOTA DE EVOLUCIÓN/);assert.match(text,/Edad: 42 años/);assert.match(text,/MOTIVO DE CONSULTA\nDolor abdominal/);assert.match(text,/Dolor abdominal en estudio/);assert.match(text,/REQUIERE REVISIÓN/);assert.doesNotMatch(text,/Paciente:|Fecha de nacimiento:|Folio:/);
});

test('standalone note omits empty clinical blocks',()=>{
  const text=Quick.formatStandalone({generatedAt:'2026-09-10T12:00:00Z',sections:{reasonForVisit:'Control'}});
  assert.match(text,/MOTIVO DE CONSULTA/);assert.doesNotMatch(text,/EXPLORACIÓN FÍSICA/);assert.doesNotMatch(text,/DIAGNÓSTICOS \/ PROBLEMAS/);
});

require('../clinical-assistant.js');
test('MX keeps undocumented findings and proposals separate; preserves Ñ',()=>{
  const input={points:'DX: síndrome en estudio',ageLabel:'32 años',sex:'F',context:{}};
  const blocks=Quick.formatMX(input,{therapy:'exclusivo para el médico',warnings:['señal uno','señal dos']});
  assert.match(blocks.note,/32 AÑOS/);assert.match(blocks.note,/IMPRESION DIAGNOSTICA: SINDROME EN ESTUDIO/);
  assert.match(blocks.note,/ALERGIAS: NO DOCUMENTADO\nEMBARAZO O LACTANCIA: NO DOCUMENTADO/);
  assert.doesNotMatch(blocks.note,/NEGAD|EXPLICADOS|PROCEDIMIENTO|EXCLUSIVO/);
  assert.match(blocks.warnings,/\n- SEÑAL UNO\n- SEÑAL DOS/);
  assert.match(blocks.reference,/exclusivo/);
});
test('MX authenticates, checks consent, filters identifiers and suppresses pediatric dosing without weight',async t=>{
  const {clinical}=await import('../worker/clinical.mjs');
  t.mock.method(global,'fetch',async url=>Response.json(url.endsWith('/user')?{id:'synthetic'}:[{enabled:true}]));
  let calls=0;
  const env={AI:{run:async(name,arg)=>{
    calls++;
    const keys=Object.keys(JSON.parse(arg.messages[0].content.split('Estructura JSON: ')[1]));
    return {response:{...Object.fromEntries(keys.map(k=>[k,''])),advice:[],warnings:[],illness:':{',therapy:'PAUTA FICTICIA',exam:'normal',allergies:'negadas'}};
  }}};
  const run=(patch={},auth=true)=>clinical(new Request('https://test.invalid/api/clinical-note',{method:'POST',
    headers:{Origin:'https://localhost','Content-Type':'application/json',Authorization:auth?'Bearer fake':''},
    body:JSON.stringify({mode:'mx',points:'síntoma',ageLabel:'4 años',sex:'M',context:{history:'sin antecedentes',medications:'ninguno',allergies:'ninguna',renalHepatic:'normal'},consent:true,...patch})}),env);
  assert.equal((await run({},false)).status,403);
  assert.equal((await run({consent:false})).status,400);
  assert.equal((await run({points:'synthetic@example.org'})).status,400);
  assert.equal(calls,0);
  const result=await (await run()).json();
  assert.equal(calls,1);assert.match(result.therapy,/peso en kg/);assert.equal(result.illness,'');assert.equal(result.exam,'');assert.equal(result.allergies,'');
});
