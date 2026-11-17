// Componentes de tela. Tudo aqui devolve HTML seguro (objeto Cru). Regra da casa: texto de lead, do CRM, do log
// ou de formulário NUNCA entra na página sem escape. Use a etiqueta h`...` para montar HTML: ela escapa sozinha
// tudo que você interpolar, menos o que já é HTML seguro (saída de h, dos componentes ou de cru()).
import fs from 'node:fs';
import path from 'node:path';
import { ROTAS, GRUPOS, GRUPO_PRINCIPAL, nomeDaTela } from './rotas.mjs';
import { PAINEL_DIR, TZ } from './oraculo.mjs';

// ---------- escape ----------
class Cru { constructor(s) { this.s = s; } toString() { return this.s; } }
const MAPA = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Escapa texto para HTML. HTML seguro (Cru) passa direto; null e undefined viram ''. */
export const esc = v => v instanceof Cru ? v.s : String(v ?? '').replace(/[&<>"']/g, c => MAPA[c]);
/** true se o valor é HTML seguro (saída de h, de um componente ou de cru). O servidor só aceita tela que devolve isso. */
export const ehSeguro = v => v instanceof Cru;
/** Marca uma string como HTML já seguro. Só use com HTML que VOCÊ escreveu; nunca com dado de fora. */
export const cru = s => new Cru(String(s ?? ''));
const junta = v => Array.isArray(v) ? v.map(junta).join('') : (v === false || v === true || v == null) ? '' : esc(v);
/** Etiqueta de template: h`<b>${nome}</b>`. Escapa cada valor; listas são juntadas; false/null/undefined somem. */
export const h = (partes, ...vals) => new Cru(partes.reduce((a, p, i) => a + p + (i < vals.length ? junta(vals[i]) : ''), ''));

// ---------- formatos ----------
const f = (opts) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, ...opts });
const dt = v => { const d = v instanceof Date ? v : new Date(v); return isNaN(d) ? null : d; };
/** 15/11 */
export const fmtDia = v => dt(v) ? f({ day: '2-digit', month: '2-digit' }).format(dt(v)) : '';
/** 15/11/2026 */
export const fmtData = v => dt(v) ? f({ day: '2-digit', month: '2-digit', year: 'numeric' }).format(dt(v)) : '';
/** 14:30 */
export const fmtHora = v => dt(v) ? f({ hour: '2-digit', minute: '2-digit' }).format(dt(v)) : '';
/** 15/11, 14:30 */
export const fmtDataHora = v => dt(v) ? `${fmtDia(v)}, ${fmtHora(v)}` : '';
/** domingo, 15 de novembro */
export const fmtExtenso = v => dt(v) ? f({ weekday: 'long', day: 'numeric', month: 'long' }).format(dt(v)) : '';
const passo = ms => { const m = Math.round(ms / 60000); return m < 1 ? null : m < 60 ? m + ' min' : m < 60 * 36 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };
/** há 5 min · há 3 h · há 2 d (futuro vira "em ...") */
export const haQuanto = (v, agora = Date.now()) => { if (!dt(v)) return ''; const ms = agora - dt(v).getTime(), p = passo(Math.abs(ms)); return !p ? 'agora' : ms >= 0 ? 'há ' + p : 'em ' + p; };
/** em 2 d (passado vira "há ...") */
export const emQuanto = (v, agora = Date.now()) => haQuanto(v, agora);
/** 1.234 */
export const num = n => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
/** R$ 1.200,00 */
export const brl = n => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** 42% (0% se o total for zero) */
/** Texto de erro para a tela: se vier uma página HTML (ex.: erro 502 do Cloudflare), fica só o título dela; sobra de tag sai. */
export const semHtml = v => { const s = String(v ?? ''), i = s.search(/<(!doctype|html|head|body)\b/i); if (i < 0) return s.replace(/<[^>]{0,200}>/g, ' ').replace(/\s+/g, ' ').trim(); const t = s.slice(i).match(/<title[^>]*>([^<]*)/i)?.[1]?.trim(); return (s.slice(0, i) + ' ' + (t ? `(o servidor devolveu a página "${t}")` : '(o servidor devolveu uma página de erro)')).replace(/\s+/g, ' ').trim(); };
/** Valor de campo do CRM para a tela: lista gravada como ["a","b"] vira "a, b"; o resto fica igual. */
export const valorCampo = v => { if (Array.isArray(v)) return v.join(', '); const s = String(v ?? '').trim(); if (/^\[.*\]$/s.test(s)) { try { const j = JSON.parse(s); if (Array.isArray(j)) return j.join(', '); } catch { } } return s; };
export const pct = (parte, total) => total > 0 ? Math.round(parte / total * 100) + '%' : '0%';
/** Monta um endereço mantendo a query atual e trocando o que vier em `mudar` (valor vazio remove a chave). */
export function url(base, query = {}, mudar = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...query, ...mudar })) if (v !== '' && v != null) q.set(k, v);
  const s = q.toString(); return base + (s ? '?' + s : '');
}

