// Cadência D0–D12: em que dia e em qual toque os leads respondem e agendam, e o que funcionou melhor.
// D0 = primeiro contato da conversa (dia do calendário em Brasília). Toque = bloco de mensagens nossas (sem resposta no meio, até 30 min entre elas).
// Retorno = o lead respondeu antes do próximo toque. Agendamento = reunião criada no CRM, atribuída ao último toque antes dela.
// Só conta o que aconteceu ATÉ o agendamento (depois disso a conversa é outra). Funções puras. Teste: node cadencia.mjs --autoteste
import * as MEROV from './merovingio.mjs';

const DIA = 864e5;
const diaSP = t => new Date(t - 3 * 3600_000).toISOString().slice(0, 10);
const diffDias = (a, b) => Math.round((Date.parse(diaSP(b) + 'T12:00:00Z') - Date.parse(diaSP(a) + 'T12:00:00Z')) / DIA);
export const BALDES_DIA = [...Array(13).keys()].map(String).concat('13+');
const balde = d => d > 12 ? '13+' : String(Math.max(0, d));
const horaSP = t => (new Date(t).getUTCHours() + 21) % 24;
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** Linha do tempo de uma conversa → toques. msgs: [{ t(ms), entrada(bool), tipo, texto, autor }]; reuniaoEm: ms | null */
export function toques(msgs, reuniaoEm = null) {
  const ms = [...msgs].sort((a, b) => a.t - b.t); if (!ms.length) return { d0: null, iniciouLead: false, toques: [] };
  const d0 = ms[0].t, fim = reuniaoEm || Infinity, L = [];
  for (const m of ms) {
    if (m.t > fim) break;
    if (m.entrada) { const ult = L[L.length - 1]; if (ult && !ult.respondeu) { ult.respondeu = true; ult.respostaMin = Math.round((m.t - ult.fimT) / 60_000); } continue; }
    const ult = L[L.length - 1];
    if (ult && !ult.respondeu && m.t - ult.fimT <= 30 * 60_000) { ult.fimT = m.t; ult.tipos.add(m.tipo || 'texto'); ult.texto += '\n' + (m.texto || ''); continue; }
    const silencio = !ult || !ult.respondeu, kS = silencio ? L.filter(x => x.silencio).length + 1 : null; // em silêncio: o lead não respondeu desde o nosso último toque (ou é o 1º contato)
    L.push({ k: L.length + 1, kS, silencio, t: m.t, fimT: m.t, dia: diffDias(d0, m.t), tipos: new Set([m.tipo || 'texto']), texto: m.texto || '', autor: m.autor || '', respondeu: false, respostaMin: null, agendou: false, lead_falou_antes: ms.some(x => x.entrada && x.t < m.t) });
  }
  if (reuniaoEm && L.length) { const antes = L.filter(x => x.t <= reuniaoEm); if (antes.length) antes[antes.length - 1].agendou = true; }
  return { d0, iniciouLead: !!ms[0].entrada, toques: L };
}

/** Características do toque para medir "o que funcionou". */
export function rotulos(x) {
  const t = x.texto || '', r = [];
  if (x.tipos.has('audio')) r.push('áudio');
  if (x.tipos.has('imagem') || x.tipos.has('image')) r.push('imagem');
  if (x.tipos.has('video')) r.push('vídeo');
  if (x.tipos.has('documento') || x.tipos.has('document')) r.push('documento/PDF');
  if (!/\S/.test(t) && !r.length) r.push('sem texto');
  else if (t.length < 160) r.push('texto curto (< 160)'); else if (t.length < 450) r.push('texto médio'); else r.push('texto longo (450+)');
  if (/\?\s*$|\?\s*\n/.test(t.trim() + '\n')) r.push('termina em pergunta');
  if (/\b(case|cliente nosso|nosso cliente|faturou|saiu de|em \d+ (dias|meses))\b/i.test(t)) r.push('com case/prova');
  if (/https?:\/\/|www\./i.test(t)) r.push('com link');
  if (/\b(\d{1,2}h|\d{1,2}:\d{2}|amanh[ãa]|hoje às|qual (hor[áa]rio|fica melhor))\b/i.test(t)) r.push('oferece horário');
  if (/\b(r\$|reais|desconto|parcela|black friday)\b/i.test(t)) r.push('fala de preço/condição');
  return r;
}

