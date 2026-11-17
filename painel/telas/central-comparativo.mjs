// Tela /central/comparativo — experimento sorteado: leads novos só do Oráculo × só da SDR humana. Mesmo funil, mesma régua.
// Como o grupo é sorteado, diferença acima do ruído é CAUSAL (Merovíngio). Resgate (Oráculo socorreu lead humano parado) e contaminação (humano escreveu em lead do Oráculo) são mostrados à parte.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as crm from '../lib/crm.mjs';

const mediana = a => { const x = a.filter(Number.isFinite).sort((p, q) => p - q); if (!x.length) return null; const m = x.length >> 1; return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; };
const variantes = t => { const d = String(t || '').replace(/\D/g, ''), v = new Set([d]); const m = d.match(/^55(\d\d)9(\d{8})$/); if (m) v.add(`55${m[1]}${m[2]}`); const n = d.match(/^55(\d\d)(\d{8})$/); if (n) v.add(`55${n[1]}9${n[2]}`); return [...v]; };

export async function tela(ctx) {
  const e = oraculo.estado() || {}, grupos = Object.entries(e.grupos || {}).map(([lead, g]) => ({ lead, ...g }));
  let MEROV = null; try { MEROV = await import(pathToFileURL(path.join(oraculo.ORACULO_DIR, 'merovingio.mjs')).href); } catch { }
  const cab = ui.cabecalho({ titulo: 'Oráculo × SDR humana', sub: `Leads novos sorteados desde ${e.sorteio_desde ? ui.fmtDataHora(e.sorteio_desde) : '—'}: metade fica só com o Oráculo, metade só com a SDR humana. O sorteio torna a comparação justa.` });
  if (!grupos.length) return { titulo: 'Oráculo × SDR humana', html: ui.h`${cab}${ui.vazio('Nenhum lead novo sorteado ainda. O sorteio vale para leads que chegam pela Caixa de Leads a partir de agora.')}` };
  const contatos = grupos.map(g => g.contact_id).filter(Boolean), tels = [...new Set(grupos.flatMap(g => variantes(g.tel)))];
  const [reun, ganhos, convs] = await Promise.all([
    crm.porIds('activities', 'id,contact_id,status,result,date_time,created_at', 'contact_id', contatos, { extra: '&type=eq.meeting' }).catch(() => []),
    crm.porIds('deals', 'id,contact_id,value,won_at', 'contact_id', contatos, { extra: '&status=eq.won' }).catch(() => []),
    crm.porIds('whatsapp_conversas', 'id,telefone', 'telefone', tels).catch(() => []),
  ]);
  const primeira = {}; await Promise.all(grupos.map(async g => { const cs = convs.filter(c => variantes(g.tel).includes(c.telefone)); for (const c of cs) { try { const [m] = await crm.get(`whatsapp_mensagens?select=enviada_em&conversa_id=eq.${c.id}&direcao=eq.saida&enviada_em=gte.${encodeURIComponent(g.t)}&order=enviada_em.asc&limit=1`, { ttl: 180 }); if (m && (!primeira[g.lead] || m.enviada_em < primeira[g.lead])) primeira[g.lead] = m.enviada_em; } catch { } } }));
  const linha = nome => { const gs = grupos.filter(g => g.grupo === nome), o = { nome, leads: gs.length, atendidos: 0, min: [], comReuniao: 0, realizadas: 0, noShow: 0, vendas: 0, valor: 0, resgates: gs.filter(g => g.resgate).length, contaminados: gs.filter(g => g.contaminado).length };
    for (const g of gs) { if (primeira[g.lead]) { o.atendidos++; o.min.push((Date.parse(primeira[g.lead]) - Date.parse(g.t)) / 60000); }
      const rs = reun.filter(r => r.contact_id === g.contact_id && r.created_at >= g.t); if (rs.length) o.comReuniao++;
      o.realizadas += rs.filter(r => r.status === 'done' && !/no.?show|n[aã]o compareceu|cancel/i.test(r.result || '')).length; o.noShow += rs.filter(r => /no.?show|n[aã]o compareceu/i.test(r.result || '')).length;
      const gw = ganhos.filter(d => d.contact_id === g.contact_id && d.won_at >= g.t); if (gw.length) { o.vendas++; o.valor += gw.reduce((s, d) => s + Number(d.value || 0), 0); } }
    o.mediana = mediana(o.min); return o; };
  const A = linha('oraculo'), H = linha('humano');
  const nivel = (k) => MEROV ? MEROV.escada({ k: A[k], n: A.leads }, { k: H[k], n: H.leads }, true) : 'anedota';
  const ROT = { anedota: ['amostra pequena (menos de 8 leads por grupo)', 'neutro'], ruido: ['diferença dentro do ruído', 'neutro'], causal: ['diferença CAUSAL', 'ok'], correlacao: ['correlação', 'info'] };
  const veredito = k => { const n = nivel(k), [t, tom] = ROT[n] || [n, 'neutro']; return ui.selo(n === 'causal' ? `${A[k] / A.leads > H[k] / H.leads ? 'Oráculo melhor' : 'SDR humana melhor'}: ${t}` : t, tom); };
  const pct = (x, n) => ui.pct(x, n);
  const linhas = [
    { m: 'Leads sorteados', a: ui.num(A.leads), h: ui.num(H.leads), v: '' },
    { m: 'Atendidos (receberam mensagem)', a: pct(A.atendidos, A.leads), h: pct(H.atendidos, H.leads), v: veredito('atendidos') },
    { m: 'Tempo até a 1ª resposta (mediana)', a: A.mediana == null ? '—' : Math.round(A.mediana) + ' min', h: H.mediana == null ? '—' : Math.round(H.mediana) + ' min', v: '' },
    { m: 'Leads com reunião marcada', a: pct(A.comReuniao, A.leads), h: pct(H.comReuniao, H.leads), v: veredito('comReuniao') },
    { m: 'Reuniões realizadas / não compareceu', a: `${A.realizadas} / ${A.noShow}`, h: `${H.realizadas} / ${H.noShow}`, v: '' },
    { m: 'Leads que compraram', a: `${pct(A.vendas, A.leads)} · ${ui.brl(A.valor)}`, h: `${pct(H.vendas, H.leads)} · ${ui.brl(H.valor)}`, v: veredito('vendas') },
    { m: 'Socorridos pelo Oráculo (SDR não respondeu a tempo)', a: '—', h: ui.num(H.resgates), v: '' },
    { m: 'Humano escreveu em lead do Oráculo (contaminação)', a: ui.num(A.contaminados), h: '—', v: '' },
  ];
  return { titulo: 'Oráculo × SDR humana', html: ui.h`${cab}
    ${ui.grade(3, [
      ui.kpi({ rotulo: 'Reunião por lead · Oráculo', valor: pct(A.comReuniao, A.leads), icone: 'raio', destaque: true, sub: `${A.comReuniao} de ${A.leads} leads`, como: 'leads do grupo Oráculo com pelo menos 1 reunião criada depois de entrarem.' }),
      ui.kpi({ rotulo: 'Reunião por lead · SDR humana', valor: pct(H.comReuniao, H.leads), icone: 'pessoas', sub: `${H.comReuniao} de ${H.leads} leads`, como: 'mesma conta para o grupo da SDR humana.' }),
      ui.kpi({ rotulo: 'Veredito (reunião)', valor: ui.h`${veredito('comReuniao')}`, icone: 'alvo', como: 'Merovíngio com grupos sorteados: diferença fora do intervalo de Wilson (90%) = causal. Para decidir tirar a SDR do WhatsApp, espere o veredito causal também em vendas.' }),
    ])}
    ${ui.cartao('Comparação', ui.tabela([{ rotulo: 'Métrica', valor: l => ui.h`<b>${l.m}</b>` }, { rotulo: 'Oráculo', valor: l => l.a, classe: 'direita' }, { rotulo: 'SDR humana', valor: l => l.h, classe: 'direita' }, { rotulo: 'Evidência', valor: l => l.v || '' }], linhas))}
    ${ui.comoContamos('grupo fixo por lead, sorteado pelo código do lead (SORTEIO_ORACULO_PCT no .env do Oráculo). Lead do grupo Oráculo ganha a etiqueta "Oráculo" no CRM e a SDR não deve escrever para ele. Lead do grupo humano só recebe mensagem do Oráculo se ninguém responder em SORTEIO_RESGATE_H horas (socorro, contado à parte). Reunião e venda contam só o que aconteceu depois da entrada do lead.')}` };
}