// ---------- ícones (linha, 24x24) ----------
const ICONES = {
  casa: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  chat: '<path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.7A8.4 8.4 0 1 1 21 11.5z"/>',
  alvo: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
  escudo: '<path d="M12 3l8 3v6c0 5-3.4 8.2-8 9-4.6-.8-8-4-8-9V6z"/>',
  'escudo-alerta': '<path d="M12 3l8 3v6c0 5-3.4 8.2-8 9-4.6-.8-8-4-8-9V6z"/><path d="M12 8v5M12 16.5v.1"/>',
  calendario: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  crm: '<path d="M4 6h16M4 12h10M4 18h6"/><circle cx="18" cy="15" r="3"/>',
  funil: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
  cartao: '<rect x="2" y="6" width="20" height="13" rx="2"/><path d="M2 10.5h20M6 15h4"/>',
  enviar: '<path d="M21 3 10 14M21 3l-7 18-4-7-7-4z"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7.5 9 6 9-6"/>',
  voltar: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>',
  pessoas: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
  bussola: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  blocos: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
  ciclo: '<path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>',
  grafico: '<path d="M2 20h20M5 20V11M10 20V4M15 20v-7M20 20V8"/>',
  lista: '<path d="M10 6h11M10 12h11M10 18h11M3.5 6l1.2 1.2L7 5M3.5 12l1.2 1.2L7 11M3.5 18l1.2 1.2L7 17"/>',
  mais: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  livro: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11"/>',
  pulso: '<path d="M2 12h4l3-8 4 16 3-8h6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lupa: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  raio: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  alerta: '<path d="M12 3 2 20h20zM12 10v5M12 17.5v.1"/>',
  sair: '<path d="M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5M10 8l-4 4 4 4M6 12h10"/>',
  externo: '<path d="M14 4h6v6M20 4 10 14M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  usuario: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  dinheiro: '<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1 1.7 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6v12"/>',
};
/** Ícone de linha. Nomes: casa, chat, alvo, escudo, escudo-alerta, calendario, crm, funil, cartao, enviar, email, voltar,
 *  pessoas, bussola, blocos, ciclo, grafico, lista, mais, livro, pulso, check, relogio, lupa, raio, alerta, sair, externo, usuario, dinheiro. */
export const icone = nome => cru(`<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[nome] || ICONES.alvo}</svg>`);

// ---------- peças ----------
const TONS = new Set(['quente', 'morno', 'frio', 'neutro', 'ok', 'info', 'erro', 'tag', 'destaque']);
/** Selo em pílula. tom: quente (laranja), morno (âmbar), frio (azul), neutro (cinza), ok (verde), info (azul), erro (vermelho), tag (escuro, texto de código), destaque (laranja cheio). */
export const selo = (texto, tom = 'neutro') => h`<span class="selo selo-${TONS.has(tom) ? tom : 'neutro'}">${texto}</span>`;
const TOM_TEMP = { quente: 'quente', morno: 'morno', frio: 'frio', desqualificado: 'neutro', indefinido: 'neutro' };
/** Selo de temperatura a partir da classificação do Oráculo (quente, morno, frio, desqualificado, indefinido). */
export const seloTemperatura = t => { const k = String(t || 'indefinido').toLowerCase(); return selo(k.charAt(0).toUpperCase() + k.slice(1), TOM_TEMP[k] || 'neutro'); };
/** Selo do ICP: "B · 52". */
export const seloIcp = (faixa, score) => selo(score == null ? faixa : `${faixa} · ${score}`, { A: 'quente', B: 'morno', C: 'frio', D: 'neutro' }[faixa] || 'neutro');

