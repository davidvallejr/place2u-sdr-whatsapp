// Tela / — Visão geral (Sala de guerra). Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Dados em lib/telas/sala-de-guerra.mjs (leitura do CRM e do Oráculo, com cache). Cada bloco isolado por ui.bloco.
import * as ui from '../lib/ui.mjs';
import * as dados from '../lib/dados.mjs';
import * as S from '../lib/telas/sala-de-guerra.mjs';

// J junta pedaços de HTML seguro sem perder o escape (a + b em string perderia a marca de seguro).
const J = (...partes) => ui.h`${partes}`;
const ROTULO_OBJ = { 'obj-preco': 'Preço', 'obj-dinheiro': 'Dinheiro', 'obj-timing': 'Momento (timing)', 'obj-necessidade': 'Necessidade', 'obj-concorrencia': 'Concorrência', 'obj-decisao': 'Decisão e confiança' };
const ROTULO_TEMP = { quente: 'Quente', morno: 'Morno', frio: 'Frio', desqualificado: 'Desqualificado', indefinido: 'Indefinido' };
const PILARES = [
  ['Atendimento imediato 24/7', ['Lê e responde as conversas do WhatsApp do CRM.', 'Envia só dentro da janela de horário do Oráculo.', 'Passa para humano quando o lead pede.']],
  ['Qualificação (ICP)', ['Pontua o lead de 0 a 100 pelas regras da casa.', 'Faixas: A quente, B morno, C fora do momento, D fora do ICP.', 'Preço só aparece para lead quente.']],
  ['Contorno de objeções', ['Responde pelo método P.O.N.T.E. e pelas fichas de objeção.', 'Uma régua por vez, sem bombardear a base.', 'Teto de toques por lead e descanso de 30 dias.']],
  ['Agendamento automático', ['Oferece horário e marca reunião de 15 minutos.', 'Escolhe o closer pela agenda do comercial.', 'Confirma antes da reunião: véspera, reforço e lembrete.']],
  ['Integração com CRM', ['Lê negócios, contatos e conversas do CRM (só leitura aqui).', 'Toda mensagem passa pelo chat de WhatsApp do CRM.', 'Todo número mostra como é contado.']],
];
const fmtMd = d => `${d.slice(8)}/${d.slice(5, 7)}`;
const bolinhas = n => ui.h`<span class="bolinhas" aria-label="${n} reuniões">${Array.from({ length: Math.min(n, 12) }, () => ui.h`<i></i>`)}</span>`;
const curto = (t, n = 70) => (String(t || '').length > n ? String(t).slice(0, n - 1) + '…' : String(t || ''));

async function potes() {
  const p = await S.potes();
  return ui.cartao('Reuniões contra a meta', J(
    ui.h`<div class="potes">${ui.pote({ rotulo: 'Hoje', valor: p.hoje, meta: p.metas.dia })}${ui.pote({ rotulo: 'Semana', valor: p.semana, meta: p.metas.semana })}${ui.pote({ rotulo: 'Mês', valor: p.mes, meta: p.metas.mes })}</div>`,
    ui.comoContamos(`reuniões marcadas pelo SDR David no período (hoje, a semana de segunda a domingo e o mês): atividade de reunião do CRM com a nota "Agendado por" ou registrada no log do Oráculo. Reuniões marcadas pelo time humano não enchem o pote; contando todo o CRM seriam ${ui.num(p.crm.hoje)} hoje, ${ui.num(p.crm.semana)} na semana e ${ui.num(p.crm.mes)} no mês. Metas: ${p.metas.dia} por dia, ${p.metas.semana} por semana, ${p.metas.mes} por mês.`),
  ), { classe: 'sala-potes' });
}

