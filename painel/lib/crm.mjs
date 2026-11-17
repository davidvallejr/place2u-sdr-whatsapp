// Cliente SÓ DE LEITURA do CRM da Place2u (PostgREST em /rest/v1).
// Regra dura: este módulo só faz GET no REST. O único POST é o do login (auth/v1/token), igual ao Oráculo.
// Não existe e não deve existir função de escrita aqui.
import fs from 'node:fs';
import path from 'node:path';
import { ORACULO_DIR } from './oraculo.mjs';
import { semHtml } from './ui.mjs';

const TIMEOUT_MS = 20_000;

// Credenciais: variável de ambiente ganha do oraculo/.env. Nunca saem deste arquivo.
function segredos() {
  const env = {};
  try {
    for (const l of fs.readFileSync(path.join(ORACULO_DIR, '.env'), 'utf8').split('\n')) {
      const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !l.trim().startsWith('#')) env[m[1]] = m[2];
    }
  } catch { /* sem .env: vale só o ambiente */ }
  const v = k => process.env[k] || env[k] || '';
  return { url: (v('CRM_URL') || 'https://crm.place2u.com.br').replace(/\/+$/, ''), email: v('CRM_EMAIL'), senha: v('CRM_PASSWORD') };
}
export const URL_CRM = segredos().url;

const busca = (url, opts = {}) => fetch(url, { ...opts, signal: AbortSignal.timeout(TIMEOUT_MS) });

// ---------- sessão (chave anon + token) SÓ em memória: nada de token gravado em disco ----------
// ponytail: um login a cada subida do painel basta; se um dia precisar de sessão persistente, gravar fora do projeto
let anon = null, sessao = null, entrando = null;
const valida = s => s?.access_token && s.expires_at * 1000 - Date.now() > 120_000;

