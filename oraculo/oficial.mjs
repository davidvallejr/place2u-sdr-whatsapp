// WhatsApp API oficial (Cloud API): modelos pré-moldados para aprovar na Meta e estruturas para a janela de 24 h.
// Funções puras: valida as regras da Meta (antes de mandar para aprovação), preenche um modelo, monta a mensagem interativa
// com os horários e diz para onde cada resposta leva (e o que gravar no CRM). Arquivos: conhecimento/whatsapp-oficial/*.json
// Teste: node oficial.mjs --autoteste
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), DIR = path.join(HERE, 'conhecimento', 'whatsapp-oficial');
export const carregar = () => ({ modelos: JSON.parse(fs.readFileSync(path.join(DIR, 'modelos-meta.json'), 'utf8')).modelos, janela: JSON.parse(fs.readFileSync(path.join(DIR, 'estruturas-janela.json'), 'utf8')) });

const vars = t => [...String(t).matchAll(/\{\{(\d+)\}\}/g)].map(m => +m[1]);
/** Regras da Meta para modelos (as que mais reprovam). Devolve a lista de problemas (vazia = ok). */
export function validarModelo(m) {
  const P = [], c = Object.fromEntries((m.components || []).map(x => [x.type, x])), b = c.BODY;
  if (!/^[a-z0-9_]{1,512}$/.test(m.name || '')) P.push('nome: só minúsculas, números e _');
  if (m.language !== 'pt_BR') P.push('idioma deve ser pt_BR');
  if (!['MARKETING', 'UTILITY'].includes(m.category)) P.push('categoria: MARKETING ou UTILITY');
  if (!b?.text) return [...P, 'sem BODY'];
  if (b.text.length > 1024) P.push('BODY passa de 1024 caracteres');
  const v = vars(b.text); if (v.some((n, i) => n !== i + 1)) P.push('variáveis fora de ordem ({{1}}, {{2}}…)');
  if (/^\s*\{\{\d+\}\}/.test(b.text) || /\{\{\d+\}\}[\s.!?]*$/.test(b.text)) P.push('BODY não pode começar nem terminar com variável');
  if (/\{\{\d+\}\}\s*\{\{\d+\}\}/.test(b.text)) P.push('duas variáveis seguidas');
  if (v.length && b.text.replace(/\{\{\d+\}\}/g, '').trim().split(/\s+/).length < v.length * 3) P.push('texto curto demais para o número de variáveis');
  if (v.length && (b.example?.body_text?.[0]?.length !== v.length)) P.push('exemplo precisa de um valor para cada variável');
  if (/\n{3,}/.test(b.text)) P.push('mais de uma linha em branco seguida');
  if (c.FOOTER && c.FOOTER.text.length > 60) P.push('rodapé passa de 60 caracteres');
  const bt = c.BUTTONS?.buttons || []; if (bt.length > 10) P.push('mais de 10 botões');
  for (const x of bt) if ((x.text || '').length > 25) P.push(`botão "${x.text}" passa de 25 caracteres`);
  if (new Set(bt.map(x => x.text)).size !== bt.length) P.push('botões repetidos');
  if (m.uso && m.uso.length !== v.length) P.push('"uso" deve explicar cada variável');
  return P;
}
/** Regras das mensagens interativas (dentro da janela). */
export function validarEstrutura(e) {
  const P = [], m = e.mensagem || {};
  if (m.type === 'button') {
    const bs = m.action?.buttons || []; if (!bs.length || bs.length > 3) P.push('botões: de 1 a 3');
    for (const b of bs) { const t = b.reply?.title || ''; if (!/\{\{/.test(t) && t.length > 20) P.push(`botão "${t}" passa de 20 caracteres`); }
    if (new Set(bs.map(b => b.reply?.id)).size !== bs.length) P.push('ids de botão repetidos');
  }
  if (m.type === 'list') {
    const rows = (m.action?.sections || []).flatMap(s => s.rows || []); if (!rows.length || rows.length > 10) P.push('lista: de 1 a 10 opções');
    if ((m.action?.button || '').length > 20) P.push('texto do botão da lista passa de 20');
    for (const r of rows) { if (r.title.length > 24) P.push(`opção "${r.title}" passa de 24`); if ((r.description || '').length > 72) P.push(`descrição de "${r.title}" passa de 72`); }
    for (const s of m.action?.sections || []) if ((s.title || '').length > 24) P.push(`seção "${s.title}" passa de 24`);
    if (new Set(rows.map(r => r.id)).size !== rows.length) P.push('ids de opção repetidos');
  }
  if (['button', 'list'].includes(m.type) && (m.body?.text || '').length > 1024) P.push('corpo passa de 1024');
  if (m.footer && m.footer.text.length > 60) P.push('rodapé passa de 60');
  const ids = m.type === 'button' ? (m.action.buttons || []).map(b => b.reply.id) : m.type === 'list' ? m.action.sections.flatMap(s => s.rows.map(r => r.id)) : ['_'];
  for (const id of ids) if (!e.respostas?.[id] && !e.respostas?._) P.push(`resposta "${id}" sem destino`);
  return P;
}

/** Texto final de um modelo com as variáveis (prévia ou para conferir antes do envio). */
export function preencherModelo(m, valores) {
  const b = m.components.find(x => x.type === 'BODY'), v = vars(b.text);
  if (valores.length !== v.length || valores.some(x => !String(x ?? '').trim())) throw new Error(`modelo ${m.name}: esperava ${v.length} valores preenchidos`);
  return b.text.replace(/\{\{(\d+)\}\}/g, (_, n) => String(valores[n - 1]).trim());
}
/** Parâmetros no formato da Cloud API (envio do modelo). */
export const componentesEnvio = (m, valores) => [{ type: 'body', parameters: valores.map(t => ({ type: 'text', text: String(t) })) }];

/** Mensagem interativa pronta (troca {{horario_1}}… pelos valores). */
export function montarEstrutura(e, valores = {}) {
  const s = JSON.stringify(e.mensagem).replace(/\{\{(\w+)\}\}/g, (_, k) => { if (valores[k] == null) throw new Error(`estrutura ${e.id}: falta ${k}`); return String(valores[k]).slice(0, 20).replace(/"/g, ''); });
  return JSON.parse(s);
}
/** Para onde vai: toque num botão de modelo ("modelo:Texto do botão") ou numa opção de estrutura. */
export function rotear(J, de, respostaId) {
  if (!de) return null;
  if (J.entradas[`${de}:${respostaId}`]) return { proxima: J.entradas[`${de}:${respostaId}`], crm: {} };
  const e = J.estruturas.find(x => x.id === de); if (!e) return null;
  const r = e.respostas[respostaId] || e.respostas._; return r ? { proxima: r.proxima, crm: r.crm || {}, dica: r.dica || null } : null;
}

if (process.argv[1]?.endsWith('oficial.mjs') && process.argv.includes('--autoteste')) {
  let falhas = 0; const ok = (c, msg) => { console.log((c ? '  ok  ' : '  FALHOU ') + msg); if (!c) falhas++; };
  const { modelos, janela } = carregar();
  for (const m of modelos) { const p = validarModelo(m); ok(!p.length, `modelo ${m.name}${p.length ? ': ' + p.join('; ') : ''}`); }
  for (const e of janela.estruturas) { const p = validarEstrutura(e); ok(!p.length, `estrutura ${e.id}${p.length ? ': ' + p.join('; ') : ''}`); }
  // ligações: cada botão de modelo tem destino; cada destino existe
  const ids = new Set(janela.estruturas.map(e => e.id)), ACOES = /^(agendar:[12]|confirmar|pausar:\d+|opt_out|texto_livre)$/;
  const destinoOk = d => ids.has(d) || ACOES.test(d);
  const semDestino = modelos.flatMap(m => (m.components.find(c => c.type === 'BUTTONS')?.buttons || []).map(b => `${m.name}:${b.text}`)).filter(k => !janela.entradas[k]);
  ok(!semDestino.length, 'todo botão de modelo leva a uma estrutura' + (semDestino.length ? ': falta ' + semDestino.join(', ') : ''));
  const ruins = [...Object.values(janela.entradas), ...janela.estruturas.flatMap(e => Object.values(e.respostas).map(r => r.proxima))].filter(d => !destinoOk(d));
  ok(!ruins.length, 'todo destino existe' + (ruins.length ? ': ' + ruins.join(', ') : ''));
  // valores do CRM iguais às opções dos campos de seleção
  const OPC = { 'Faturamento mensal?': ['Até R$ 7.000', 'R$ 7 Mil a R$40 Mil', 'R$ 40 Mil a R$ 100 Mil', 'R$100 Mil a R$300 Mil', 'R$300 Mil a R$1 Milhão', 'Acima de R$ 1 Milhão'], 'Já vende nos marketplaces? Se sim, quais?': ['Mercado Livre', 'Amazon', 'Americanas marketplace', 'Shopee', 'Olist', 'Magazine Luiza', 'Outros', 'Ainda não vendo nos marketplaces'], 'Objeção': ['Preço', 'Dinheiro/caixa', 'Timing/prioridade', 'Necessidade/faço sozinho', 'Concorrência', 'Decisão/pensar', 'Experiência ruim anterior', 'Garantia em contrato'] };
  const fora = janela.estruturas.flatMap(e => Object.values(e.respostas).flatMap(r => Object.entries(r.crm || {}).filter(([k, v]) => OPC[k] && !OPC[k].includes(v)).map(([k, v]) => `${k}=${v}`)));
  ok(!fora.length, 'valores do CRM batem com as opções dos campos' + (fora.length ? ': ' + fora.join(', ') : ''));
  // as regras pegam erro de verdade
  ok(validarModelo({ name: 'X ruim', language: 'pt_BR', category: 'MARKETING', components: [{ type: 'BODY', text: '{{1}} oi {{3}}' }] }).length >= 4, 'validador reprova nome, ordem, início/fim com variável e falta de exemplo');
  ok(validarEstrutura({ id: 'x', mensagem: { type: 'button', body: { text: 'a' }, action: { buttons: [1, 2, 3, 4].map(i => ({ type: 'reply', reply: { id: 'b' + i, title: 'Um botão com título longo demais' } })) } }, respostas: {} }).length >= 3, 'validador reprova 4 botões, título longo e resposta sem destino');
  // uso
  const ab = modelos.find(m => m.name === 'p2u_abertura_v1');
  ok(preencherModelo(ab, ['Carla', 'Loja da Carla']).startsWith('Oi, Carla! Aqui é o David') && componentesEnvio(ab, ['Carla', 'X'])[0].parameters.length === 2, 'preenche o modelo e monta os parâmetros da Cloud API');
  let erro = ''; try { preencherModelo(ab, ['Carla', '']); } catch (e) { erro = e.message; } ok(/esperava 2 valores/.test(erro), 'não manda modelo com variável vazia');
  const conv = janela.estruturas.find(e => e.id === 'jan_convite'), msg = montarEstrutura(conv, { horario_1: 'Hoje 17h', horario_2: 'Amanhã 10h' });
  ok(msg.action.buttons[0].reply.title === 'Hoje 17h' && msg.action.buttons[1].reply.title === 'Amanhã 10h', 'convite recebe os 2 horários nos botões');
  ok(rotear(janela, 'p2u_abertura_v1', 'Quero ver').proxima === 'jan_canal' && rotear(janela, 'jan_canal', 'canal_nenhum').crm['Faturamento mensal?'] === 'Até R$ 7.000' && rotear(janela, 'jan_agora_nao', 'depois_30').proxima === 'pausar:30', 'roteia botões de modelo e opções, com o que gravar no CRM');
  console.log(falhas ? `\nOFICIAL: ${falhas} falharam.` : `\nOFICIAL: todas as verificações passaram (${modelos.length} modelos, ${janela.estruturas.length} estruturas).`); process.exit(falhas ? 1 : 0);
}
