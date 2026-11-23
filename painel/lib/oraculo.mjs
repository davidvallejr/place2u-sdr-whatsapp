// Leitores dos arquivos do Oráculo (estado da operação). Só leitura. Nada aqui devolve senha, token ou chave.
// Caminhos: ORACULO_DIR e EMAIL_DIR (variáveis de ambiente) ou, por padrão, as pastas irmãs ../oraculo e ../email-bf.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PAINEL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ORACULO_DIR = path.resolve(process.env.ORACULO_DIR || process.env.RADAR_DIR || path.join(PAINEL_DIR, '..', 'oraculo'));
export const EMAIL_DIR = path.resolve(process.env.EMAIL_DIR || path.join(PAINEL_DIR, '..', 'email-bf'));
export const DADOS_DIR = path.resolve(process.env.PAINEL_DADOS || path.join(PAINEL_DIR, 'dados'));
export const TZ = 'America/Sao_Paulo';

/** Dia em Brasília no formato AAAA-MM-DD. */
export const diaSP = (quando = new Date()) => new Date(quando).toLocaleDateString('en-CA', { timeZone: TZ });

// ---------- cache por data de modificação ----------
const memo = new Map(); // caminho -> { chave: mtime+tamanho, valor }
function comMtime(arq, ler, seFalta) {
  let st; try { st = fs.statSync(arq); } catch { return typeof seFalta === 'function' ? seFalta() : seFalta; }
  const chave = st.mtimeMs + ':' + st.size, c = memo.get(arq);
  if (c && c.chave === chave) return c.valor;
  const valor = ler(arq, st); memo.set(arq, { chave, valor });
  return valor;
}
const texto = (arq, seFalta = '') => comMtime(arq, a => fs.readFileSync(a, 'utf8'), seFalta);
const json = (arq, seFalta = null) => comMtime(arq, a => JSON.parse(fs.readFileSync(a, 'utf8')), seFalta);
const mtime = arq => { try { return fs.statSync(arq).mtime.toISOString(); } catch { return null; } };
function dentro(base, nome) { // nome de arquivo vindo da URL: nunca sai da pasta
  const alvo = path.resolve(base, String(nome || ''));
  if (alvo !== base && !alvo.startsWith(base + path.sep)) throw new Error('arquivo fora da pasta permitida');
  return alvo;
}
function* linhasDe(arq) { // lê linha a linha, sem carregar o arquivo inteiro como uma string só
  const fd = fs.openSync(arq, 'r'), buf = Buffer.alloc(64 * 1024); let resto = '', n;
  const dec = new TextDecoder('utf-8');
  try {
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      const partes = (resto + dec.decode(buf.subarray(0, n), { stream: true })).split('\n');
      resto = partes.pop();
      yield* partes;
    }
    if (resto) yield resto;
  } finally { fs.closeSync(fd); }
}
function csv(arq) { // CSV simples com aspas; primeira linha é o cabeçalho
  return comMtime(arq, a => {
    const linhas = []; let campo = '', linha = [], aspas = false;
    const t = fs.readFileSync(a, 'utf8').replace(/^﻿/, '');
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (aspas) { if (ch === '"' && t[i + 1] === '"') { campo += '"'; i++; } else if (ch === '"') aspas = false; else campo += ch; }
      else if (ch === '"') aspas = true;
      else if (ch === ',') { linha.push(campo); campo = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; linha.push(campo); campo = ''; if (linha.some(x => x !== '')) linhas.push(linha); linha = []; }
      else campo += ch;
    }
    if (campo !== '' || linha.length) { linha.push(campo); if (linha.some(x => x !== '')) linhas.push(linha); }
    const [cab = [], ...resto] = linhas;
    return resto.map(l => Object.fromEntries(cab.map((c, i) => [c.trim(), l[i] ?? ''])));
  }, []);
}