/** Botão em forma de link. opts: primario (laranja), externo (abre em outra aba), icone. */
export const botao = (rotulo, href, { primario = false, externo = false, icone: ic = null } = {}) =>
  h`<a class="botao${primario ? ' botao-primario' : ''}" href="${href}"${externo ? cru(' target="_blank" rel="noopener noreferrer"') : ''}>${ic ? icone(ic) : ''}${rotulo}</a>`;

/** Cabeçalho da tela: título, subtítulo e botões à direita (acoes = HTML dos botões). */
export const cabecalho = ({ titulo, sub = '', acoes = '' }) =>
  h`<header class="cabecalho"><div><h1>${titulo}</h1>${sub ? h`<p class="sub">${sub}</p>` : ''}</div>${acoes ? h`<div class="acoes">${acoes}</div>` : ''}</header>`;

/** Cartão. corpo = HTML (h`...` ou componente). opts: sub, acao (HTML à direita do título), classe, id. */
export const cartao = (titulo, corpo, { sub = '', acao = '', classe = '', id = '' } = {}) =>
  h`<section class="cartao ${classe}"${id ? h` id="${id}"` : ''}>${titulo || acao ? h`<div class="cartao-topo"><div>${titulo ? h`<h2>${titulo}</h2>` : ''}${sub ? h`<p class="sub">${sub}</p>` : ''}</div>${acao}</div>` : ''}${corpo}</section>`;

/** Cartão de número. `como` é obrigatório: é a linha "Como contamos". opts: icone, sub (linha pequena sob o número), destaque (número em laranja). */
export const kpi = ({ rotulo, valor, como, icone: ic = 'alvo', sub = '', destaque = false, href = '' }) => href ? h`<a class="kpi-link" href="${href}">${kpi({ rotulo, valor, como, icone: ic, sub, destaque })}</a>` :
  h`<section class="cartao kpi"><div class="kpi-topo"><span class="kpi-ico">${icone(ic)}</span><span>${rotulo}</span></div><div class="kpi-valor${destaque ? ' laranja' : ''}">${valor}</div>${sub ? h`<div class="kpi-sub">${sub}</div>` : ''}<p class="como"${como ? '' : cru(' data-falta-como="1"')}><b>Como contamos:</b> ${como || 'FALTA EXPLICAR ESTE NÚMERO'}</p></section>`;

/** Número pequeno sem cartão próprio (para grades de números dentro de um cartão). */
export const numero = ({ valor, rotulo, sub = '' }) => h`<div class="numero"><b>${valor}</b><span>${rotulo}</span>${sub ? h`<small>${sub}</small>` : ''}</div>`;

/** Linha "Como contamos" solta, para pôr embaixo de gráfico, tabela ou lista. */
export const comoContamos = texto => h`<p class="como"><b>Como contamos:</b> ${texto}</p>`;

/** Barra horizontal. total = base do percentual (se faltar, usa max). destino: true pinta de laranja (a barra que é o objetivo). sub = linha pequena sob o rótulo. */
export function barra({ rotulo, valor, total = 0, max = 0, destino = false, sub = '', mostraPct = true }) {
  const base = max || total || valor || 1, larg = Math.max(0, Math.min(100, valor / base * 100));
  return h`<div class="barra"><div class="barra-rot">${rotulo}${sub ? h`<small>${sub}</small>` : ''}</div><div class="barra-trilho"><span class="barra-cheio${destino ? ' destino' : ''}" style="width:${larg.toFixed(1)}%"></span></div><div class="barra-val"><b>${num(valor)}</b>${mostraPct && total ? h`<small>${pct(valor, total)}</small>` : ''}</div></div>`;
}
/** Várias barras: itens = [{ rotulo, valor, destino?, sub? }]. O percentual é sobre a soma; a largura é sobre o maior. Lista vazia mostra `vazio`. */
export function barras(itens, { vazio: txt = 'Sem dados ainda.', mostraPct = true } = {}) {
  if (!itens?.length) return vazio(txt);
  const total = itens.reduce((s, i) => s + (i.valor || 0), 0), max = Math.max(...itens.map(i => i.valor || 0), 1);
  return h`<div class="barras">${itens.map(i => barra({ ...i, total, max, mostraPct }))}</div>`;
}

