/** Contrato interno Place2u -> prompt. Sem envio de mensagens ou chamadas ao importar. */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export const VISUAL_TYPES = [
  'cycle','matrix_2x2','industrial_flow','steps','decision_tree','funnel',
  'timeline','swimlane','cost_bridge','comparison','cause_tree','exploded_view',
  'canvas','abc_chart','pareto_chart','flywheel','kanban','system_map'
];
const norm = x => String(x).normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
const insist = (value,message) => { if (!value) throw new Error(message); };
const matrixSlots=['top_left','top_right','bottom_left','bottom_right'];
const PLACE=['Pesquisa','Layout','Aceleração','Coleta','Escala'];

export function validateVisual(spec) {
  insist(spec?.version==='2.0','Versão de especificação inválida.');
  insist(VISUAL_TYPES.includes(spec.visual_type),'Tipo visual desconhecido.');
  for(const field of ['request_id','audience','question','takeaway','title','caption','follow_up'])
    insist(typeof spec[field]==='string' && spec[field].trim(),`Falta ${field}.`);
  insist(Array.isArray(spec.nodes) && spec.nodes.length>=2 && spec.nodes.length<=9,
    'Defina entre dois e nove elementos. Divida peças densas para celular.');
  const ids=spec.nodes.map(n=>n.id);
  insist(new Set(ids).size===ids.length,'IDs de elementos repetidos.');
  for(const node of spec.nodes)
    insist(typeof node.id==='string' && node.id && typeof node.label==='string' && node.label,
      'Elemento sem ID ou rótulo.');
  insist(Array.isArray(spec.edges),'Falta lista de conexões.');
  for(const edge of spec.edges) insist(ids.includes(edge.from) && ids.includes(edge.to),
    'Conexão aponta para elemento inexistente.');
  insist(new Set(spec.edges.map(e=>`${e.from}>${e.to}:${e.label||''}`)).size===spec.edges.length,
    'Conexão duplicada.');
  if(spec.focus_id!==null && spec.focus_id!==undefined)
    insist(ids.includes(spec.focus_id),'Foco visual não existe.');
  insist(['conceptual','illustrative','confirmed'].includes(spec.data_status),'Origem dos dados indefinida.');
  insist(Array.isArray(spec.data),'Falta lista de dados.');
  if(spec.data_status==='conceptual') insist(spec.data.length===0,
    'Esquema conceitual não deve introduzir números medidos.');
  for(const datum of spec.data) {
    insist(Number.isFinite(datum.value) && datum.label && datum.unit && datum.source,
      'Dado exige valor finito, rótulo, unidade e origem.');
    if(spec.data_status==='confirmed') insist(datum.source!=='example',
      'Exemplo não pode ser marcado como dado confirmado.');
  }
  insist(spec.output?.format==='png' && spec.output.width>0 && spec.output.height>0,
    'O exemplo entrega PNG com dimensões de destino positivas.');
  if(spec.visual_type==='matrix_2x2') {
    insist(spec.nodes.length===4 && spec.edges.length===0,'Matriz exige quatro quadrantes e nenhuma conexão.');
    insist(matrixSlots.every(q=>spec.nodes.filter(n=>n.quadrant===q).length===1),
      'Quadrantes incompletos ou repetidos.');
    for(const axis of ['x','y']) {
      insist(spec.axes?.[axis]?.label && spec.axes[axis].low && spec.axes[axis].high,
        'Matriz exige nomes e extremos dos dois eixos.');
      if(spec.axes[axis].direction) insist(['low_to_high','high_to_low'].includes(spec.axes[axis].direction),
        'Direção do eixo inválida.');
    }
    if(norm(spec.method||'')==='bcg') {
      const axisNames=[norm(spec.axes.x.label),norm(spec.axes.y.label)].join(' ');
      insist(axisNames.includes('participacao relativa') && axisNames.includes('crescimento'),
        'BCG exige participação relativa e crescimento de mercado. Não usar margem e giro.');
    }
  }
  if(['cycle','industrial_flow','steps','decision_tree'].includes(spec.visual_type)) {
    insist(spec.edges.length>0,'Fluxo sem conexões.');
    const graph=new Map(ids.map(id=>[id,[]]));
    const reverse=new Map(ids.map(id=>[id,[]]));
    for(const e of spec.edges){graph.get(e.from).push(e.to);reverse.get(e.to).push(e.from);}
    function traverse(start,directed) {
      const seen=new Set(),queue=[start];
      while(queue.length){const id=queue.pop();if(seen.has(id))continue;seen.add(id);
        queue.push(...graph.get(id),...(directed?[]:reverse.get(id)));}
      return seen;
    }
    insist(traverse(ids[0],false).size===ids.length,'Há elementos desconectados.');
    if(spec.visual_type==='cycle') for(const id of ids)
      insist(traverse(id,true).size===ids.length,'Ciclo sem retorno conectando todas as etapas.');
    for(const node of spec.nodes.filter(n=>n.kind==='decision')) {
      const exits=spec.edges.filter(e=>e.from===node.id);
      insist(exits.length>=2 && exits.every(e=>typeof e.label==='string' && e.label.trim()),
        'Decisão exige duas ou mais saídas com condições rotuladas.');
      insist(new Set(exits.map(e=>norm(e.label))).size===exits.length,'Condições de decisão repetidas.');
    }
    if(norm(spec.method||'').replace(/[^a-z]/g,'')==='place') {
      insist(spec.nodes.length===5 && PLACE.every((label,i)=>norm(spec.nodes[i].label)===norm(label)),
        'P.L.A.C.E. exige Pesquisa, Layout, Aceleração, Coleta e Escala nessa ordem.');
      insist(ids.every((id,i)=>spec.edges.some(e=>e.from===id && e.to===ids[(i+1)%5])),
        'Faltam conexões obrigatórias do ciclo P.L.A.C.E.');
    }
  }
  return spec;
}

