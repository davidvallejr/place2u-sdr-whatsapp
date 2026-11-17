// Tela /central/funil — etapa do CRM de cada lead com reunião (aba AGENDA · PONTO ZERO).
import * as ui from '../lib/ui.mjs';
import * as C from '../lib/telas/central.mjs';
import * as V from '../lib/telas/central-ui.mjs';

export async function tela(ctx) {
  const D = await C.carregar(ctx.agora), F = D.funil, q = ctx.query;
  const closers = [...new Set(F.leads.map(l => l.closer))].sort();
  const leads = q.closer ? F.leads.filter(l => l.closer === q.closer) : F.leads;
  const etapas = F.etapas.map(e => ({ ...e, leads: e.leads.filter(l => !q.closer || l.closer === q.closer) }));
  const probMedia = (() => { const x = leads.filter(l => l.prob != null); return x.length ? Math.round(x.reduce((s, l) => s + l.prob, 0) / x.length) : null; })();
  return { titulo: 'Funil por etapa', html: ui.h`${ui.cabecalho({ titulo: 'Funil por etapa', sub: 'Em que etapa do CRM está cada lead que teve reunião marcada, com probabilidade, produto e faturamento.' })}${V.fonte(D)}
    ${ui.filtros('/central/funil', q, [{ id: '', rotulo: 'Todos os closers' }, ...closers.map(c => ({ id: c, rotulo: c, n: F.leads.filter(l => l.closer === c).length }))], { nome: 'closer' })}
    ${ui.grade(4, [
      ui.kpi({ rotulo: 'Leads com reunião', valor: ui.num(leads.length), como: 'um por telefone, última reunião de cada lead marcada desde 13/11 (aba AGENDA · PONTO ZERO).', icone: 'pessoas', destaque: true }),
      ui.kpi({ rotulo: 'Com o closer', valor: ui.num(leads.filter(l => l.lado === 'Closer').length), como: 'etapa do funil Closer (apresentação, negociação, aceite, pagamento).', icone: 'funil' }),
      ui.kpi({ rotulo: 'Negociação ou além', valor: ui.num(leads.filter(l => C.AVANCOU.has(l.etapa)).length), como: 'etapas Negociação, Aceite verbal, Pagamento ou Ganho.', icone: 'alvo' }),
      ui.kpi({ rotulo: 'Probabilidade média', valor: probMedia == null ? '—' : probMedia + '%', como: 'média da probabilidade de fechamento do negócio no CRM, entre os leads que têm a probabilidade preenchida.', icone: 'grafico' }),
    ])}
    <div class="funil-central">${etapas.map(e => ui.cartao(e.etapa, e.leads.length ? ui.h`${e.leads.map(l => ui.h`<div class="lead-funil"><b>${l.lead}</b>${l.prob ? ui.h` <span class="selo selo-ok">${l.prob}%</span>` : ''}<small>${l.closer} · reunião ${V.quando(l)}</small><small>${[l.produto, V.faixaTxt(l.faixa)].filter(x => x && x !== '—').join(' · ')}</small>${V.seloOrigem(l.origem)}</div>`)}` : ui.vazio('Ninguém nesta etapa.'), { sub: `${e.leads.length} lead(s)` }))}</div>
    ${ui.comoContamos('a etapa vem da coluna "Etapa do CRM" da aba AGENDA · PONTO ZERO, que o Oráculo atualiza a partir do CRM. Leads sem etapa preenchida não aparecem aqui.')}` };
}
