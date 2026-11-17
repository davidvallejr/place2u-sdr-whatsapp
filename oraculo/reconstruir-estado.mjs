// Reconstrói o estado.json do Oráculo a partir do CRM, para ligar o Oráculo numa máquina nova sem a memória antiga.
// Uso:  node reconstruir-estado.mjs              → só mostra o que faria (não grava nada, não envia nada)
//       node reconstruir-estado.mjs --aplicar    → grava estado.json (recusa se já existir um com conversas, a não ser com --forcar)
//       --corte 2026-11-16T22:00:00-03:00        → conversas esperando resposta desde ANTES disso contam como já tratadas
//                                                 (padrão: hora da última mensagem que o login do Oráculo enviou no CRM)
// Só lê o CRM. O que reconstrói:
//  respondidas  conversas abertas esperando resposta desde antes do corte: o Oráculo antigo já tinha decidido (respondeu, aguardou ou passou para humano)
//  optout       quem pediu para parar (mesma regra PARAR do oraculo.mjs) nas mensagens recebidas dos últimos 90 dias
//  reunioes/agendados  reuniões futuras pendentes no CRM marcadas pelo Oráculo (nota "Agendado por…"), ligadas à conversa do lead
//  disparos     telefones das filas (fila.csv, fila-40k.csv) que já têm conversa no CRM: não recebem abordagem fria de novo
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const APLICAR = process.argv.includes('--aplicar'), FORCAR = process.argv.includes('--forcar');
const env = {}; for (const l of fs.readFileSync(path.join(HERE, '.env'), 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !l.trim().startsWith('#')) env[m[1]] = m[2]; }
const URL_CRM = (env.CRM_URL || 'https://crm.place2u.com.br').replace(/\/+$/, '');
const fonte = fs.readFileSync(path.join(HERE, 'oraculo.mjs'), 'utf8');
const PARAR = new Function('return ' + fonte.match(/^const PARAR = (\/.*\/[a-z]*);/m)[1])(); // a mesma regra do Oráculo, lida do arquivo
const digitos = s => String(s || '').replace(/\D/g, '');
const normTel = s => { const d = digitos(s); return d.length === 10 || d.length === 11 ? '55' + d : d; };
const variantesTel = t => { const v = new Set([t]); const m = t.match(/^55(\d\d)9(\d{8})$/); if (m) v.add(`55${m[1]}${m[2]}`); const n = t.match(/^55(\d\d)(\d{8})$/); if (n) v.add(`55${n[1]}9${n[2]}`); return [...v]; };