const novo = () => ({ toques: 0, respostas: 0, agendou: 0 });
const soma = (o, x) => { o.toques++; if (x.respondeu) o.respostas++; if (x.agendou) o.agendou++; };

/** Agrega todas as conversas. convs: [{ msgs, reuniaoEm }]. */
export function analisar(convs) {
  const A = { silDia: Object.fromEntries(BALDES_DIA.map(b => [b, novo()])), silToque: {}, silRotulo: {}, primeiroRetornoDia: Object.fromEntries(BALDES_DIA.map(b => [b, 0])), primeiroRetornoToque: {}, nuncaResponderam: 0, ultimoToqueSemResposta: Object.fromEntries(BALDES_DIA.map(b => [b, 0])), leads: 0, iniciouLead: 0, comResposta: 0, agendaram: 0, porDia: Object.fromEntries(BALDES_DIA.map(b => [b, novo()])), porToque: {}, porRotulo: {}, porHora: {}, porSemana: {}, porAutor: {}, diaDoAgendamento: Object.fromEntries(BALDES_DIA.map(b => [b, 0])), toqueDoAgendamento: {}, respostaMin: [] };
  for (const c of convs) {
    const { d0, iniciouLead, toques: T } = toques(c.msgs, c.reuniaoEm); if (d0 == null || !T.length) continue;
    A.leads++; if (iniciouLead) A.iniciouLead++; if (T.some(x => x.respondeu)) A.comResposta++;
    const p1 = T.find(x => x.respondeu);
    if (p1 && !iniciouLead) { A.primeiroRetornoDia[balde(p1.dia)]++; const kk = p1.kS > 8 ? '9+' : String(p1.kS ?? p1.k); A.primeiroRetornoToque[kk] = (A.primeiroRetornoToque[kk] || 0) + 1; }
    if (!p1) { A.nuncaResponderam++; A.ultimoToqueSemResposta[balde(T[T.length - 1].dia)]++; }
    for (const x of T.filter(y => y.silencio)) { soma(A.silDia[balde(x.dia)], x); soma(A.silToque[x.kS > 8 ? '9+' : String(x.kS)] ||= novo(), x); for (const r of rotulos(x)) soma(A.silRotulo[r] ||= novo(), x); }
    for (const x of T) {
      soma(A.porDia[balde(x.dia)], x); soma(A.porToque[x.k > 8 ? '9+' : String(x.k)] ||= novo(), x);
      for (const r of rotulos(x)) soma(A.porRotulo[r] ||= novo(), x);
      soma(A.porHora[String(horaSP(x.t)).padStart(2, '0') + 'h'] ||= novo(), x); soma(A.porSemana[SEMANA[new Date(x.t - 3 * 3600_000).getUTCDay()]] ||= novo(), x);
      soma(A.porAutor[x.autor || '—'] ||= novo(), x);
      if (x.respostaMin != null) A.respostaMin.push(x.respostaMin);
      if (x.agendou) { A.agendaram++; A.diaDoAgendamento[balde(diffDias(d0, c.reuniaoEm))]++; A.toqueDoAgendamento[x.k > 8 ? '9+' : String(x.k)] = (A.toqueDoAgendamento[x.k > 8 ? '9+' : String(x.k)] || 0) + 1; }
    }
  }
  return A;
}

const pct = (k, n) => n ? Math.round(100 * k / n) + '%' : '—';
/** Rótulos acima/abaixo da média, com a escada do Merovíngio (correlação: o toque não foi sorteado). */
export function destaques(A, metrica = 'respostas', min = 15, fonte = 'todos') {
  const dias = fonte === 'silencio' ? A.silDia : A.porDia, rot = fonte === 'silencio' ? A.silRotulo : A.porRotulo;
  const tot = Object.values(dias).reduce((s, x) => ({ k: s.k + x[metrica], n: s.n + x.toques }), { k: 0, n: 0 });
  return Object.entries(rot).filter(([, x]) => x.toques >= min).map(([r, x]) => { const e = { k: x[metrica], n: x.toques }; return { r, ...x, taxa: x.toques ? x[metrica] / x.toques : 0, degrau: MEROV.escada(e, tot, false), fator: MEROV.fator(e, tot) }; })
    .sort((a, b) => b.taxa - a.taxa);
}

