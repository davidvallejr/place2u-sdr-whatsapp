// Peças visuais das telas da Central (dados da planilha). Tudo escapado por ui.h.
import * as ui from '../ui.mjs';
import * as P from '../planilha.mjs';
import * as C from './central.mjs';

export const TOM_ORIGEM = { ia: 'destaque', humana: 'info', manual: 'tag', closer: 'neutro', '?': 'neutro' };
export const TOM_STATUS = { pendente: 'morno', realizada: 'ok', no_show: 'erro', cancelada: 'neutro' };
export const seloOrigem = o => ui.selo(o === 'ia' ? '🤖 Oráculo (IA)' : C.ORIGEM_ROTULO[o] || o, TOM_ORIGEM[o] || 'neutro');
export const seloStatus = s => ui.selo(C.STATUS_ROTULO[s] || s, TOM_STATUS[s] || 'neutro');
export const seloEtapa = (e, prob) => e ? ui.selo(prob ? `${e} · ${prob}%` : e, C.AVANCOU.has(e) ? 'ok' : 'info') : ui.h`<span class="mudo">—</span>`;
export const faixaTxt = i => i == null ? '—' : C.FAIXAS[i];
export const quando = r => `${ui.fmtDia(r.quando)} ${r.hora}`;
export const pct = v => v == null ? '—' : Math.round(v * 100) + '%';

/** Cartão pequeno de uma reunião dentro da grade da agenda. Cor da borda = faixa de faturamento. */
export function chip(r) {
  const conf = r.confirmacao || {};
  const marca = r.status === 'realizada' ? '✔' : r.status === 'no_show' ? '✖' : conf.confirmada ? '✅' : conf.remarcacao ? '🟠' : conf.naoConfirmada ? '⏳' : '';
  return ui.h`<div class="chip fx${r.faixa ?? 'n'} st-${r.status}" title="${`${r.lead} · ${r.hora} · ${C.ORIGEM_ROTULO[r.origem] || ''} · ${r.etapa || ''}${r.prob ? ' ' + r.prob + '%' : ''} · ${r.produto || ''} · ${faixaTxt(r.faixa)}`}">
    <b>${r.origem === 'ia' ? '🤖 ' : r.origem === 'humana' ? '👤 ' : ''}${r.lead}${r.reagendamento ? ' 🔁' : ''} ${marca}</b>
    <small>${r.hora}${r.etapa ? ' · ' + r.etapa : ''}${r.prob ? ` · ${r.prob}%` : ''}</small>
    ${r.produto || r.faixa != null ? ui.h`<small>${[r.produto, r.faixa != null ? C.FAIXAS[r.faixa] : ''].filter(Boolean).join(' · ')}</small>` : ''}
  </div>`;
}
/** Legenda das cores (faixa de faturamento) e dos símbolos. */
export const legenda = () => ui.h`<div class="legenda-central">${C.FAIXAS.map((f, i) => ui.h`<span class="chip-leg fx${i}">${f}</span>`)}<span class="chip-leg fxn">Sem faixa</span>
  <span class="mudo">🤖 Oráculo (IA) · 👤 SDR humana · 🔁 re-agendamento · ✅ confirmada · ⏳ não confirmada · 🟠 remarcação pedida · ✔ realizada · ✖ não compareceu</span></div>`;

/** Faixa de aviso no topo: de onde vêm os dados e de quando são. */
export function fonte(D) {
  const f = P.frescor();
  return ui.h`${D.erros.length ? ui.aviso(`Parte da planilha não carregou: ${D.erros.join(' · ').slice(0, 300)}`, 'erro') : ''}
  ${f.comErro.length ? ui.aviso(`O Google não respondeu agora; mostrando a última leitura boa (${ui.haQuanto(f.maisVelha)}).`, 'alerta') : ''}
  <p class="fonte-central mudo pequeno">Dados da planilha <a href="${P.LINK}" target="_blank" rel="noopener noreferrer">Recuperação por Preço — Black Friday</a> (abas AGENDA · PONTO ZERO, REUNIÕES AGENDADAS e MULTICALENDÁRIO), lidos ${f.maisVelha ? ui.haQuanto(f.maisVelha) : 'agora'}. Atualiza sozinho a cada 3 min.</p>`;
}