// ---------- estado ----------
/** estado.json do Oráculo, sem a sessão do CRM (token). Objeto vazio se o arquivo não existe. */
export function estado() {
  return comMtime(path.join(ORACULO_DIR, 'estado.json'), a => { const { sessao, ...resto } = JSON.parse(fs.readFileSync(a, 'utf8')); return resto; }, {});
}
/** Arquivos de pausa na pasta do Oráculo e os sinais de vida (datas de modificação). */
export function pausas() {
  const ler = n => { try { return fs.readFileSync(path.join(ORACULO_DIR, n), 'utf8').trim(); } catch { return null; } };
  const p = ler('PAUSADO'), r = ler('PAUSADO-RISCO'), a = ler('PAUSADO-ABORDAGEM');
  return {
    pausado: p !== null, pausadoRisco: r !== null, textoRisco: r || '', pausadoAbordagem: a !== null && !(a && new Date(a) < new Date()), abordagemAte: a || null,
    sinais: { estado: mtime(path.join(ORACULO_DIR, 'estado.json')), saida: mtime(path.join(ORACULO_DIR, 'log', 'stdout.log')), log: mtime(arquivoLog(diaUTC())) },
  };
}

// ---------- log ----------
// O Oráculo nomeia o arquivo pelo dia em UTC; por isso aqui se filtra pelo campo `t` de cada linha, não pelo nome.
const diaUTC = (d = new Date()) => new Date(d).toISOString().slice(0, 10);
const arquivoLog = dia => path.join(ORACULO_DIR, 'log', dia + '.jsonl');
function eventosDoArquivo(dia) {
  return comMtime(arquivoLog(dia), a => { const evs = []; for (const l of linhasDe(a)) { if (!l) continue; try { evs.push(JSON.parse(l)); } catch { /* linha cortada */ } } return evs; }, []);
  // ponytail: relê o arquivo do dia inteiro quando ele muda (hoje menos de 1 MB por dia); se passar de dezenas de MB, ler só o trecho novo
}
/** Eventos do log dos últimos `dias` dias (Brasília), do mais antigo ao mais novo.
 *  opts.ev: nome ou lista de nomes de evento para filtrar (ex.: 'decisao'). opts.desde: Date ou ISO para cortar. */
export function log(dias = 1, { ev = null, desde = null } = {}) {
  const inicio = desde ? new Date(desde) : new Date(new Date(diaSP(Date.now() - (Math.max(1, dias) - 1) * 864e5) + 'T00:00:00-03:00'));
  const quais = ev ? new Set([].concat(ev)) : null, saida = [];
  for (let d = new Date(inicio.getTime()); diaUTC(d) <= diaUTC(); d = new Date(d.getTime() + 864e5)) {
    for (const e of eventosDoArquivo(diaUTC(d))) if ((!quais || quais.has(e.ev)) && new Date(e.t) >= inicio) saida.push(e);
  }
  return saida;
}
/** Eventos de hoje (Brasília). */
export const logHoje = (opts) => log(1, opts);
/** Dias que têm arquivo de log (AAAA-MM-DD, em UTC), em ordem. */
export const diasDeLog = () => { try { return fs.readdirSync(path.join(ORACULO_DIR, 'log')).filter(f => /^\d{4}-\d\d-\d\d\.jsonl$/.test(f)).map(f => f.slice(0, 10)).sort(); } catch { return []; } };

// ---------- arquivos soltos ----------
/** aprendizados.json (objeto) ou null. */
export const aprendizados = () => json(path.join(ORACULO_DIR, 'aprendizados.json'));
/** Participação do Oráculo por lead: { 'c:<contact_id>' | 't:<telefone>': { contact_id, telefone, primeiro, ultimo, tipos: { tipo: n } } }. */
export const participacao = () => json(path.join(ORACULO_DIR, 'participacao.json'), {}) || {};
/** Texto de aprendizados.md, agendamentos.md e risco.md ('' se não existe). */
export const aprendizadosTexto = () => texto(path.join(ORACULO_DIR, 'aprendizados.md'));
export const agendamentos = () => texto(path.join(ORACULO_DIR, 'agendamentos.md'));
export const risco = () => texto(path.join(ORACULO_DIR, 'risco.md'));
/** persona.md do Oráculo (as regras comerciais que valem). */
export const persona = () => texto(path.join(ORACULO_DIR, 'persona.md'));
/** fila.csv e fila-40k.csv como lista de objetos (chaves = cabeçalho do CSV). */
export const fila = () => csv(path.join(ORACULO_DIR, 'fila.csv'));
export const fila40k = () => csv(path.join(ORACULO_DIR, 'fila-40k.csv'));
/** Linhas pendentes de envio para a planilha BF (planilha-pendente.jsonl). */
export const planilhaPendente = () => comMtime(path.join(ORACULO_DIR, 'planilha-pendente.jsonl'), a => { const l = []; for (const x of linhasDe(a)) { if (x) try { l.push(JSON.parse(x)); } catch { } } return l; }, []);
/** Cases do Oráculo (conhecimento/cases.tsv): lista de objetos pelo cabeçalho; sem cabeçalho, colunas c0, c1... */
export const cases = () => comMtime(path.join(ORACULO_DIR, 'conhecimento', 'cases.tsv'), a => fs.readFileSync(a, 'utf8').split('\n').filter(Boolean).map(l => l.split('\t')), []);