/** Relatório em texto (WhatsApp/terminal). */
export function relatorio(A, { dias = 60 } = {}) {
  const ab = A.leads - A.iniciouLead, linhaDia = (o, b) => `D${b}: ${o[b].toques} · ${pct(o[b].respostas, o[b].toques)}${o[b].agendou != null ? ` · ${o[b].agendou}` : ''}`;
  const L = [`📈 *Cadência D0–D12* · leads novos dos últimos ${dias} dias`, `${A.leads} leads · ${A.comResposta} responderam (${pct(A.comResposta, A.leads)}) · ${A.agendaram} agendaram (${pct(A.agendaram, A.leads)}) · ${A.nuncaResponderam} nunca responderam`,
    '', `*1) Depois de qual contato o lead respondeu pela 1ª vez* (${ab} abordados por nós):`,
    Object.entries(A.primeiroRetornoToque).sort((a, b) => parseInt(a[0]) - parseInt(b[0])).map(([k, n]) => `${k}º toque: ${n}`).join(' · ') || '—',
    'Em que dia: ' + (BALDES_DIA.filter(b => A.primeiroRetornoDia[b]).map(b => `D${b}: ${A.primeiroRetornoDia[b]}`).join(' · ') || '—'),
    '', '*2) Em que dia agendaram (desde o D0):* ' + (BALDES_DIA.filter(b => A.diaDoAgendamento[b]).map(b => `D${b}: ${A.diaDoAgendamento[b]}`).join(' · ') || '—'),
    'Depois de qual toque: ' + (Object.entries(A.toqueDoAgendamento).sort((a, b) => parseInt(a[0]) - parseInt(b[0])).map(([k, n]) => `${k}º: ${n}`).join(' · ') || '—'),
    '', '*3) Toques para quem estava em silêncio (1º contato e retomadas):* enviados · retorno · agendou'];
  for (const b of BALDES_DIA) if (A.silDia[b].toques) L.push(linhaDia(A.silDia, b));
  const vazios = BALDES_DIA.filter(b => +b >= 4 && +b <= 12 && A.silDia[b].toques < 3); if (vazios.length >= 5) L.push(`⚠️ Quase nenhum contato de D${vazios[0]} a D${vazios[vazios.length - 1]}: a régua para cedo.`);
  L.push('', 'Último contato de quem nunca respondeu: ' + (BALDES_DIA.filter(b => A.ultimoToqueSemResposta[b]).map(b => `D${b}: ${A.ultimoToqueSemResposta[b]}`).join(' · ') || '—'));
  const dS = destaques(A, 'respostas', 12, 'silencio'), dA = destaques(A, 'agendou', 15);
  if (dS.length) { L.push('', '*4) O que fez quem estava em silêncio responder:*'); for (const x of dS.slice(0, 8)) L.push(`• ${x.r}: ${pct(x.respostas, x.toques)} de ${x.toques} · ${MEROV.ROTULO[x.degrau]}`); }
  if (dA.length) { L.push('', '*5) O que mais virou agendamento:*'); for (const x of dA.slice(0, 5)) L.push(`• ${x.r}: ${pct(x.agendou, x.toques)} de ${x.toques} · ${MEROV.ROTULO[x.degrau]}`); }
  const horas = Object.entries(A.porHora).filter(([, x]) => x.toques >= 15).sort((a, b) => b[1].respostas / b[1].toques - a[1].respostas / a[1].toques);
  if (horas.length) L.push('', '*Melhores horários (retorno):* ' + horas.slice(0, 4).map(([h, x]) => `${h} ${pct(x.respostas, x.toques)} (${x.toques})`).join(' · '));
  const sem = Object.entries(A.porSemana).filter(([, x]) => x.toques >= 15).sort((a, b) => b[1].respostas / b[1].toques - a[1].respostas / a[1].toques);
  if (sem.length) L.push('*Melhores dias da semana:* ' + sem.slice(0, 3).map(([s, x]) => `${s} ${pct(x.respostas, x.toques)} (${x.toques})`).join(' · '));
  const rm = [...A.respostaMin].sort((a, b) => a - b); if (rm.length) L.push(`*Tempo até responder:* metade responde em até ${rm[Math.floor(rm.length / 2)]} min`);
  return L.join('\n');
}

