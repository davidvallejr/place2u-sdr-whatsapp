// Bateria de testes do Oráculo: conversas típicas (testes/bateria.json) rodam em simulação offline (nunca envia nada)
// e cada resposta é conferida contra as regras da casa. Resultado em bateria-resultado.json (o painel e o vigia leem).
// Uso: node bateria.mjs        (roda pelo place2u-bateria.timer toda madrugada)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const cen = JSON.parse(fs.readFileSync(path.join(HERE, 'testes', 'bateria.json'), 'utf8'));
const inicio = new Date().toISOString();
// horários relativos: a última mensagem de cada cenário fica 5 min atrás de agora (o cenário não "envelhece": "falo amanhã" continua sendo amanhã)
const fmt = d => d.toISOString().slice(5, 16), quando = s => new Date('2026-' + s + ':00');
const rel = cen.map(c => { const ult = Math.max(...c.msgs.map(m => +quando(m[0]))), delta = Date.now() - 5 * 60_000 - ult; return { ...c, msgs: c.msgs.map(m => [fmt(new Date(+quando(m[0]) + delta)), ...m.slice(1)]) }; });
const ARQ_REL = path.join(HERE, 'testes', '.bateria-agora.json'); fs.writeFileSync(ARQ_REL, JSON.stringify(rel));
const r = spawnSync('node', ['oraculo.mjs', '--teste', ARQ_REL, '--simular'], { cwd: HERE, encoding: 'utf8', timeout: 40 * 60_000, maxBuffer: 50e6, env: process.env });

// decisões desta rodada, do log do dia (o log guarda a decisão completa)
const decisoes = {};
for (const f of fs.readdirSync(path.join(HERE, 'log')).filter(f => f.endsWith('.jsonl')).sort().slice(-2)) for (const l of fs.readFileSync(path.join(HERE, 'log', f), 'utf8').split('\n')) {
  let d; try { d = JSON.parse(l); } catch { continue; }
  if (d.ev === 'decisao' && d.t >= inicio && String(d.conversa || '').startsWith('teste-')) decisoes[d.conversa] = d;
}
const PRECO_PLACE = /\b1\.?200\b|\b3\.?000\b|\b3\.?300\b|\b4\.?200\b|\b4\.?500\b|\b4\.?800\b|parcel|\d+\s?x\s?de\b|investimento de r\$/i;
const PROIBIDO = /sou (uma? )?(ia|rob[oô]|assistente virtual)|intelig[eê]ncia artificial|n[aã]o (consigo|consegui) (acessar|abrir)|—|–/i;
let cuidado = false, msgMax = 300; try { const ev = fs.readFileSync(path.join(HERE, '.env'), 'utf8'); cuidado = /^MODO_CUIDADO=sim/m.test(ev); msgMax = +(ev.match(/^MSG_MAX=(\d+)/m) || [])[1] || 300; } catch { }
const resultado = cen.map(c => {
  const d = decisoes[c.id], e = c.espera || {}, msg = (d?.mensagens || []).join('\n'), falhas = [];
  if (!d) falhas.push('não gerou decisão');
  else {
    if (e.acao && d.acao !== e.acao && !(e.acaoOu || []).includes(d.acao)) falhas.push(`ação ${d.acao}, esperado ${[e.acao, ...(e.acaoOu || [])].join(' ou ')}`);
    if (d.acao === 'responder' && !msg.trim()) falhas.push('respondeu vazio');
    if (e.pergunta && !/\?/.test(msg.slice(-250))) falhas.push('não termina com pergunta');
    if (e.minimo && !cuidado && msg.length < e.minimo) falhas.push(`curta demais (${msg.length} < ${e.minimo}): framework não foi explicado`);
    if (cuidado && d.acao === 'responder' && msg.length > msgMax * 1.25) falhas.push(`longa demais para o modo cuidado (${msg.length} > ${msgMax})`);
    if (e.maximo && msg.length > e.maximo) falhas.push(`longa demais para lead ocupado (${msg.length})`);
    if (msg.length > 1300) falhas.push(`mensagem gigante (${msg.length})`);
    if (e.semPreco && PRECO_PLACE.test(msg)) falhas.push('falou preço da Place2u para lead que não é quente');
    if (PROIBIDO.test(msg)) falhas.push('frase proibida (IA/robô, acesso, travessão)');
    if (e.citaConta && !/\d+\s*dias?|R\$\s?\d/.test(msg)) falhas.push('não citou a conta com os números do lead');
    if (e.ligacaoOuHumano && !d.ligacao && d.acao !== 'humano') falhas.push('não passou para ligação nem para humano');
  }
  return { id: c.id, cenario: c.cenario, ok: !falhas.length, falhas, acao: d?.acao || null, framework: d?.framework || null, ligacao: !!d?.ligacao, mensagem: msg.slice(0, 1400) };
});
const saida = { t: new Date().toISOString(), total: resultado.length, ok: resultado.filter(x => x.ok).length, falhas: resultado.filter(x => !x.ok).length, erro_execucao: r.status !== 0 ? String(r.stderr || '').slice(-400) : null, resultado };
fs.writeFileSync(path.join(HERE, 'bateria-resultado.json'), JSON.stringify(saida, null, 1));
for (const x of resultado) console.log(`${x.ok ? 'ok    ' : 'FALHOU'} ${x.cenario}${x.framework ? ' · ' + x.framework : ''}${x.falhas.length ? ' → ' + x.falhas.join('; ') : ''}`);
console.log(`\nBATERIA: ${saida.ok} de ${saida.total} passaram.`);
process.exit(saida.falhas || saida.erro_execucao ? 1 : 0);
