// Vendas que saíram de reuniões marcadas pelo SDR David (Oráculo). Só leitura do CRM.
// Atribuição: reunião do Oráculo (nota "Agendado por…" no CRM ou registro do Oráculo) → negócio da reunião (deal_id)
// e, se o closer abriu outro negócio para o mesmo contato depois da reunião ser marcada, esse também conta.
import * as crm from '../crm.mjs';
import * as dados from '../dados.mjs';
import * as oraculo from '../oraculo.mjs';

const DIA = 864e5;
export const JANELA_DIAS = 180; // reuniões do Oráculo marcadas para os últimos 180 dias em diante

/** Função pura. reunioes: saída de dados.reunioes().todas; negocios: [{ id, title, value, status, responsible, contact_id, created_at, won_at, updated_at }].
 *  Devolve { reunioes, vendas, abertas, perdidas, semNegocio, porCloser, totais }. */
export function atribuir(reunioes, negocios, produtosPorNegocio = {}, agora = Date.now(), participacao = {}) {
  const doOraculo = reunioes.filter(r => r.doOraculo && r.resultado?.tipo !== 'cancelada');
  const porId = new Map(negocios.map(d => [d.id, d]));
  const porContato = new Map(); for (const d of negocios) if (d.contact_id) (porContato.get(d.contact_id) || porContato.set(d.contact_id, []).get(d.contact_id)).push(d);
  const visto = new Map(); // negócio -> linha (um negócio conta uma vez, pela primeira reunião do Oráculo)
  const semNegocio = [];
  for (const r of [...doOraculo].sort((a, b) => new Date(a.marcadaEm || a.quando) - new Date(b.marcadaEm || b.quando))) {
    const marcada = new Date(r.marcadaEm || r.quando).getTime();
    const cands = new Map();
    if (r.negocioId && porId.has(r.negocioId)) cands.set(r.negocioId, porId.get(r.negocioId));
    for (const d of porContato.get(r.contatoId) || []) if (new Date(d.created_at).getTime() >= marcada - DIA || d.id === r.negocioId) cands.set(d.id, d);
    if (!cands.size) { semNegocio.push(r); continue; }
    for (const d of cands.values()) {
      if (visto.has(d.id)) continue;
      const ganhoEm = d.status === 'won' ? (d.won_at || d.updated_at) : null;
      if (ganhoEm && new Date(ganhoEm).getTime() < marcada - DIA) continue; // ganho antes da reunião do Oráculo: não é venda do David
      const prods = produtosPorNegocio[d.id] || [], somaProd = prods.reduce((t, x) => t + (Number(x.valor) || 0), 0);
      visto.set(d.id, {
        negocioId: d.id, titulo: d.title || r.nome, valor: Number(d.value || 0) || somaProd, prob: d.probability == null ? null : Number(d.probability), status: d.status, closer: d.responsible || r.closer || '(sem dono)',
        lead: r.nome, telefone: r.telefone, reuniao: r.quando, reuniaoResultado: r.resultado?.rotulo || '', marcadaEm: r.marcadaEm, ganhoEm,
        diasAteVenda: ganhoEm ? Math.max(0, Math.round((new Date(ganhoEm) - new Date(r.quando)) / DIA)) : null,
        produtos: prods.map(x => x.nome), atualizadoEm: d.updated_at,
      });
    }
  }
  const linhas = [...visto.values()];
  const vendas = linhas.filter(l => l.status === 'won').sort((a, b) => new Date(b.ganhoEm) - new Date(a.ganhoEm));
  const abertas = linhas.filter(l => l.status === 'open').sort((a, b) => new Date(a.reuniao) - new Date(b.reuniao));
  const perdidas = linhas.filter(l => l.status === 'lost').sort((a, b) => new Date(b.atualizadoEm) - new Date(a.atualizadoEm));
  const realizadas = doOraculo.filter(r => new Date(r.quando).getTime() <= agora && !['no_show', 'por_acontecer'].includes(r.resultado?.tipo));
  const soma = arr => arr.reduce((s, l) => s + l.valor, 0);
  const porCloser = {};
  for (const r of doOraculo) { const c = (porCloser[r.closer || '(sem dono)'] ||= { closer: r.closer || '(sem dono)', reunioes: 0, realizadas: 0, noShow: 0, vendas: 0, valor: 0, abertas: 0, perdidas: 0 }); c.reunioes++; if (realizadas.includes(r)) c.realizadas++; if (r.resultado?.tipo === 'no_show') c.noShow++; }
  for (const l of linhas) { const c = (porCloser[l.closer] ||= { closer: l.closer, reunioes: 0, realizadas: 0, noShow: 0, vendas: 0, valor: 0, abertas: 0, perdidas: 0 }); if (l.status === 'won') { c.vendas++; c.valor += l.valor; } else if (l.status === 'open') c.abertas++; else if (l.status === 'lost') c.perdidas++; }
  const mediana = a => { const x = a.filter(v => v != null).sort((p, q) => p - q); if (!x.length) return null; const m = x.length >> 1; return x.length % 2 ? x[m] : Math.round((x[m - 1] + x[m]) / 2); };
  const ponderado = abertas.reduce((t, l) => t + l.valor * (l.prob || 0) / 100, 0);
  const ranking = arr => { const m = {}; for (const l of arr) for (const nome of (l.produtos.length ? l.produtos : ['(sem produto no negócio)'])) { const o = (m[nome] ||= { nome, n: 0, valor: 0 }); o.n++; o.valor += l.valor / Math.max(1, l.produtos.length); } return Object.values(m).sort((a, b) => b.n - a.n || b.valor - a.valor); };
  // Participação: venda GANHA de um contato que o Oráculo tocou (mensagem, follow-up, agendamento, nota, plano do mentor) antes do ganho, mesmo sem reunião marcada por ele
  const partPorContato = new Map(Object.values(participacao || {}).filter(p => p.contact_id).map(p => [p.contact_id, p]));
  const vendasParticipacao = negocios.filter(d => d.status === 'won' && !visto.has(d.id) && partPorContato.has(d.contact_id)).map(d => {
    const p = partPorContato.get(d.contact_id), ganhoEm = d.won_at || d.updated_at; if (new Date(p.primeiro).getTime() > new Date(ganhoEm).getTime() + DIA) return null; // tocou só depois do ganho: não conta
    const prods = produtosPorNegocio[d.id] || [], somaProd = prods.reduce((t, x) => t + (Number(x.valor) || 0), 0);
    return { negocioId: d.id, titulo: d.title || '', valor: Number(d.value || 0) || somaProd, status: 'won', closer: d.responsible || '(sem dono)', ganhoEm, primeiroToque: p.primeiro, participacao: Object.entries(p.tipos || {}).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}${n > 1 ? ' ×' + n : ''}`), produtos: prods.map(x => x.nome) };
  }).filter(Boolean).sort((a, b) => new Date(b.ganhoEm) - new Date(a.ganhoEm));
  const rankVendas = ranking([...vendas, ...vendasParticipacao]), rankAbertas = ranking(abertas);
  return {
    reunioes: doOraculo, vendas, vendasParticipacao, abertas, perdidas, semNegocio, rankVendas, rankAbertas,
    produtoTop: rankVendas.find(x => !x.nome.startsWith('(')) ? { ...rankVendas.find(x => !x.nome.startsWith('(')), fonte: 'ganhos' } : rankAbertas.find(x => !x.nome.startsWith('(')) ? { ...rankAbertas.find(x => !x.nome.startsWith('(')), fonte: 'em negociação' } : null,
    porCloser: Object.values(porCloser).sort((a, b) => b.valor - a.valor || b.vendas - a.vendas || b.reunioes - a.reunioes),
    totais: {
      reunioes: doOraculo.length, realizadas: realizadas.length, noShow: doOraculo.filter(r => r.resultado?.tipo === 'no_show').length, futuras: doOraculo.filter(r => r.resultado?.tipo === 'por_acontecer').length,
      vendasParticipacao: vendasParticipacao.length, valorParticipacao: soma(vendasParticipacao), vendasTotal: vendas.length + vendasParticipacao.length, valorTotal: soma(vendas) + soma(vendasParticipacao),
      vendas: vendas.length, valor: soma(vendas), ticket: vendas.length ? soma(vendas) / vendas.length : 0, emNegociacao: soma(abertas), ponderado, estimado: soma(vendas) + ponderado, semProb: abertas.filter(l => !l.prob).length, diasMediana: mediana(vendas.map(v => v.diasAteVenda)),
      conversao: realizadas.length ? vendas.length / realizadas.length : 0,
    },
  };
}

/** Lê do CRM e atribui. Cache curto via dados.reunioes e crm.get. */
export async function carregar(agora = Date.now()) {
  const R = await dados.reunioes({ diasAtras: JANELA_DIAS });
  const doOraculo = R.todas.filter(r => r.doOraculo);
  const sel = 'id,title,value,status,responsible,contact_id,created_at,won_at,updated_at,probability';
  const [porNeg, porCont] = await Promise.all([
    crm.porIds('deals', sel, 'id', doOraculo.map(r => r.negocioId), { ttl: 180 }),
    crm.porIds('deals', sel, 'contact_id', doOraculo.map(r => r.contatoId), { ttl: 180 }),
  ]);
  const part = oraculo.participacao(), contatosPart = Object.values(part).map(p => p.contact_id).filter(Boolean);
  const porPart = contatosPart.length ? await crm.porIds('deals', sel, 'contact_id', contatosPart, { ttl: 180 }).catch(() => []) : [];
  const negocios = [...new Map([...porNeg, ...porCont, ...porPart].map(d => [d.id, d])).values()];
  const ids = negocios.filter(d => d.status !== 'lost').map(d => d.id);
  const produtosPorNegocio = {};
  if (ids.length) {
    const dp = await crm.porIds('deal_products', 'deal_id,product_id,final_value,unit_value,quantity', 'deal_id', ids, { ttl: 300 }).catch(() => []);
    const nomes = dp.length ? await crm.porIds('products', 'id,name', 'id', dp.map(x => x.product_id), { ttl: 600 }).catch(() => []) : [];
    const nome = Object.fromEntries(nomes.map(p => [p.id, String(p.name || '').trim()]));
    for (const x of dp) (produtosPorNegocio[x.deal_id] ||= []).push({ nome: nome[x.product_id] || 'produto', valor: Number(x.final_value ?? (x.unit_value || 0) * (x.quantity || 1)) || 0 });
  }
  return atribuir(R.todas, negocios, produtosPorNegocio, agora, part);
}