function listar(pasta, filtro = () => true) {
  try {
    return fs.readdirSync(pasta, { withFileTypes: true }).filter(d => d.isFile() && !d.name.startsWith('.') && filtro(d.name)).map(d => {
      const st = fs.statSync(path.join(pasta, d.name));
      return { arquivo: d.name, bytes: st.size, modificado: st.mtime.toISOString() };
    }).sort((a, b) => a.arquivo.localeCompare(b.arquivo));
  } catch { return []; }
}
const tituloMd = (t, padrao) => (t.match(/^#\s+(.+)$/m)?.[1] || padrao).trim();

/** Arquivos de oraculo/conhecimento: [{ arquivo, titulo, bytes, modificado }]. */
export const conhecimento = () => listar(path.join(ORACULO_DIR, 'conhecimento')).map(f => ({ ...f, titulo: /\.md$/.test(f.arquivo) ? tituloMd(texto(path.join(ORACULO_DIR, 'conhecimento', f.arquivo)), f.arquivo) : f.arquivo }));
/** Texto de um arquivo de oraculo/conhecimento ('' se não existe; erro se o nome tenta sair da pasta). */
export const conhecimentoTexto = arquivo => texto(dentro(path.join(ORACULO_DIR, 'conhecimento'), arquivo));
/** Documentos de oraculo/docs (*.md): [{ arquivo, titulo, bytes, modificado }]. */
export const docs = () => listar(path.join(ORACULO_DIR, 'docs'), n => n.endsWith('.md')).map(f => ({ ...f, titulo: tituloMd(texto(path.join(ORACULO_DIR, 'docs', f.arquivo)), f.arquivo) }));
/** Texto de um documento de oraculo/docs ('' se não existe). */
export const doc = arquivo => texto(dentro(path.join(ORACULO_DIR, 'docs'), arquivo));
/** Pedidos manuais do David em oraculo/pedidos: [{ arquivo, bytes, modificado, conteudo }] (conteudo = JSON lido, ou null). */
export const pedidos = () => listar(path.join(ORACULO_DIR, 'pedidos')).map(f => ({ ...f, conteudo: f.arquivo.endsWith('.json') ? json(path.join(ORACULO_DIR, 'pedidos', f.arquivo)) : null }));

// ---------- configuração não sensível ----------
const PERMITIDAS = new Set(['CRM_URL', 'REMETENTE', 'ASSINATURA', 'ESPERA_S', 'ESPERA_MIN_S', 'ESPERA_MAX_S', 'ENVIO_GAP_MIN_S', 'ENVIO_GAP_MAX_S', 'MAX_MSG_HORA_NUMERO', 'HUMANO_MIN', 'HORA_INICIO', 'HORA_FIM', 'HORA_FIM_FDS', 'CAMPANHA_FDS', 'MAX_POR_HORA', 'MAX_POR_CONVERSA_DIA', 'MODELO', 'INTERVALO_S',
  'CLOSERS', 'CLOSERS_ORDEM', 'CLOSERS_COMERCIAL', 'CLOSERS_FORA', 'CLOSERS_INDISPONIVEIS', 'REUNIAO_BLOQUEIO_MIN', 'CAMPANHA_ATIVA', 'CAMPANHA_LEVAS_DIA', 'FOLLOWUP_H', 'MAX_FOLLOWUPS', 'FOLLOWUP_HUMANO_H', 'FOLLOWUP_LOTE', 'VARREDURA_MIN', 'BOASVINDAS', 'BOASVINDAS_LOTE', 'BOASVINDAS_ATRASO_MIN', 'BOASVINDAS_HORA_INI', 'BOASVINDAS_HORA_FIM',
  'DISPARO_POR_HORA', 'DISPARO_MAX_DIA', 'DISPARO_LOTE', 'DISPARO_INTERVALO_MIN', 'DISPARO_INSCRITOS_MIN', 'DISPARO_INSCRITOS_MAX', 'DISPARO_INSCRITOS_DIAS', 'DISPARO_INSCRITOS_GAP_MIN', 'DISPARO_INSCRITOS_GAP_MAX',
  'NUMERO_NOME', 'NUMERO_FRIO', 'LOGIN_EXCLUSIVO', 'AUDIO_VOZ', 'AUDIO_MAX_CONVERSA_DIA', 'FILA40K_LOTE', 'FILA40K_INTERVALO_MIN', 'FILA40K_DIAS_SEM_CONTATO',
  'CONSULTORIA_DIRETA', 'CONSULTORIA_BF_MES', 'MP_PRODUCAO', 'ASSESSORIA_MIN_1_CONTA', 'ASSESSORIA_MIN_2_CONTAS', 'CONSULTORIA_40K_1_CONTA', 'CONSULTORIA_40K_2_CONTAS', 'PARCELAS_ACIMA_6_MESES', 'ANCORA_PCT',
  'RISCO_ENTREGA_MIN', 'RISCO_LIMITE_FRIO', 'RISCO_LIMITE_TOTAL', 'RISCO_COOLDOWN_MIN', 'WARMUP_DIAS']);
function lerEnv(arq) {
  return comMtime(arq, a => {
    const env = {};
    for (const l of fs.readFileSync(a, 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !l.trim().startsWith('#')) env[m[1]] = m[2]; }
    return env;
  }, {});
}
/** Configuração do Oráculo que pode ir para a tela.
 *  valores: só as chaves da lista permitida. definidas: para TODAS as chaves do .env, se têm valor (true/false), sem o valor. */
export function config() {
  const env = { ...lerEnv(path.join(ORACULO_DIR, '.env.example')), ...lerEnv(path.join(ORACULO_DIR, '.env')) };
  return {
    valores: Object.fromEntries(Object.entries(env).filter(([k]) => PERMITIDAS.has(k))),
    definidas: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v !== ''])),
  };
}

