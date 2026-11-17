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

// perguntas abertas do mentor: uma por resumo, em rodízio (o vendedor responde e isso vira base para o Oráculo)
export const PERGUNTAS = [
  'Qual foi a maior objeção que tu ouviu hoje? Me conta como tu respondeu que eu te devolvo 2 jeitos de quebrar.',
  'Qual negócio teu tá mais perto de fechar e o que falta pra ele dizer sim?',
  'Teve algum cliente que travou no preço essa semana? Me passa o faturamento dele que eu te monto a conta de retorno pra mostrar na call.',
  'O que tu sentiu falta nos leads que o Oráculo te passou? Mais informação, mais qualificação, outro horário?',
  'Qual argumento mais funcionou contigo esse mês? Quero ensinar pro Oráculo usar com os leads.',
  'Tem algum lead que sumiu depois da reunião? Me fala o nome que eu te passo um áudio pronto pra retomar.',
  'Qual pergunta de cliente tu não soube responder bem? A gente resolve junto e vira resposta pra todo o time.',
  'Se tu pudesse mudar 1 coisa no processo de vendas hoje, o que seria?',
];
export const perguntaDoDia = (nome, chave) => { let h = 0; for (const c of String(nome) + '|' + chave) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PERGUNTAS[h % PERGUNTAS.length]; };

const ORDEM_ETAPA = [/qualifica|bant/i, /reuni[aã]o confirmada|repasse/i, /apresenta/i, /proposta/i, /negocia/i, /aceite/i, /pagamento/i];
const ordemEtapa = e => { const i = ORDEM_ETAPA.findIndex(r => r.test(e)); return i < 0 ? -1 : i; };
/** Mini pipeline review para o WhatsApp do vendedor. d = dados já buscados (ver oraculo.mjs: dadosDoVendedor). */
export function resumo(d, { hora = '', link = '', pergunta = '', jogadas = '' } = {}) {
  const pn = String(d.nome).split(' ')[0], L = [];
  L.push(`📊 *Pipeline review · ${hora} · ${pn}*`);
  const fr = fraseRitmo(d.ritmo, d.nome); if (fr) L.push('', fr);
  const funil = (d.porEtapa || []).filter(x => x.n).sort((a, b) => ordemEtapa(a.etapa) - ordemEtapa(b.etapa));
  if (funil.length) {
    L.push('', `🧭 *Teu funil hoje* (${plural(funil.reduce((s, x) => s + x.n, 0), 'negócio aberto', 'negócios abertos')}):`, ...funil.map(x => `• ${x.etapa}: ${x.n}${x.valor ? ' · ' + reais(x.valor) : ''}${x.parados ? ` (${x.parados} parado${x.parados > 1 ? 's' : ''} 3+ dias)` : ''}`));
    if (d.previsto) L.push(`💰 *Previsto* (valor × probabilidade): ${reais(d.previsto)}`);
  }
  const hj = d.reunioesHoje || [], feitasHj = hj.filter(r => r.status === 'done'), porVir = hj.filter(r => r.status === 'pending' && Date.parse(r.date_time) > Date.now());
  L.push('', `📅 *Hoje:* ${hj.length ? `${plural(hj.length, 'reunião', 'reuniões')} (${feitasHj.length} ${feitasHj.length === 1 ? 'feita' : 'feitas'}${porVir.length ? `, ${porVir.length} por vir: ${porVir.slice(0, 4).map(r => `${r.hora} ${r.lead}`).join(' · ')}` : ''})` : 'nenhuma reunião na agenda.'}`);
  if (d.ganhosHoje?.length) L.push(`🎉 *Venda hoje:* ${d.ganhosHoje.map(g => `${g.titulo} (${reais(g.valor)})`).join(' · ')}`);
  if (d.avancou?.length) L.push(`🚀 *Andou hoje:* ${d.avancou.slice(0, 4).map(g => `${g.titulo} → ${g.etapa}`).join(' · ')}`);
  if (d.naoAvancou?.length) L.push(`⚠️ *Travado:* ${d.naoAvancou.slice(0, 3).map(g => `${g.titulo} (${g.etapa}, ${plural(g.dias, 'dia', 'dias')}${g.valor ? ', ' + reais(g.valor) : ''})`).join(' · ')}`);
  const atras = (d.atividades || []).filter(a => a.vencida).length, hojeN = (d.atividades || []).filter(a => !a.vencida).length;
  if (atras || hojeN) L.push(`📝 *Atividades:* ${atras ? `${atras} atrasada(s)` : ''}${atras && hojeN ? ' · ' : ''}${hojeN ? `${hojeN} pra hoje` : ''}`);
  const foco = [...(d.naoAvancou || [])].sort((a, b) => ordemEtapa(b.etapa) - ordemEtapa(a.etapa) || (b.valor || 0) - (a.valor || 0))[0];
  if (jogadas) L.push('', jogadas);
  else L.push('', foco ? `🎯 *Foco da próxima hora:* destravar *${foco.titulo}* (${foco.etapa}${foco.valor ? ', ' + reais(foco.valor) : ''}). Se quiser, me pede aqui que eu te mando a mensagem e o áudio prontos.` : porVir.length ? `🎯 *Foco da próxima hora:* confirmar a reunião das ${porVir[0].hora} com ${porVir[0].lead}. Reunião feita é o que vira venda.` : `🎯 *Foco da próxima hora:* tirar 1 negócio do lugar. Me fala qual que eu te ajudo.`);
  if (pergunta) L.push('', `💬 *Pergunta do mentor:* ${pergunta}`);
  if (link) L.push('', link);
  return L.join('\n');
}