async function hojeNumeros() {
  const h = await S.hoje();
  const proxima = h.proxima
    ? ui.h`<p class="rotulo-caps">Próxima reunião</p><div class="proxima-nome">${curto(h.proxima.nome, 40)}</div><p>${ui.fmtDataHora(h.proxima.quando)} · ${h.proxima.closer || 'sem closer'}</p><p class="sub">${ui.emQuanto(h.proxima.quando)}</p>`
    : ui.h`<p class="rotulo-caps">Próxima reunião</p>${ui.vazio('Nenhuma reunião futura marcada.')}`;
  return ui.h`<div class="sala-numeros">${ui.grade(2, [
    ui.kpi({ rotulo: 'Leads atendidos hoje', valor: ui.num(h.leads), como: `conversas em que o David respondeu pelo menos uma vez hoje (meta: ${h.leadsMeta} por dia)`, icone: 'pessoas', destaque: true }),
    ui.kpi({ rotulo: 'Mensagens hoje', valor: ui.num(h.msgs), como: 'mensagens de saída no chat do CRM enviadas hoje (respostas, abordagens e follow-ups)', icone: 'chat' }),
    ui.kpi({ rotulo: 'Reuniões por vir', valor: ui.num(h.futuras), sub: `${ui.num(h.confirmadas)} com presença confirmada`, como: 'reuniões futuras com status pendente no CRM; "presença confirmada" = campo Status da reunião em Confirmada', icone: 'calendario' }),
    ui.kpi({ rotulo: 'Toques de confirmação', valor: ui.num(h.toques), como: 'toques de véspera, reforço e lembrete que o Oráculo registrou hoje nas reuniões do CRM', icone: 'relogio' }),
  ], 'sala-kpis')}<section class="cartao borda-laranja proxima">${proxima}</section></div>`;
}

async function ranking() {
  const rk = await S.ranking();
  const corpo = rk.length
    ? ui.h`<ol class="ranking">${rk.map((x, i) => ui.h`<li><span class="pos">${i + 1}</span><span class="nome">${x.nome}</span>${bolinhas(x.total)}<b>${ui.num(x.total)}</b></li>`)}</ol>`
    : ui.vazio('Nenhuma reunião marcada nesta semana ainda.');
  return ui.cartao('Ranking da semana', J(corpo, ui.comoContamos('reuniões criadas no CRM na semana atual, por closer; cada bolinha é uma reunião (até 12 bolinhas; o número é o total).')), { sub: 'reuniões por closer, de segunda a domingo' });
}

async function ultimas() {
  const u = await S.ultimasMarcadas(6);
  const corpo = u.length
    ? ui.h`<ul class="lista-checada">${u.map(x => ui.h`<li>${ui.icone('check')}<span><b>${curto(x.nome, 40)}</b><small>${ui.fmtDataHora(x.quando)} · ${x.closer || 'sem closer'}</small></span><em>${ui.haQuanto(x.marcadaEm)}</em></li>`)}</ul>`
    : ui.vazio('Nenhuma reunião marcada ainda.');
  return ui.cartao('Últimas reuniões marcadas', J(corpo, ui.comoContamos('as 6 reuniões criadas no CRM mais recentes; "há N" é o tempo desde a criação.')));
}

async function ultimos30() {
  const t = await S.ultimos30();
  return ui.grade(4, [
    ui.kpi({ rotulo: 'Leads atendidos', valor: ui.num(t.leads), como: 'conversas em que o David respondeu pelo menos uma vez, nos últimos 30 dias (conta do log do Oráculo)', icone: 'pessoas', destaque: true }),
    ui.kpi({ rotulo: 'Mensagens enviadas', valor: ui.num(t.msgs), como: 'mensagens de saída no chat do CRM, nos últimos 30 dias (respostas, abordagens ativas e follow-ups)', icone: 'enviar' }),
    ui.kpi({ rotulo: 'Reuniões marcadas no CRM', valor: ui.num(t.marcadas), sub: `${ui.num(t.marcadasOraculo)} pelo SDR David · ${ui.num(t.ainda)} ainda vão acontecer`, como: 'reuniões criadas no CRM nos últimos 30 dias, por qualquer pessoa do time; "pelo SDR David" = com a nota "Agendado por" ou no log do Oráculo; "ainda vão acontecer" = data futura e status pendente', icone: 'calendario' }),
    ui.kpi({ rotulo: 'Taxa de agendamento', valor: ui.pct(t.agendaram, t.leads), sub: `${ui.num(t.agendaram)} de ${ui.num(t.leads)} · meta: 40%`, como: 'dos leads atendidos pelo SDR David nos últimos 30 dias, quantos tiveram reunião marcada por ele (evento de agendamento no log do Oráculo, na mesma conversa). Reunião marcada pelo time humano não entra (meta 40%)', icone: 'alvo' }),
  ], 'sala-30');
}