async function chaveAnon() {
  if (anon) return anon;
  const html = await (await busca(URL_CRM + '/')).text();
  const asset = html.match(/\/assets\/index-[^"]+\.js/)?.[0];
  if (!asset) throw new Error('CRM: não achei o arquivo da aplicação para ler a chave pública');
  const js = await (await busca(URL_CRM + asset)).text();
  anon = js.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)?.[0];
  if (!anon) throw new Error('CRM: não achei a chave pública');
  return anon;
}
async function pedirToken(grant, corpo) {
  const r = await busca(`${URL_CRM}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: await chaveAnon(), 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  if (!r.ok) throw new Error(`CRM: login falhou (${r.status})`); // sem corpo da resposta: pode ecoar o e-mail
  const j = await r.json();
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at, user_id: j.user?.id || sessao?.user_id || null };
}
async function token() {
  if (valida(sessao)) return sessao.access_token;
  return (entrando ||= (async () => {
    try {
      if (sessao?.refresh_token) { try { sessao = await pedirToken('refresh_token', { refresh_token: sessao.refresh_token }); return sessao.access_token; } catch { /* cai no login */ } }
      const { email, senha } = segredos();
      if (!email || !senha) throw new Error('CRM: faltam CRM_EMAIL e CRM_PASSWORD (oraculo/.env ou ambiente)');
      sessao = await pedirToken('password', { email, password: senha });
      return sessao.access_token;
    } finally { entrando = null; }
  })());
}

// ---------- GET com cache e promessa compartilhada ----------
const cache = new Map();      // chave -> { ate, valor }
const andamento = new Map();  // chave -> Promise
export const medidas = { chamadas: 0, doCache: 0, compartilhadas: 0, erros: 0, ultimoErro: null, ultimoOk: null };
const ttlMs = s => Math.min(300, Math.max(60, Number(s) || 120)) * 1000;

function conferir(caminho) {
  if (typeof caminho !== 'string' || !/^[a-z_][a-z0-9_]*(\?|$)/.test(caminho)) throw new Error('CRM: caminho inválido (use "tabela?select=..."): ' + String(caminho).slice(0, 60));
  return caminho;
}
async function bruto(caminho, cabecalhos = {}, repetir = true) {
  medidas.chamadas++;
  const r = await busca(`${URL_CRM}/rest/v1/${caminho}`, { method: 'GET', headers: { apikey: await chaveAnon(), Authorization: 'Bearer ' + await token(), ...cabecalhos } });
  if (r.status === 401 && repetir) { sessao = null; return bruto(caminho, cabecalhos, false); }
  if (!r.ok) throw new Error(`CRM: GET ${caminho.split('?')[0]} → ${r.status} ${semHtml(await r.text()).slice(0, 160)}`);
  return r;
}
function comCache(chave, ttl, fn) {
  const c = cache.get(chave);
  if (c && c.ate > Date.now()) { medidas.doCache++; return Promise.resolve(c.valor); }
  if (andamento.has(chave)) { medidas.compartilhadas++; return andamento.get(chave); }
  const p = fn().then(valor => {
    cache.set(chave, { ate: Date.now() + ttlMs(ttl), valor }); medidas.ultimoOk = new Date().toISOString();
    if (cache.size > 400) for (const [k, v] of cache) if (v.ate < Date.now()) cache.delete(k);
    return valor;
  }).catch(e => { medidas.erros++; medidas.ultimoErro = { quando: new Date().toISOString(), erro: String(e.message || e).slice(0, 200) }; throw e; })
    .finally(() => andamento.delete(chave));
  andamento.set(chave, p);
  return p;
}

/** Linhas de uma consulta. `caminho` no formato PostgREST: "deals?select=id,title&status=eq.open".
 *  opts.ttl: validade do cache em segundos (60 a 300; padrão 120).
 *  opts.todas: true pagina de 1000 em 1000 até acabar ou chegar em opts.max (padrão 5000); não ponha limit= no caminho. */
export function get(caminho, { ttl = 120, todas = false, max = 5000 } = {}) {
  conferir(caminho);
  return comCache(`g|${todas ? max : ''}|${caminho}`, ttl, async () => {
    if (!todas) return (await bruto(caminho)).json();
    const PAG = 1000; // ponytail: 1000 é o teto padrão de linhas por resposta do CRM (Supabase); se o teto do servidor baixar, baixe aqui
    const pagina = (de, mais = {}) => bruto(caminho, { 'Range-Unit': 'items', Range: `${de}-${Math.min(de + PAG, max) - 1}`, ...mais });
    // a primeira página pede o total; as outras saem em paralelo (4 por vez), em vez de uma atrás da outra
    const r0 = await pagina(0, { Prefer: 'count=exact' }), linhas = await r0.json();
    const total = Math.min(max, Number((r0.headers.get('content-range') || '').split('/')[1]));
    if (linhas.length < PAG) return linhas;
    if (!Number.isFinite(total)) { // sem total na resposta: segue página a página, como antes
      for (let de = PAG; de < max; de += PAG) { const parte = await (await pagina(de)).json(); linhas.push(...parte); if (parte.length < PAG) break; }
      return linhas;
    }
    const inicios = []; for (let de = PAG; de < total; de += PAG) inicios.push(de);
    const partes = []; let i = 0;
    await Promise.all(Array.from({ length: Math.min(4, inicios.length) }, async () => { while (i < inicios.length) { const k = i++; partes[k] = await (await pagina(inicios[k])).json(); } }));
    return linhas.concat(...partes);
  });
}

/** Primeira linha da consulta, ou null. */
export const um = async (caminho, opts) => (await get(caminho, opts))[0] ?? null;

/** Quantidade exata de linhas (Prefer: count=exact), sem trazer as linhas. Devolve um número. */
export function contar(caminho, { ttl = 120 } = {}) {
  conferir(caminho);
  return comCache(`c|${caminho}`, ttl, async () => {
    const r = await bruto(caminho, { Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' });
    await r.arrayBuffer();
    const total = Number((r.headers.get('content-range') || '').split('/')[1]);
    if (!Number.isFinite(total)) throw new Error('CRM: contagem sem total em ' + caminho.split('?')[0]);
    return total;
  });
}

/** Busca por lista de ids em lotes (evita URL gigante). Ex.: porIds('contacts', 'id,name', 'id', ids).
 *  `extra` são filtros a mais ("&status=eq.open"). Devolve todas as linhas juntas. */
export async function porIds(tabela, select, coluna, ids, { ttl = 120, extra = '', lote = 80 } = {}) {
  const unicos = [...new Set((ids || []).filter(Boolean))];
  const partes = [];
  for (let i = 0; i < unicos.length; i += lote) partes.push(get(`${tabela}?select=${select}&${coluna}=in.(${unicos.slice(i, i + lote).join(',')})${extra}`, { ttl, todas: true }));
  return (await Promise.all(partes)).flat();
}

/** Id do usuário do CRM usado pelo painel (o mesmo do Oráculo). Só o id, nunca o token. */
export async function quemSou() { await token(); return { user_id: sessao?.user_id || null }; }

/** Esvazia o cache (uso do integrador e do teste). */
export const limparCache = () => cache.clear();
