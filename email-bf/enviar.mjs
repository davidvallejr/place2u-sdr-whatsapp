#!/usr/bin/env node
// E-mail de Black Friday para todos os negócios perdidos do CRM (todos os funis), via ActiveCampaign.
//   node enviar.mjs --montar     # (re)monta perdidos.json a partir do CRM (exclui quem tem negócio aberto/ganho agora)
//   node enviar.mjs --previa     # grava previa-<recorte>.html e imprime assuntos; não envia
//   node enviar.mjs              # sincroniza contatos no AC (lista + tag por recorte) e agenda as campanhas em lotes; idempotente
// O e-mail NUNCA traz valor em reais: só o nome/formato da condição e o botão "me chama no WhatsApp" (o lead é quem inicia a conversa).
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const lerEnv = f => fs.existsSync(f) ? Object.fromEntries(fs.readFileSync(f, 'utf8').split('\n').filter(l => l.includes('=') && !l.trim().startsWith('#')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])) : {};
const ENV = { ...lerEnv(path.join(HERE, '../oraculo/.env')), ...lerEnv(path.join(HERE, '.env')) };
const CFG = { acUrl: (ENV.AC_URL || '').replace(/\/$/, ''), acKey: ENV.AC_API_KEY || '', from: ENV.AC_FROM_EMAIL || 'david@place2u.com.br', fromName: ENV.AC_FROM_NAME || 'David do Valle | Place2u', zap: ENV.WHATSAPP || '5513997559198', lote: +(ENV.LOTE || 150), intervalo: +(ENV.INTERVALO_MIN || 40), hIni: +(ENV.HORA_INI || 9), hFim: +(ENV.HORA_FIM || 18) };
const REC = JSON.parse(fs.readFileSync(path.join(HERE, 'recortes.json'), 'utf8'));
const P_LEADS = path.join(HERE, 'perdidos.json'), P_EST = path.join(HERE, 'estado.json'), P_LOG = path.join(HERE, 'log', 'envios.jsonl');
const estado = fs.existsSync(P_EST) ? JSON.parse(fs.readFileSync(P_EST, 'utf8')) : { listas: {}, campanhas: {}, sincronizados: {} };
const salvar = () => fs.writeFileSync(P_EST, JSON.stringify(estado, null, 1));
const log = o => { const l = JSON.stringify({ t: new Date().toISOString(), ...o }); console.log(l); fs.appendFileSync(P_LOG, l + '\n'); };
const flag = f => process.argv.includes(f);
const primeiroNome = n => (n || '').trim().split(/\s+/)[0].replace(/^./, c => c.toUpperCase()) || 'tudo bem';

// ---------- recorte ----------
function recorteDe(motivo, valor) {
  const m = (motivo || '').toLowerCase();
  if (m.includes('concorr')) return 'R5 Migração';
  if (m.includes('valor') || m.includes('objeção') || m.includes('estruturar')) return 'R6 Prova';
  if (m.includes('orçamento')) return (valor || 0) < 4000 ? 'R1 Entrada' : (valor || 0) < 8000 ? 'R2 Ajuste de ticket' : 'R3 Parcelamento';
  return 'R6 Prova'; // timing, sumiu, desistiu, sem maturidade, vazio: prova sem risco é o que reabre a conversa
}

