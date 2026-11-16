// Vendas que saíram de reuniões marcadas pelo SDR David (radar). Só leitura do CRM.
// Atribuição: reunião do radar (nota "Agendado por…" no CRM ou registro do radar) → negócio da reunião (deal_id)
// e, se o closer abriu outro negócio para o mesmo contato depois da reunião ser marcada, esse também conta.
import * as crm from '../crm.mjs';
import * as dados from '../dados.mjs';

const DIA = 864e5;
export const JANELA_DIAS = 180; // reuniões do radar marcadas para os últimos 180 dias em diante

/** Função pura. reunioes: saída de dados.reunioes().todas; negocios: [{ id, title, value, status, responsible, contact_id, created_at, won_at, updated_at }].
 *  Devolve { reunioes, vendas, abertas, perdidas, semNegocio, porCloser, totais }. */
export function atribuir(reunioes, negocios, produtosPorNegocio = {}, agora = Date.now()) {
  const doRadar = reunioes.filter(r => r.doRadar && r.resultado?.tipo !== 'cancelada');
  const porId = new Map(negocios.map(d => [d.id, d]));
  const porContato = new Map(); for (const d of negocios) if (d.contact_id) (porContato.get(d.contact_id) || porContato.set(d.contact_id, []).get(d.contact_id)).push(d);
  const visto = new Map(); // negócio -> linha (um negócio conta uma vez, pela primeira reunião do radar)
  const semNegocio = [];
  for (const r of [...doRadar].sort((a, b) => new Date(a.marcadaEm || a.quando) - new Date(b.marcadaEm || b.quando))) {
    const marcada = new Date(r.marcadaEm || r.quando).getTime();
    const cands = new Map();
    if (r.negocioId && porId.has(r.negocioId)) cands.set(r.negocioId, porId.get(r.negocioId));
    for (const d of porContato.get(r.contatoId) || []) if (new Date(d.created_at).getTime() >= marcada - DIA || d.id === r.negocioId) cands.set(d.id, d);
    if (!cands.size) { semNegocio.push(r); continue; }
    for (const d of cands.values()) {
      if (visto.has(d.id)) continue;
      const ganhoEm = d.status === 'won' ? (d.won_at || d.updated_at) : null;
      if (ganhoEm && new Date(ganhoEm).getTime() < marcada - DIA) continue; // ganho antes da reunião do radar: não é venda do David
      visto.set(d.id, {
        negocioId: d.id, titulo: d.title || r.nome, valor: Number(d.value || 0), status: d.status, closer: d.responsible || r.closer || '(sem dono)',
        lead: r.nome, telefone: r.telefone, reuniao: r.quando, reuniaoResultado: r.resultado?.rotulo || '', marcadaEm: r.marcadaEm, ganhoEm,
        diasAteVenda: ganhoEm ? Math.max(0, Math.round((new Date(ganhoEm) - new Date(r.quando)) / DIA)) : null,
        produtos: produtosPorNegocio[d.id] || [], atualizadoEm: d.updated_at,
      });
    }
  }
  const linhas = [...visto.values()];
  const vendas = linhas.filter(l => l.status === 'won').sort((a, b) => new Date(b.ganhoEm) - new Date(a.ganhoEm));
  const abertas = linhas.filter(l => l.status === 'open').sort((a, b) => new Date(a.reuniao) - new Date(b.reuniao));
  const perdidas = linhas.filter(l => l.status === 'lost').sort((a, b) => new Date(b.atualizadoEm) - new Date(a.atualizadoEm));
  const realizadas = doRadar.filter(r => new Date(r.quando).getTime() <= agora && !['no_show', 'por_acontecer'].includes(r.resultado?.tipo));
  const soma = arr => arr.reduce((s, l) => s + l.valor, 0);
  const porCloser = {};
  for (const r of doRadar) { const c = (porCloser[r.closer || '(sem dono)'] ||= { closer: r.closer || '(sem dono)', reunioes: 0, realizadas: 0, noShow: 0, vendas: 0, valor: 0, abertas: 0, perdidas: 0 }); c.reunioes++; if (realizadas.includes(r)) c.realizadas++; if (r.resultado?.tipo === 'no_show') c.noShow++; }
  for (const l of linhas) { const c = (porCloser[l.closer] ||= { closer: l.closer, reunioes: 0, realizadas: 0, noShow: 0, vendas: 0, valor: 0, abertas: 0, perdidas: 0 }); if (l.status === 'won') { c.vendas++; c.valor += l.valor; } else if (l.status === 'open') c.abertas++; else if (l.status === 'lost') c.perdidas++; }
  const mediana = a => { const x = a.filter(v => v != null).sort((p, q) => p - q); if (!x.length) return null; const m = x.length >> 1; return x.length % 2 ? x[m] : Math.round((x[m - 1] + x[m]) / 2); };
  return {
    reunioes: doRadar, vendas, abertas, perdidas, semNegocio,
    porCloser: Object.values(porCloser).sort((a, b) => b.valor - a.valor || b.vendas - a.vendas || b.reunioes - a.reunioes),
    totais: {
      reunioes: doRadar.length, realizadas: realizadas.length, noShow: doRadar.filter(r => r.resultado?.tipo === 'no_show').length, futuras: doRadar.filter(r => r.resultado?.tipo === 'por_acontecer').length,
      vendas: vendas.length, valor: soma(vendas), ticket: vendas.length ? soma(vendas) / vendas.length : 0, emNegociacao: soma(abertas), diasMediana: mediana(vendas.map(v => v.diasAteVenda)),
      conversao: realizadas.length ? vendas.length / realizadas.length : 0,
    },
  };
}

/** Lê do CRM e atribui. Cache curto via dados.reunioes e crm.get. */
export async function carregar(agora = Date.now()) {
  const R = await dados.reunioes({ diasAtras: JANELA_DIAS });
  const doRadar = R.todas.filter(r => r.doRadar);
  const sel = 'id,title,value,status,responsible,contact_id,created_at,won_at,updated_at';
  const [porNeg, porCont] = await Promise.all([
    crm.porIds('deals', sel, 'id', doRadar.map(r => r.negocioId), { ttl: 180 }),
    crm.porIds('deals', sel, 'contact_id', doRadar.map(r => r.contatoId), { ttl: 180 }),
  ]);
  const negocios = [...new Map([...porNeg, ...porCont].map(d => [d.id, d])).values()];
  const ganhos = negocios.filter(d => d.status === 'won').map(d => d.id);
  const produtosPorNegocio = {};
  if (ganhos.length) {
    const dp = await crm.porIds('deal_products', 'deal_id,product_id', 'deal_id', ganhos, { ttl: 300 }).catch(() => []);
    const nomes = dp.length ? await crm.porIds('products', 'id,name', 'id', dp.map(x => x.product_id), { ttl: 600 }).catch(() => []) : [];
    const nome = Object.fromEntries(nomes.map(p => [p.id, p.name]));
    for (const x of dp) (produtosPorNegocio[x.deal_id] ||= []).push(nome[x.product_id] || 'produto');
  }
  return atribuir(R.todas, negocios, produtosPorNegocio, agora);
}
