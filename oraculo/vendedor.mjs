// Ritmo do vendedor (closer): ciclo de vendas, reuniões por venda, projeção do mês e quanto falta para a próxima venda.
// A ideia: mostrar ao vendedor que reunião vira venda, com os números DELE. Funções puras; o oraculo.mjs busca os dados no CRM.
// Teste: node vendedor.mjs --autoteste
const DIA = 864e5;
const mediana = a => { const x = a.filter(v => Number.isFinite(v)).sort((p, q) => p - q); if (!x.length) return null; const m = x.length >> 1; return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; };
const diaSP = t => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
const reunioesFeitas = rs => rs.filter(r => r.status === 'done' && !/no.?show|n[aã]o compareceu|cancel|desmarc/i.test(r.result || ''));

/** ganhos: [{ value, created_at, won_at }] (últimos 180 dias); reunioes: [{ date_time, status, result }] (últimos 180 dias, já passadas). */
export function ritmo({ ganhos = [], reunioes = [], agora = new Date() }) {
  const feitas = reunioesFeitas(reunioes);
  const ciclo = mediana(ganhos.map(g => (Date.parse(g.won_at) - Date.parse(g.created_at)) / DIA).filter(d => d >= 0));
  const porVenda = ganhos.length ? feitas.length / ganhos.length : null;
  const hoje = diaSP(+agora), mes = hoje.slice(0, 7), diaDoMes = +hoje.slice(8, 10);
  const [a, m] = mes.split('-').map(Number), diasNoMes = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const doMes = ganhos.filter(g => diaSP(Date.parse(g.won_at)).startsWith(mes)), valorMes = doMes.reduce((s, g) => s + Number(g.value || 0), 0);
  const projecao = diaDoMes ? Math.round(doMes.length / diaDoMes * diasNoMes) : doMes.length;
  const ultimo = ganhos.map(g => Date.parse(g.won_at)).sort((p, q) => q - p)[0] || null;
  const desdeUltima = ultimo ? feitas.filter(r => Date.parse(r.date_time) > ultimo).length : feitas.length;
  const faltam = porVenda ? Math.max(1, Math.ceil(porVenda) - desdeUltima) : null;
  const ticket = ganhos.length ? ganhos.reduce((s, g) => s + Number(g.value || 0), 0) / ganhos.length : null;
  return { vendas180: ganhos.length, reunioes180: feitas.length, ciclo: ciclo == null ? null : Math.max(1, Math.round(ciclo)), porVenda: porVenda == null ? null : Math.round(porVenda * 10) / 10, vendasMes: doMes.length, valorMes, projecao: Math.max(projecao, doMes.length), desdeUltima, faltam, ticket, diasRestantes: diasNoMes - diaDoMes };
}
const n1 = x => String(x).replace('.', ',');
const reais = v => 'R$ ' + Math.round(v || 0).toLocaleString('pt-BR');
const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;

/** Frase curta de incentivo (vai junto do aviso de reunião nova). */
export function fraseRitmo(r, nome = '') {
  if (!r || !r.vendas180 || r.porVenda == null) return '';
  const pn = String(nome).split(' ')[0];
  const proxima = r.faltam <= 1 ? 'esta reunião pode ser a próxima venda' : `faltam ${plural(r.faltam, 'reunião', 'reuniões')} pra próxima venda`;
  return `🏆 ${pn ? pn + ', p' : 'P'}arabéns: teu ciclo de vendas é de ${plural(r.ciclo, 'dia', 'dias')} e tu fecha 1 venda a cada ${n1(r.porVenda)} reuniões. Pelo teu ritmo, ${proxima}. ${r.vendasMes ? `Já são ${plural(r.vendasMes, 'venda', 'vendas')} em ${nomeMes()} (${reais(r.valorMes)}); nesse ritmo tu fecha o mês com ${r.projecao}.` : `Nesse ritmo, cada reunião feita te aproxima da primeira venda do mês.`}`;
}
const nomeMes = (d = new Date()) => d.toLocaleDateString('pt-BR', { month: 'long', timeZone: 'America/Sao_Paulo' });

