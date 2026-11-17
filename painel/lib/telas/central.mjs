// Central Place2u: modelo de dados montado a partir da planilha (lib/planilha.mjs). Funções puras + um carregador.
// Fontes: AGENDA · PONTO ZERO (reuniões desde 13/11 com etapa do CRM, prob., produto, faturamento, confirmação),
// REUNIÕES AGENDADAS (histórico completo do CRM: closer, SDR, quem agendou, status, resultado),
// MULTICALENDÁRIO (quem aparece na agenda), LEADS (perdidos por preço da BF), E-MAIL · RÉGUAS, CONVERSAS,
// MENSAGENS QUE FUNCIONAM, APRENDIZADOS, CASES, REGISTRO DE AÇÕES.
import fs from 'node:fs';
import path from 'node:path';
import * as P from '../planilha.mjs';
import { ORACULO_DIR } from '../oraculo.mjs';

const DIA = 864e5;
const C_norm = s => norm(s);
export const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const lista = (v, padrao) => String(v ?? padrao).split(',').map(x => x.trim()).filter(Boolean);
export const CFG = {
  horaIni: Number(process.env.AGENDA_HORA_INI ?? 9), horaFim: Number(process.env.AGENDA_HORA_FIM ?? 19), slotMin: Number(process.env.AGENDA_SLOT_MIN ?? 60),
  dias: Number(process.env.AGENDA_DIAS ?? 6), duracaoMin: Number(process.env.AGENDA_DURACAO_MIN ?? 60), // reunião de 1 h, sem intervalo (mesma regra do Oráculo)
  semHora: lista(process.env.AGENDA_SEM_HORA, '12').map(Number), // horas sem reunião (almoço), igual ao Oráculo sabado: /^s/i.test(process.env.AGENDA_SABADO || 'nao'),
  closersAgenda: lista(process.env.AGENDA_CLOSERS, 'Luis Fernando, Amanda Augusto, Ricardo Gomes'), // quem recebe reunião nova (horários livres)
};