// ---------- CRM (só leitura) ----------
let anon, tok, userId;
async function login() {
  const html = await (await fetch(URL_CRM + '/')).text();
  const js = await (await fetch(URL_CRM + html.match(/\/assets\/index-[^"]+\.js/)[0])).text();
  anon = js.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)[0];
  const r = await fetch(`${URL_CRM}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: env.CRM_EMAIL, password: env.CRM_PASSWORD }) });
  if (!r.ok) throw new Error('login no CRM falhou: ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json(); tok = j.access_token; userId = j.user?.id;
}
async function GET(p, todas = false) {
  const out = [];
  for (let de = 0; ; de += 1000) {
    const r = await fetch(`${URL_CRM}/rest/v1/${p}`, { headers: { apikey: anon, Authorization: 'Bearer ' + tok, ...(todas ? { 'Range-Unit': 'items', Range: `${de}-${de + 999}` } : {}) } });
    if (!r.ok) throw new Error(`GET ${p.split('?')[0]} → ${r.status} ${(await r.text()).slice(0, 200)}`);
    const j = await r.json(); out.push(...j);
    if (!todas || j.length < 1000) return out;
  }
}
async function emLotes(itens, n, fn) { const out = []; for (let i = 0; i < itens.length; i += n) out.push(...await fn(itens.slice(i, i + n))); return out; }
const lerCsv = arq => { try { const [cab, ...ls] = fs.readFileSync(path.join(HERE, arq), 'utf8').trim().split('\n'); const cols = cab.split(',').map(c => c.replace(/"/g, '')); const it = cols.indexOf('Telefone'), inome = cols.indexOf('Nome'); return ls.map(l => { const c = l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map(x => x.replace(/,$/, '').replace(/^"|"$/g, '')); return { tel: normTel(c[it]), nome: c[inome] }; }).filter(x => x.tel); } catch { return []; } };

// ---------- montagem ----------
const ARQ = path.join(HERE, 'estado.json');
if (fs.existsSync(ARQ)) { const e = JSON.parse(fs.readFileSync(ARQ, 'utf8')); if (Object.keys(e.respondidas || {}).length && !FORCAR) { console.error('estado.json já existe com conversas. Nada feito (use --forcar para sobrescrever; guarde uma cópia antes).'); process.exit(1); } }
await login();
const ultOraculo = (await GET(`whatsapp_mensagens?select=enviada_em&direcao=eq.saida&enviado_por=eq.${userId}&order=enviada_em.desc&limit=1`))[0]?.enviada_em;
const corte = arg('--corte') ? new Date(arg('--corte')) : ultOraculo ? new Date(ultOraculo) : new Date();
console.log(`login ok (usuário ${userId.slice(0, 8)}…). Última mensagem do Oráculo no CRM: ${ultOraculo || 'nenhuma'}. Corte: ${corte.toISOString()}`);

const estado = { respondidas: {}, optout: {}, reunioes: {}, agendados: {}, disparos: {}, boasvindas_desde: new Date().toISOString(), reconstruido: { em: new Date().toISOString(), corte: corte.toISOString(), de: 'reconstruir-estado.mjs' } };

// 1. conversas esperando resposta
const esperando = await GET('whatsapp_conversas?select=id,telefone,nome_contato,aguardando_resposta_desde&status=eq.aberta&aguardando_resposta_desde=not.is.null&order=aguardando_resposta_desde.asc', true);
const antigas = esperando.filter(c => new Date(c.aguardando_resposta_desde) < corte), novas = esperando.filter(c => new Date(c.aguardando_resposta_desde) >= corte);
for (const c of antigas) { const [m] = await GET(`whatsapp_mensagens?select=id&conversa_id=eq.${c.id}&direcao=eq.entrada&order=enviada_em.desc&limit=1`); if (m) estado.respondidas[c.id] = m.id; }
console.log(`\n1. Conversas esperando resposta: ${esperando.length}. Antes do corte (ficam como já tratadas): ${antigas.length}. Depois do corte (o Oráculo vai responder): ${novas.length}`);
for (const c of novas.slice(0, 30)) console.log(`   → ${c.nome_contato || c.telefone} · esperando desde ${new Date(c.aguardando_resposta_desde).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`);

// 2. opt-out
const desde90 = new Date(Date.now() - 90 * 864e5).toISOString();
const recebidas = await GET(`whatsapp_mensagens?select=conversa_id,conteudo,enviada_em&direcao=eq.entrada&tipo=eq.texto&enviada_em=gte.${desde90}`, true);
const pediram = recebidas.filter(m => (m.conteudo || '').length < 120 && PARAR.test(m.conteudo || ''));
const convsOpt = await emLotes([...new Set(pediram.map(m => m.conversa_id))], 80, ids => GET(`whatsapp_conversas?select=id,telefone&id=in.(${ids.join(',')})`));
const telDe = Object.fromEntries(convsOpt.map(c => [c.id, c.telefone]));
for (const m of pediram) { const t = normTel(telDe[m.conversa_id]); if (t && !estado.optout[t]) estado.optout[t] = { t: m.enviada_em, texto: String(m.conteudo).slice(0, 120), reconstruido: true }; }
console.log(`\n2. Pediram para parar (últimos 90 dias, ${recebidas.length} mensagens lidas): ${Object.keys(estado.optout).length}`);
for (const [t, o] of Object.entries(estado.optout).slice(0, 15)) console.log(`   ✋ ${t.slice(0, 6)}…${t.slice(-2)}: "${o.texto.slice(0, 60)}"`);

// 3. reuniões futuras marcadas pelo Oráculo
const acts = await GET(`activities?select=id,date_time,responsible,contact_id,created_at,google_event_id,title,contacts(name,phone)&type=eq.meeting&status=eq.pending&notes=ilike.Agendado por*&date_time=gte.${new Date().toISOString()}`, true);
let usuarios = []; try { const r = await fetch(`${URL_CRM}/functions/v1/list-users`, { method: 'POST', headers: { apikey: anon, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: '{}' }); const j = await r.json(); usuarios = Array.isArray(j) ? j : (j.users || j.data || []); } catch { }
const emailDe = n => usuarios.find(u => (u.name || '').toLowerCase() === String(n || '').toLowerCase())?.email || null;
let semConversa = 0;
for (const a of acts) {
  const tel = normTel(a.contacts?.phone); if (!tel) { semConversa++; continue; }
  const [conv] = await GET(`whatsapp_conversas?select=id,telefone&telefone=in.(${variantesTel(tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
  if (!conv) { semConversa++; continue; }
  const sp = new Date(new Date(a.date_time).getTime() - 3 * 3600e3).toISOString();
  estado.reunioes[conv.id] = { quando: a.date_time, closer: a.responsible, closerEmail: emailDe(a.responsible), atividade: a.id, google: a.google_event_id || null, nome: a.contacts?.name || a.title, telefone: conv.telefone, marcada_em: a.created_at, enviados: {}, reconstruida: true };
  estado.agendados[conv.id] = sp.slice(0, 10) + ' ' + sp.slice(11, 16);
}
console.log(`\n3. Reuniões futuras marcadas pelo Oráculo: ${acts.length} (ligadas à conversa: ${Object.keys(estado.reunioes).length}; sem conversa no CRM: ${semConversa})`);
for (const r of Object.values(estado.reunioes)) console.log(`   📅 ${r.nome} · ${new Date(r.quando).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} · ${r.closer}${r.closerEmail ? '' : ' (sem e-mail do closer)'}`);

// 4. filas de abordagem fria: quem já tem conversa não recebe de novo
const fila = [...lerCsv('fila.csv'), ...lerCsv('fila-40k.csv')];
const tels = [...new Set(fila.flatMap(x => variantesTel(x.tel)))];
const comConversa = await emLotes(tels, 80, ts => GET(`whatsapp_conversas?select=id,telefone&telefone=in.(${ts.join(',')})`));
const conv = new Map(comConversa.map(c => [c.telefone, c.id]));
for (const x of fila) { const id = variantesTel(x.tel).map(v => conv.get(v)).find(Boolean); if (id) estado.disparos[x.tel] = { t: new Date().toISOString(), conversa_id: id, nome: x.nome, pulado: 'reconstruído: já tinha conversa no CRM' }; }
console.log(`\n4. Filas de abordagem fria: ${fila.length} telefones; já têm conversa no CRM (não recebem de novo): ${Object.keys(estado.disparos).length}; ainda não abordados: ${fila.length - Object.keys(estado.disparos).length}`);

if (!APLICAR) { console.log('\nSimulação: nada foi gravado. Para gravar: node reconstruir-estado.mjs --aplicar'); process.exit(0); }
if (fs.existsSync(ARQ)) fs.copyFileSync(ARQ, ARQ + '.antes-da-reconstrucao.bak');
fs.writeFileSync(ARQ + '.tmp', JSON.stringify(estado, null, 1)); fs.renameSync(ARQ + '.tmp', ARQ);
console.log(`\nGravado ${ARQ}.`);
