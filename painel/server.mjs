// SDR David Place2u — servidor do painel. Node 22 puro, sem dependências.
// Rodar: node server.mjs            (127.0.0.1:4310)
// Rede:  PAINEL_HOST=0.0.0.0 PAINEL_SENHA=... node server.mjs   (fora do local a senha é obrigatória)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROTAS } from './lib/rotas.mjs';
import * as ui from './lib/ui.mjs';
import { estadoOraculo } from './lib/dados.mjs';
import { PAINEL_DIR } from './lib/oraculo.mjs';

const PUBLICO = path.join(PAINEL_DIR, 'public');
const LOCAIS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const LIMITE_CORPO = 200 * 1024;
const TIPOS = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const SEGURANCA = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  // Só recursos do próprio servidor. Sem script embutido na página; estilo embutido só como atributo style="".
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const porRota = new Map(ROTAS.map(r => [r.rota, r]));
const hash = s => crypto.createHash('sha256').update(String(s)).digest();
const espera = ms => new Promise(r => setTimeout(r, ms));

function responder(res, status, corpo, cabecalhos = {}) {
  const buf = Buffer.isBuffer(corpo) ? corpo : Buffer.from(String(corpo ?? ''), 'utf8');
  res.writeHead(status, { ...SEGURANCA, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length, ...cabecalhos });
  res.end(res.req.method === 'HEAD' ? undefined : buf);
}
const oraculoSeguro = () => { try { return estadoOraculo(); } catch { return null; } };
const pagina = (res, status, rota, titulo, html) => responder(res, status, ui.layout({ rota, titulo, html, oraculo: oraculoSeguro() }));

function estatico(res, caminho) {
  let rel; try { rel = decodeURIComponent(caminho); } catch { return false; }
  if (rel.includes('\0')) return false;
  const alvo = path.resolve(PUBLICO, '.' + rel), tipo = TIPOS[path.extname(alvo).toLowerCase()];
  if (!tipo || !alvo.startsWith(PUBLICO + path.sep)) return false; // nada fora de public/, nada de tipo desconhecido
  let real; try { real = fs.realpathSync(alvo); } catch { return false; }
  if (!real.startsWith(fs.realpathSync(PUBLICO) + path.sep) || !fs.statSync(real).isFile()) return false; // atalho apontando para fora também não
  responder(res, 200, fs.readFileSync(real), { 'Content-Type': tipo, 'Cache-Control': 'no-cache' });
  return true;
}

function lerCorpo(req) {
  return new Promise((ok, falha) => {
    if (Number(req.headers['content-length']) > LIMITE_CORPO) return falha(Object.assign(new Error('Formulário grande demais (limite de 200 KB).'), { status: 413 }));
    const partes = []; let total = 0;
    req.on('data', p => { total += p.length; if (total > LIMITE_CORPO) { falha(Object.assign(new Error('Formulário grande demais (limite de 200 KB).'), { status: 413 })); req.destroy(); } else partes.push(p); });
    req.on('end', () => ok(Buffer.concat(partes).toString('utf8')));
    req.on('error', falha);
  });
}