async function funil() {
  const f = await S.funil();
  const max = Math.max(1, f.etapas[0].valor);
  const linhas = f.etapas.map((e, i) => {
    const antes = i > 0 ? f.etapas[i - 1].valor : 0;
    return J(i > 0 ? ui.h`<div class="passa">↓ ${ui.pct(e.valor, antes)} passam</div>` : '', ui.barra({ rotulo: e.rotulo, valor: e.valor, max, destino: i === f.etapas.length - 1, mostraPct: false }));
  });
  return ui.cartao('Funil do SDR', J(
    ui.h`<div class="funil">${linhas}</div>`,
    f.semSdr ? ui.aviso('Funil SDR não encontrado no CRM: as etapas de negócio ficam sem conta.', 'alerta') : '',
    ui.comoContamos('últimos 30 dias, a partir das conversas em que o David respondeu. Negócio no CRM = tem negócio ligado ao contato. Em qualificação ou além = etapa Processo de Qualificação para cima, ou negócio já fora do funil SDR. Reunião confirmada ou além = etapa Reunião Confirmada para cima, ou fora do funil SDR.'),
  ), { sub: 'conversas → negócio → qualificação → reunião' });
}

async function mensagensDia() {
  const d = await S.porDia(14), max = Math.max(1, ...d.map(x => x.msgs));
  const colunas = ui.h`<div class="colunas" role="list">${d.map(x => ui.h`<div class="col" role="listitem" title="${fmtMd(x.dia)}: ${x.msgs} mensagens, ${x.reunioes} reuniões marcadas"><div class="col-topo">${x.reunioes ? ui.h`<b class="bolinha-reuniao">${x.reunioes}</b>` : ''}</div><div class="col-barra" style="height:${Math.round(x.msgs / max * 150)}px"><span>${x.msgs || ''}</span></div><small>${x.dia.slice(8)}</small></div>`)}</div>`;
  return ui.cartao('Mensagens por dia', J(colunas, ui.comoContamos('mensagens de saída no chat do CRM por dia (Brasília), últimos 14 dias. A bolinha laranja mostra quantas reuniões foram marcadas naquele dia.')), { sub: 'últimos 14 dias' });
}

async function temperatura() {
  const l = await S.leadsOraculo();
  const itens = ['quente', 'morno', 'frio', 'desqualificado', 'indefinido'].map(k => ({ rotulo: ROTULO_TEMP[k], valor: l.temperatura[k] || 0, destino: k === 'quente' }));
  return ui.cartao('Temperatura dos leads', J(ui.barras(itens, { vazio: 'Nenhum lead com decisão do Oráculo nos últimos 30 dias.' }), ui.comoContamos(`conversas com decisão do Oráculo nos últimos 30 dias (${ui.num(l.total)}); cada conversa conta uma vez, pela última temperatura registrada.`)));
}

async function icp() {
  const l = await S.leadsOraculo();
  const itens = dados.FAIXAS_ICP.map(f => ({ rotulo: `${f.faixa} · ${f.nome}`, valor: l.icp[f.faixa] || 0, destino: f.faixa === 'A' }));
  return ui.cartao('Encaixe no ICP', J(ui.barras(itens, { vazio: 'Nenhum lead pontuado nos últimos 30 dias.' }), ui.comoContamos('pontuação de 0 a 100 pelas regras da casa (faturamento, origem do produto, operação ativa, dor, objetivo e time), nos últimos 30 dias. A ≥ 70, B ≥ 45, C ≥ 25, D abaixo.')));
}

async function objecoes() {
  const l = await S.leadsOraculo();
  const itens = Object.entries(l.objecoes).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ rotulo: ROTULO_OBJ[k] || k, valor: v }));
  return ui.cartao('Objeções que apareceram', J(ui.barras(itens, { vazio: 'Nenhuma objeção registrada nos últimos 30 dias.', mostraPct: false }), ui.comoContamos('vezes em que o Oráculo registrou cada tipo de objeção nas conversas dos últimos 30 dias.')));
}

async function cases() {
  const c = await S.cases();
  const itens = c.map(x => ({ rotulo: curto(x.nome, 60), valor: x.reunioes, sub: `${ui.num(x.usos)} conversas com este case · ${ui.num(x.reunioes)} com reunião` }));
  return ui.cartao('Cases que mais geram reunião', J(ui.barras(itens, { vazio: 'Nenhuma reunião ligada a case ainda.', mostraPct: false }), ui.comoContamos('barra = conversas dos últimos 30 dias em que o case gerou reunião. Usos = conversas em que o Oráculo citou o case.')));
}

async function resultados() {
  const r = await S.resultados();
  const corpo = r.length ? ui.barras(r.map(x => ({ rotulo: x.rotulo, valor: x.valor })))
    : ui.vazio('Nenhum resultado de reunião nos últimos 30 dias.', ui.botao('Informar resultado', '/alimentar', { primario: true }));
  return ui.cartao('Resultado das reuniões', J(corpo, ui.comoContamos('reuniões com data passada nos últimos 30 dias, pelo resultado registrado no CRM. Sem resultado = a data passou e ninguém registrou o desfecho.')));
}