/** Tabela. colunas = [{ rotulo, valor: linha => conteúdo, classe? }] (ou { rotulo, chave }). O conteúdo é escapado, a não ser que seja HTML seguro. */
export function tabela(colunas, linhas, { vazio: txt = 'Nada para mostrar.', classe = '' } = {}) {
  if (!linhas?.length) return vazio(txt);
  return h`<div class="tabela-rolagem"><table class="tabela ${classe}"><thead><tr>${colunas.map(c => h`<th class="${c.classe || ''}">${c.rotulo}</th>`)}</tr></thead><tbody>${linhas.map(l => h`<tr>${colunas.map(c => h`<td class="${c.classe || ''}">${c.valor ? c.valor(l) : l[c.chave]}</td>`)}</tr>`)}</tbody></table></div>`;
}

/** Qual aba está aberta: o ?aba= da URL se existir na lista, senão a primeira. */
export const abaAtual = (query, itens) => itens.some(i => i.id === query?.aba) ? query.aba : itens[0]?.id;
/** Abas no topo, por ?aba=. itens = [{ id, rotulo, n? }]. Trocar de aba limpa os outros filtros. */
export const abas = (base, itens, atual) =>
  h`<nav class="abas">${itens.map(i => h`<a href="${url(base, {}, { aba: i.id })}" class="${i.id === atual ? 'ativa' : ''}">${i.rotulo}${i.n != null ? h` <span class="conta">${num(i.n)}</span>` : ''}</a>`)}</nav>`;

/** Filtros em pílula por um parâmetro da URL (padrão ?f=). itens = [{ id, rotulo, n? }]; id '' é o "Todos". Mantém o resto da query (ex.: a aba). */
export const filtros = (base, query, itens, { nome = 'f' } = {}) =>
  h`<nav class="filtros">${itens.map(i => h`<a href="${url(base, query, { [nome]: i.id })}" class="${(query?.[nome] || '') === i.id ? 'ativo' : ''}">${i.rotulo}${i.n != null ? h` <span class="conta">${num(i.n)}</span>` : ''}</a>`)}</nav>`;

let nPote = 0;
/** Pote da sala de guerra: vidro com tampa que enche de laranja. valor de meta. */
export function pote({ rotulo, valor, meta }) {
  const p = meta > 0 ? Math.min(1, valor / meta) : 0, id = 'pote' + (++nPote), topo = 176 - Math.round(p * 142);
  const onda = (y, a) => `M-60 ${y} q15 -${a} 30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 t30 0 V190 H-60z`;
  return h`<figure class="pote"><svg viewBox="0 0 120 184" role="img" aria-label="${rotulo}: ${valor} de ${meta}">
<defs><clipPath id="${id}"><rect x="6" y="32" width="108" height="146" rx="10"/></clipPath></defs>
<rect class="pote-tampa" x="24" y="2" width="72" height="18" rx="5"/>
<rect class="pote-vidro-fundo" x="4" y="30" width="112" height="150" rx="12"/>
${p > 0 ? h`<g clip-path="url(#${id})"><path class="pote-onda2" d="${onda(topo - 3, 7)}"/><path class="pote-onda" d="${onda(topo, 6)}"/></g>` : ''}
<rect class="pote-vidro" x="4" y="30" width="112" height="150" rx="12"/>
<text class="pote-num" x="60" y="104" text-anchor="middle">${num(valor)}</text><text class="pote-meta" x="60" y="128" text-anchor="middle">de ${num(meta)}</text>
</svg><figcaption><b>${rotulo}</b><span>faltam ${num(Math.max(0, meta - valor))} · ${pct(valor, meta)}</span></figcaption></figure>`;
}