// ---------- CRM ----------
let crmApi = null; // um login por execução
async function crm() { // devolve o GET do CRM; .post e .uid servem para a nota na linha do tempo
  if (crmApi) return crmApi;
  const base = ENV.CRM_URL || 'https://crm.place2u.com.br';
  const html = await (await fetch(base)).text(); const js = html.match(/assets\/index-[^"']+\.js/)[0]; const src = await (await fetch(base + '/' + js)).text();
  const key = src.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)[0];
  const r = await fetch(base + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify({ email: ENV.CRM_EMAIL, password: ENV.CRM_PASSWORD }) });
  const j = await r.json(), tk = j.access_token; if (!tk) throw new Error('login CRM falhou');
  crmApi = async q => { const x = await fetch(base + '/rest/v1/' + q, { headers: { apikey: key, authorization: 'Bearer ' + tk } }); const d = await x.json(); if (!x.ok) throw new Error(q.slice(0, 60) + ' → ' + JSON.stringify(d).slice(0, 200)); return d; };
  crmApi.uid = j.user?.id;
  crmApi.post = async (tabela, body) => { const x = await fetch(base + '/rest/v1/' + tabela, { method: 'POST', headers: { apikey: key, authorization: 'Bearer ' + tk, 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(body) }); if (!x.ok) throw new Error(`${tabela} → ${x.status} ${(await x.text()).slice(0, 200)}`); };
  return crmApi;
}
// o e-mail agendado fica na linha do tempo do CRM: '[E-mail] <campanha> agendada para <data>' no contato e no negócio perdido, uma vez por lead e campanha (controle em estado.notas_crm). Falha aqui nunca segura a campanha
async function anotarCRM(nome, camp, lote) {
  estado.notas_crm ||= {};
  const k = l => `${l.email}|${nome}`, novos = lote.filter(l => l.contato_id && !estado.sincronizados[l.email]?.pulado && !estado.notas_crm[k(l)]); if (!novos.length) return;
  const quando = String(camp.sdate || '').replace(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d:\d\d).*$/, '$3/$2/$1 às $4');
  try {
    const api = await crm(), feito = new Date().toISOString();
    const nota = l => ({ user_id: api.uid, contact_id: l.contato_id, deal_id: l.deal_id || null, type: 'note', content: esc(`[E-mail] ${nome} agendada para ${quando}`) });
    try { await api.post('interactions', novos.map(nota)); for (const l of novos) estado.notas_crm[k(l)] = feito; }
    catch (e) { if (!/→ 4(00|09|22)/.test(String(e))) throw e; // rede, 5xx ou permissão: tenta de novo no próximo ciclo. Lote recusado por um registro (ex.: negócio apagado): grava um por um
      for (const l of novos) { try { await api.post('interactions', nota(l)); estado.notas_crm[k(l)] = feito; } catch (e2) { if (/→ 4(00|09|22)/.test(String(e2))) estado.notas_crm[k(l)] = 'erro: ' + String(e2).slice(0, 100); } } }
    salvar(); log({ ev: 'crm_notas_email', campanha: nome, notas: novos.filter(l => estado.notas_crm[k(l)] === feito).length, de: novos.length });
  } catch (e) { salvar(); log({ ev: 'erro_crm_notas_email', campanha: nome, erro: String(e).slice(0, 200) }); }
}
async function montar() {
  const GET = await crm();
  const funis = Object.fromEntries((await GET('funnels?select=id,name')).map(f => [f.id, f.name]));
  const st = Object.fromEntries((await GET('funnel_stages?select=id,funnel_id')).map(s => [s.id, funis[s.funnel_id]]));
  const lr = Object.fromEntries((await GET('loss_reasons?select=id,name')).map(x => [x.id, x.name.replace('❌ PERDA: ', '')]));
  const pag = async (q) => { let all = [], off = 0; while (true) { const p = await GET(`${q}&offset=${off}&limit=500`); all.push(...p); if (p.length < 500) break; off += 500; } return all; };
  const perdidos = await pag('deals?status=eq.lost&select=id,value,stage_id,loss_reason_id,loss_notes,updated_at,contact:contacts!inner(id,name,email,phone),organization:organizations(name)&contact.email=not.is.null&order=updated_at.desc');
  const at = await pag('deals?status=in.(open,won)&select=contact_id,contact:contacts(email)'); // quem tem negócio aberto ou ganho agora não recebe (por contato E por e-mail: o CRM tem contatos duplicados)
  const ativos = new Set(at.map(d => d.contact_id)), ativosEmail = new Set(at.map(d => (d.contact?.email || '').toLowerCase().trim()).filter(Boolean));
  const seen = new Set(), out = [];
  for (const d of perdidos) {
    const e = (d.contact.email || '').toLowerCase().trim(); const motivo = lr[d.loss_reason_id] || '';
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e) || seen.has(e) || ativos.has(d.contact.id) || ativosEmail.has(e) || REC.excluir_motivos.includes(motivo)) continue;
    seen.add(e); const recorte = recorteDe(motivo, d.value);
    out.push({ deal_id: d.id, contato_id: d.contact.id, nome: d.contact.name, email: e, telefone: (d.contact.phone || '').replace(/\D/g, ''), empresa: d.organization?.name || '', funil: st[d.stage_id] || '', motivo, obs: d.loss_notes || '', valor: d.value, perdido_em: d.updated_at.slice(0, 10), recorte, oferta: REC[recorte].oferta, parcelas: REC[recorte].parcelas, validade: REC[recorte].validade });
  }
  // snapshot: só cresce (quem já está nele fica, mesmo que tenha reaberto negócio: o Oráculo precisa do contexto BF na conversa); escrita atômica
  let antigos = []; try { antigos = fs.existsSync(P_LEADS) ? JSON.parse(fs.readFileSync(P_LEADS, 'utf8')) : []; } catch { antigos = []; }
  const temRecorte = antigos.length && antigos[0].recorte; const conhecidos = new Set(temRecorte ? antigos.map(l => l.email) : []);
  const novos = out.filter(l => !conhecidos.has(l.email)); const final = temRecorte ? antigos.concat(novos) : out;
  for (const l of final) { if (flag('--montar')) l.recorte = recorteDe(l.motivo, l.valor); Object.assign(l, { oferta: REC[l.recorte].oferta, parcelas: REC[l.recorte].parcelas, validade: REC[l.recorte].validade }); } // texto da oferta sempre do recortes.json
  if (!temRecorte || novos.length || flag('--montar')) { fs.writeFileSync(P_LEADS + '.tmp', JSON.stringify(final, null, 0)); fs.renameSync(P_LEADS + '.tmp', P_LEADS); }
  const porRec = {}; final.forEach(l => porRec[l.recorte] = (porRec[l.recorte] || 0) + 1);
  log({ ev: 'base_montada', total: final.length, novos: temRecorte ? novos.length : final.length, por_recorte: porRec, excluidos_ativos: ativos.size, sem_nome: final.filter(l => !(l.nome || '').trim()).length });
  return { leads: final, ativosEmail };
}