/** Filtros por período em pílulas. */
export const PERIODOS = [{ id: '', rotulo: 'Tudo' }, { id: 'hoje', rotulo: 'Hoje' }, { id: 'semana', rotulo: 'Próximos 5 dias úteis' }, { id: '7', rotulo: '7 dias' }, { id: '30', rotulo: '30 dias' }, { id: '90', rotulo: '90 dias' }];

/** Tabela de estatística por pessoa (closer, quem agendou ou origem). */
export function tabelaPessoas(linhas, rotulo, { vazio = 'Sem reuniões no período.' } = {}) {
  return ui.tabela([
    { rotulo, valor: o => ui.h`<b>${o.nome}</b>` },
    { rotulo: 'Marcadas', valor: o => ui.num(o.marcadas), classe: 'direita' },
    { rotulo: 'Realizadas', valor: o => ui.num(o.realizadas), classe: 'direita' },
    { rotulo: 'Não compareceu', valor: o => ui.num(o.noShow), classe: 'direita' },
    { rotulo: 'Comparecimento', valor: o => pct(o.comparecimento), classe: 'direita' },
    { rotulo: 'Qualificadas', valor: o => ui.num(o.qualificadas), classe: 'direita' },
    { rotulo: 'Futuras', valor: o => ui.num(o.futuras), classe: 'direita' },
    { rotulo: 'Canceladas', valor: o => ui.num(o.canceladas), classe: 'direita' },
    { rotulo: 'Do SDR David', valor: o => ui.num(o.ia), classe: 'direita' },
  ], linhas, { vazio });
}

/** Tabela de reuniões (lista). */
export function tabelaReunioes(rs, { vazio = 'Nenhuma reunião.' } = {}) {
  return ui.tabela([
    { rotulo: 'Quando', valor: r => ui.h`<span class="nowrap">${quando(r)}</span>` },
    { rotulo: 'Lead', valor: r => ui.h`<b>${r.lead}</b>${r.negocio && r.negocio !== r.lead ? ui.h`<br><small class="mudo">${r.negocio}</small>` : ''}` },
    { rotulo: 'Closer', valor: r => r.closer || '—' },
    { rotulo: 'Agendado por', valor: r => ui.h`${r.agendadoPor || '—'}<br>${seloOrigem(r.origem)}` },
    { rotulo: 'Status', valor: r => ui.h`${seloStatus(r.status)}${r.confirmacaoTxt ? ui.h`<br><small>${r.confirmacaoTxt}</small>` : ''}` },
    { rotulo: 'Etapa no CRM', valor: r => seloEtapa(r.etapa, r.prob) },
    { rotulo: 'Produto · faturamento', valor: r => [r.produto, r.faixa != null ? C.FAIXAS[r.faixa] : ''].filter(Boolean).join(' · ') || '—' },
    { rotulo: 'Resultado', valor: r => r.resultado ? ui.h`<small>${r.resultado.slice(0, 140)}</small>` : '—' },
  ], rs, { vazio });
}