// ---------- normalizadores ----------
/** "16/11/2026" + "14:00" (Brasília) → Date. Aceita "16/11/2026 14:00" e "16/11/2026, 14:00". */
export function dataBR(d, h = '') {
  const m = String(d || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+(\d{1,2}):(\d{2}))?/); if (!m) return null;
  const hm = String(h || '').match(/(\d{1,2}):(\d{2})/) || (m[4] ? [null, m[4], m[5]] : [null, '0', '0']);
  const x = new Date(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${hm[1].padStart(2, '0')}:${hm[2]}:00-03:00`);
  return isNaN(x) ? null : x;
}
/** Date → 'YYYY-MM-DD' e hora decimal em Brasília. */
export const diaSP = d => new Date(d.getTime() - 3 * 3600e3).toISOString().slice(0, 10);
export const minutosSP = d => { const x = new Date(d.getTime() - 3 * 3600e3); return x.getUTCHours() * 60 + x.getUTCMinutes(); };
export const fone = t => String(t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');

export const FAIXAS = ['Até 7 mil', '7 a 40 mil', '40 a 100 mil', '100 a 300 mil', '300 mil a 1 mi', 'Acima de 1 mi'];
/** Texto de faturamento (CRM, planilha) → índice em FAIXAS, ou null. */
export function faixa(txt) {
  const pre = norm(txt).match(/^(\d)\.\s/); if (pre) return Math.min(5, Number(pre[1]) - 1);
  const s = norm(txt).replace(/r\$|\.|\s/g, ''); if (!s || s === 'seminfo') return null;
  if (/acima|^1mi|^1milh/.test(s)) return 5;
  if (/^at[eé]/.test(s)) return 0;
  const n = Number((s.match(/\d+/) || [])[0]);
  return n === 7 ? 1 : n === 40 ? 2 : n === 100 ? 3 : n === 300 ? 4 : n === 7000 ? 0 : null;
}
/** Nome do produto como o time escreve → nome padrão. */
export function produto(txt) {
  const s = norm(txt).replace(/[^a-z ]/g, '').replace(/\s/g, ''); if (!s) return '';
  if (s.includes('prime')) return 'PlacePrime';
  if (s.includes('placeperf')) return 'PlacePerformance';
  if (s.includes('assessoria') && s.includes('perf')) return 'Assessoria Performance';
  if (s.includes('consultoria') && s.includes('shopee')) return 'Consultoria Shopee';
  if (s.includes('consultoria')) return 'Consultoria';
  if (s.includes('assessoria')) return 'Assessoria';
  return String(txt).trim();
}
export const ETAPAS = ['Reunião Confirmada: Pronto para Repasse', 'Apresentação comercial', 'Negociação', 'Aceite verbal', 'Pagamento', 'Ganho'];
export const AVANCOU = new Set(['Negociação', 'Aceite verbal', 'Pagamento', 'Ganho']);
/** "Negociação (Closer)" → { etapa: 'Negociação', lado: 'Closer' } */
export function etapa(txt) { const m = String(txt || '').trim().match(/^(.*?)\s*\((SDR|Closer)\)\s*$/i); return m ? { etapa: m[1].trim(), lado: m[2] } : { etapa: String(txt || '').trim(), lado: '' }; }
const ordemEtapa = e => { const i = ETAPAS.findIndex(x => norm(x) === norm(e)); return i < 0 ? (e ? 50 : 99) : i; };

/** Quem agendou → origem: 'ia' (SDR David IA), 'manual' (David no CRM), 'closer' (o próprio closer/outro), 'humana' (SDR do time). */
export function origem({ classificacao = '', agendadoPor = '', closer = '' }) {
  const c = norm(classificacao), a = norm(agendadoPor);
  if (/ia\)|(radar|oraculo) ia|\(ia\)/.test(c) || /(radar|oraculo) ia|\(ia\)/.test(a)) return 'ia'; // "Radar IA" no histórico antigo, "Oráculo IA" daqui pra frente
  if (/manual/.test(c)) return 'manual';
  if (/closer|outro/.test(c)) return 'closer';
  if (/sdr humana/.test(c)) return 'humana';
  if (!a) return '?';
  if (a === 'david do valle') return 'manual';
  if (closer && a === norm(closer)) return 'closer';
  return 'humana';
}
export const ORIGEM_ROTULO = { ia: 'SDR David (IA)', humana: 'SDR humana', manual: 'David (manual no CRM)', closer: 'Closer/outro', '?': 'Sem registro' };

function statusDe(status, resultado) {
  const r = norm(resultado), s = norm(status);
  if (/^\[?no ?show|nao compareceu/.test(r)) return 'no_show';
  if (/^cancelad/.test(r) || s === 'cancelada') return 'cancelada';
  if (s === 'realizada') return 'realizada';
  return 'pendente';
}
export const STATUS_ROTULO = { pendente: 'Pendente', realizada: 'Realizada', no_show: 'Não compareceu', cancelada: 'Cancelada' };
const qualificou = r => /^(parcialmente )?qualificado/i.test(String(r || '').trim());
function confirmacao(txt) { const s = norm(txt); return { confirmada: s.includes('✅') || /\bconfirmada/.test(s) && !s.includes('nao confirmada'), naoConfirmada: s.includes('nao confirmada'), remarcacao: s.includes('remarca'), reagendada: s.includes('reagendada') }; }

// ---------- reuniões ----------
/** Linhas cruas do PONTO ZERO (matriz) → reuniões. Colunas por posição: a aba tem colunas sem título. */
export function reunioesPontoZero(m) {
  const out = [];
  for (const l of m) {
    if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test((l[0] || '').trim())) continue;
    const quando = dataBR(l[0], l[1]); if (!quando) continue;
    const et = etapa(l[10]), closer = (l[4] || '').trim(), agendadoPor = (l[5] || '').trim();
    out.push({
      fonte: 'pz', quando, dia: diaSP(quando), hora: (l[1] || '').trim(), lead: (l[2] || '').trim(), telefone: fone(l[3]), closer, agendadoPor,
      origem: origem({ classificacao: l[6], agendadoPor, closer }), reagendamento: /^s/i.test(l[7] || ''), marcadaEm: dataBR(l[8]),
      status: statusDe(l[9], ''), resultado: '', etapa: et.etapa, lado: et.lado, prob: l[11] === '' || l[11] == null ? null : Number(l[11]),
      produto: produto(l[12]), faixa: faixa(l[13]), negocio: (l[14] || '').trim(), confirmacao: confirmacao(l[15]), confirmacaoTxt: (l[15] || '').trim(),
    });
  }
  return out;
}
/** Objetos da aba REUNIÕES AGENDADAS → reuniões. */
export function reunioesHistorico(rows) {
  return rows.map(r => {
    const quando = dataBR(r['Reunião (data)'], r['Hora']); if (!quando) return null;
    const closer = r['Closer'] || '', agendadoPor = r['Agendado por'] || '';
    return {
      fonte: 'hist', quando, dia: diaSP(quando), hora: r['Hora'] || '', lead: r['Lead'] || '', telefone: fone(r['Telefone']), closer, agendadoPor, sdr: r['SDR'] || '',
      origem: origem({ agendadoPor, closer }), reagendamento: false, marcadaEm: dataBR(r['Marcada em']), status: statusDe(r['Status'], r['Resultado']), resultado: r['Resultado'] || '',
      etapa: '', lado: '', prob: null, produto: produto((String(r['Resultado'] || '').match(/Assessoria|Consultoria/i) || [''])[0]), faixa: null, negocio: r['Negócio'] || '', confirmacao: {}, confirmacaoTxt: '',
    };
  }).filter(Boolean).filter(r => !/teste/i.test(r.lead + ' ' + r.negocio));
}
const chave = r => `${r.dia}|${r.hora.slice(0, 5)}|${r.telefone.slice(-8)}|${norm(r.closer)}`;
/** Junta as duas fontes: PONTO ZERO manda (tem etapa, prob., confirmação); o histórico completa o resultado e traz o que é mais antigo. */
export function unir(pz, hist) {
  const porChave = new Map(hist.map(h => [chave(h), h])), usados = new Set(), out = [];
  for (const r of pz) {
    const h = porChave.get(chave(r));
    if (h) { usados.add(h); out.push({ ...r, resultado: h.resultado, sdr: h.sdr, status: h.status === 'no_show' ? 'no_show' : r.status, produto: r.produto || h.produto }); }
    else out.push(r);
  }
  for (const h of hist) if (!usados.has(h)) out.push(h);
  return out.sort((a, b) => a.quando - b.quando);
}

// ---------- agenda ----------
/** Nomes das colunas do MULTICALENDÁRIO (linha do dia de hoje: "SEGUNDA-FEIRA, 16/11 · HOJE ¦ Luis ¦ Amanda…"). */
export function pessoasAgenda(m) {
  const l = m.find(x => /^(segunda|terca|terça|quarta|quinta|sexta|sabado|sábado|domingo)/i.test(norm(x[0] || '')));
  return l ? l.slice(1).map(x => x.trim()).filter(Boolean) : [];
}
/** Dias úteis a partir de hoje (inclui hoje). */
export function diasAgenda(agora = new Date(), n = CFG.dias, sabado = CFG.sabado) {
  const out = []; let t = new Date(diaSP(agora) + 'T12:00:00-03:00');
  while (out.length < n) { const dow = t.getUTCDay(); if (dow !== 0 && (dow !== 6 || sabado)) out.push(diaSP(t)); t = new Date(t.getTime() + DIA); }
  return out;
}
/** Grade dias × horários × pessoas. Ocupa o horário quem tem reunião (não cancelada) começando dentro dele.
 *  Devolve { dias, horarios: ['09:00'…], pessoas, celulas: { 'dia|hora|pessoa': { reunioes, estado: livre|ocupado|conflito|passado } }, livres, ocupacao } */
export function grade(reunioes, pessoas, agora = new Date(), cfg = CFG, google = {}) {
  const dias = diasAgenda(agora, cfg.dias, cfg.sabado), horarios = [];
  for (let m = cfg.horaIni * 60; m <= cfg.horaFim * 60; m += cfg.slotMin) if (!(cfg.semHora || []).includes(m / 60)) horarios.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  const nomeDe = new Map(pessoas.map(p => [norm(p), p]));
  const celulas = {}, ativas = reunioes.filter(r => r.status !== 'cancelada' && dias.includes(r.dia));
  for (const r of ativas) {
    const p = nomeDe.get(norm(r.closer)); if (!p) continue;
    const ini = minutosSP(r.quando), fim = ini + (cfg.duracaoMin || cfg.slotMin), mins = horarios.map(x => +x.slice(0, 2) * 60 + +x.slice(3));
    let idx = mins.findIndex(m => m <= ini && ini < m + cfg.slotMin); if (idx < 0) idx = ini < mins[0] ? 0 : mins.findIndex(m => m > ini) >= 0 ? mins.findIndex(m => m > ini) : mins.length - 1;
    const h = horarios[idx];
    mins.forEach((m, j) => { if (j !== idx && m < fim && m + cfg.slotMin > ini) ((celulas[`${r.dia}|${horarios[j]}|${p}`] ||= { reunioes: [] }).continua ||= []).push(r); }); // a reunião de 1 h também ocupa o horário seguinte se não começou na hora cheia
    const c = (celulas[`${r.dia}|${h}|${p}`] ||= { reunioes: [] }), k = r.telefone.slice(-8) || norm(r.lead);
    const i = c.reunioes.findIndex(x => (x.telefone.slice(-8) || norm(x.lead)) === k); // mesmo lead registrado duas vezes no horário: fica uma, a do PONTO ZERO e a mais recente
    if (i < 0) c.reunioes.push(r); else { const a = c.reunioes[i]; if ((r.fonte === 'pz' && a.fonte !== 'pz') || (r.fonte === a.fonte && (r.marcadaEm || 0) > (a.marcadaEm || 0))) c.reunioes[i] = { ...r, duplicada: true }; else a.duplicada = true; }
  }
  const livres = [], ocupacao = {};
  for (const d of dias) for (const h of horarios) {
    const inicio = new Date(`${d}T${h}:00-03:00`), passado = inicio.getTime() + cfg.slotMin * 6e4 <= agora.getTime();
    for (const p of pessoas) {
      const c = (celulas[`${d}|${h}|${p}`] ||= { reunioes: [] });
      const outras = (c.continua || []).filter(x => !c.reunioes.some(y => y.telefone.slice(-8) === x.telefone.slice(-8)));
      const gIni = inicio.getTime(), gFim = gIni + (cfg.duracaoMin || cfg.slotMin) * 6e4;
      c.google = !c.reunioes.length && !outras.length && (google[p] || []).some(([a, b]) => gIni < b && gFim > a && !reunioes.some(r => C_norm(r.closer) === C_norm(p) && r.status !== 'cancelada' && Math.abs(r.quando.getTime() - a) <= 5 * 6e4)); // compromisso do Google Agenda (o evento da própria reunião não conta)
      c.estado = c.reunioes.length + (c.reunioes.length ? outras.length : 0) > 1 ? 'conflito' : c.reunioes.length || outras.length ? 'ocupado' : passado ? 'passado' : c.google ? 'google' : 'livre';
      const o = ((ocupacao[p] ||= {})[d] ||= { ocupados: 0, livres: 0 });
      if (c.reunioes.length) o.ocupados += 1; else if (c.google && !passado) o.google = (o.google || 0) + 1; else if (!passado && !outras.length) o.livres += 1;
    }
    if (!passado && inicio.getTime() > agora.getTime()) {
      const quem = cfg.closersAgenda.filter(n => nomeDe.has(norm(n))).map(n => nomeDe.get(norm(n))).filter(p => celulas[`${d}|${h}|${p}`].estado === 'livre');
      if (quem.length) livres.push({ dia: d, hora: h, quando: inicio, closers: quem });
    }
  }
  return { dias, horarios, pessoas, celulas, livres, ocupacao };
}

// ---------- contas ----------
const novo = nome => ({ nome, marcadas: 0, realizadas: 0, noShow: 0, canceladas: 0, pendentes: 0, futuras: 0, qualificadas: 0, ia: 0, avancou: 0 });
function somar(o, r, agora) {
  o.marcadas++; if (r.status === 'realizada') o.realizadas++; else if (r.status === 'no_show') o.noShow++; else if (r.status === 'cancelada') o.canceladas++; else { o.pendentes++; if (r.quando > agora) o.futuras++; }
  if (qualificou(r.resultado)) o.qualificadas++; if (r.origem === 'ia') o.ia++; if (AVANCOU.has(r.etapa)) o.avancou++;
}
/** Estatística por chave (closer, agendadoPor, origem…). comparecimento = realizadas ÷ (realizadas + não compareceu). */
export function porChave(reunioes, fn, agora = new Date()) {
  const m = {};
  for (const r of reunioes) { const k = fn(r) || '(sem nome)'; somar(m[k] ||= novo(k), r, agora); }
  return Object.values(m).map(o => ({ ...o, comparecimento: o.realizadas + o.noShow ? o.realizadas / (o.realizadas + o.noShow) : null })).sort((a, b) => b.marcadas - a.marcadas);
}
export const totais = (reunioes, agora = new Date()) => { const o = novo('total'); for (const r of reunioes) somar(o, r, agora); return { ...o, comparecimento: o.realizadas + o.noShow ? o.realizadas / (o.realizadas + o.noShow) : null }; };

/** Etapa atual por lead (última reunião com etapa no PONTO ZERO, um lead por telefone). */
export function funil(reunioes) {
  const ult = new Map();
  for (const r of reunioes) { if (r.fonte !== 'pz' || !r.etapa) continue; const k = r.telefone.slice(-8) || norm(r.lead); const a = ult.get(k); if (!a || r.quando >= a.quando) ult.set(k, r); }
  const leads = [...ult.values()];
  const etapas = [...new Set([...ETAPAS, ...leads.map(l => l.etapa)])].map(e => ({ etapa: e, leads: leads.filter(l => l.etapa === e).sort((a, b) => (b.prob ?? -1) - (a.prob ?? -1)) })).filter(e => e.leads.length || ETAPAS.includes(e.etapa));
  return { leads, etapas: etapas.sort((a, b) => ordemEtapa(a.etapa) - ordemEtapa(b.etapa)) };
}

/** Filtro por período: 'hoje' | '7' | '30' | '90' | 'tudo' (pela data da reunião, até hoje + futuras). */
export function noPeriodo(reunioes, periodo, agora = new Date()) {
  if (!periodo || periodo === 'tudo') return reunioes;
  if (periodo === 'hoje') return reunioes.filter(r => r.dia === diaSP(agora));
  if (periodo === 'semana') { const d = diasAgenda(agora, 5); return reunioes.filter(r => d.includes(r.dia)); }
  const ini = agora.getTime() - Number(periodo) * DIA;
  return reunioes.filter(r => r.quando.getTime() >= ini);
}

// ---------- carregador ----------
/** Lê as abas e monta tudo. Cada parte que falhar vira { erro } sem derrubar as outras. */
export async function carregar(agora = new Date()) {
  const seguro = async (fn) => { try { return await fn(); } catch (e) { return { erro: String(e.message || e) }; } };
  const [pz, hist, mc] = await Promise.all([seguro(() => P.aba(P.ABAS.pontoZero)), seguro(() => P.tabela(P.ABAS.reunioes)), seguro(() => P.aba(P.ABAS.multicalendario))]);
  const erros = [pz, hist, mc].filter(x => x?.erro).map(x => x.erro);
  const rPz = pz.erro ? [] : reunioesPontoZero(pz), rHist = hist.erro ? [] : reunioesHistorico(hist);
  const reunioes = unir(rPz, rHist);
  const doMc = mc.erro ? [] : pessoasAgenda(mc);
  const pessoas = doMc.length ? doMc : [...new Set([...CFG.closersAgenda, ...reunioes.filter(r => r.quando > agora).map(r => r.closer)])];
  const G = lerGoogle();
  return { agora, reunioes, pessoas, grade: grade(reunioes, pessoas, agora, CFG, G.ocupado), funil: funil(reunioes), erros, desde13: rPz.length, google: G };
}
/** Compromissos do Google Agenda que o Oráculo leu (oraculo/agenda-google.json: só início e fim, sem título). */
export function lerGoogle() {
  try { const j = JSON.parse(fs.readFileSync(path.join(ORACULO_DIR, 'agenda-google.json'), 'utf8')); const oc = {};
    for (const [n, l] of Object.entries(j.ocupado || {})) oc[n] = l.map(([a, b]) => [Date.parse(a), Date.parse(b)]);
    const porNome = {}; for (const [n, l] of Object.entries(oc)) porNome[n] = l; // nomes como no CRM; a grade casa por nome normalizado abaixo
    return { t: j.t, status: j.status || {}, ocupado: new Proxy(porNome, { get: (o, k) => o[k] ?? Object.entries(o).find(([n]) => norm(n) === norm(k))?.[1] }) };
  } catch { return { t: null, status: {}, ocupado: {} }; }
}