// ---------- e-mail ----------
const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LINK_ZAP = `https://wa.me/${CFG.zap}?text=${encodeURIComponent('Oi David, vi teu e-mail da Black Friday. Quero saber da condição.')}`;
function linkZap() { return LINK_ZAP; }
function assunto(l) { return REC[l.recorte].assunto.replace('{nome}', primeiroNome(l.nome)).replace('{empresa}', l.empresa || 'tua operação'); }
function html(l) {
  const nome = primeiroNome(l.nome), emp = esc(l.empresa || 'tua operação');
  const contexto = l.recorte === 'R5 Migração' ? `A gente conversou há um tempo sobre ${emp} no marketplace e tu seguiu por outro caminho. Sem drama, cara: às vezes a gente precisa testar pra comparar.`
    : l.recorte === 'R6 Prova' ? `A gente conversou há um tempo sobre ${emp} no marketplace e não fechou naquele momento. Normal: timing é tudo, e eu sei que confiar num serviço sem ver é difícil.`
    : `A gente conversou há um tempo sobre ${emp} no marketplace e o que travou foi o investimento, não a vontade. Eu entendo: caixa é caixa.`;
  const corpo = `
<div style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f4;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;">
<tr><td style="background:#111111;padding:22px 28px;color:#ffffff;font-size:14px;letter-spacing:2px;">PLACE2U <span style="color:#ff6a13;">● BLACK FRIDAY</span></td></tr>
<tr><td style="padding:28px 28px 8px;color:#222;font-size:16px;line-height:1.55;">
<p style="margin:0 0 14px;">Oi ${esc(nome)}, aqui é o David, da Place2u.</p>
<p style="margin:0 0 14px;">${contexto}</p>
<p style="margin:0 0 14px;">Só que a Black chegou e eu separei uma condição que só vale pra quem já conversou com a gente:</p>
</td></tr>
<tr><td style="padding:0 28px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td style="background:#fff3eb;border-left:5px solid #ff6a13;padding:16px 18px;color:#111;font-size:17px;line-height:1.45;font-weight:bold;">${esc(l.oferta)}<div style="font-weight:normal;font-size:14px;color:#555;margin-top:6px;">${l.parcelas ? `em até ${l.parcelas}x · ` : ''}válida até ${esc(l.validade)}</div></td></tr></table></td></tr>
<tr><td style="padding:18px 28px 8px;color:#222;font-size:16px;line-height:1.55;">
<p style="margin:0 0 14px;">Não vou mandar valor por e-mail de propósito. Eu quero entender como tá a tua operação hoje antes de falar de número, porque a condição certa depende disso. É uma conversa de 15 minutos, sem compromisso.</p>
<p style="margin:0 0 6px;">Me chama no meu WhatsApp que eu mesmo te respondo:</p>
</td></tr>
<tr><td align="center" style="padding:10px 28px 22px;"><a href="${linkZap()}" style="background:#25D366;color:#ffffff;text-decoration:none;font-weight:bold;font-size:17px;padding:15px 30px;border-radius:999px;display:inline-block;">Me chama no WhatsApp</a></td></tr>
<tr><td style="padding:0 28px 26px;color:#444;font-size:15px;line-height:1.55;">
<p style="margin:0 0 10px;">Se não fizer sentido agora, de boa: responde esse e-mail com um "depois" que eu não insisto.</p>
<p style="margin:0;">Tamo junto,<br><strong>David do Valle</strong><br>Place2u · assessoria de marketplace</p>
</td></tr>
<tr><td style="background:#fafafa;padding:16px 28px;color:#888;font-size:11px;line-height:1.5;">%SENDER-INFO-SINGLELINE%<br>Não quer mais receber? <a href="%UNSUBSCRIBELINK%" style="color:#888;">Clique aqui</a></td></tr>
</table></td></tr></table></div>`;
  const texto = `Oi ${nome}, aqui é o David, da Place2u.\n\n${contexto.replace(/<[^>]+>/g, '')}\n\nA Black chegou e eu separei uma condição só pra quem já conversou com a gente:\n${l.oferta}${l.parcelas ? ` (em até ${l.parcelas}x)` : ''}, válida até ${l.validade}.\n\nNão mando valor por e-mail de propósito: quero entender a tua operação hoje antes de falar de número. 15 minutos, sem compromisso.\n\nMe chama no meu WhatsApp: ${linkZap()}\n\nSe não fizer sentido agora, responde "depois" que eu não insisto.\n\nTamo junto,\nDavid do Valle · Place2u\n\n%SENDER-INFO-SINGLELINE%\nSair da lista: %UNSUBSCRIBELINK%`;
  return { html: corpo, texto };
}

