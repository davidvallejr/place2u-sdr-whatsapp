// Tela /modulos — Módulos M0 a M15. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Fonte: seção 4 de oraculo/docs/plano-diretor-comercial.md (estado na tabela; campos em cada módulo).
import * as ui from '../lib/ui.mjs';
import * as d from '../lib/telas/direcao.mjs';

const TITULO = 'Módulos';
const ESTADOS = [
  { id: 'construir', rotulo: 'A construir', tom: 'frio' },
  { id: 'parcial', rotulo: 'Parcial', tom: 'morno' },
  { id: 'existe', rotulo: 'Já existe', tom: 'ok' },
  { id: 'indefinido', rotulo: 'Sem estado', tom: 'neutro' },
];
const estadoCod = t => { const s = String(t || '').toLowerCase(); return /constru/.test(s) ? 'construir' : /parcial/.test(s) ? 'parcial' : /existe|pronto|feito/.test(s) ? 'existe' : 'indefinido'; };
const ESTADO = Object.fromEntries(ESTADOS.map(e => [e.id, e]));

// "SDR David: ... E-mail: ... Humano: ..." -> { 'SDR David': ..., 'E-mail': ..., Humano: ... }
function canaisDe(txt) {
  const p = String(txt || '').split(/(SDR David:|E-mail:|Humano:)/), out = {};
  for (let i = 1; i < p.length; i += 2) out[p[i].replace(':', '')] = (p[i + 1] || '').trim();
  return Object.keys(out).length ? out : null;
}

// Lê os módulos da seção 4: a tabela dá o estado; cada "### M<n> — nome" traz os campos em lista.
export function lerModulos(texto) {
  const sec = d.secao(texto, /^4\./) || d.secao(texto, /Módulos/i);
  if (!sec) return { achou: false };
  const estadoTab = {};
  for (const l of sec.texto.split('\n')) { const m = l.match(/^\|\s*(M\d+)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*$/); if (m) estadoTab[m[1]] = m[3]; }
  const modulos = d.subsecoes(sec.texto).filter(s => /^M\d+\b/.test(s.titulo)).map(s => {
    const id = s.titulo.match(/^(M\d+)/)[1];
    const campos = {}, resto = [];
    for (const l of s.texto.split('\n')) {
      const m = l.match(/^-\s+\*\*(.+?)\*\*\s*(.*)$/);
      if (m) campos[m[1].replace(/\.$/, '').trim()] = m[2].trim();
      else if (l.trim()) resto.push(l);
    }
    const estado = estadoCod(estadoTab[id] || campos['Estado atual']);
    return { id, nome: s.titulo.replace(/^M\d+\s*[—-]\s*/, ''), campos, canais: canaisDe(campos['Canais']), resto: resto.join('\n').trim(), estado };
  });
  return { achou: true, modulos, tabela: Object.keys(estadoTab).length > 0 };
}

const campo = (c, nome) => c.campos[nome] ? d.semNegrito(c.campos[nome]) : '';

function cartaoModulo(m) {
  const e = ESTADO[m.estado];
  const papel = m.canais ? [
    ['Papel do SDR David', m.canais['SDR David'] || '—'],
    ['Papel do e-mail', m.canais['E-mail'] || '—'],
    ['Papel do humano', m.canais['Humano'] || '—'],
  ] : [['Canais', campo(m, 'Canais') || '—']];
  const resto = m.resto ? ui.md(m.resto) : '';
  return ui.cartao(`${m.id} · ${m.nome}`, ui.h`${ui.ficha([
    ['Objetivo', campo(m, 'Objetivo')],
    ['Quem entra', campo(m, 'Quem entra')],
    ['Gatilho', campo(m, 'Gatilho')],
    ...papel,
    ['Cadência', campo(m, 'Cadência')],
    ['Teto', campo(m, 'Teto')],
    ['Parada', campo(m, 'Parada')],
    ['Oferta ou mensagem', campo(m, 'Oferta ou mensagem')],
    ['Automático, assistido, humano', campo(m, 'Automático, assistido, humano')],
    ['Indicador', campo(m, 'Indicador')],
    ['Estado atual', campo(m, 'Estado atual')],
    ['Escolha feita', campo(m, 'Escolha feita')],
  ])}${resto}`, { acao: ui.selo(e.rotulo, e.tom), classe: 'modulo' });
}

export async function tela(ctx) {
  const cab = ui.cabecalho({ titulo: TITULO, sub: 'M0 a M15 do plano: objetivo, quem entra, gatilho, papel de cada canal, cadência, teto e estado.' });
  const t = d.textoPlano();
  if (!t) return { titulo: TITULO, html: ui.h`${cab}${d.avisoArquivo()}` };
  const lidos = lerModulos(t);
  if (!lidos.achou) return { titulo: TITULO, html: ui.h`${cab}${d.avisoSecao('4. Módulos', t)}` };

  const todos = lidos.modulos;
  const f = ctx.query.f && ESTADO[ctx.query.f] ? ctx.query.f : '';
  const lista = f ? todos.filter(m => m.estado === f) : todos;
  const contagem = c => todos.filter(m => m.estado === c).length;
  const filtros = [{ id: '', rotulo: 'Todos', n: todos.length }, ...ESTADOS.map(e => ({ id: e.id, rotulo: e.rotulo, n: contagem(e.id) }))];

  let ativas = '';
  try {
    ativas = ui.cartao('Frentes que o Oráculo já roda (estado real)', ui.h`${ui.tabela([
      { rotulo: 'Frente', valor: x => ui.h`<a href="${x.link}"><b>${x.frente}</b></a>` },
      { rotulo: 'Situação agora', valor: x => ui.selo(x.selo.rotulo, x.selo.tom) },
      { rotulo: 'Como roda (.env)', valor: x => x.env, classe: 'sub' },
      { rotulo: 'Estado agora', valor: x => x.estado },
      { rotulo: 'Módulo do plano', valor: x => x.modulo },
    ], d.frentesAtivas(ctx.agora || new Date()))}${ui.comoContamos('lido agora do Oráculo: estado.campanha (fila, levas, enviados), oraculo/.env (só valores que não são segredo) e log dos últimos 7 dias (reuniões marcadas no CRM, remarcadas e avisos ao vendedor). O estado de cada módulo logo abaixo continua sendo o que está escrito no plano; esta tela não altera o plano.')}`, { sub: 'A campanha de reengajar e o motor de agenda existem no Oráculo, mesmo com o módulo do plano ainda como parcial ou a construir.' });
  } catch (e) { console.error('[modulos] frentes do Oráculo:', e.message); ativas = ui.aviso('Não consegui ler o estado do Oráculo agora. As frentes ativas voltam na próxima abertura.', 'erro'); }

  const aviso = !lidos.tabela ? ui.aviso('A tabela de estado da seção 4 não foi achada. O estado de cada módulo veio do campo "Estado atual".', 'alerta') : '';
  return {
    titulo: TITULO,
    html: ui.h`${cab}${aviso}${ativas}
      ${ui.filtros('/modulos', ctx.query, filtros)}
      ${ui.comoContamos(`cada módulo é um item da seção 4 de ${d.FONTE_PLANO}. O número ao lado de cada filtro conta módulos, não negócios. ${contagem('existe') ? '' : 'Nenhum módulo está marcado como "já existe" no plano.'}`)}
      ${lista.length ? ui.grade(2, lista.map(cartaoModulo)) : ui.vazio('Nenhum módulo neste estado.')}`,
  };
}
