// Tela /clientes — Base de clientes. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Renovações (data fim do ciclo do CRM, ou estimada pelo prazo), venda adicional (cliente com um só produto) e indicação.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as L from '../lib/telas/pipeline-vendas.mjs';

const FAIXAS = L.FAIXAS_RENOVACAO, renovacoes = L.renovacoes;
/** Venda adicional: clientes (contato, ou negócio sem contato) cujos negócios ganhos têm um só produto. */
function vendaAdicional(B) {
  const porCliente = {};
  for (const g of B.ganhos) {
    const k = g.contatoId || g.id, c = (porCliente[k] ||= { produtos: new Set(), ultimo: g });
    for (const p of B.produtosPorDeal[g.id] || []) c.produtos.add(B.nomeProd[p] || '(sem nome)');
    if ((g.wonAt || '') > (c.ultimo.wonAt || '')) c.ultimo = g;
  }
  return Object.values(porCliente).filter(c => c.produtos.size === 1).map(c => ({ titulo: c.ultimo.titulo || '(sem título)', link: L.linkNegocio(c.ultimo.id), produto: [...c.produtos][0], dono: c.ultimo.dono || '—', ganhoHa: L.dias(c.ultimo.wonAt) }));
}
/** Indicação: negócios ganhos cuja origem do lead é indicação. */
const indicacao = B => B.ganhos.filter(g => /indica/i.test(String(B.cv(g.id, L.CF.origem) || ''))).map(g => ({ titulo: g.titulo || '(sem título)', link: L.linkNegocio(g.id), dono: g.dono || '—', ganhoHa: L.dias(g.wonAt) }));

const colunasRenov = [
  { rotulo: 'Negócio', valor: r => r.link ? ui.h`<a href="${r.link}" target="_blank" rel="noopener noreferrer">${r.titulo}</a>` : r.titulo },
  { rotulo: 'Dono', valor: r => r.dono },
  { rotulo: 'Quando vence', valor: r => ui.fmtData(new Date(r.fim + 'T12:00:00-03:00')) + (r.estimada ? ' (estimada)' : '') },
  { rotulo: 'Em quantos dias', valor: r => r.dd < 0 ? `vencido há ${-r.dd} d` : `${r.dd} d` },
];
const colunasVenda = [
  { rotulo: 'Cliente (último negócio)', valor: r => r.link ? ui.h`<a href="${r.link}" target="_blank" rel="noopener noreferrer">${r.titulo}</a>` : r.titulo },
  { rotulo: 'Único produto', valor: r => r.produto },
  { rotulo: 'Dono', valor: r => r.dono },
  { rotulo: 'Ganho há', valor: r => r.ganhoHa == null ? '—' : `${r.ganhoHa} d` },
];

export async function tela(ctx) {
  const hoje = oraculo.diaSP();
  const titulo = 'Base de clientes';
  let corpo;
  try {
    const B = await L.baseRapida();
    const { linhas, semData } = renovacoes(B, hoje), venda = vendaAdicional(B), indic = indicacao(B);
    const vencidos = linhas.filter(r => r.dd < 0).length, ate90 = linhas.filter(r => r.dd >= 0).length;
    const ganhosN = B.ganhos.length;
    corpo = ui.h`
      ${ui.grade(4, [
        ui.kpi({ rotulo: 'Renovações vencidas', valor: ui.num(vencidos), como: `contratos ganhos com data fim do ciclo antes de hoje (${hoje}). ${ui.num(linhas.filter(r => r.dd < 0 && !r.estimada).length)} com data do CRM e ${ui.num(linhas.filter(r => r.dd < 0 && r.estimada).length)} com data estimada (fechamento mais o prazo do contrato).`, icone: 'alerta', destaque: true }),
        ui.kpi({ rotulo: 'Vencem em até 90 dias', valor: ui.num(ate90), como: `contratos ganhos que vencem de hoje até 90 dias. Sem data, não entram; hoje são ${ui.num(semData)} sem data.`, icone: 'calendario' }),
        ui.kpi({ rotulo: 'Venda adicional', valor: ui.num(venda.length), como: `clientes com negócios ganhos de um só produto (de ${ui.num(ganhosN)} negócios ganhos no total). Oportunidade de oferecer outro produto.`, icone: 'pessoas' }),
        ui.kpi({ rotulo: 'Indicação', valor: ui.num(indic.length), como: `negócios ganhos cujo campo "Origem do lead" é indicação. Histórico inteiro.`, icone: 'enviar' }),
      ])}
      ${FAIXAS.map(f => { const xs = linhas.filter(r => r.faixa === f); return ui.cartao(`Renovações: ${f}`, ui.h`${ui.tabela(colunasRenov, xs.slice(0, 40), { vazio: `Nenhum contrato ${f === 'vencidos' ? 'vencido' : 'nessa faixa'}.` })}${ui.comoContamos(`negócios ganhos com data fim do ciclo nesta faixa, a partir de ${hoje}. "Estimada" = sem data no CRM: fechamento mais o prazo do contrato (campo Prazo do contrato). Mostra 40 de ${ui.num(xs.length)}.`)}`, { sub: `${ui.num(xs.length)} contrato(s)` }); })}
      ${ui.cartao('Venda adicional: clientes com um só produto', ui.h`${ui.tabela(colunasVenda, venda.slice(0, 60), { vazio: 'Nenhum cliente com um só produto agora.' })}${ui.comoContamos(`clientes (contato, ou negócio sem contato) cujos negócios ganhos têm um só produto no CRM (tabela deal_products). Mostra 60 de ${ui.num(venda.length)}.`)}`, { sub: `${ui.num(venda.length)} cliente(s)` })}
      ${ui.cartao('Indicação', ui.h`${ui.tabela(colunasVenda.map((c, i) => i === 1 ? { rotulo: 'Origem', valor: () => 'indicação' } : c), indic.slice(0, 60).map(r => ({ ...r, produto: 'indicação', dono: r.dono })), { vazio: 'Nenhum negócio ganho com origem de indicação.' })}${ui.comoContamos('negócios ganhos cujo campo Origem do lead tem "indica". Histórico inteiro, do mais recente ao mais antigo.')}`, { sub: `${ui.num(indic.length)} negócio(s)` })}`;
  } catch (e) {
    if (e !== L.CARREGANDO) console.error('[clientes] CRM:', e);
    corpo = e === L.CARREGANDO ? ui.aviso(e.message, 'info') : ui.aviso(`CRM fora do ar ou sem resposta agora: não deu para ler a base de clientes. Detalhe: ${String(e?.message || e).slice(0, 200)}`, 'erro');
  }
  return { titulo, html: ui.h`${ui.cabecalho({ titulo, sub: 'Renovação, venda adicional e indicação na base que já comprou. Lido do CRM ao vivo.' })}${corpo}` };
}