export function compileVisualPrompt(spec) {
  validateVisual(spec);
  const directions = {
    cycle:'Ciclo com retorno explícito. Para retrato, pode ser sequência vertical com laço de retorno.',
    matrix_2x2:'Matriz 2 por 2. Respeite quadrantes, direções e rótulos dos eixos. Não invente pontos.',
    industrial_flow:'Fluxo industrial esquemático. Mostre decisão e retorno com condições, sem cotas técnicas.',
    steps:'Sequência de execução. Cada etapa deve mostrar uma ação ou saída.',
    funnel:'Funil. Larguras proporcionais apenas com dados comparáveis; sem dados, esquema neutro.',
    exploded_view:'Vista explodida esquemática e sem escala, salvo dimensões verificadas.',
    timeline:'Linha do tempo. Mostre eventos e prazos confirmados, sem intervalos inventados.'
  };
  return [
    'Crie uma peça explicativa empresarial para complementar uma conversa da Place2u.',
    `Público: ${spec.audience}. Pergunta: ${spec.question}`,
    `Compreensão desejada: ${spec.takeaway}`,
    `Formato: ${spec.visual_type}. ${directions[spec.visual_type]||'Mantenha a semântica do formato solicitado.'}`,
    `Título exato: ${JSON.stringify(spec.title)}`,
    `Elementos obrigatórios e textos exatos:\n${JSON.stringify(spec.nodes,null,2)}`,
    `Relações obrigatórias:\n${JSON.stringify(spec.edges,null,2)}`,
    spec.axes?`Eixos e direção:\n${JSON.stringify(spec.axes,null,2)}`:'',
    `Dados: ${spec.data_status}. ${JSON.stringify(spec.data)}`,
    spec.data_status==='illustrative'?'Escrever “Exemplo ilustrativo”. Não apresentar como dado do lead.':'',
    spec.data_status==='conceptual'?'Escrever “Esquema conceitual” de forma legível. Não introduzir números.':'',
    `Foco único: ${spec.focus_id||'o fluxo principal'}.`,
    'Direção visual: executiva, editorial, limpa. Branco, azul petróleo, carvão e destaque laranja.',
    'Proposta de cores: #123B46, #F56A22, #202629 e #FFFFFF. Não são códigos oficiais certificados.',
    'Tipografia sem serifa, contraste forte e respiro. Rótulos legíveis na largura de um celular.',
    'Sem neon, brilho decorativo, marca d’água diagonal ou ícones sem função. Evitar roxo e amarelo.',
    'Usar assinatura tipográfica discreta “Place2u”, sem inventar símbolo de logotipo.',
    'Não acrescentar texto, números, garantias, nomes de clientes ou relações que não constem na especificação.',
    `Destino: ${spec.output.width} por ${spec.output.height} pixels; PNG. O backend verifica o arquivo.`,
    'A legenda e a próxima pergunta pertencem à conversa, não devem ser impressas dentro desta imagem.'
  ].filter(Boolean).join('\n\n');
}

export async function generateVisualCandidate({client,spec,systemPrompt,conversationModel,imageModel,
  outDir,size='auto'}) {
  insist(client?.responses?.create,'Forneça cliente OpenAI no servidor.');
  insist(systemPrompt && conversationModel && imageModel && outDir,'Configure prompt, modelos e pasta.');
  const prompt=compileVisualPrompt(spec);
  const request={model:conversationModel,instructions:systemPrompt,
    input:prompt,tools:[{type:'image_generation',model:imageModel,action:'generate',
      size,quality:'high',output_format:'png',background:'opaque'}],
    tool_choice:{type:'image_generation'}};
  const started=Date.now();
  const response=await client.responses.create(request);
  insist(response.status==='completed','Resposta incompleta.');
  const calls=(response.output||[]).filter(x=>x.type==='image_generation_call');
  insist(calls.length===1 && calls[0].status==='completed' && calls[0].result,
    'Nenhuma imagem concluída ou quantidade inesperada.');
  const encoded=calls[0].result;
  insist(typeof encoded==='string' && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded) && encoded.length%4===0,
    'Saída base64 inválida.');
  const bytes=Buffer.from(encoded,'base64');
  insist(bytes.length>=24 && bytes.subarray(0,8).equals(
    Buffer.from([137,80,78,71,13,10,26,10])),'Saída não é PNG reconhecido.');
  const actual={width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
  const folder=resolve(outDir);await mkdir(folder,{recursive:true});
  const stem=`visual_${randomUUID()}`,path=join(folder,stem+'.png');
  const metadata={request_id:spec.request_id,response_id:response.id,
    image_call_id:calls[0].id,review_status:'pending',visual_review:'not_performed',
    target_size:spec.output,actual_size:actual,
    needs_resize:actual.width!==spec.output.width || actual.height!==spec.output.height,
    compiled_prompt:prompt,revised_prompt:calls[0].revised_prompt||null,
    duration_ms:Date.now()-started,models:{conversation:conversationModel,image:imageModel}};
  await writeFile(path,bytes,{flag:'wx'});
  await writeFile(join(folder,stem+'.json'),JSON.stringify(metadata,null,2),{flag:'wx'});
  return {path,metadata};
}
