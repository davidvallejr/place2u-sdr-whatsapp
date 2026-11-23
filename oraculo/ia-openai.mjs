// Conector OpenAI com o mesmo contrato de saída do `claude -p --output-format json` (o Oráculo não muda):
// lê do stdin { model, system, prompt, schema, web, effort } e imprime { is_error, result, structured_output, total_cost_usd, duration_ms }.
// Usa a Responses API com saída em JSON pelo esquema (e a busca na web quando web=true). Chave: OPENAI_API_KEY.
// Uso direto (teste): echo '{"prompt":"diga oi","schema":"{...}"}' | node ia-openai.mjs
import fs from 'node:fs';

const t0 = Date.now(), sai = o => { process.stdout.write(JSON.stringify({ duration_ms: Date.now() - t0, ...o })); };
const PRECO = { in: +process.env.OPENAI_PRECO_IN || 1.25, out: +process.env.OPENAI_PRECO_OUT || 10 }; // US$ por milhão de tokens (estimativa)

async function main() {
  const p = JSON.parse(fs.readFileSync(0, 'utf8'));
  const key = process.env.OPENAI_API_KEY; if (!key) return sai({ is_error: true, result: 'sem OPENAI_API_KEY' });
  let schema = null; try { schema = p.schema ? JSON.parse(p.schema) : null; } catch { return sai({ is_error: true, result: 'esquema inválido' }); }
  const corpo = {
    model: p.model || process.env.OPENAI_MODELO || 'gpt-5.4',
    instructions: p.system || undefined,
    input: p.prompt,
    ...(schema ? { text: { format: { type: 'json_schema', name: 'resposta', schema, strict: false } } } : {}),
    ...(p.web ? { tools: [{ type: 'web_search' }] } : {}),
    ...(/^(gpt-5|o\d)/.test(p.model || process.env.OPENAI_MODELO || 'gpt-5.4') ? { reasoning: { effort: p.effort || process.env.OPENAI_ESFORCO || 'low' } } : {}),
  };
  let ultimo = '';
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(p.web ? 300_000 : 180_000) }).catch(e => ({ ok: false, status: 0, text: async () => String(e) }));
    if (!r.ok) { ultimo = `OpenAI ${r.status}: ${(await r.text()).slice(0, 300)}`; if ([429, 500, 502, 503, 0].includes(r.status)) { await new Promise(ok => setTimeout(ok, 3000 * (tentativa + 1))); continue; } if (p.web && r.status === 400 && corpo.tools) { delete corpo.tools; continue; } break; }
    const d = await r.json();
    const texto = d.output_text || (d.output || []).flatMap(o => o.content || []).filter(c => c.type === 'output_text').map(c => c.text).join('');
    const u = d.usage || {}, cache = u.input_tokens_details?.cached_tokens || 0, custo = (((u.input_tokens || 0) - cache) * PRECO.in + cache * PRECO.in * 0.1 + (u.output_tokens || 0) * PRECO.out) / 1e6; // parte em cache custa 10%
    if (process.env.IA_DEBUG) process.stderr.write(JSON.stringify({ tokens_in: u.input_tokens, cache, tokens_out: u.output_tokens, raciocinio: u.output_tokens_details?.reasoning_tokens }) + '\n');
    if (!schema) return sai({ is_error: false, result: texto, total_cost_usd: custo });
    try { return sai({ is_error: false, result: texto, structured_output: JSON.parse(texto.replace(/^```json|```$/g, '').trim()), total_cost_usd: custo }); }
    catch { ultimo = 'resposta da OpenAI sem JSON válido: ' + texto.slice(0, 200); }
  }
  sai({ is_error: true, result: ultimo || 'falha na OpenAI' });
}
main().catch(e => sai({ is_error: true, result: String(e?.message || e).slice(0, 300) }));