/** Janela de envio do Oráculo, com os mesmos padrões do oraculo.mjs: { ini, fim, fimFds, texto }. fimFds = fim do sábado e domingo (sem HORA_FIM_FDS, vale o da semana). */
export function janela(v = config().valores) {
  const n = (k, padrao) => v[k] === undefined || v[k] === '' ? padrao : +v[k];
  const ini = n('HORA_INICIO', 8), fim = n('HORA_FIM', 21), fimFds = +v.HORA_FIM_FDS || fim;
  return { ini, fim, fimFds, texto: fimFds === fim ? `${ini}h às ${fim}h, todos os dias` : `${ini}h às ${fim}h de segunda a sexta e ${ini}h às ${fimFds}h no sábado e domingo` };
}

/** Telefones do time que recebem alerta do Oráculo (ALERTA_TELEFONE e ALERTA_PAGO_TELEFONES), só os dígitos.
 *  Serve para tirar número interno das contas. Nunca mostrar na tela. */
export function telefonesInternos() {
  const env = lerEnv(path.join(ORACULO_DIR, '.env'));
  return [env.ALERTA_TELEFONE, env.ALERTA_PAGO_TELEFONES].join(',').split(/[,;\s]+/).map(s => s.replace(/\D/g, '')).filter(s => s.length >= 8);
}

// ---------- e-mail (email-bf) ----------
/** Estado do e-mail marketing: recortes, perdidos, logs e quais chaves estão preenchidas (sem valores). */
export function emailBf() {
  const env = lerEnv(path.join(EMAIL_DIR, '.env')), exemplo = lerEnv(path.join(EMAIL_DIR, '.env.example'));
  const logs = listar(path.join(EMAIL_DIR, 'log'));
  return {
    existe: fs.existsSync(EMAIL_DIR),
    recortes: json(path.join(EMAIL_DIR, 'recortes.json')),
    perdidos: json(path.join(EMAIL_DIR, 'perdidos.json'), []),
    logs,
    /** Linhas de um log de envio (lista de objetos se for .jsonl, senão lista de textos). */
    lerLog: arquivo => { const a = dentro(path.join(EMAIL_DIR, 'log'), arquivo); try { return [...linhasDe(a)].filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return l; } }); } catch { return []; } },
    previas: listar(EMAIL_DIR, n => /^previa-.*\.html$/.test(n)).map(f => f.arquivo),
    chaves: Object.fromEntries([...new Set([...Object.keys(exemplo), ...Object.keys(env)])].map(k => [k, !!env[k]])),
    leiame: texto(path.join(EMAIL_DIR, 'README.md')),
  };
}