// Place Parcela (serviço place-parcela.service na 127.0.0.1:PARCELA_PORTA): o painel só repassa, em streaming, o caminho /parcela
function repassarParcela(req, res) {
  const h = { ...req.headers, 'x-forwarded-for': String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '') }; delete h.host;
  const r = http.request({ host: '127.0.0.1', port: +process.env.PARCELA_PORTA || 4320, method: req.method, path: req.url, headers: h, timeout: 30_000 }, up => { res.writeHead(up.statusCode || 502, up.headers); up.pipe(res); });
  r.on('error', () => { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Place Parcela fora do ar. Tenta em instantes.'); } });
  req.pipe(r);
}
async function atender(req, res, { local, senha }) {
  const u = new URL(req.url, 'http://x'), caminho = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : '/';
  if (caminho === '/parcela' || caminho.startsWith('/parcela/')) return repassarParcela(req, res); // Place Parcela: checkout público (sem a senha do painel)
  const anfitriao = String(req.headers.host || '').replace(/:\d+$/, '');
  if (local && !LOCAIS.has(anfitriao)) return responder(res, 403, 'Endereço não permitido.', { 'Content-Type': 'text/plain; charset=utf-8' }); // painel local só responde por nome local
  if (senha) {
    const dada = Buffer.from(String(req.headers.authorization || '').replace(/^Basic\s+/i, ''), 'base64').toString('utf8').split(':').slice(1).join(':');
    if (!crypto.timingSafeEqual(hash(dada), hash(senha))) { await espera(400); return responder(res, 401, 'Senha necessária.', { 'WWW-Authenticate': 'Basic realm="SDR David Place2u", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' }); }
  }
  if (!['GET', 'HEAD', 'POST'].includes(req.method)) return responder(res, 405, 'Método não permitido.', { Allow: 'GET, HEAD, POST', 'Content-Type': 'text/plain; charset=utf-8' });

  const r = porRota.get(caminho);
  if (!r) {
    if (req.method !== 'POST' && estatico(res, caminho)) return;
    if (caminho === '/favicon.ico') return responder(res, 204, '');
    return pagina(res, 404, caminho, 'Não encontrada', ui.h`${ui.cabecalho({ titulo: 'Página não encontrada', sub: 'Esse endereço não existe no painel.' })}${ui.vazio('Use o menu ao lado.', ui.botao('Ir para a Visão geral', '/', { primario: true }))}`);
  }

  const ctx = { rota: r.rota, caminho, query: Object.fromEntries(u.searchParams), metodo: req.method === 'POST' ? 'POST' : 'GET', corpo: null, agora: new Date() };
  if (req.method === 'POST') {
    if (!r.post) return responder(res, 405, 'Esta tela não recebe formulário.', { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    const origem = req.headers.origin;
    if (origem) { let h = ''; try { h = new URL(origem).host; } catch { } if (h !== req.headers.host) return responder(res, 403, 'Formulário enviado de outro site.', { 'Content-Type': 'text/plain; charset=utf-8' }); }
    if (!/^application\/x-www-form-urlencoded/i.test(req.headers['content-type'] || '')) return responder(res, 415, 'Formato de formulário não aceito.', { 'Content-Type': 'text/plain; charset=utf-8' });
    try { ctx.corpo = Object.fromEntries(new URLSearchParams(await lerCorpo(req))); }
    catch (e) { return responder(res, e.status || 400, e.message, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' }); }
  }

  try {
    const mod = await import(pathToFileURL(path.join(PAINEL_DIR, r.arquivo)).href);
    if (typeof mod.tela !== 'function') throw new Error(`${r.arquivo} não exporta a função tela(ctx).`);
    const saida = await mod.tela(ctx);
    if (saida?.redirecionar) {
      if (!/^\/(?!\/)/.test(saida.redirecionar)) throw new Error('redirecionar só aceita endereço do próprio painel (começando com /).');
      return responder(res, 303, '', { Location: saida.redirecionar });
    }
    if (!saida || !ui.ehSeguro(saida.html)) throw new Error(`${r.arquivo}: tela(ctx) precisa devolver { titulo, html } com html montado por ui.h\`...\` (texto solto não é aceito, para nada entrar sem escape).`);
    return pagina(res, 200, r.rota, saida.titulo || r.titulo, saida.html);
  } catch (e) {
    console.error(`[tela ${r.rota}]`, e);
    return pagina(res, 500, r.rota, r.titulo, ui.h`${ui.cabecalho({ titulo: r.titulo })}${ui.erroCartao('Esta tela falhou', e)}`);
  }
}

/** Sobe o servidor. Devolve o http.Server já escutando. Lança erro se o host não for local e não houver senha. */
export function iniciar({ porta = process.env.PAINEL_PORTA ?? 4310, host = process.env.PAINEL_HOST || '127.0.0.1', senha = process.env.PAINEL_SENHA || '' } = {}) {
  const local = LOCAIS.has(host);
  if (!local && !senha) throw new Error(`PAINEL_HOST=${host} expõe o painel na rede: defina PAINEL_SENHA. Sem senha o servidor não sobe.`);
  const servidor = http.createServer((req, res) => {
    atender(req, res, { local, senha }).catch(e => { console.error('[servidor]', e); if (!res.headersSent) responder(res, 500, 'Erro interno.', { 'Content-Type': 'text/plain; charset=utf-8' }); else res.end(); });
  });
  servidor.on('clientError', (_e, soquete) => soquete.destroy());
  return new Promise((ok, falha) => { servidor.once('error', falha); servidor.listen(Number(porta), host, () => ok(servidor)); });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.on('unhandledRejection', e => console.error('[promessa sem tratamento]', e));
  try {
    const s = await iniciar(), { address, port } = s.address();
    // aquece por trás a carga mais pesada (Pipeline, Vendas, Clientes) e renova a cada 4 min, para nenhuma visita esperar o CRM
    import('./lib/telas/pipeline-vendas.mjs').then(m => m.aquecer()).catch(e => console.error('[aquecimento da base]', e));
    console.log(`SDR David Place2u no ar: http://${address.includes(':') ? `[${address}]` : address}:${port}  (${ROTAS.length} telas; ${process.env.PAINEL_SENHA ? 'com senha' : 'sem senha, só local'})`);
  } catch (e) { console.error(e.message || e); process.exit(1); }
}
