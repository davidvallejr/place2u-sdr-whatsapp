// Busca por significado (embeddings da OpenAI): escolhe framework e case pelo sentido da conversa, não por palavra-chave.
// Cada texto vira um vetor uma única vez (cache em embeddings.json, chave = hash do texto). Os vetores da OpenAI vêm normalizados: cosseno = produto escalar.
// Sem chave ou com erro de rede, tudo devolve null e o Oráculo segue com as regras por palavra.
// Teste: node semantica.mjs --autoteste (offline, sem rede)
import fs from 'node:fs';
import crypto from 'node:crypto';

export const cos = (a, b) => { if (!a || !b || a.length !== b.length) return 0; let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const chaveDe = t => crypto.createHash('sha1').update(t).digest('hex').slice(0, 20);

export function criar({ chave, arquivo, modelo = 'text-embedding-3-small', log = () => {}, buscar = globalThis.fetch }) {
  let cache = {}; try { cache = JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch { }
  let sujo = false;
  const salvar = () => { if (!sujo || !arquivo) return; try { fs.writeFileSync(arquivo + '.tmp', JSON.stringify(cache)); fs.renameSync(arquivo + '.tmp', arquivo); sujo = false; } catch (e) { log({ ev: 'erro_embeddings_salvar', erro: String(e).slice(0, 120) }); } };
  /** Vetores dos textos (mesma ordem). Faltando no cache, pede à OpenAI em lotes de 100. Erro: null nos que faltaram. */
  async function vetores(textos, { gravar = true } = {}) {
    const ts = textos.map(t => String(t || '').slice(0, 6000)), faltam = [...new Set(ts.filter(t => t && !cache[chaveDe(t)]))];
    if (faltam.length && chave) {
      for (let i = 0; i < faltam.length; i += 100) {
        const lote = faltam.slice(i, i + 100);
        try {
          const r = await buscar('https://api.openai.com/v1/embeddings', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + chave }, body: JSON.stringify({ model: modelo, input: lote }), signal: AbortSignal.timeout(20_000) });
          if (!r.ok) throw new Error('embeddings ' + r.status + ' ' + (await r.text()).slice(0, 120));
          const j = await r.json(); j.data.forEach((d, k) => { cache[chaveDe(lote[k])] = d.embedding.map(x => Math.round(x * 1e5) / 1e5); }); if (gravar) sujo = true;
        } catch (e) { log({ ev: 'erro_embeddings', erro: String(e).slice(0, 160) }); break; }
      }
      if (gravar) salvar();
    }
    return ts.map(t => (t && cache[chaveDe(t)]) || null);
  }
  return { ativo: !!chave, vetores, vetor: async t => (await vetores([t], { gravar: false }))[0] };
}

/** Melhor item por similaridade: itens = [{ id, vec }]; devolve { id, sim } acima do mínimo, ou null. */
export function melhor(vec, itens, { minimo = 0.3, excluir = new Set() } = {}) {
  if (!vec) return null; let best = null;
  for (const it of itens) { if (!it.vec || excluir.has(it.id)) continue; const s = cos(vec, it.vec); if (s >= minimo && (!best || s > best.sim)) best = { id: it.id, sim: Math.round(s * 1000) / 1000 }; }
  return best;
}

if (process.argv[1]?.endsWith('semantica.mjs') && process.argv.includes('--autoteste')) {
  let falhas = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) falhas++; };
  const n = v => { const s = Math.hypot(...v); return v.map(x => x / s); };
  ok(Math.abs(cos(n([1, 0]), n([1, 0])) - 1) < 1e-9 && Math.abs(cos(n([1, 0]), n([0, 1]))) < 1e-9, 'cosseno: igual = 1, ortogonal = 0');
  const itens = [{ id: 'estoque', vec: n([1, 0.1, 0]) }, { id: 'ads', vec: n([0, 1, 0.1]) }, { id: 'caixa', vec: n([0.1, 0, 1]) }];
  ok(melhor(n([0.9, 0.2, 0]), itens)?.id === 'estoque', 'escolhe o mais parecido');
  ok(melhor(n([0.9, 0.2, 0]), itens, { excluir: new Set(['estoque']) })?.id !== 'estoque', 'não repete o que o lead já viu');
  ok(melhor(n([-1, -1, -1]), itens) === null, 'nada parecido o bastante: null (cai na regra por palavra/ordem padrão)');
  const tmp = '/tmp/emb-teste.json'; fs.rmSync(tmp, { force: true });
  let chamadas = 0; const falso = async (_u, o) => { chamadas++; const inp = JSON.parse(o.body).input; return { ok: true, json: async () => ({ data: inp.map((t, i) => ({ embedding: n([t.length, i + 1, 1]) })) }) }; };
  const s = criar({ chave: 'x', arquivo: tmp, buscar: falso });
  const v1 = await s.vetores(['abc', 'abcd']); const v2 = await s.vetores(['abc']);
  ok(v1.every(Boolean) && v2[0] && chamadas === 1, 'cache: o mesmo texto não é pedido duas vezes');
  ok(fs.existsSync(tmp), 'cache gravado em arquivo');
  const semChave = criar({ chave: '', arquivo: null }); ok((await semChave.vetor('x')) === null, 'sem chave: null (Oráculo segue sem semântica)');
  console.log(falhas ? `\nSEMÂNTICA: ${falhas} falharam.` : '\nSEMÂNTICA: todas as verificações passaram.'); process.exit(falhas ? 1 : 0);
}
