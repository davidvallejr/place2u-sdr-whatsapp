import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile,mkdtemp,readdir,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { validateVisual,compileVisualPrompt,generateVisualCandidate } from './compilador_visual.mjs';

const sample=async name=>JSON.parse(await readFile(new URL(`./exemplos/${name}.json`,import.meta.url),'utf8'));
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1cAAAAASUVORK5CYII=';

test('os três exemplos têm relações válidas e geram instruções executáveis',async()=>{
  for(const name of ['place_ciclo','matriz_margem_giro','fluxo_industrial']) {
    const spec=await sample(name);validateVisual(spec);
    const prompt=compileVisualPrompt(spec);
    assert.ok(prompt.includes(spec.question));
    for(const node of spec.nodes) assert.ok(prompt.includes(JSON.stringify(node.label)));
  }
});
test('P.L.A.C.E. com etapas renomeadas é recusado',async()=>{
  const s=await sample('place_ciclo');s.nodes[3].label='Coleta de leads';
  assert.throws(()=>validateVisual(s),/nessa ordem/);
});
test('um ciclo sem retorno não é aceito como ciclo',async()=>{
  const s=await sample('place_ciclo');s.edges.pop();
  assert.throws(()=>validateVisual(s),/Ciclo sem retorno/);
});
test('matriz exige os dois eixos e quatro quadrantes distintos',async()=>{
  const s=await sample('matriz_margem_giro');delete s.axes.y;
  assert.throws(()=>validateVisual(s),/dois eixos/);
  const t=await sample('matriz_margem_giro');t.nodes[3].quadrant='top_left';
  assert.throws(()=>validateVisual(t),/Quadrantes/);
});
test('margem e giro não podem ser rotulados como BCG',async()=>{
  const s=await sample('matriz_margem_giro');s.method='BCG';
  assert.throws(()=>validateVisual(s),/participação relativa/);
});
test('decisão de qualidade exige condições de saída explícitas',async()=>{
  const s=await sample('fluxo_industrial');s.edges[1].label='';
  assert.throws(()=>validateVisual(s),/condições rotuladas/);
});
test('conexão para nó inexistente é recusada',async()=>{
  const s=await sample('fluxo_industrial');s.edges[2].to='caixa_livre_inventado';
  assert.throws(()=>validateVisual(s),/inexistente/);
});
test('esquema conceitual não pode introduzir medidas como dados reais',async()=>{
  const s=await sample('matriz_margem_giro');
  s.data=[{label:'Margem',value:30,unit:'%',source:'example'}];
  assert.throws(()=>validateVisual(s),/números medidos/);
  s.data_status='confirmed';
  assert.throws(()=>validateVisual(s),/dado confirmado/);
});
test('legenda e pergunta de continuidade não são impressas por inclusão automática',async()=>{
  const s=await sample('place_ciclo');s.caption='LEGENDA_FORA_DO_CANVAS';s.follow_up='PERGUNTA_FORA_DO_CANVAS';
  const prompt=compileVisualPrompt(s);
  assert.equal(prompt.includes(s.caption),false);assert.equal(prompt.includes(s.follow_up),false);
});
test('resposta textual sem imagem não cria falsa entrega',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'place-no-image-'));
  try {
    const client={responses:{create:async()=>({status:'completed',output:[{type:'message'}]})}};
    await assert.rejects(generateVisualCandidate({client,spec:await sample('place_ciclo'),
      systemPrompt:'Teste',conversationModel:'conversation-fixture',imageModel:'image-fixture',outDir:dir}),/Nenhuma imagem/);
    assert.deepEqual(await readdir(dir),[]);
  } finally{await rm(dir,{recursive:true,force:true});}
});
test('candidata preserva revisão pendente e tamanho real recebido',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'place-candidate-'));
  try {
    let captured;
    const client={responses:{create:async req=>{captured=req;return {id:'response-fixture',status:'completed',
      output:[{id:'image-fixture',type:'image_generation_call',status:'completed',result:png}]};}}};
    const result=await generateVisualCandidate({client,spec:await sample('place_ciclo'),systemPrompt:'Regra estável',
      conversationModel:'conversation-fixture',imageModel:'image-fixture',outDir:dir});
    assert.equal(result.metadata.review_status,'pending');assert.equal(result.metadata.needs_resize,true);
    assert.deepEqual(result.metadata.actual_size,{width:1,height:1});
    assert.equal(captured.instructions,'Regra estável');assert.equal(captured.tools[0].action,'generate');
  }finally{await rm(dir,{recursive:true,force:true});}
});