/** Anel de score (0 a max). opts: rotulo (texto pequeno sob o número), max (padrão 100). */
export function anel(valor, { max = 100, rotulo = '' } = {}) {
  const C = 2 * Math.PI * 26, p = Math.max(0, Math.min(1, (valor || 0) / max));
  return h`<svg class="anel" viewBox="0 0 64 64" role="img" aria-label="${rotulo || 'score'} ${valor}"><circle class="anel-trilho" cx="32" cy="32" r="26"/><circle class="anel-cheio" cx="32" cy="32" r="26" stroke-dasharray="${(C * p).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 32 32)"/><text x="32" y="${rotulo ? 33 : 37}" text-anchor="middle" class="anel-num">${valor ?? '–'}</text>${rotulo ? h`<text x="32" y="45" text-anchor="middle" class="anel-rot">${rotulo}</text>` : ''}</svg>`;
}

/** Lista vazia: frase curta e, se fizer sentido, um botão (acao = HTML). */
export const vazio = (texto, acao = '') => h`<div class="vazio"><p>${texto}</p>${acao}</div>`;

/** Cartão de erro (vermelho). O detalhe é escapado. O teste procura a marca data-erro. */
export const erroCartao = (titulo, detalhe = '') =>
  h`<section class="cartao erro" data-erro="1"><div class="cartao-topo"><div><h2>${icone('alerta')} ${titulo}</h2><p class="sub">O resto do painel continua funcionando. Recarregue em instantes; se persistir, veja a tela Saúde do Oráculo.</p></div></div><pre class="erro-detalhe">${semHtml(detalhe?.message || detalhe || '').slice(0, 600)}</pre></section>`;

/** Roda `fn` (que devolve HTML) e, se ela falhar, devolve um cartão de erro no lugar. Use um bloco por pedaço da tela que depende do CRM. */
export async function bloco(titulo, fn) {
  try { return await fn(); } catch (e) { console.error(`[bloco] ${titulo}:`, e); return erroCartao(`Não deu para carregar: ${titulo}`, e); }
}

/** Grade de colunas iguais: grade(3, [a, b, c]). Em tela estreita vira uma coluna. n de 2 a 5. */
export const grade = (n, itens, classe = '') => h`<div class="grade g${Math.max(1, Math.min(5, n))} ${classe}">${itens}</div>`;

/** Balão de conversa. lado: 'saida' (nós, à direita) ou 'entrada' (lead, à esquerda). rodape = "David · 14/11, 10:20" e afins; selos = HTML. */
export const balao = ({ texto, lado = 'entrada', rodape = '', selos = '' }) =>
  h`<div class="balao balao-${lado === 'saida' ? 'saida' : 'entrada'}"><div class="balao-texto">${texto}</div>${rodape || selos ? h`<div class="balao-rodape">${rodape} ${selos}</div>` : ''}</div>`;

/** Lista de pares rótulo → valor (ficha do lead, campos SPIN). itens = [[rotulo, valor], ...]; valor vazio mostra "—". */
export const ficha = itens => h`<dl class="ficha">${itens.map(([k, v]) => h`<div><dt>${k}</dt><dd>${v === '' || v == null ? '—' : v}</dd></div>`)}</dl>`;

/** Campo de formulário. tipo: text, tel, number, email, date, textarea, select. opcoes (select) = ['a', 'b'] ou [{ valor, rotulo }]. */
export function campo({ nome, rotulo, tipo = 'text', valor = '', obrigatorio = false, opcoes = [], ajuda = '', linhas = 4, min = null, max = null }) {
  const req = obrigatorio ? cru(' required') : '';
  const entrada = tipo === 'textarea' ? h`<textarea name="${nome}" rows="${linhas}"${req}>${valor}</textarea>`
    : tipo === 'select' ? h`<select name="${nome}"${req}><option value="">Escolha…</option>${opcoes.map(o => { const v = o.valor ?? o, r = o.rotulo ?? o; return h`<option value="${v}"${String(v) === String(valor) ? cru(' selected') : ''}>${r}</option>`; })}</select>`
      : h`<input type="${tipo}" name="${nome}" value="${valor}"${min != null ? h` min="${min}"` : ''}${max != null ? h` max="${max}"` : ''}${req}>`;
  return h`<label class="campo"><span>${rotulo}${obrigatorio ? ' *' : ''}</span>${entrada}${ajuda ? h`<small>${ajuda}</small>` : ''}</label>`;
}
/** Formulário POST para a própria tela. acao = endereço (ex.: '/alimentar?aba=metas'); campos = HTML dos campos; `tipo` vai num campo escondido. */
export const formulario = ({ acao, campos, botao: rot = 'Salvar', tipo = '' }) =>
  h`<form class="formulario" method="post" action="${acao}">${tipo ? h`<input type="hidden" name="_tipo" value="${tipo}">` : ''}<div class="campos">${campos}</div><button class="botao botao-primario" type="submit">${rot}</button></form>`;