// ---------- meta do mês e caminhos para chegar nela (mensagem separada do pipeline review) ----------
const diasUteisRestantes = (agora = new Date()) => { let n = 0, t = new Date(diaSP(+agora) + 'T12:00:00-03:00'); const mes = diaSP(+t).slice(0, 7); t = new Date(t.getTime() + DIA); while (diaSP(+t).slice(0, 7) === mes) { const w = t.getUTCDay(); if (w && w !== 6) n++; t = new Date(t.getTime() + DIA); } return n; };
/** Meta do mês: configurada (vendas e/ou R$) ou sugerida pela média dos 3 meses fechados anteriores + 20%. */
export function metaDoMes(ganhos = [], agora = new Date(), config = null) {
  if (config && (config.vendas || config.valor)) return { vendas: config.vendas || null, valor: config.valor || null, sugerida: false };
  const hoje = diaSP(+agora), [a, m] = hoje.slice(0, 7).split('-').map(Number), meses = [1, 2, 3].map(k => { const d = new Date(Date.UTC(a, m - 1 - k, 1)); return d.toISOString().slice(0, 7); });
  const porMes = meses.map(mm => ganhos.filter(g => diaSP(Date.parse(g.won_at)).startsWith(mm)));
  const media = porMes.reduce((s, l) => s + l.length, 0) / 3, mediaValor = porMes.reduce((s, l) => s + l.reduce((x, g) => x + Number(g.value || 0), 0), 0) / 3;
  return { vendas: Math.max(1, Math.ceil(media * 1.2)), valor: mediaValor ? Math.round(mediaValor * 1.2 / 100) * 100 : null, sugerida: true };
}
/** Caminhos concretos para fechar a distância da meta, com os números do vendedor. d.abertos: [{ titulo, etapa, valor, prob, dias }] */
export function caminhosParaMeta(d, meta, agora = new Date()) {
  const r = d.ritmo || {}, falta = Math.max(0, (meta.vendas || 0) - (r.vendasMes || 0)), faltaValor = meta.valor ? Math.max(0, meta.valor - (r.valorMes || 0)) : null, uteis = diasUteisRestantes(agora), C = [];
  if (!falta && !faltaValor) return { falta, faltaValor, uteis, caminhos: ['Meta batida. Agora é recorde: cada venda a mais neste mês vira o teu novo patamar.'] };
  const fundo = (d.abertos || []).filter(x => /pagamento|aceite|negocia/i.test(x.etapa)).sort((x, y) => (y.prob || 0) * (y.valor || 1) - (x.prob || 0) * (x.valor || 1));
  if (fundo.length) { const tops = fundo.slice(0, 3).map(x => x.titulo).join(', '), basta = falta && fundo.length >= falta; C.push(`*O dinheiro já está no teu funil:* ${plural(fundo.length, 'negócio', 'negócios')} em negociação, aceite ou pagamento${fundo.some(x => x.valor) ? ` (${reais(fundo.reduce((s, x) => s + (x.valor || 0), 0))})` : ''}. ${basta ? `Fechar ${falta} ${falta === 1 ? 'deles' : 'desses ' + fundo.length} bate a meta` : 'Cada um que fechar encurta a distância'}; começa por ${tops} (maior chance × valor). Quem está em pagamento muitas vezes só precisa do link ou de uma dúvida resolvida.`); }
  if (r.porVenda && falta) { const precisa = Math.ceil(falta * r.porVenda), agendadas = d.futuras7 || 0; C.push(`*Reuniões que faltam:* no teu ritmo (1 venda a cada ${n1(r.porVenda)} reuniões), ${plural(falta, 'venda', 'vendas')} pedem ~${precisa} reuniões feitas em ${plural(uteis, 'dia útil', 'dias úteis')}. Tu tens ${agendadas} na agenda dos próximos 7 dias${precisa > agendadas ? `: pede ao Oráculo/SDR mais ${precisa - agendadas} e confirma cada uma no dia` : ', confirma todas no dia'}.`); }
  if (d.noShows30) C.push(`*Quem faltou ainda pode comprar:* ${plural(d.noShows30, 'cliente faltou', 'clientes faltaram')} à reunião nos últimos 30 dias. Remarcar é a reunião mais barata que existe: o interesse já foi demonstrado.`);
  if (r.ticket && faltaValor) { const n = Math.ceil(faltaValor / r.ticket); C.push(`*Ticket:* com teu ticket médio (${reais(r.ticket)}), faltam ~${plural(n, 'venda', 'vendas')} para o valor da meta. Oferecer o pacote de mais meses ou a 2ª conta (ex.: Shopee + Mercado Livre) a quem já está quente aumenta o ticket sem precisar de reunião nova.`); }
  const parados = (d.abertos || []).filter(x => x.dias >= 7 && /negocia|aceite|apresenta|proposta/i.test(x.etapa));
  if (parados.length) C.push(`*Negócios esquecidos:* ${plural(parados.length, 'negócio está parado', 'negócios estão parados')} há 7+ dias. Um áudio de 30 s retomando a dor do cliente reabre metade deles: me pede aqui que eu monto pra ti.`);
  return { falta, faltaValor, uteis, caminhos: C };
}
function caminhosSDR(d, meta, agora = new Date()) {
  const feito = meta.feito || 0, falta = Math.max(0, (meta.vendas || 0) - feito), uteis = diasUteisRestantes(agora), hoje = +diaSP(+agora).slice(8, 10);
  const passados = Math.max(1, Array.from({ length: hoje }, (_, i) => new Date(diaSP(+agora).slice(0, 8) + String(i + 1).padStart(2, '0') + 'T12:00:00-03:00')).filter(t => t.getUTCDay() % 6).length);
  const ritmoDia = feito / passados, precisaDia = uteis ? falta / uteis : falta, C = [];
  if (!falta) return { falta, uteis, caminhos: ['Meta batida. Cada transferência a mais agora é recorde do mês.'] };
  C.push(`*Ritmo:* tu fez ${n1(Math.round(ritmoDia * 10) / 10)} por dia útil; pra bater a meta precisa de ${n1(Math.ceil(precisaDia * 10) / 10)} por dia útil nos ${plural(uteis, 'dia útil', 'dias úteis')} que faltam.`);
  if (d.reunioesHoje?.length) C.push(`*Confirmar é transferir:* tem ${plural(d.reunioesHoje.length, 'reunião', 'reuniões')} hoje na tua agenda. Liga e confirma cada uma: reunião que acontece é transferência que conta.`);
  if (d.noShows30) C.push(`*Quem faltou:* ${plural(d.noShows30, 'cliente faltou', 'clientes faltaram')} nos últimos 30 dias. Remarcar é a transferência mais rápida: o interesse já existe.`);
  C.push('*Leads que ninguém respondeu:* puxa os leads da Caixa de Leads dos últimos 3 dias sem resposta e liga. Primeiro contato rápido é o que mais vira reunião.');
  return { falta, uteis, caminhos: C };
}
export function mensagemMeta(d, meta, agora = new Date()) {
  if (meta?.papel === 'sdr') { const pn = String(d.nome).split(' ')[0], c = caminhosSDR(d, meta, agora), pct = meta.vendas ? Math.round(100 * (meta.feito || 0) / meta.vendas) : 0, k = Math.max(0, Math.min(10, Math.round(pct / 10)));
    return [`🎯 *Meta de ${nomeMes(agora)} · ${pn}*`, `Transferências: ${meta.feito || 0} de ${meta.vendas} · ${'▰'.repeat(k)}${'▱'.repeat(10 - k)} ${pct}%`, `Faltam ${plural(c.falta, 'transferência', 'transferências')} em ${plural(c.uteis, 'dia útil', 'dias úteis')}.`, '', '🛣️ *Caminhos para chegar lá:*', ...c.caminhos.map((x, i) => `${i + 1}. ${x}`), '', 'Qual desses tu ataca primeiro hoje? Me responde aqui que eu te ajudo.'].join('\n'); }
  const r = { ...(d.ritmo || {}) }; if (meta?.feito != null) r.vendasMes = meta.feito; const pn = String(d.nome).split(' ')[0], c = caminhosParaMeta({ ...d, ritmo: r }, meta, agora);
  const pctV = meta.vendas ? Math.round(100 * (r.vendasMes || 0) / meta.vendas) : null, pctR = meta.valor ? Math.round(100 * (r.valorMes || 0) / meta.valor) : null;
  const barra = p => { const k = Math.max(0, Math.min(10, Math.round((p || 0) / 10))); return '▰'.repeat(k) + '▱'.repeat(10 - k); };
  const L = [`🎯 *Meta de ${nomeMes(agora)} · ${pn}*${meta.sugerida ? ' _(sugerida: média dos últimos 3 meses + 20%, sem meta no CRM)_' : ''}`];
  if (meta.vendas) L.push(`Vendas: ${r.vendasMes || 0} de ${meta.vendas} · ${barra(pctV)} ${pctV}%`);
  if (meta.valor) L.push(`Valor: ${reais(r.valorMes)} de ${reais(meta.valor)} · ${barra(pctR)} ${pctR}%`);
  L.push(`Faltam ${c.falta ? plural(c.falta, 'venda', 'vendas') : 'zero vendas'}${c.faltaValor ? ` (${reais(c.faltaValor)})` : ''} em ${plural(c.uteis, 'dia útil', 'dias úteis')}${r.projecao != null ? ` · no ritmo atual tu fecha com ${r.projecao}` : ''}.`);
  if (c.caminhos.length) L.push('', '🛣️ *Caminhos para chegar lá* (alguns ninguém olha):', ...c.caminhos.map((x, i) => `${i + 1}. ${x}`));
  L.push('', 'Qual desses tu topa testar hoje? Me conta aqui que a gente monta junto.');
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
  const txt = resumo({ nome: 'Ricardo Gomes', ritmo: r, porEtapa: [{ etapa: 'Pagamento', n: 1, valor: 4800, parados: 0 }, { etapa: 'Negociação', n: 3, valor: 15000, parados: 2 }], previsto: 9000, reunioesHoje: [{ status: 'pending', date_time: new Date(Date.now() + 3600e3).toISOString(), hora: '14:00', lead: 'Bárbara' }], naoAvancou: [{ titulo: 'Loja X', etapa: 'Negociação', dias: 9, valor: 6000 }], atividades: [{ titulo: 'Ligar Fulano', hora: '15:00', vencida: false }] }, { hora: '11h', pergunta: perguntaDoDia('Ricardo', '2026-11-17|11') });
  ok(/Pipeline review · 11h · Ricardo/.test(txt) && /Negociação: 3 · R\$ 15\.000 \(2 parados/.test(txt) && /Previsto.*R\$ 9\.000/.test(txt) && /Foco da próxima hora:\* destravar \*Loja X/.test(txt) && /Pergunta do mentor/.test(txt), 'pipeline review: funil por etapa, previsto, foco e pergunta do mentor');
  ok(txt.indexOf('Negociação: 3') < txt.indexOf('Pagamento: 1'), 'funil na ordem das etapas (negociação antes de pagamento)');
  const meta = metaDoMes(ganhos, agora); ok(meta.sugerida && meta.vendas >= 1, `meta sugerida pela média dos 3 meses + 20% (${meta.vendas})`);
  ok(metaDoMes(ganhos, agora, { vendas: 8 }).vendas === 8 && !metaDoMes(ganhos, agora, { vendas: 8 }).sugerida, 'meta configurada manda');
  const dm = { nome: 'Ricardo Gomes', ritmo: r, abertos: [{ titulo: 'Loja X', etapa: 'Pagamento', valor: 4800, prob: 90, dias: 2 }, { titulo: 'Loja Y', etapa: 'Negociação', valor: 6000, prob: 50, dias: 9 }], futuras7: 2, noShows30: 3 };
  const mm = mensagemMeta(dm, { vendas: 4, valor: 20000, sugerida: false }, agora);
  ok(/Meta de novembro · Ricardo/.test(mm) && /Vendas: 1 de 4/.test(mm) && /25%/.test(mm) && /Faltam 3 vendas/.test(mm), 'meta com progresso e o que falta');
  ok(/funil/.test(mm) && /Reuniões que faltam/.test(mm) && /faltou/.test(mm) && /Ticket/.test(mm) && /esquecidos/.test(mm), 'caminhos: funil, reuniões, quem faltou, ticket e negócios esquecidos');
  console.log(falhas ? `\nVENDEDOR: ${falhas} falharam.` : '\nVENDEDOR: todas as verificações passaram.'); process.exit(falhas ? 1 : 0);
}
