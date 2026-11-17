// Tela /alimentar — Alimentar dados. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Grava SÓ em painel/dados: um .jsonl por tipo (lead, lista, case, conhecimento, objecao, resultado_reuniao) e metas.json.
// Nada disso entra ainda na fila do Oráculo nem no CRM.
import fs from 'node:fs';
import path from 'node:path';
import * as ui from '../lib/ui.mjs';
import * as dados from '../lib/dados.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import { TIPOS_OBJECAO } from '../lib/telas/conhecimento.mjs';

const BASE = '/alimentar';
const LIMITE_LINHAS = 200;     // contatos por importação de lista
const LIMITE_LINHA = 100_000;  // bytes por entrada gravada (mesmo limite do painel)
const ABAS = [
  { id: 'lead', rotulo: 'Novo lead' },
  { id: 'lista', rotulo: 'Importar lista' },
  { id: 'case', rotulo: 'Novo case' },
  { id: 'conhecimento', rotulo: 'Conhecimento' },
  { id: 'objecao', rotulo: 'Objeção nova' },
  { id: 'resultado_reuniao', rotulo: 'Resultado de reunião' },
  { id: 'metas', rotulo: 'Metas' },
];
const ROTULO_TIPO = Object.fromEntries(ABAS.map(a => [a.id, a.rotulo]));
let CLOSERS = dados.closersDoOraculo(); // a tela troca pela lista com quem tem reunião no CRM (dados.closers)
const TAGS = TIPOS_OBJECAO.map(t => ({ valor: t.tag, rotulo: `${t.tag} · ${t.rotulo}` }));
const OK = {
  lead: 'Lead gravado no painel. Ainda não entra na fila do Oráculo nem no CRM.',
  lista: 'Lista gravada no painel. Ainda não entra na fila do Oráculo nem no CRM.',
  case: 'Case gravado no painel. Ainda não entra na base de cases do Oráculo.',
  conhecimento: 'Conhecimento gravado no painel. Ainda não entra nos arquivos do Oráculo.',
  objecao: 'Objeção gravada no painel. Ainda não entra no banco de objeções do Oráculo.',
  resultado_reuniao: 'Resultado gravado no painel. Ainda não atualiza o CRM.',
  metas: 'Metas salvas. Os potes da Visão geral já usam os novos números.',
};

