// Tela /vendas — Vendas e pagamentos. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Links de pagamento do CRM, vendas em andamento do radar, tabela de ofertas por faixa e quem recebe o aviso.
import * as ui from '../lib/ui.mjs';
import * as radar from '../lib/radar.mjs';
import * as L from '../lib/telas/pipeline-vendas.mjs';
import * as VR from '../lib/telas/vendas-radar.mjs';

const ESTADO = { pending: 'Aguardando pagamento', paid: 'Pago', expired: 'Expirado', cancelled: 'Cancelado' };
const OFERTAS = [
  { faixa: 'Até R$ 7 mil (consultoria direta)', oferta: 'Teste de 1 mês R$ 1.200 (7x de R$ 171,42) ou pacote de 4 meses R$ 4.800 (7x de R$ 685,71)', regra: 'Mínimo de 2 reuniões por mês. Preço só para lead quente; só sem outro negócio aberto.' },
  { faixa: 'R$ 7 a 40 mil (assessoria)', oferta: 'Mínimo mensal R$ 3.000 (1 conta) ou R$ 4.200 (2 contas)', regra: 'Pelo WhatsApp só pacote de 6 a 12 meses. 10x sem juros acima de 6 meses.' },
  { faixa: 'Acima de R$ 40 mil (consultoria)', oferta: 'R$ 3.300 (1 conta) ou R$ 4.500 (2 contas)', regra: 'Preço só em último caso, com âncora 40% maior.' },
];

const STATUS_NEG = { won: ['Ganho', 'ok'], open: ['Em negociação', 'morno'], lost: ['Perdido', 'erro'] };
/** Bloco "Vendas do SDR David": o que saiu de venda das reuniões que o radar marcou. Não derruba o resto da tela se o CRM falhar. */
function blocoDavid() {
  return ui.bloco('Vendas do SDR David', async () => {
    const A = await VR.carregar(), T = A.totais;
    const linkNeg = l => ui.h`<a href="${L.linkNegocio(l.negocioId)}" target="_blank" rel="noopener noreferrer">${l.titulo}</a>`;
    const colunas = [
      { rotulo: 'Negócio', valor: linkNeg },
      { rotulo: 'Closer', valor: l => l.closer },
      { rotulo: 'Reunião', valor: l => l.reuniao ? ui.fmtDataHora(new Date(l.reuniao)) : '—' },
      { rotulo: 'Situação', valor: l => ui.selo(...(STATUS_NEG[l.status] || [l.status, 'neutro'])) },
      { rotulo: 'Valor', valor: l => ui.brl(l.valor) },
    ];
    return ui.h`
      ${ui.grade(4, [
        ui.kpi({ rotulo: 'Vendido (reuniões do David)', valor: ui.brl(T.valor), como: `soma do valor dos negócios ganhos no CRM que vieram de reunião marcada pelo SDR David: o negócio da própria reunião ou um negócio novo do mesmo contato aberto depois de a reunião ser marcada. Ganho antes da reunião não conta. Janela: reuniões dos últimos ${VR.JANELA_DIAS} dias em diante.`, icone: 'dinheiro', destaque: true, sub: `${ui.num(T.vendas)} venda(s)` }),
        ui.kpi({ rotulo: 'Ticket médio', valor: ui.brl(T.ticket), como: 'valor vendido dividido pelo número de vendas acima.', icone: 'cartao' }),
        ui.kpi({ rotulo: 'Reunião → venda', valor: ui.pct(T.vendas, T.realizadas), como: `vendas divididas pelas reuniões do David que já aconteceram (${ui.num(T.realizadas)}), sem contar não comparecimento (${ui.num(T.noShow)}) e canceladas. Ainda por acontecer: ${ui.num(T.futuras)}.`, icone: 'alvo' }),
        ui.kpi({ rotulo: 'Em negociação', valor: ui.brl(T.emNegociacao), como: `valor dos negócios ainda abertos que vieram de reunião do David (${ui.num(A.abertas.length)}). Tempo mediano da reunião até o ganho: ${T.diasMediana == null ? '—' : T.diasMediana + ' dia(s)'}.`, icone: 'funil' }),
      ])}
      ${ui.cartao('Por closer', ui.h`${ui.tabela([
        { rotulo: 'Closer', valor: c => c.closer },
        { rotulo: 'Reuniões do David', valor: c => ui.num(c.reunioes) },
        { rotulo: 'Realizadas', valor: c => ui.num(c.realizadas) },
        { rotulo: 'Não compareceu', valor: c => ui.num(c.noShow) },
        { rotulo: 'Vendas', valor: c => ui.num(c.vendas) },
        { rotulo: 'Vendido', valor: c => ui.brl(c.valor) },
        { rotulo: 'Conversão', valor: c => ui.pct(c.vendas, c.realizadas) },
        { rotulo: 'Abertas', valor: c => ui.num(c.abertas) },
        { rotulo: 'Perdidas', valor: c => ui.num(c.perdidas) },
      ], A.porCloser, { vazio: 'Nenhuma reunião do SDR David no CRM ainda.' })}
      ${ui.comoContamos('reuniões: atividades do tipo reunião no CRM marcadas pelo David (nota "Agendado por…" ou registro do radar), sem as canceladas, agrupadas pelo responsável da reunião. Vendas e valor: pelo responsável do negócio ganho.')}`)}
      ${ui.cartao('Vendas fechadas', ui.h`${ui.tabela([
        ...colunas.filter(c => c.rotulo !== 'Situação'),
        { rotulo: 'Ganho em', valor: l => l.ganhoEm ? ui.fmtData(new Date(l.ganhoEm)) : '—' },
        { rotulo: 'Dias até a venda', valor: l => l.diasAteVenda ?? '—' },
        { rotulo: 'Produto', valor: l => l.produtos.join(', ') || '—' },
      ], A.vendas, { vazio: 'Nenhum negócio ganho ainda a partir das reuniões do David.' })}`, { sub: `${ui.num(A.vendas.length)} · ${ui.brl(T.valor)}` })}
      ${ui.cartao('Em negociação e perdidas', ui.h`${ui.tabela([...colunas, { rotulo: 'Resultado da reunião', valor: l => l.reuniaoResultado || '—' }], [...A.abertas, ...A.perdidas], { vazio: 'Nada em aberto.' })}
      ${A.semNegocio.length ? ui.aviso(`${A.semNegocio.length} reunião(ões) do David sem negócio no CRM (nem pelo contato): não dá para saber se viraram venda.`, 'alerta') : ''}`, { sub: `${ui.num(A.abertas.length)} abertas · ${ui.num(A.perdidas.length)} perdidas` })}`;
  });
}

