// Tela /central/david — o que o SDR David (IA) agendou e no que deu: comparecimento, etapa, produto e quem fechou.
import * as ui from '../lib/ui.mjs';
import * as C from '../lib/telas/central.mjs';
import * as V from '../lib/telas/central-ui.mjs';
import * as VR from '../lib/telas/vendas-oraculo.mjs';
import * as L from '../lib/telas/pipeline-vendas.mjs';

export async function tela(ctx) {
  const D = await C.carregar(ctx.agora);
  const ia = D.reunioes.filter(r => r.origem === 'ia'), T = C.totais(ia, ctx.agora);
  const humana = C.totais(D.reunioes.filter(r => r.origem === 'humana' && r.quando >= new Date('2026-11-13T00:00:00-03:00')), ctx.agora);
  const avancou = ia.filter(r => C.AVANCOU.has(r.etapa)), pagamento = ia.filter(r => r.etapa === 'Pagamento' || r.etapa === 'Ganho' || r.prob === 100);
  return { titulo: 'Resultados do SDR David', html: ui.h`${ui.cabecalho({ titulo: 'Resultados do SDR David (IA)', sub: 'Reuniões que o David marcou sozinho pelo WhatsApp e no que cada uma deu no CRM.' })}${V.fonte(D)}
    ${await ui.bloco('Resultado em R$ (CRM)', async () => { const A = await VR.carregar(); const link = l => ui.h`<a href="${L.linkNegocio(l.negocioId)}" target="_blank" rel="noopener noreferrer">${l.titulo}</a>`;
      return ui.h`${V.kpisResultadoIA(A)}
      <div class="grade g2">${ui.cartao('Ganhos do SDR IA', ui.tabela([{ rotulo: 'Negócio', valor: link }, { rotulo: 'Closer', valor: l => l.closer }, { rotulo: 'Ganho em', valor: l => l.ganhoEm ? ui.fmtData(new Date(l.ganhoEm)) : '—' }, { rotulo: 'Produto', valor: l => l.produtos.join(', ') || '—' }, { rotulo: 'Valor', valor: l => ui.brl(l.valor), classe: 'direita' }], A.vendas, { vazio: 'Nenhum negócio ganho ainda a partir das reuniões do SDR IA.' }), { sub: `${A.vendas.length} · ${ui.brl(A.totais.valor)}` })}
      ${ui.cartao('Em negociação (previsão)', ui.tabela([{ rotulo: 'Negócio', valor: link }, { rotulo: 'Closer', valor: l => l.closer }, { rotulo: 'Prob.', valor: l => l.prob == null ? '—' : l.prob + '%', classe: 'direita' }, { rotulo: 'Valor', valor: l => ui.brl(l.valor), classe: 'direita' }, { rotulo: 'Previsto', valor: l => ui.brl(l.valor * (l.prob || 0) / 100), classe: 'direita' }], [...A.abertas].sort((a, b) => b.valor * (b.prob || 0) - a.valor * (a.prob || 0)), { vazio: 'Nada em aberto.' }), { sub: `${ui.brl(A.totais.ponderado)} previstos` })}</div>`; })}
    ${ui.grade(5, [
      ui.kpi({ rotulo: 'Reuniões marcadas', valor: ui.num(T.marcadas), como: 'reuniões com "Quem agendou" = SDR David (IA) ou "Oráculo IA (David via WhatsApp)", sem contar as canceladas à parte.', icone: 'calendario', destaque: true, sub: `${T.futuras} ainda vão acontecer` }),
      ui.kpi({ rotulo: 'Realizadas', valor: ui.num(T.realizadas), como: 'status realizada no CRM.', icone: 'check', sub: `${T.noShow} não compareceram · ${T.canceladas} canceladas` }),
      ui.kpi({ rotulo: 'Comparecimento', valor: V.pct(T.comparecimento), como: `realizadas ÷ (realizadas + não compareceu). SDR humana desde 13/11: ${V.pct(humana.comparecimento)}.`, icone: 'pessoas' }),
      ui.kpi({ rotulo: 'Negociação ou além', valor: ui.num(avancou.length), como: 'reuniões do David cujo negócio está em Negociação, Aceite verbal, Pagamento ou Ganho no CRM.', icone: 'funil' }),
      ui.kpi({ rotulo: 'Em pagamento / ganho', valor: ui.num(pagamento.length), como: 'etapa Pagamento ou Ganho, ou probabilidade 100% no CRM. O valor em R$ do negócio não está na planilha: com o login do CRM o painel soma o vendido (tela Vendas).', icone: 'dinheiro' }),
    ])}
    <div class="grade g2">
      ${ui.cartao('Para qual closer o David passou', V.tabelaPessoas(C.porChave(ia, r => r.closer, ctx.agora), 'Closer'))}
      ${ui.cartao('Etapa no CRM hoje', ui.h`${ui.barras([...new Set(ia.map(r => r.etapa || '(sem etapa)'))].map(e => ({ rotulo: e, valor: ia.filter(r => (r.etapa || '(sem etapa)') === e).length, destino: C.AVANCOU.has(e) })))}${ui.comoContamos('etapa do negócio na aba AGENDA · PONTO ZERO.')}`)}
    </div>
    ${ui.cartao('Todas as reuniões do David', V.tabelaReunioes([...ia].sort((a, b) => b.quando - a.quando)), { sub: `${ia.length} reunião(ões)` })}` };
}