async function base() {
  const b = S.base();
  return ui.cartao('Base do David', J(ui.grade(4, [
    ui.numero({ valor: ui.num(b.fila), rotulo: 'leads na fila de abordagem' }), ui.numero({ valor: ui.num(b.cases), rotulo: 'cases para citar' }),
    ui.numero({ valor: ui.num(b.docs), rotulo: 'documentos na base' }), ui.numero({ valor: ui.num(b.entradas), rotulo: 'entradas pelo painel' }),
  ]), ui.comoContamos('contagem atual dos arquivos do Oráculo (fila.csv, cases.tsv e conhecimento/) e das entradas gravadas na tela Alimentar.')));
}

async function proximas() {
  const r = await S.reunioes();
  const lista = r.futuras.slice(0, 5).map(x => ({ nome: curto(x.nome, 40), closer: x.closer || '—', quando: x.quando }));
  return ui.cartao('Próximas reuniões', J(ui.tabela([
    { rotulo: 'Quando', valor: x => ui.fmtDataHora(x.quando) }, { rotulo: 'Lead', valor: x => x.nome }, { rotulo: 'Closer', valor: x => x.closer }, { rotulo: '', valor: x => ui.emQuanto(x.quando), classe: 'sub' },
  ], lista, { vazio: 'Nenhuma reunião futura marcada.' }), ui.comoContamos('as 5 reuniões futuras mais próximas, do CRM.')));
}

async function humano() {
  const l = await S.leadsOraculo();
  const lista = l.humano.slice(0, 8).map(x => ({ nome: curto(x.nome, 40), motivo: curto(x.motivo || 'pediu atendimento humano', 90), quando: x.ultimaMensagemEm }));
  return ui.cartao('Pedem humano', J(ui.tabela([
    { rotulo: 'Lead', valor: x => ui.h`<b class="laranja">${x.nome}</b>` }, { rotulo: 'Motivo', valor: x => x.motivo }, { rotulo: 'Quando', valor: x => ui.haQuanto(x.quando) },
  ], lista, { vazio: 'Nenhum lead pediu humano nos últimos 30 dias.' }), ui.comoContamos('conversas dos últimos 30 dias em que o Oráculo passou para humano; "quando" é a última mensagem.')));
}

export async function tela(ctx) {
  const agora = ctx.agora || new Date();
  const bl = (titulo, fn) => ui.bloco(titulo, fn);
  const [pt, hj, rk, ul, t30, fn, ms, tm, ic, ob, cs, rs, bs, px, hm] = await Promise.all([
    bl('Reuniões contra a meta', potes), bl('Números de hoje', hojeNumeros), bl('Ranking da semana', ranking), bl('Últimas reuniões marcadas', ultimas),
    bl('Últimos 30 dias', ultimos30), bl('Funil do SDR', funil), bl('Mensagens por dia', mensagensDia), bl('Temperatura dos leads', temperatura),
    bl('Encaixe no ICP', icp), bl('Objeções', objecoes), bl('Cases que geram reunião', cases), bl('Resultado das reuniões', resultados),
    bl('Base do David', base), bl('Próximas reuniões', proximas), bl('Pedem humano', humano),
  ]);
  const topo = ui.h`<section class="cartao sala-topo"><div><span class="selo selo-destaque">SALA DE GUERRA</span>
<h1>Reuniões marcadas pelo <span class="laranja">David do Valle</span></h1>
<p class="sub">${ui.fmtExtenso(agora)} · cada reunião marcada enche o pote. Meta é meta.</p></div>
<div class="acoes">${ui.botao('Ajustar metas', '/alimentar?aba=metas', { primario: true })}</div></section>`;
  const pilares = ui.grade(5, PILARES.map(([nome, linhas], i) => ui.h`<section class="cartao pilar"><span class="pilar-n">${i + 1}</span><h3>${nome}</h3><ul class="lista">${linhas.map(l => ui.h`<li>${l}</li>`)}</ul></section>`));
  return {
    titulo: 'Visão geral',
    html: ui.h`${topo}
<div class="sala-linha">${pt}${hj}</div>
<div class="grade g2">${rk}${ul}</div>
<h2 class="secao-titulo">Últimos 30 dias</h2>${t30}
<div class="grade g2">${fn}${ms}</div>
<div class="grade g3">${tm}${ic}${ob}</div>
<div class="grade g2">${cs}${rs}</div>
<div class="grade g2">${bs}${px}</div>
<div class="grade g2">${hm}</div>
<h2 class="secao-titulo">Os 5 pilares</h2>${pilares}`,
  };
}
