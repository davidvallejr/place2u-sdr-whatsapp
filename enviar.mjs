// Envio em massa pelo WhatsApp a partir da planilha "Processo Copy SDR" (aba Página1).
// Lê o CSV da aba, pega só as linhas com Gatilho = "ENVIAR HOJE" e manda a "Mensagem pronta"
// pelo WhatsApp Web da SDR (QR code no 1º uso). Grava um log CSV com o que foi enviado.
//
// Uso:
//   node enviar.mjs --csv Página1.csv --sdr "Julia"            # simulação (não envia)
//   node enviar.mjs --csv Página1.csv --sdr "Julia" --enviar   # envia de verdade
//   node enviar.mjs --csv Página1.csv --conta david --enviar      # todos os leads, pelo WhatsApp do David (QR dele)
//   node enviar.mjs --sheet --sdr "Rayssa" --enviar            # lê direto da planilha (precisa estar
//                                                              #   compartilhada "qualquer pessoa com o link")
// Opções: --perfil preco (planilha de Black Friday / leads perdidos por preço) --max 40 (limite por execução) --min 45 --maxseg 120 (intervalo em segundos) --sem-janela
//          --webhook URL (ou env SHEET_WEBHOOK): URL do App da Web do Apps Script que grava na aba REGISTRO DE AÇÕES
//          sem webhook, cada tentativa vai para registro-AAAA-MM-DD.tsv (colar na aba REGISTRO DE AÇÕES)
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// --perfil sdr (padrão): planilha Processo Copy SDR / aba Página1, cabeçalho na linha 2
// --perfil preco: planilha Recuperação por Preço — Black Friday / aba LEADS, cabeçalho na linha 1
const PERFIS = {
  sdr:   { sheet: '13QpY22Aa-IkMu6JGPTJ1caPw_1e7djKxZ5vUxyo9208', aba: 'Página1', primeira: 2, col: { nome: 2, empresa: 4, telefone: 14, tentativas: 15, proxima: 16, gatilho: 18, mensagem: 19, sdr: 13 } },
  preco: { sheet: '1Lfrg7q7zNnHZphPQLPb9yzcc346T_-QlISUfVVsA2NY', aba: 'LEADS',   primeira: 1, col: { nome: 1, empresa: 2, telefone: 3, tentativas: 30, proxima: 31, gatilho: 33, mensagem: 34, sdr: 17 } },
};
const PERFIL = PERFIS[process.argv[process.argv.indexOf('--perfil') + 1]] || PERFIS.sdr;
const SHEET_ID = PERFIL.sheet;
const COL = PERFIL.col; // A=0

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const flag = k => process.argv.includes(k);
const ENVIAR = flag('--enviar');
const SDR = (arg('--sdr', '') || '').toLowerCase();
const MAX = +arg('--max', 40);
const MIN_S = +arg('--min', 45), MAX_S = +arg('--maxseg', 120);
const WEBHOOK = arg('--webhook', process.env.SHEET_WEBHOOK || '');
const CONTA = arg('--conta', SDR || 'sdr');
const PAIR = (arg('--pareamento', '') || '').replace(/\D/g, ''); // número com DDI (5513...): usa código de 8 letras em vez do QR // qual WhatsApp conectado envia (ex.: --conta david); sessão fica em .wwebjs_auth/