/** Matriz da aba da planilha. */
export function linhasPlanilha(A, agora = new Date()) {
  const L = [[`Cadência D0–D12 · atualizado ${agora.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} · ${A.leads} leads, ${A.comResposta} responderam, ${A.agendaram} agendaram`, '', '', '', ''], ['', '', '', '', ''],
    ['1º RETORNO DO LEAD: DEPOIS DE QUAL TOQUE', 'Leads', '', '', '']];
  for (const [k, n] of Object.entries(A.primeiroRetornoToque).sort((a, b) => parseInt(a[0]) - parseInt(b[0]))) L.push([`${k}º toque`, n, '', '', '']);
  L.push(['', '', '', '', ''], ['1º RETORNO E AGENDAMENTO: EM QUE DIA', '1º retorno', 'Agendaram', 'Último contato de quem nunca respondeu', '']);
  for (const b of BALDES_DIA) L.push([`D${b}`, A.primeiroRetornoDia[b], A.diaDoAgendamento[b], A.ultimoToqueSemResposta[b], '']);
  L.push(['', '', '', '', ''], ['TOQUES EM SILÊNCIO (1º contato e retomadas)', 'Toques', 'Com retorno', 'Taxa de retorno', 'Agendamentos']);
  for (const b of BALDES_DIA) { const x = A.silDia[b]; L.push([`D${b}`, x.toques, x.respostas, pct(x.respostas, x.toques), x.agendou]); }
  L.push(['', '', '', '', ''], ['O QUE FEZ QUEM ESTAVA EM SILÊNCIO RESPONDER', 'Toques', 'Com retorno', 'Taxa de retorno', 'Agendamentos']);
  for (const [r, x] of Object.entries(A.silRotulo).sort((a, b) => b[1].respostas / (b[1].toques || 1) - a[1].respostas / (a[1].toques || 1))) L.push([r, x.toques, x.respostas, pct(x.respostas, x.toques), x.agendou]);
  L.push(['', '', '', '', ''], ['TODOS OS TOQUES POR DIA (inclui conversa em andamento)', 'Toques', 'Com retorno', 'Taxa de retorno', 'Agendamentos']);
  for (const b of BALDES_DIA) { const x = A.porDia[b]; L.push([`D${b}`, x.toques, x.respostas, pct(x.respostas, x.toques), x.agendou]); }
  L.push(['', '', '', '', ''], ['POR TOQUE', 'Toques', 'Com retorno', 'Taxa de retorno', 'Agendamentos']);
  for (const [k, x] of Object.entries(A.porToque).sort((a, b) => parseInt(a[0]) - parseInt(b[0]))) L.push([`${k}º toque`, x.toques, x.respostas, pct(x.respostas, x.toques), x.agendou]);
  L.push(['', '', '', '', ''], ['O QUE FOI ENVIADO', 'Toques', 'Com retorno', 'Taxa de retorno', 'Agendamentos']);
  for (const [r, x] of Object.entries(A.porRotulo).sort((a, b) => b[1].respostas / (b[1].toques || 1) - a[1].respostas / (a[1].toques || 1))) L.push([r, x.toques, x.respostas, pct(x.respostas, x.toques), x.agendou]);
  L.push(['', '', '', '', ''], ['HORÁRIO DO TOQUE', 'Toques', 'Com retorno', 'Taxa de retorno', 'Agendamentos']);
  for (const [h, x] of Object.entries(A.porHora).sort()) L.push([h, x.toques, x.respostas, pct(x.respostas, x.toques), x.agendou]);
  L.push(['', '', '', '', ''], ['QUEM ENVIOU', 'Toques', 'Com retorno', 'Taxa de retorno', 'Agendamentos']);
  for (const [a, x] of Object.entries(A.porAutor).sort((a, b) => b[1].toques - a[1].toques)) L.push([a, x.toques, x.respostas, pct(x.respostas, x.toques), x.agendou]);
  return L;
}