// Campos de cada formulário. maxLen é o limite de caracteres (validado aqui, não no HTML).
const CAMPOS = {
  lead: [
    { nome: 'nome', rotulo: 'Nome', obrigatorio: true, maxLen: 100 },
    { nome: 'whatsapp', rotulo: 'WhatsApp', tipo: 'tel', obrigatorio: true, ajuda: 'Com DDD. Ex.: 13 99999-9999' },
    { nome: 'empresa', rotulo: 'Empresa', maxLen: 120 },
    { nome: 'nicho', rotulo: 'O que vende (nicho)', maxLen: 120 },
    { nome: 'faturamento', rotulo: 'Faturamento mensal', tipo: 'select', opcoes: dados.FAIXAS_FATURAMENTO },
    { nome: 'onde_vende', rotulo: 'Onde já vende', maxLen: 120, ajuda: 'Ex.: Mercado Livre, Shopee' },
    { nome: 'observacao', rotulo: 'Observação', tipo: 'textarea', maxLen: 500 },
  ],
  lista: [
    { nome: 'nome_lista', rotulo: 'Nome da lista', obrigatorio: true, maxLen: 80 },
    { nome: 'linhas', rotulo: 'Contatos, uma linha por contato', tipo: 'textarea', obrigatorio: true, linhas: 8, maxLen: 20000, ajuda: `Formato: nome;whatsapp;empresa (a empresa é opcional). Até ${LIMITE_LINHAS} linhas.` },
  ],
  case: [
    { nome: 'titulo', rotulo: 'Nome do case', obrigatorio: true, maxLen: 120 },
    { nome: 'situacao', rotulo: 'Situação de partida', tipo: 'textarea', obrigatorio: true, maxLen: 500 },
    { nome: 'acao', rotulo: 'O que fizemos', tipo: 'textarea', obrigatorio: true, maxLen: 500 },
    { nome: 'resultado', rotulo: 'Resultado (com número)', obrigatorio: true, maxLen: 300, ajuda: 'Ex.: "subiu de R$ 8 mil para R$ 133 mil em 2 meses"' },
    { nome: 'canal', rotulo: 'Canal', tipo: 'select', opcoes: ['Mercado Livre', 'Shopee', 'Amazon', 'TikTok Shop', 'Outro'] },
    { nome: 'servico', rotulo: 'Serviço', tipo: 'select', opcoes: ['Assessoria', 'Consultoria', 'Outro'] },
    { nome: 'fonte', rotulo: 'Fonte (print, Discord, depoimento)', maxLen: 200 },
  ],
  conhecimento: [
    { nome: 'titulo', rotulo: 'Título', obrigatorio: true, maxLen: 120 },
    { nome: 'tipo', rotulo: 'Tipo', tipo: 'select', obrigatorio: true, opcoes: ['Argumento', 'Objeção', 'Prova', 'Processo', 'Outro'] },
    { nome: 'texto', rotulo: 'Texto', tipo: 'textarea', obrigatorio: true, linhas: 8, maxLen: 4000 },
  ],
  objecao: [
    { nome: 'frase', rotulo: 'Como o lead fala', obrigatorio: true, maxLen: 200 },
    { nome: 'tag', rotulo: 'Tag (campo Objeção do CRM)', tipo: 'select', obrigatorio: true, opcoes: TAGS },
    { nome: 'resposta', rotulo: 'Resposta sugerida', tipo: 'textarea', maxLen: 2000 },
    { nome: 'caso', rotulo: 'Caso para citar', maxLen: 200 },
  ],
  resultado_reuniao: [
    { nome: 'lead', rotulo: 'Lead', obrigatorio: true, maxLen: 100 },
    { nome: 'data', rotulo: 'Data da reunião', tipo: 'date', obrigatorio: true },
    { nome: 'closer', rotulo: 'Closer', tipo: 'select', get opcoes() { return CLOSERS; } },
    { nome: 'resultado', rotulo: 'Resultado', tipo: 'select', obrigatorio: true, opcoes: ['Compareceu', 'Faltou', 'Remarcou', 'Qualificado', 'Desqualificado', 'Cliente fechou', 'Não fechou'] },
    { nome: 'produto', rotulo: 'Produto', tipo: 'select', opcoes: ['Consultoria direta', 'Assessoria', 'Consultoria acima de R$ 40 mil', 'Nenhum ainda'] },
    { nome: 'valor', rotulo: 'Valor fechado (R$)', tipo: 'number', ajuda: 'Só se fechou. Use número, sem R$.' },
    { nome: 'observacao', rotulo: 'Observação', tipo: 'textarea', maxLen: 500 },
  ],
  metas: [
    { nome: 'dia', rotulo: 'Reuniões por dia', tipo: 'number', obrigatorio: true },
    { nome: 'semana', rotulo: 'Reuniões por semana', tipo: 'number', obrigatorio: true },
    { nome: 'mes', rotulo: 'Reuniões por mês', tipo: 'number', obrigatorio: true },
    { nome: 'leadsDia', rotulo: 'Leads atendidos por dia', tipo: 'number', obrigatorio: true },
  ],
};

const DIR = oraculo.DADOS_DIR;
const arquivoDo = tipo => path.join(DIR, tipo + '.jsonl');
const valorDe = v => { const x = Array.isArray(v) ? v[0] : v; return String(x ?? '').trim(); };
const opcoesDe = c => (c.opcoes || []).map(o => o.valor ?? o);
const digitos = s => String(s || '').replace(/\D/g, '');
const telefoneOk = d => d.length >= 10 && d.length <= 13;

