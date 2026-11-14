#!/usr/bin/env node
// Lê os grupos de WhatsApp do número do David (whatsapp-web.js) e exporta as mensagens para análise.
//   node ler-grupos.mjs --pareamento 5513997559198     # 1ª vez: imprime o código para parear no celular
//   node ler-grupos.mjs --listar                        # lista os grupos
//   node ler-grupos.mjs --exportar [--dias 60] [--max 800]   # exporta grupos/*.json (uma vez pareado)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Client, LocalAuth } = require('whatsapp-web.js');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const flag = k => process.argv.includes(k);
const PAIR = (arg('--pareamento', '') || '').replace(/\D/g, '');
const DIAS = +arg('--dias', 60), MAX = +arg('--max', 800);
const OUT = path.join(HERE, 'grupos'); fs.mkdirSync(OUT, { recursive: true });
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const client = new Client({
  authStrategy: new LocalAuth({ clientId: 'david-grupos', dataPath: path.join(HERE, '.wwebjs_auth') }),
  authTimeoutMs: 180000, qrMaxRetries: 10,
  puppeteer: { headless: true, args: ['--no-sandbox'], ...(fs.existsSync(CHROME) ? { executablePath: CHROME } : {}) },
});
let pedido = false;
client.on('qr', async () => {
  if (PAIR && !pedido) { pedido = true; const code = await client.requestPairingCode(PAIR); console.log(`\nCÓDIGO DE PAREAMENTO: ${code}\nNo celular ${PAIR}: WhatsApp → Dispositivos conectados → Conectar dispositivo → "Conectar com número de telefone" → digite o código.`); }
  else if (!PAIR) console.log('Sessão não pareada. Rode com --pareamento <55DDDnúmero>.');
});
client.on('authenticated', () => console.log('autenticado'));
client.on('auth_failure', m => { console.log('falha de autenticação:', m); process.exit(1); });
client.on('ready', async () => {
  console.log('pronto:', client.info?.wid?.user);
  const chats = await client.getChats();
  const grupos = chats.filter(c => c.isGroup);
  console.log(`${grupos.length} grupos`);
  if (flag('--listar') || PAIR) { for (const g of grupos) console.log(`- ${g.name} (${g.participants?.length || '?'} membros, última ${g.timestamp ? new Date(g.timestamp * 1000).toISOString().slice(0, 10) : '?'})`); if (!flag('--exportar')) process.exit(0); }
  if (flag('--exportar')) {
    const corte = Date.now() / 1000 - DIAS * 86400; const indice = [];
    for (const g of grupos) {
      try {
        const msgs = await g.fetchMessages({ limit: MAX });
        const linhas = msgs.filter(m => m.timestamp >= corte).map(m => ({ t: new Date(m.timestamp * 1000).toISOString(), de: m.author || m.from, eu: m.fromMe, tipo: m.type, texto: m.body || '' }));
        const nome = g.name.replace(/[^\wÀ-ſ -]+/g, '').trim().slice(0, 60) || g.id._serialized;
        fs.writeFileSync(path.join(OUT, nome + '.json'), JSON.stringify({ grupo: g.name, id: g.id._serialized, participantes: (g.participants || []).map(p => p.id.user), mensagens: linhas }, null, 1));
        indice.push({ grupo: g.name, mensagens: linhas.length, participantes: g.participants?.length || 0, ultima: linhas.at(-1)?.t || null });
        console.log(`✓ ${g.name}: ${linhas.length} msgs (${DIAS} dias)`);
      } catch (e) { console.log(`✗ ${g.name}: ${String(e).slice(0, 100)}`); }
    }
    fs.writeFileSync(path.join(OUT, '_indice.json'), JSON.stringify(indice, null, 1));
    console.log('exportado em', OUT); process.exit(0);
  }
});
client.initialize();