if (process.argv[1]?.endsWith('cadencia.mjs') && process.argv.includes('--autoteste')) {
  let falhas = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) falhas++; };
  const T = (d, h, m = 0) => Date.parse(`2026-11-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00-03:00`);
  const sai = (t, texto = 'Oi, tudo bem?', tipo = 'texto') => ({ t, entrada: false, tipo, texto, autor: 'Oráculo' }), entra = t => ({ t, entrada: true, tipo: 'texto', texto: 'oi' });
  const c1 = toques([sai(T(1, 10)), sai(T(1, 10, 5), 'Te mando um case: a Yoyo saiu de 16 mil pra 49 mil?'), sai(T(2, 10)), sai(T(4, 10), '', 'audio'), entra(T(4, 11)), sai(T(4, 11, 10), 'Fica melhor amanhã às 10h ou 15h?'), entra(T(4, 11, 20))], T(4, 11, 30));
  ok(c1.toques.length === 4 && c1.toques[0].k === 1 && c1.toques[1].dia === 1 && c1.toques[2].dia === 3, '3 blocos em D0, D1, D3 + resposta (as 2 msgs de D0 viram 1 toque)');
  ok(!c1.toques[1].respondeu && c1.toques[2].respondeu && c1.toques[2].respostaMin === 60 && c1.toques[3].agendou, 'retorno no 3º toque (áudio, D3) e agendamento atribuído ao último toque antes da reunião');
  ok(rotulos(c1.toques[0]).includes('com case/prova') && rotulos(c1.toques[0]).includes('termina em pergunta') && rotulos(c1.toques[2]).includes('áudio') && rotulos(c1.toques[3]).includes('oferece horário'), 'rótulos: case, pergunta, áudio, horário');
  const c2 = toques([entra(T(5, 9)), sai(T(5, 9, 2), 'Oi! Que bom te ver por aqui'), sai(T(6, 9)), sai(T(18, 9))]);
  ok(c2.iniciouLead && c2.toques.length === 3 && c2.toques[2].dia === 13 && c2.toques.every(x => !x.respondeu), 'lead chamou primeiro; D13 vai no balde 13+; sem retorno');
  const A = analisar([{ msgs: [sai(T(1, 10)), sai(T(2, 10)), sai(T(4, 10), '', 'audio'), entra(T(4, 11))], reuniaoEm: T(4, 12) }, { msgs: [entra(T(5, 9)), sai(T(5, 9, 2)), sai(T(6, 9)), sai(T(18, 9))], reuniaoEm: null }]);
  ok(A.leads === 2 && A.iniciouLead === 1 && A.comResposta === 1 && A.agendaram === 1 && A.porDia['3'].respostas === 1 && A.porDia['13+'].toques === 1 && A.diaDoAgendamento['3'] === 1 && A.toqueDoAgendamento['3'] === 1, 'agregado por dia, por toque e dia do agendamento');
  const rel = relatorio(A); ok(/3º toque: 1/.test(rel) && /Em que dia: D3: 1/.test(rel) && /Em que dia agendaram \(desde o D0\):\* D3: 1/.test(rel), 'relatório: 1º retorno no 3º toque (D3) e agendamento em D3');
  ok(A.silDia['0'].toques === 2 && A.silDia['13+'].toques === 1 && A.nuncaResponderam === 1 && A.ultimoToqueSemResposta['13+'] === 1, 'toques em silêncio por dia e último contato de quem nunca respondeu');
  const lp = linhasPlanilha(A); ok(lp.every(r => r.length === 5) && lp.some(r => r[0] === 'D13+'), 'planilha: matriz retangular com D0..D12 e 13+');
  console.log(falhas ? `\nCADÊNCIA: ${falhas} falharam.` : '\nCADÊNCIA: todas as verificações passaram.'); process.exit(falhas ? 1 : 0);
}