/** Lê e valida um formulário. Devolve { erros: [texto], dados: {...} }. */
function validar(tipo, corpo) {
  const erros = [], out = {};
  for (const c of CAMPOS[tipo]) {
    const v = valorDe(corpo?.[c.nome]);
    if (!v) { if (c.obrigatorio) erros.push(`${c.rotulo}: preencha este campo.`); else out[c.nome] = ''; continue; }
    if (c.opcoes && !opcoesDe(c).includes(v)) { erros.push(`${c.rotulo}: escolha uma opção da lista.`); continue; }
    if (c.tipo === 'number') {
      const n = Number(v.replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 100000) { erros.push(`${c.rotulo}: use um número entre 0 e 100.000.`); continue; }
      out[c.nome] = n; continue;
    }
    if (c.tipo === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) { erros.push(`${c.rotulo}: data inválida.`); continue; }
    if (c.maxLen && v.length > c.maxLen) { erros.push(`${c.rotulo}: use no máximo ${c.maxLen} caracteres.`); continue; }
    out[c.nome] = v;
  }
  if (tipo === 'lead' && out.whatsapp !== undefined) {
    const d = digitos(out.whatsapp);
    if (!telefoneOk(d)) erros.push('WhatsApp: use de 10 a 13 números, com DDD.'); else out.whatsapp = d;
  }
  if (tipo === 'lista' && out.linhas !== undefined) {
    const linhas = String(corpo.linhas ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (linhas.length > LIMITE_LINHAS) erros.push(`Lista: no máximo ${LIMITE_LINHAS} linhas por importação (você colou ${linhas.length}).`);
    const contatos = [], recusadas = [];
    for (const [i, l] of linhas.slice(0, LIMITE_LINHAS).entries()) {
      const [nome = '', zap = '', empresa = ''] = l.split(';').map(x => x.trim());
      if (!nome || nome.length > 100 || !telefoneOk(digitos(zap))) recusadas.push(i + 1);
      else contatos.push({ nome, whatsapp: digitos(zap), empresa: empresa.slice(0, 120) });
    }
    if (!contatos.length && !erros.length) erros.push('Lista: nenhuma linha válida. Formato: nome;whatsapp;empresa.');
    out.contatos = contatos; out.total = linhas.length; out.validos = contatos.length; out.recusadas = recusadas.length;
    delete out.linhas;
  }
  return { erros, dados: out };
}

/** Grava uma entrada em painel/dados/<tipo>.jsonl. Lança erro se passar do limite. */
function gravar(tipo, dadosEntrada) {
  const linha = JSON.stringify({ t: new Date().toISOString(), tipo, dados: dadosEntrada });
  if (linha.length > LIMITE_LINHA) throw new Error('Entrada grande demais (limite de 100 KB).');
  fs.mkdirSync(DIR, { recursive: true });
  fs.appendFileSync(arquivoDo(tipo), linha + '\n');
}

function lerTipo(tipo) {
  let txt = ''; try { txt = fs.readFileSync(arquivoDo(tipo), 'utf8'); } catch { return []; }
  return txt.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/** Uma linha de resumo por entrada, para a lista "Últimas entradas". */
function resumo(e) {
  const d = e.dados || {};
  switch (e.tipo) {
    case 'lead': return [d.nome, d.empresa].filter(Boolean).join(' · ');
    case 'lista': return `${d.nome_lista || 'lista'}: ${ui.num(d.validos || 0)} contatos válidos de ${ui.num(d.total || 0)} linhas`;
    case 'case': return d.titulo || '';
    case 'conhecimento': return d.titulo || '';
    case 'objecao': return d.frase || '';
    case 'resultado_reuniao': return [d.lead, d.resultado].filter(Boolean).join(' · ');
    default: return '';
  }
}

function formulario(aba, valores, metas) {
  if (aba === 'metas') {
    const v = { dia: metas.dia, semana: metas.semana, mes: metas.mes, leadsDia: metas.leadsDia, ...valores };
    return ui.formulario({ acao: ui.url(BASE, {}, { aba }), tipo: 'metas', botao: 'Salvar metas', campos: ui.h`${CAMPOS.metas.map(c => ui.campo({ ...c, valor: v[c.nome] ?? '' }))}` });
  }
  const campos = CAMPOS[aba].map(c => {
    const valor = valores[c.nome] ?? (c.nome === 'data' ? oraculo.diaSP(new Date()) : '');
    return ui.campo({ ...c, valor: c.tipo === 'number' && typeof valor === 'number' ? String(valor) : valor });
  });
  const botao = { lead: 'Gravar lead', lista: 'Gravar lista', case: 'Gravar case', conhecimento: 'Gravar conhecimento', objecao: 'Gravar objeção', resultado_reuniao: 'Gravar resultado' }[aba];
  return ui.formulario({ acao: ui.url(BASE, {}, { aba }), tipo: aba, botao, campos: ui.h`${campos}` });
}

function pagina({ aba, ok = '', erros = [], valores = {}, rec = 0 }, metas) {
  const contagens = Object.fromEntries(Object.keys(CAMPOS).filter(t => t !== 'metas').map(t => [t, lerTipo(t)]));
  const avisos = [
    ok && ui.aviso(OK[aba] || 'Gravado.', 'ok'),
    rec > 0 && ui.aviso(`${ui.num(rec)} linha(s) da lista não entraram: faltou nome ou WhatsApp válido. As outras foram gravadas.`, 'alerta'),
    erros.length > 0 && ui.aviso(ui.h`<b>Não gravei. Corrija:</b><ul class="lista">${erros.map(e => ui.h`<li>${e}</li>`)}</ul>`, 'erro'),
  ];
  const feitos = Object.entries(contagens).map(([t, linhas]) => ui.kpi({
    rotulo: ROTULO_TIPO[t], icone: 'mais', valor: ui.num(linhas.length),
    sub: t === 'lista' ? `${ui.num(linhas.reduce((s, e) => s + (e.dados?.validos || 0), 0))} contatos` : '',
    como: t === 'lista' ? 'importações gravadas (linha do arquivo); contatos = soma dos válidos' : 'linhas gravadas em painel/dados/' + t + '.jsonl, desde o início do painel',
  }));
  const todas = Object.entries(contagens).flatMap(([t, linhas]) => linhas.map(e => ({ ...e, tipo: t }))).sort((a, b) => String(b.t).localeCompare(String(a.t))).slice(0, 15);
  const abaAtiva = aba;
  return ui.h`${ui.cabecalho({ titulo: 'Alimentar dados', sub: 'O que entra pelo painel fica gravado só aqui (painel/dados). Ainda não entra na fila do Oráculo nem no CRM.' })}
    ${ui.abas(BASE, ABAS, abaAtiva)}
    ${avisos}
    ${ui.cartao(ROTULO_TIPO[aba], ui.h`${aba === 'metas' ? ui.aviso(`Valores atuais: ${ui.num(metas.dia)} reuniões por dia, ${ui.num(metas.semana)} por semana, ${ui.num(metas.mes)} por mês e ${ui.num(metas.leadsDia)} leads por dia.`, 'info') : ''}
      ${formulario(aba, valores, metas)}`, { sub: aba === 'metas' ? 'Muda os potes da Visão geral.' : 'Gravado no painel. Ainda não vai para o Oráculo.' })}
    <h2 class="secao-titulo">O que já foi alimentado</h2>
    ${ui.grade(3, feitos)}
    ${ui.comoContamos('contagem de linhas de cada arquivo em painel/dados. Metas não entram aqui; estão na aba Metas.')}
    <h2 class="secao-titulo">Últimas entradas</h2>
    ${ui.cartao(null, ui.tabela([
      { rotulo: 'Quando', valor: e => ui.haQuanto(e.t) },
      { rotulo: 'Tipo', valor: e => ROTULO_TIPO[e.tipo] || e.tipo },
      { rotulo: 'Entrada', valor: e => resumo(e) },
    ], todas, { vazio: 'Nada gravado ainda. Use as abas acima para alimentar o painel.' }))}
    ${ui.comoContamos('as 15 entradas mais recentes de todos os tipos.')}`;
}

export async function tela(ctx) {
  const aba = ui.abaAtual(ctx.query, ABAS);
  const titulo = 'Alimentar dados';
  CLOSERS = await dados.closers();
  let metas;
  try { metas = dados.metas(); } catch { metas = { ...dados.METAS_PADRAO }; }
  if (ctx.metodo !== 'POST') {
    return { titulo, html: pagina({ aba, ok: ctx.query.ok === '1' ? '1' : '', rec: Math.max(0, parseInt(ctx.query.rec, 10) || 0) }, metas) };
  }

  // POST: o formulário manda o tipo em _tipo; a aba vem do próprio tipo.
  const tipo = valorDe(ctx.corpo?._tipo);
  if (!ABAS.some(a => a.id === tipo)) return { titulo, html: pagina({ aba: 'lead', erros: ['Formulário desconhecido. Recarregue a página.'] }, metas) };
  const valores = ctx.corpo || {};
  if (tipo === 'metas') {
    const { erros, dados: d } = validar('metas', valores);
    if (erros.length) return { titulo, html: pagina({ aba: 'metas', erros, valores }, metas) };
    try { dados.salvarMetas({ dia: d.dia, semana: d.semana, mes: d.mes, leadsDia: d.leadsDia }); }
    catch (e) { return { titulo, html: pagina({ aba: 'metas', erros: [e.message], valores }, dados.metas()) }; }
    return { redirecionar: `${BASE}?aba=metas&ok=1` };
  }
  const { erros, dados: d } = validar(tipo, valores);
  if (erros.length) return { titulo, html: pagina({ aba: tipo, erros, valores: { ...valores, ...d } }, metas) };
  try { gravar(tipo, d); }
  catch (e) { return { titulo, html: pagina({ aba: tipo, erros: [e.message], valores }, metas) }; }
  const rec = d.recusadas ? `&rec=${d.recusadas}` : '';
  return { redirecionar: `${BASE}?aba=${tipo}&ok=1${rec}` };
}