/** Aviso em faixa. tom: info, ok, erro, alerta. */
export const aviso = (texto, tom = 'info') => h`<div class="aviso aviso-${['info', 'ok', 'erro', 'alerta'].includes(tom) ? tom : 'info'}">${texto}</div>`;

/** Tela ainda sem conteúdo: título, o que vai mostrar e a lista do que entra. */
export const emConstrucao = ({ titulo, sub, itens = [] }) =>
  h`${cabecalho({ titulo, sub })}${cartao('Em construção', h`<p class="sub">Esta tela já está no ar com a estrutura do painel. O conteúdo entra na próxima etapa:</p><ul class="lista">${itens.map(i => h`<li>${i}</li>`)}</ul>`, { classe: 'construcao' })}`;

// ---------- Markdown simples (escapa tudo) ----------
const emLinha = t => esc(t)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
const celulas = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
/** Markdown → HTML seguro. Entende títulos (#), listas (- e 1.), tabelas (| a | b |), negrito (**), código (` e ```), citação (>), linha (---) e link http(s). Todo o texto é escapado. */
export function md(texto) {
  const ls = String(texto || '').replace(/\r/g, '').split('\n'), out = [];
  let i = 0, par = [];
  const fechaPar = () => { if (par.length) { out.push('<p>' + par.map(emLinha).join('<br>') + '</p>'); par = []; } };
  while (i < ls.length) {
    const l = ls[i];
    if (/^```/.test(l)) { fechaPar(); const cod = []; i++; while (i < ls.length && !/^```/.test(ls[i])) cod.push(ls[i++]); i++; out.push('<pre><code>' + esc(cod.join('\n')) + '</code></pre>'); continue; }
    if (!l.trim()) { fechaPar(); i++; continue; }
    const t = l.match(/^(#{1,6})\s+(.*)$/);
    if (t) { fechaPar(); const n = Math.min(6, t[1].length + 1); out.push(`<h${n}>${emLinha(t[2].replace(/\s+#+$/, ''))}</h${n}>`); i++; continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { fechaPar(); out.push('<hr>'); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?[\s:|-]+\|?\s*$/.test(ls[i + 1] || '') && (ls[i + 1] || '').includes('-')) {
      fechaPar(); const cab = celulas(l); i += 2; const corpo = [];
      while (i < ls.length && /^\s*\|.*\|\s*$/.test(ls[i])) corpo.push(celulas(ls[i++]));
      out.push('<div class="tabela-rolagem"><table class="tabela"><thead><tr>' + cab.map(c => `<th>${emLinha(c)}</th>`).join('') + '</tr></thead><tbody>' + corpo.map(r => '<tr>' + cab.map((_, k) => `<td>${emLinha(r[k] ?? '')}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    const li = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li) { // ponytail: sublista vira item recuado (classe n2), sem <ul> aninhado de verdade
      fechaPar(); const ord = /\d/.test(li[2]), tag = ord ? 'ol' : 'ul', itens = [];
      while (i < ls.length) {
        const m = ls[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (m) { itens.push({ n: m[1].length >= 2 ? 2 : 1, t: [m[3]] }); i++; }
        else if (ls[i].trim() && /^\s{2,}/.test(ls[i]) && itens.length) { itens.at(-1).t.push(ls[i].trim()); i++; }
        else break;
      }
      out.push(`<${tag}>` + itens.map(x => `<li${x.n === 2 ? ' class="n2"' : ''}>${x.t.map(emLinha).join('<br>')}</li>`).join('') + `</${tag}>`);
      continue;
    }
    if (/^\s*>/.test(l)) { fechaPar(); const q = []; while (i < ls.length && /^\s*>/.test(ls[i])) q.push(ls[i++].replace(/^\s*>\s?/, '')); out.push('<blockquote>' + q.map(emLinha).join('<br>') + '</blockquote>'); continue; }
    par.push(l); i++;
  }
  fechaPar();
  return new Cru('<div class="md">' + out.join('\n') + '</div>');
}
/** Divide um Markdown em seções pelo título de nível `nivel` (padrão 2, "## "). Devolve [{ titulo, texto }]; o que vem antes do primeiro título fica com titulo ''. */
export function secoesMd(texto, nivel = 2) {
  const re = new RegExp('^' + '#'.repeat(nivel) + '\\s+(.*)$'), secoes = [{ titulo: '', texto: '' }];
  let cerca = false;
  for (const l of String(texto || '').split('\n')) {
    if (/^```/.test(l)) cerca = !cerca;
    const m = !cerca && l.match(re);
    if (m) secoes.push({ titulo: m[1].trim(), texto: '' }); else secoes.at(-1).texto += l + '\n';
  }
  return secoes.filter(s => s.titulo || s.texto.trim());
}

// ---------- layout ----------
const temArquivo = rel => fs.existsSync(path.join(PAINEL_DIR, 'public', rel));
/** Página inteira: barra lateral + conteúdo. Uso do servidor; as telas só devolvem { titulo, html }.
 *  oraculo = dados.estadoOraculo() (selo do rodapé). */
export function layout({ rota, titulo, html, oraculo = null }) {
  const atual = ROTAS.find(r => r.rota === rota), nome = atual ? nomeDaTela(atual) : '';
  const item = r => h`<a class="lat-item${r.rota === rota ? ' ativo' : ''}" href="${r.rota}"${r.rota === rota ? cru(' aria-current="page"') : ''}>${icone(r.icone)}<span>${r.titulo}</span></a>`;
  const grupo = g => h`<div class="lat-grupo">${g}</div>${ROTAS.filter(r => r.grupo === g).map(item)}`;
  const fundo = GRUPOS.filter(g => g !== GRUPO_PRINCIPAL), noFundo = atual && atual.grupo !== GRUPO_PRINCIPAL;
  return '<!doctype html>\n' + h`<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Oráculo · Place2u${titulo ? ' · ' + titulo : ''}</title>
<link rel="stylesheet" href="/app.css">${nome && temArquivo(`telas/${nome}.css`) ? h`<link rel="stylesheet" href="/telas/${nome}.css">` : ''}
<script src="/app.js"></script></head>
<body><header class="topo"><div class="topo-in">
<a class="marca" href="/"><span class="marca-nome">Place<b>2</b>u</span><span class="marca-sub">Oráculo SDR</span></a>
<nav class="topo-nav" aria-label="Principal">${ROTAS.filter(r => r.grupo === GRUPO_PRINCIPAL).map(item)}
<details class="topo-mais${noFundo ? ' ativo' : ''}"><summary>${noFundo ? atual.titulo : 'Aprofundar'} <span aria-hidden="true">▾</span></summary><div class="topo-menu">${fundo.map(g => h`<div class="topo-col">${grupo(g)}</div>`)}</div></details></nav>
<div class="topo-dir">${oraculo ? h`<a class="lat-estado" href="/saude" title="${oraculo.detalhe || ''}">${selo(oraculo.rotulo, oraculo.tom)}</a>` : ''}<button type="button" class="topo-tema" data-tema title="Alternar tema claro/escuro" aria-label="Alternar tema">◐</button></div>
</div></header>
<main class="conteudo" id="conteudo">${html}</main>
<footer class="rodape">Eles cuidam da sua conta. <b>A Place2u constrói a sua empresa.</b></footer>
${nome && temArquivo(`telas/${nome}.js`) ? h`<script src="/telas/${nome}.js" defer></script>` : ''}</body></html>`;
}