// ---- 1. ler a planilha (CSV baixado ou direto do Google) ----
async function lerCsv() {
  if (flag('--sheet')) {
    const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(PERFIL.aba)}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Planilha não acessível (' + r.status + '). Compartilhe como "qualquer pessoa com o link" ou use --csv.');
    return await r.text();
  }
  const f = arg('--csv');
  if (!f) throw new Error('Informe --csv arquivo.csv (Arquivo > Fazer download > CSV da aba Página1) ou --sheet');
  return fs.readFileSync(f, 'utf8');
}
function parseCsv(txt) { // RFC4180 simples: aspas, quebras de linha dentro de aspas
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"') { if (txt[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const soDigitos = s => String(s || '').replace(/\D/g, '');
function normalizar(tel) { // 55 + DDD + número; aceita com/sem 55, com/sem 9
  let d = soDigitos(tel);
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  if (d.length < 10 || d.length > 11) return null;
  return '55' + d;
}

// ---- 2. montar a fila ----
const rows = parseCsv(await lerCsv());
const fila = [];
for (let i = PERFIL.primeira; i < rows.length; i++) { // primeira linha de dados
  const r = rows[i];
  if ((r[COL.gatilho] || '').trim() !== 'ENVIAR HOJE') continue;
  if (SDR && !(r[COL.sdr] || '').toLowerCase().includes(SDR)) continue;
  const tel = normalizar(r[COL.telefone]);
  const msg = (r[COL.mensagem] || '').trim();
  if (!tel || !msg) continue;
  fila.push({ linha: i + 1, nome: (r[COL.nome] || '').trim(), empresa: (r[COL.empresa] || '').trim(), tel, msg, tentativa: r[COL.proxima], sdr: r[COL.sdr] });
}
const hoje = new Date();
const h = hoje.getHours(), dia = hoje.getDay();
if (!flag('--sem-janela') && (dia === 0 || dia === 6 || h < 9 || h >= 18)) {
  console.log('Fora da janela (seg–sex, 09:00–18:00). Use --sem-janela para forçar.'); process.exit(0);
}
const lote = fila.slice(0, MAX);
console.log(`${fila.length} lead(s) com ENVIAR HOJE${SDR ? ' da SDR ' + SDR : ''}; enviando ${lote.length} (máx ${MAX}). Modo: ${ENVIAR ? 'ENVIO REAL' : 'simulação'}`);
for (const l of lote) console.log(`  linha ${l.linha} · tentativa ${l.tentativa}/3 · ${l.nome} (${l.empresa}) · ${l.tel}`);
if (!lote.length) process.exit(0);
if (!ENVIAR) { console.log('\nSimulação concluída. Adicione --enviar para mandar de verdade.'); process.exit(0); }

// ---- 3. enviar pelo WhatsApp Web ----
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; // Chrome real: o Chromium do puppeteer é velho demais para o WhatsApp Web
const client = new Client({
  authStrategy: new LocalAuth({ clientId: CONTA }),
  puppeteer: { headless: true, args: ['--no-sandbox'], ...(fs.existsSync(CHROME) ? { executablePath: CHROME } : {}) },
});
let pedido = false;
client.on('qr', async qr => {
  if (PAIR) { if (!pedido) { pedido = true; const code = await client.requestPairingCode(PAIR); console.log(`\nCÓDIGO DE PAREAMENTO: ${code}\nNo celular ${PAIR}: WhatsApp → Dispositivos conectados → Conectar dispositivo → "Conectar com número de telefone" → digite o código.`); } return; }
  console.log(`\nEscaneie o QR no WhatsApp do celular da conta "${CONTA}" (Dispositivos conectados → Conectar dispositivo):`);
  qrcode.generate(qr, { small: true });
  try { await require('qrcode').toFile('qr.png', qr, { scale: 8 }); console.log('(QR também salvo em qr.png)'); } catch {}
});
client.on('loading_screen', (p, m) => console.log(`carregando ${p}% ${m || ''}`));
client.on('authenticated', () => console.log('Autenticado. Carregando conversas…'));
client.on('disconnected', r => { console.error('Desconectado:', r); process.exit(1); });
// ---- registro da ação: Apps Script (aba REGISTRO DE AÇÕES + datas AD/AE) ou TSV local para colar ----
const logFile = `registro-${hoje.toISOString().slice(0, 10)}.tsv`;
async function registrar(l, status) {
  const p = { linha: l.linha, tentativa: l.tentativa, nome: l.nome, empresa: l.empresa, telefone: l.tel, sdr: l.sdr, mensagem: l.msg, status, origem: 'script' };
  if (WEBHOOK) {
    try { const r = await fetch(WEBHOOK, { method: 'POST', body: JSON.stringify(p), headers: { 'Content-Type': 'text/plain' }, redirect: 'follow' }); if (r.ok) return 'planilha'; } catch {}
  }
  fs.appendFileSync(logFile, [new Date().toLocaleString('pt-BR'), l.linha, l.nome, l.empresa, l.tel, l.tentativa, l.sdr, l.msg, status, 'script'].map(v => String(v).replace(/[\t\n]/g, ' ')).join('\t') + '\n');
  return logFile;
}
const dormir = ms => new Promise(r => setTimeout(r, ms));
// ---- registro no CRM: depois de cada envio, nota '[WhatsApp SDR] ...' no contato achado pelo telefone (e no negócio aberto/ganho dele). Não cria contato: sem vínculo fica só no log local ----
let crmApi = null;
async function crm() { // um login por execução, com as credenciais do Oráculo (oraculo/.env)
  if (crmApi) return crmApi;
  const env = Object.fromEntries(fs.readFileSync(new URL('./oraculo/.env', import.meta.url), 'utf8').split('\n').filter(l => l.includes('=') && !l.trim().startsWith('#')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
  const base = env.CRM_URL || 'https://crm.place2u.com.br';
  const src = await (await fetch(base + (await (await fetch(base + '/')).text()).match(/\/assets\/index-[^"']+\.js/)[0])).text();
  const key = src.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)[0];
  const j = await (await fetch(base + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify({ email: env.CRM_EMAIL, password: env.CRM_PASSWORD }) })).json();
  if (!j.access_token) throw new Error('login CRM falhou');
  const H = { apikey: key, authorization: 'Bearer ' + j.access_token, 'content-type': 'application/json' };
  return crmApi = {
    uid: j.user.id,
    get: async q => { const x = await fetch(base + '/rest/v1/' + q, { headers: H }); if (!x.ok) throw new Error('CRM ' + x.status); return x.json(); },
    post: async (tabela, body) => { const x = await fetch(base + '/rest/v1/' + tabela, { method: 'POST', headers: { ...H, prefer: 'return=minimal' }, body: JSON.stringify(body) }); if (!x.ok) throw new Error('CRM ' + x.status + ' ' + (await x.text()).slice(0, 120)); },
  };
}
const variantesTel = t => { const d = soDigitos(t), n = d.length === 10 || d.length === 11 ? '55' + d : d, m = n.match(/^55(\d\d)9?(\d{8})$/); return m ? [`55${m[1]}${m[2]}`, `55${m[1]}9${m[2]}`] : [n]; }; // com e sem o nono dígito; o CRM guarda telefone em vários formatos
const escHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/\n/g, '<br>'); // a nota aparece como HTML na tela do CRM
async function notaCRM(l) { // nunca lança: o resultado vai para o console junto com o envio
  try {
    const api = await crm(), alvo = new Set(variantesTel(l.tel)), fim = l.tel.slice(-4);
    const cs = await api.get(`contacts?select=id,phone,phone_secondary&or=(phone.ilike.*${fim}*,phone_secondary.ilike.*${fim}*)&order=updated_at.desc&limit=200`);
    const iguais = cs.filter(c => [c.phone, c.phone_secondary].some(p => p && variantesTel(p).some(v => alvo.has(v))));
    const ds = iguais.length ? await api.get(`deals?select=id,contact_id&contact_id=in.(${iguais.map(x => x.id).join(',')})&status=in.(open,won)&order=updated_at.desc`) : []; // duplicados: a nota vai para o contato com negócio aberto/ganho (o que o time trabalha); sem negócio, o mais recente
    const c = iguais.find(x => ds.some(y => y.contact_id === x.id)) || iguais[0];
    if (!c) { fs.appendFileSync('crm-sem-vinculo.log', `${new Date().toISOString()}\tlinha ${l.linha}\t${l.tel}\tenvio sem contato no CRM: não foi para a linha do tempo\n`); return 'sem vínculo (não há contato com esse telefone)'; }
    const d = ds.find(y => y.contact_id === c.id);
    await api.post('interactions', { user_id: api.uid, contact_id: c.id, deal_id: d?.id || null, type: 'note', content: escHtml(`[WhatsApp SDR] ${l.sdr || CONTA} enviou pelo WhatsApp Web (tentativa ${l.tentativa}/3):\n${l.msg}`) });
    return 'nota no contato' + (d ? ' e no negócio' : '');
  } catch (e) { return 'não registrado: ' + String(e.message || e).slice(0, 80); }
}

client.on('ready', async () => {
  console.log('WhatsApp conectado. Iniciando envios…\n');
  let ok = 0;
  for (const l of lote) {
    let status = 'enviado';
    try {
      const id = await client.getNumberId(l.tel);
      if (!id) status = 'numero sem whatsapp';
      else { await client.sendMessage(id._serialized, l.msg); ok++; }
    } catch (e) { status = 'erro: ' + (e.message || e).toString().replace(/[\n,]/g, ' ').slice(0, 80); }
    const onde = await registrar(l, status);
    const noCRM = status === 'enviado' ? await notaCRM(l) : 'sem envio, sem nota';
    console.log(`linha ${l.linha} · tentativa ${l.tentativa} · ${l.nome} · ${status} · registrado em ${onde} · CRM: ${noCRM}`);
    const espera = (MIN_S + Math.random() * (MAX_S - MIN_S)) * 1000; // ponytail: intervalo aleatório = anti-bloqueio básico
    await dormir(espera);
  }
  console.log(`\n${ok}/${lote.length} enviados.`);
  if (!WEBHOOK) console.log(`Sem webhook: cole ${logFile} na aba REGISTRO DE AÇÕES e a data de hoje em AD (tentativa 2) / AE (tentativa 3) das linhas enviadas.`);
  await client.destroy(); process.exit(0);
});
client.on('auth_failure', m => { console.error('Falha de autenticação:', m); process.exit(1); });
client.initialize();