export async function tela(ctx) {
  const pagos = [], vendas = Object.entries(radar.estado().vendas || {});
  const avisoPago = radar.config().definidas.ALERTA_PAGO_TELEFONES ? 'configurado' : 'não configurado';
  let corpo;
  try {
    const B = await L.baseRapida();
    const lista = B.pagos.slice(0, 80);
    const nomeNeg = id => B.todos[id]?.titulo || '(negócio fora da lista)';
    const pend = B.pagos.filter(p => p.status === 'pending'), pagosOk = B.pagos.filter(p => p.status === 'paid'), encer = B.pagos.filter(p => ['expired', 'cancelled'].includes(p.status));
    const soma = arr => arr.reduce((s, p) => s + Number(p.amount || 0), 0);
    const somaPago = arr => arr.reduce((s, p) => s + Number(p.paid_amount || 0), 0);
    const nomeConv = id => B.convs.find(c => c.id === id)?.nome || '(conversa fora da janela de 14 dias)';
    const linhasRadar = vendas.map(([convId, v]) => ({ lead: nomeConv(convId), produto: v.produto || '—', oferta: v.oferta || '—', total: v.total, parcelas: v.parcelas || 1, estado: ESTADO[v.status] || v.status || '—', enviado: v.enviado ? 'sim' : 'não', quando: v.t ? new Date(v.t) : null }));
    corpo = ui.h`
      ${ui.grade(3, [
        ui.kpi({ rotulo: 'Links aguardando pagamento', valor: ui.num(pend.length), como: `links de pagamento do CRM com estado "pendente" agora. Valor somado: ${ui.brl(soma(pend))}.`, icone: 'cartao', destaque: true }),
        ui.kpi({ rotulo: 'Pagos', valor: ui.num(pagosOk.length), como: `links com estado "pago" no CRM, todo o histórico. Valor recebido: ${ui.brl(somaPago(pagosOk))}.`, icone: 'check' }),
        ui.kpi({ rotulo: 'Expirados ou cancelados', valor: ui.num(encer.length), como: `links com estado "expirado" ou "cancelado" no CRM, todo o histórico. Valor de link sem pagamento: ${ui.brl(soma(encer))}.`, icone: 'alerta' }),
      ])}
      ${ui.cartao('Links de pagamento do CRM', ui.h`${ui.tabela([
        { rotulo: 'Negócio', valor: p => B.todos[p.deal_id] ? ui.h`<a href="${L.linkNegocio(p.deal_id)}" target="_blank" rel="noopener noreferrer">${nomeNeg(p.deal_id)}</a>` : nomeNeg(p.deal_id) },
        { rotulo: 'Estado', valor: p => ESTADO[p.status] || p.status || '—' },
        { rotulo: 'Valor', valor: p => ui.brl(p.amount) },
        { rotulo: 'Parcelas', valor: p => p.installments || '—' },
        { rotulo: 'Forma', valor: p => p.payment_method || '—' },
        { rotulo: 'Vencimento', valor: p => p.expires_at ? ui.fmtData(new Date(p.expires_at)) : '—' },
        { rotulo: 'Pago em', valor: p => p.paid_at ? `${ui.fmtData(new Date(p.paid_at))} · ${ui.brl(p.paid_amount)}` : '—' },
      ], lista, { vazio: 'Nenhum link de pagamento no CRM.' })}
      ${ui.comoContamos('todos os links de pagamento do CRM (tabela deal_payment_links), do mais novo para o mais antigo; mostra os 80 mais novos. Vencimento é o campo expires_at. Dados ao vivo do CRM, cache de 2 min.')}`)}
      ${ui.cartao('Vendas em andamento do radar', ui.h`${ui.tabela([
        { rotulo: 'Lead', valor: v => v.lead },
        { rotulo: 'Produto', valor: v => v.produto },
        { rotulo: 'Oferta', valor: v => v.oferta },
        { rotulo: 'Total', valor: v => ui.brl(v.total) },
        { rotulo: 'Parcelas', valor: v => v.parcelas },
        { rotulo: 'Estado', valor: v => v.estado },
        { rotulo: 'Enviado ao lead', valor: v => v.enviado },
        { rotulo: 'Quando', valor: v => v.quando ? ui.haQuanto(v.quando) : '—' },
      ], linhasRadar, { vazio: 'Nenhuma venda em andamento no radar agora.' })}
      ${ui.comoContamos('vendas que o radar guarda em estado.json (campo vendas), uma por conversa. Somem quando o link expira ou é cancelado. O link em si não aparece aqui.')}`, { sub: `${ui.num(linhasRadar.length)} em andamento` })}
      ${ui.cartao('Ofertas por faixa de faturamento', ui.h`${ui.tabela([
        { rotulo: 'Faixa de faturamento', valor: o => o.faixa },
        { rotulo: 'Oferta', valor: o => o.oferta },
        { rotulo: 'Regra', valor: o => o.regra },
      ], OFERTAS, { vazio: '—' })}
      ${ui.comoContamos('tabela fixa com as regras comerciais do David (radar/persona.md e docs/ESCOPO.md). Black Friday vale até 27/11/2026. Sem promessa de resultado.')}`)}
      ${ui.cartao('Quem recebe o aviso de pagamento', ui.h`<p>O David e o Ricardo recebem o aviso de pagamento pelo WhatsApp (radar: ALERTA_PAGO_TELEFONES). Configuração: <b>${avisoPago}</b>. Os números não aparecem nesta tela.</p>${ui.comoContamos('o que está em radar/.env. Só mostra se está preenchido, nunca o valor.')}`)}`;
  } catch (e) {
    if (e !== L.CARREGANDO) console.error('[vendas] CRM:', e);
    corpo = e === L.CARREGANDO ? ui.aviso(e.message, 'info') : ui.h`${ui.aviso(`CRM fora do ar ou sem resposta agora: não deu para ler os links de pagamento. Detalhe: ${String(e?.message || e).slice(0, 200)}`, 'erro')}
      ${ui.cartao('Vendas em andamento do radar', ui.vazio(`${vendas.length} venda(s) guardada(s) no radar; a lista do CRM voltou com erro.`))}
      ${ui.cartao('Ofertas por faixa de faturamento', ui.tabela([{ rotulo: 'Faixa de faturamento', valor: o => o.faixa }, { rotulo: 'Oferta', valor: o => o.oferta }, { rotulo: 'Regra', valor: o => o.regra }], OFERTAS))}`;
  }
  return { titulo: 'Vendas e pagamentos', html: ui.h`${ui.cabecalho({ titulo: 'Vendas e pagamentos', sub: 'O que saiu de venda das reuniões do SDR David, links de pagamento do CRM, vendas em andamento do radar e ofertas por faixa.' })}${await blocoDavid()}${corpo}` };
}
