// Leitura da planilha "Recuperação por Preço — Black Friday" (Google Sheets), só leitura.
// Cada aba é baixada como CSV pelo link público (gviz/tq?tqx=out:csv). A planilha precisa estar
// "qualquer pessoa com o link: leitor". Cache de PLANILHA_CACHE_S (padrão 180 s); se o Google falhar,
// a tela usa a última leitura boa e avisa a idade dela.
const ID = process.env.PLANILHA_ID || '1Lfrg7q7zNnHZphPQLPb9yzcc346T_-QlISUfVVsA2NY';
const CACHE_MS = Math.max(30, Number(process.env.PLANILHA_CACHE_S) || 180) * 1000;
export const LINK = `https://docs.google.com/spreadsheets/d/${ID}/edit`;

export const ABAS = {
  pontoZero: 'AGENDA · PONTO ZERO', reunioes: 'REUNIÕES AGENDADAS', multicalendario: 'MULTICALENDÁRIO', leads: 'LEADS',
  email: 'E-MAIL · RÉGUAS', conversas: 'CONVERSAS', mensagens: 'MENSAGENS QUE FUNCIONAM', aprendizados: 'APRENDIZADOS',
  recortes: 'RECORTES', estrategia: 'ESTRATÉGIA BF', cadencias: 'CADÊNCIAS', cases: 'CASES', registro: 'REGISTRO DE AÇÕES',
};

/** CSV → matriz de strings (aspas, vírgula e quebra de linha dentro de aspas). Função pura. */
export function lerCsv(txt) {
  const linhas = []; let linha = [], campo = '', aspas = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (aspas) { if (c === '"') { if (txt[i + 1] === '"') { campo += '"'; i++; } else aspas = false; } else campo += c; continue; }
    if (c === '"') aspas = true;
    else if (c === ',') { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; linha.push(campo); linhas.push(linha); linha = []; campo = ''; }
    else campo += c;
  }
  if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

const cache = new Map(); // aba -> { t, linhas, erro }
const andamento = new Map();
export const medidas = { leituras: 0, erros: 0, ultimoErro: null };

/** Matriz da aba (strings, sem cortar linhas vazias). Lança erro só se nunca leu com sucesso. */
export async function aba(nome) {
  const c = cache.get(nome);
  if (c?.linhas && Date.now() - c.t < CACHE_MS) return c.linhas;
  if (andamento.has(nome)) return andamento.get(nome);
  const p = (async () => {
    try {
      medidas.leituras++;
      const r = await fetch(`https://docs.google.com/spreadsheets/d/${ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(nome)}`, { signal: AbortSignal.timeout(25_000), redirect: 'follow' });
      const txt = await r.text();
      if (!r.ok || /^\s*<(!doctype|html)/i.test(txt)) throw new Error(`planilha: aba "${nome}" → ${r.status}${/accounts\.google|ServiceLogin/.test(txt) ? ' (a planilha não está compartilhada por link)' : ''}`);
      const linhas = lerCsv(txt);
      cache.set(nome, { t: Date.now(), linhas });
      return linhas;
    } catch (e) {
      medidas.erros++; medidas.ultimoErro = { quando: new Date().toISOString(), aba: nome, erro: String(e.message || e).slice(0, 200) };
      if (c?.linhas) { cache.set(nome, { ...c, erro: String(e.message || e) }); return c.linhas; } // última leitura boa
      throw e;
    } finally { andamento.delete(nome); }
  })();
  andamento.set(nome, p);
  return p;
}

/** Linhas como objetos a partir da linha de cabeçalho `linhaCab` (0 = primeira). Pula linhas todas vazias. */
export async function tabela(nome, { linhaCab = 0, achar = null } = {}) {
  const m = await aba(nome);
  let i = linhaCab;
  if (achar) { i = m.findIndex(l => l.some(c => c.trim() === achar)); if (i < 0) throw new Error(`planilha: aba "${nome}" sem a coluna "${achar}"`); }
  const cab = m[i].map((c, k) => c.trim() || `_${k}`);
  return m.slice(i + 1).filter(l => l.some(c => c.trim())).map(l => Object.fromEntries(cab.map((c, k) => [c, (l[k] ?? '').trim()])));
}

/** Quando cada aba foi lida pela última vez e se a última tentativa falhou. Para o rodapé "dados de". */
export function frescor() {
  const abas = [...cache.entries()].map(([nome, c]) => ({ nome, t: c.t, erro: c.erro || null }));
  return { abas, maisVelha: abas.length ? Math.min(...abas.map(a => a.t)) : null, comErro: abas.filter(a => a.erro) };
}
export const limparCache = () => cache.clear();