// ---------- ActiveCampaign ----------
async function v3(p, body) { const r = await fetch(`${CFG.acUrl}/api/3/${p}`, { method: body ? 'POST' : 'GET', headers: { 'Api-Token': CFG.acKey, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const d = await r.json().catch(() => ({})); if (!r.ok && r.status !== 422) throw new Error(`AC v3 ${p} → ${r.status} ${JSON.stringify(d).slice(0, 200)}`); return d; }
async function v1(action, form) { const fd = new URLSearchParams({ api_key: CFG.acKey, api_action: action, api_output: 'json', ...form }); const r = await fetch(`${CFG.acUrl}/admin/api.php?api_key=${encodeURIComponent(CFG.acKey)}&api_action=${action}&api_output=json`, { method: 'POST', body: fd }); const d = await r.json().catch(() => ({})); if (!r.ok || d.result_code === 0) throw new Error(`AC v1 ${action} → ${r.status} ${JSON.stringify(d).slice(0, 200)}`); return d; }
async function lista(nome) {
  if (estado.listas[nome]) return estado.listas[nome];
  const ex = await v3(`lists?filters[name]=${encodeURIComponent(nome)}`); let id = ex.lists?.find(l => l.name === nome)?.id;
  if (!id) { const c = await v3('lists', { list: { name: nome, stringid: nome.toLowerCase().replace(/[^a-z0-9]+/g, '-'), sender_url: 'https://place2u.com.br', sender_reminder: 'Você conversou com a Place2u sobre marketplace.' } }); id = c.list?.id; if (!id) throw new Error('lista não criada: ' + JSON.stringify(c).slice(0, 200)); }
  estado.listas[nome] = id; salvar(); return id;
}
async function campoEmpresa() { // campo personalizado EMPRESA (merge tag %EMPRESA%, mesmo contrato das réguas Place2u)
  if (estado.campoEmpresa) return estado.campoEmpresa;
  const ex = await v3('fields?limit=100'); let id = ex.fields?.find(f => (f.perstag || '').toUpperCase() === 'EMPRESA' || f.title === 'EMPRESA')?.id;
  if (!id) { const c = await v3('fields', { field: { title: 'EMPRESA', type: 'text', perstag: 'EMPRESA', visible: 1 } }); id = c.field?.id; }
  if (!id) throw new Error('campo EMPRESA não criado'); estado.campoEmpresa = id; salvar(); return id;
}
async function sincronizar(l, listaId) {
  if (estado.sincronizados[l.email]) return;
  const [first, ...rest] = (l.nome || '').trim().split(/\s+/);
  const contact = { email: l.email }; if (first) contact.firstName = first; if (rest.length) contact.lastName = rest.join(' '); if (l.telefone) contact.phone = l.telefone; if (l.empresa) contact.fieldValues = [{ field: await campoEmpresa(), value: l.empresa }]; // só o que tem valor: não apaga o que o AC já sabe
  const c = await v3('contact/sync', { contact });
  const cid = c.contact?.id; if (!cid) throw new Error('sync: ' + JSON.stringify(c).slice(0, 200));
  const cls = await v3(`contacts/${cid}/contactLists`); if ((cls.contactLists || []).some(x => String(x.status) === '2')) { estado.sincronizados[l.email] = { ac: cid, pulado: 'descadastrado', t: new Date().toISOString() }; salvar(); log({ ev: 'pulado_descadastrado', email: l.email }); return; } // já saiu de alguma lista nossa: não reinscreve
  await new Promise(r => setTimeout(r, 250)); // AC: 5 req/s
  await v3('contactLists', { contactList: { list: listaId, contact: cid, status: 1 } });
  const tagNome = 'bf2026-perdido-' + l.recorte.slice(0, 2).toLowerCase();
  if (!estado.tags) estado.tags = {}; if (!estado.tags[tagNome]) { const t = await v3('tags', { tag: { tag: tagNome, tagType: 'contact' } }); estado.tags[tagNome] = t.tag?.id || (await v3(`tags?search=${tagNome}`)).tags?.[0]?.id; }
  if (estado.tags[tagNome]) await v3('contactTags', { contactTag: { contact: cid, tag: estado.tags[tagNome] } });
  estado.sincronizados[l.email] = { ac: cid, lista: listaId, t: new Date().toISOString() }; salvar();
}
function proximoHorario() { // lotes espaçados dentro da janela comercial (seg–sex); fora dela, próximo dia útil 09:30. SP = UTC-3 fixo
  const H = 3600e3, OFF = 3 * H; const agendadas = Object.values(estado.campanhas).map(c => { const sd = c.sdate || ''; return Date.parse(/[T].*[+-]\d\d:?\d\d$|Z$/.test(sd) ? sd : sd.replace(' ', 'T') + '-03:00') - OFF; }).filter(Number.isFinite);
  let t = Math.max(Date.now() - OFF + 20 * 60e3, agendadas.length ? Math.max(...agendadas) + CFG.intervalo * 60e3 : 0); // "epoch SP"; sempre INTERVALO depois da última campanha já agendada
  const ok = x => { const d = new Date(x); return d.getUTCDay() > 0 && d.getUTCDay() < 6 && d.getUTCHours() >= CFG.hIni && d.getUTCHours() < CFG.hFim; };
  const avancar = x => { const d = new Date(x); d.setUTCHours(CFG.hIni, 30, 0, 0); if (x >= d.getTime()) d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1); return d.getTime(); };
  if (!ok(t)) t = avancar(t);
  const d = new Date(t); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:00`;
}
async function campanhaExistente(nome) { const r = await v3('campaigns?limit=100&orders[sdate]=DESC'); return (r.campaigns || []).find(c => c.name === nome); }
async function campanha(nome, listaId, exemplo) {
  if (estado.campanhas[nome]) return estado.campanhas[nome];
  const ex = await campanhaExistente(nome); if (ex) { estado.campanhas[nome] = { id: ex.id, sdate: ex.sdate, lista: listaId, recuperada: true }; salvar(); return estado.campanhas[nome]; }
  const modelo = { ...exemplo, nome: '%FIRSTNAME%', empresa: exemplo.empresa ? '%EMPRESA%' : '' }; // mesmo recorte = mesma oferta; nome e empresa entram por merge tag do AC (lotes sem empresa usam o texto fixo)
  const { html: h, texto } = html(modelo);
  const m = await v1('message_add', { format: 'mime', subject: assunto(modelo), fromemail: CFG.from, fromname: CFG.fromName, reply2: CFG.from, priority: 3, charset: 'utf-8', encoding: 'quoted-printable', htmlconstructor: 'editor', html: h, textconstructor: 'editor', text: texto, [`p[${listaId}]`]: listaId });
  const sdate = proximoHorario();
  const c = await v1('campaign_create', { type: 'single', name: nome, sdate, status: 1, public: 0, tracklinks: 'all', trackreads: 1, [`p[${listaId}]`]: listaId, [`m[${m.id}]`]: 100 });
  estado.campanhas[nome] = { id: c.id, mensagem: m.id, sdate, lista: listaId }; salvar();
  log({ ev: 'campanha_agendada', nome, sdate, lista: listaId, campanha: c.id }); return estado.campanhas[nome];
}

// ---------- main ----------
(async () => {
  let leads = fs.existsSync(P_LEADS) ? JSON.parse(fs.readFileSync(P_LEADS, 'utf8')) : [], ativosEmail = new Set();
  if (flag('--montar') || !leads.length || !leads[0].recorte || (CFG.acUrl && CFG.acKey)) ({ leads, ativosEmail } = await montar()); // com chave, remonta a cada rodada: quem reabriu negócio sai antes do lote dele disparar
  if (flag('--previa')) { for (const r of Object.keys(REC).filter(k => REC[k].oferta)) { const l = leads.find(x => x.recorte === r && x.empresa); if (!l) continue; fs.writeFileSync(path.join(HERE, `previa-${r.slice(0, 2)}.html`), html(l).html); console.log(`${r} (${leads.filter(x => x.recorte === r).length} leads) → ${assunto(l)}`); } return; }
  if (!CFG.acUrl || !CFG.acKey) { log({ ev: 'aguardando_chave_ac', leads: leads.length, dica: 'preencha AC_URL e AC_API_KEY em email-bf/.env' }); return; }
  leads = leads.filter(l => !ativosEmail.has(l.email)); // ativo hoje (negócio aberto/ganho) não recebe, mesmo estando no snapshot
  // quem já foi inscrito e virou ativo antes do lote sair: descadastra da lista do lote
  for (const [email, sc] of Object.entries(estado.sincronizados)) if (ativosEmail.has(email) && sc.lista && !sc.removido) { try { await v3('contactLists', { contactList: { list: sc.lista, contact: sc.ac, status: 2 } }); sc.removido = true; salvar(); log({ ev: 'removido_virou_ativo', email }); } catch (e) { log({ ev: 'erro_remocao', email, erro: String(e).slice(0, 120) }); } }
  const grupos = {}; for (const l of leads) (grupos[l.recorte + (l.empresa ? '' : ' sem empresa')] ||= []).push(l); // template com %EMPRESA% só pra quem tem empresa
  estado.lotes ||= {}; // e-mail → nome do lote: a atribuição é estável; lead novo entra no último lote do grupo ainda sem campanha, ou abre um lote novo
  const porLote = {};
  for (const [grupo, ls] of Object.entries(grupos)) {
    let n = Math.max(0, ...Object.values(estado.lotes).filter(x => x.startsWith(`BF26 ${grupo} #`)).map(x => +x.split('#')[1]));
    for (const l of ls) {
      if (!estado.lotes[l.email]) { const atual = `BF26 ${grupo} #${n || 1}`; if (!n || estado.campanhas[atual] || Object.values(estado.lotes).filter(x => x === atual).length >= CFG.lote) n++; estado.lotes[l.email] = `BF26 ${grupo} #${n}`; }
      (porLote[estado.lotes[l.email]] ||= { grupo, leads: [] }).leads.push(l);
    }
  }
  salvar();
  for (const [nome, { leads: lote }] of Object.entries(porLote).sort()) {
    { const lid = await lista(nome); let falhas = 0;
      for (const l of lote) { try { await sincronizar(l, lid); } catch (e) { const permanente = /^Error: sync:|→ 4\d\d/.test(String(e)); const n = permanente ? ((estado.falhas ||= {})[l.email] = (estado.falhas[l.email] || 0) + 1) : 0; if (n >= 2) { estado.sincronizados[l.email] = { pulado: 'erro', erro: String(e).slice(0, 120), t: new Date().toISOString() }; log({ ev: 'pulado_erro', email: l.email }); } else falhas++; salvar(); log({ ev: 'erro_sync', email: l.email, tentativa: n, erro: String(e).slice(0, 160) }); } }
      if (falhas) { log({ ev: 'lote_adiado', nome, falhas }); continue; } // campanha só quando o lote inteiro está na lista (senão quem entra depois do sdate nunca recebe)
      if (lote.every(l => estado.sincronizados[l.email]?.pulado)) { log({ ev: 'lote_vazio', nome }); continue; }
      const camp = await campanha(nome, lid, lote.find(l => !estado.sincronizados[l.email]?.pulado) || lote[0]), sd = String(camp.sdate || '');
      if (Date.parse(/[T].*[+-]\d\d:?\d\d$|Z$/.test(sd) ? sd : sd.replace(' ', 'T') + '-03:00') > Date.now()) await anotarCRM(nome, camp, lote); // só campanha ainda não enviada: campanha com data passada não ganha nota retroativa
    }
  }
  log({ ev: 'ciclo', sincronizados: Object.keys(estado.sincronizados).length, campanhas: Object.keys(estado.campanhas).length });
})().catch(e => { log({ ev: 'erro', erro: String(e).slice(0, 300) }); process.exit(1); });