/** Resumo do dia para o WhatsApp do vendedor. d = dados já buscados (ver oraculo.mjs: dadosDoVendedor). */
export function resumo(d, { hora = '', link = '' } = {}) {
  const pn = String(d.nome).split(' ')[0], L = [];
  L.push(`📊 *Resumo das ${hora}, ${pn}*`);
  const fr = fraseRitmo(d.ritmo, d.nome); if (fr) L.push('', fr);
  const hj = d.reunioesHoje || [], feitasHj = hj.filter(r => r.status === 'done'), porVir = hj.filter(r => r.status === 'pending' && Date.parse(r.date_time) > Date.now());
  L.push('', `📅 *Hoje:* ${hj.length ? `${plural(hj.length, 'reunião', 'reuniões')} (${feitasHj.length} ${feitasHj.length === 1 ? 'feita' : 'feitas'}${porVir.length ? `, ${porVir.length} por vir: ${porVir.slice(0, 4).map(r => `${r.hora} ${r.lead}`).join(' · ')}` : ''})` : 'nenhuma reunião na agenda.'}`);
  if (d.feitoHoje?.length) L.push(`✅ *Feito hoje:* ${d.feitoHoje.length} atividade(s) concluída(s)${d.ganhosHoje?.length ? '' : ''}.`);
  if (d.ganhosHoje?.length) L.push(`🎉 *Venda hoje:* ${d.ganhosHoje.map(g => `${g.titulo} (${reais(g.valor)})`).join(' · ')}`);
  if (d.avancou?.length) L.push(`🚀 *Andou hoje:* ${d.avancou.slice(0, 4).map(g => `${g.titulo} → ${g.etapa}`).join(' · ')}`);
  if (d.naoAvancou?.length) L.push('', `⚠️ *Não avançou* (negociação parada há 3+ dias):`, ...d.naoAvancou.slice(0, 4).map(g => `• ${g.titulo} · ${g.etapa} · ${plural(g.dias, 'dia', 'dias')}${g.valor ? ' · ' + reais(g.valor) : ''}`));
  if (d.parados?.length) L.push('', `⏸️ *Parado* (5+ dias sem movimento): ${plural(d.parados.length, 'negócio', 'negócios')}${d.valorParado ? ', ' + reais(d.valorParado) : ''}`, ...d.parados.slice(0, 4).map(g => `• ${g.titulo} · ${g.etapa} · ${plural(g.dias, 'dia', 'dias')}`));
  const agrupar = l => { const m = new Map(); for (const a of l) { const k = (a.hora || '') + '|' + a.titulo + '|' + a.vencida; const x = m.get(k); if (x) x.n++; else m.set(k, { ...a, n: 1 }); } return [...m.values()]; }; // tarefa repetida vira 1 linha com ×N
  const venc = agrupar(d.atividades?.filter(a => a.vencida) || []), hojeA = agrupar(d.atividades?.filter(a => !a.vencida) || []);
  if (venc.length || hojeA.length) L.push('', `📝 *Falta fazer:* ${venc.length ? `${venc.reduce((s, a) => s + a.n, 0)} atrasada(s)` : ''}${venc.length && hojeA.length ? ' e ' : ''}${hojeA.length ? `${hojeA.reduce((s, a) => s + a.n, 0)} pra hoje` : ''}`, ...[...venc, ...hojeA].slice(0, 5).map(a => `• ${a.hora ? a.hora + ' ' : ''}${a.titulo}${a.n > 1 ? ` ×${a.n}` : ''}${a.vencida ? ' (atrasada)' : ''}`));
  L.push('', d.ritmo?.faltam ? `👉 Prioridade: reunião feita é o que vira venda. Confirma as de hoje e destrava 1 negociação parada.` : `👉 Prioridade: confirma as reuniões de hoje e destrava 1 negociação parada.`);
  if (link) L.push(link);
  return L.join('\n');
}

if (process.argv[1]?.endsWith('vendedor.mjs') && process.argv.includes('--autoteste')) {
  let falhas = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) falhas++; };
  const agora = new Date('2026-11-17T12:00:00-03:00');
  const ganhos = [{ value: 4800, created_at: '2026-11-01T12:00:00Z', won_at: '2026-11-06T12:00:00Z' }, { value: 3000, created_at: '2026-10-01T12:00:00Z', won_at: '2026-10-08T12:00:00Z' }, { value: 6000, created_at: '2026-09-01T12:00:00Z', won_at: '2026-09-05T12:00:00Z' }];
  const R = (d, st = 'done', res = 'Qualificado') => ({ date_time: d, status: st, result: res });
  const reunioes = [R('2026-09-02T14:00:00Z'), R('2026-09-03T14:00:00Z'), R('2026-10-02T14:00:00Z'), R('2026-10-03T14:00:00Z', 'done', '[No Show] não veio'), R('2026-11-02T14:00:00Z'), R('2026-11-03T14:00:00Z'), R('2026-11-10T14:00:00Z')];
  const r = ritmo({ ganhos, reunioes, agora });
  ok(r.ciclo === 5, `ciclo = mediana(5, 7, 4) = 5 dias (${r.ciclo})`);
  ok(r.reunioes180 === 6 && r.porVenda === 2, `no-show não conta: 6 reuniões feitas ÷ 3 vendas = 2 por venda (${r.porVenda})`);
  ok(r.vendasMes === 1 && r.valorMes === 4800 && r.projecao === 2, `1 venda em 17 dias de novembro → projeção 2 no mês (${r.projecao})`);
  ok(r.desdeUltima === 1 && r.faltam === 1, `1 reunião feita depois da última venda; média 2 → falta 1 (${r.faltam})`);
  const f = fraseRitmo(r, 'Ricardo Gomes'); ok(/Ricardo, parabéns/.test(f) && /5 dias/.test(f) && /esta reunião pode ser a próxima venda/.test(f) && /fecha o mês com 2/.test(f), 'frase de incentivo com os números dele');
  ok(fraseRitmo(ritmo({ ganhos: [], reunioes, agora }), 'X') === '', 'sem venda no histórico: sem frase (não inventa ritmo)');
  const txt = resumo({ nome: 'Ricardo Gomes', ritmo: r, reunioesHoje: [{ status: 'pending', date_time: new Date(Date.now() + 3600e3).toISOString(), hora: '14:00', lead: 'Bárbara' }], parados: [{ titulo: 'Loja X', etapa: 'Negociação', dias: 9 }], naoAvancou: [], atividades: [{ titulo: 'Ligar Fulano', hora: '15:00', vencida: false }] }, { hora: '11h' });
  ok(/Resumo das 11h, Ricardo/.test(txt) && /14:00 Bárbara/.test(txt) && /Loja X/.test(txt) && /Ligar Fulano/.test(txt), 'resumo traz agenda, parados e o que falta fazer');
  console.log(falhas ? `\nVENDEDOR: ${falhas} falharam.` : '\nVENDEDOR: todas as verificações passaram.'); process.exit(falhas ? 1 : 0);
}