/** Resultado em R$ do SDR IA (CRM ao vivo): ganhos, faturamento estimado, em negociação e produto campeão. A = saída de vendas-oraculo.carregar(). */
export function kpisResultadoIA(A, { compacto = false } = {}) {
  const T = A.totais, top = A.produtoTop, reais = n => 'R$ ' + Math.round(n || 0).toLocaleString('pt-BR');
  const itens = [
    ui.kpi({ rotulo: 'Ganhos pelo Oráculo', valor: reais(T.valor), como: 'soma do valor dos negócios GANHOS no CRM que vieram de reunião marcada pelo SDR David (nota "Agendado por…"): o negócio da reunião ou um negócio novo do mesmo contato aberto depois de marcada. Valor = valor do negócio ou, se vazio, a soma dos produtos.', icone: 'dinheiro', destaque: true, sub: `${ui.num(T.vendas)} venda(s) · ticket ${ui.brl(T.ticket)}` }),
    ui.kpi({ rotulo: 'Com participação do Oráculo', valor: reais(T.valorParticipacao || 0), como: 'vendas GANHAS no CRM de contatos que o Oráculo tocou ANTES do ganho (mensagem, resposta, follow-up, agendamento, nota no negócio, plano do mentor ao closer), mesmo sem reunião marcada por ele. Não repete as vendas do card ao lado.', icone: 'grafico', sub: `${ui.num(T.vendasParticipacao || 0)} venda(s) · total com o Oráculo: ${ui.brl(T.valorTotal || T.valor)}` }),
    ui.kpi({ rotulo: 'Faturamento previsto', valor: reais(T.estimado), como: `ganhos + negócios em aberto do SDR IA ponderados pela probabilidade do CRM (valor × probabilidade). Em aberto sem probabilidade preenchida (${ui.num(T.semProb)}) entram como zero.`, icone: 'grafico', sub: `${ui.brl(T.ponderado)} previstos dos abertos` }),
    ui.kpi({ rotulo: 'Em negociação', valor: reais(T.emNegociacao), como: 'valor cheio dos negócios ainda abertos que vieram de reunião do SDR IA (sem ponderar).', icone: 'funil', sub: `${ui.num(A.abertas.length)} negócio(s) · conversão reunião → venda ${ui.pct(T.vendas, T.realizadas)}` }),
    ui.kpi({ rotulo: top?.fonte === 'ganhos' ? 'Produto que mais vende' : 'Produto mais negociado', valor: top ? top.nome : '—', como: top?.fonte === 'ganhos' ? 'produto que mais aparece nos negócios ganhos do SDR IA (tabela de produtos do negócio no CRM).' : 'ainda não há venda com produto registrado; mostra o produto que mais aparece nos negócios em aberto do SDR IA.', icone: 'alvo', sub: top ? `${ui.num(top.n)} negócio(s) · ${ui.brl(top.valor)}` : 'sem produto nos negócios' }),
  ];
  const tabelaPart = ui.cartao('Vendas com participação do Oráculo', ui.tabela([
    { rotulo: 'Negócio', valor: x => ui.h`<b>${x.titulo}</b>` },
    { rotulo: 'Closer', valor: x => x.closer },
    { rotulo: 'Valor', valor: x => ui.brl(x.valor), classe: 'direita' },
    { rotulo: 'Ganho em', valor: x => new Date(x.ganhoEm).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) },
    { rotulo: '1º toque do Oráculo', valor: x => new Date(x.primeiroToque).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) },
    { rotulo: 'Como participou', valor: x => x.participacao.join(', ') },
  ], A.vendasParticipacao || [], { vazio: 'Nenhuma venda com participação do Oráculo fora das reuniões marcadas por ele.' }), { sub: 'o Oráculo tocou o lead antes do ganho, mesmo sem ter marcado a reunião' });
  return compacto ? ui.grade(5, itens) : ui.h`${ui.grade(5, itens)}${tabelaPart}${ui.cartao('Produtos do Oráculo', ui.tabela([
    { rotulo: 'Produto', valor: x => ui.h`<b>${x.nome}</b>` },
    { rotulo: 'Vendidos', valor: x => ui.num(A.rankVendas.find(v => v.nome === x.nome)?.n || 0), classe: 'direita' },
    { rotulo: 'Faturado', valor: x => ui.brl(A.rankVendas.find(v => v.nome === x.nome)?.valor || 0), classe: 'direita' },
    { rotulo: 'Em negociação', valor: x => ui.num(A.rankAbertas.find(v => v.nome === x.nome)?.n || 0), classe: 'direita' },
    { rotulo: 'Valor em aberto', valor: x => ui.brl(A.rankAbertas.find(v => v.nome === x.nome)?.valor || 0), classe: 'direita' },
  ], [...new Map([...A.rankVendas, ...A.rankAbertas].map(x => [x.nome, x])).values()], { vazio: 'Nenhum produto nos negócios do SDR IA ainda.' }), { sub: 'ganhos e negociações abertas, pelo produto cadastrado no negócio' })}`;
}
