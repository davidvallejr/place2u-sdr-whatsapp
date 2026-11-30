// Place Parcela · Pix: BR Code estático (chave da Place2u) e Pix dinâmico do Mercado Pago. Funções puras + adaptador MP (fetch injetável).
// Baseado no VallePay do Litoral (packages/domain/src/carne.ts e vallepay/mercadopago.ts). Teste: node pix.mjs --autoteste
import crypto from 'node:crypto';

const campo = (id, v) => `${id}${String(v.length).padStart(2, '0')}${v}`;
const ascii = (s, max) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, max);
export function crc16(payload) {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(payload)) { crc ^= b << 8; for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
/** Chave: CPF/CNPJ com máscara viram só dígitos; e-mail minúsculo; telefone +55. */
export function normalizarChave(c) {
  c = String(c || '').replace(/\(.*\)/, '').trim(); const d = c.replace(/\D/g, '');
  if (/@/.test(c)) return c.toLowerCase();
  if (c.startsWith('+')) return '+' + d;
  if (/^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/.test(c) || /^\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}$/.test(c)) return d;
  return c;
}
export function pixCopiaECola({ chave, nome, cidade, valor, txid, descricao }) {
  const conta = campo('00', 'br.gov.bcb.pix') + campo('01', normalizarChave(chave)) + (descricao ? campo('02', ascii(descricao, 40)) : '');
  const tx = String(txid || '***').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const p = campo('00', '01') + campo('26', conta) + campo('52', '0000') + campo('53', '986') + (valor > 0 ? campo('54', valor.toFixed(2)) : '') + campo('58', 'BR') + campo('59', ascii(nome, 25) || 'PLACE2U') + campo('60', ascii(cidade, 15) || 'SANTOS') + campo('62', campo('05', tx)) + '6304';
  return p + crc16(p);
}

// ---------- Mercado Pago ----------
const dataMP = ms => { const d = new Date(ms - 3 * 3600_000); return d.toISOString().replace('Z', '').replace(/\.\d+$/, '.000') + '-03:00'; };
export const statusMP = s => ({ approved: 'pago', authorized: 'pago', pending: 'pendente', in_process: 'pendente', rejected: 'falhou', cancelled: 'cancelado', refunded: 'estornado', charged_back: 'estornado' }[s] || 'pendente');
export function corpoPix({ valor, descricao, referencia, email, nome, documento, notificacao, expiraMs }) {
  const [first_name, ...resto] = String(nome || '').trim().split(/\s+/); const doc = String(documento || '').replace(/\D/g, '');
  return {
    transaction_amount: Math.round(valor * 100) / 100, description: descricao, payment_method_id: 'pix', external_reference: referencia,
    date_of_expiration: dataMP(expiraMs), payer: { email, first_name, last_name: resto.join(' ') || first_name, ...(doc.length === 11 || doc.length === 14 ? { identification: { type: doc.length === 11 ? 'CPF' : 'CNPJ', number: doc } } : {}) },
    ...(notificacao && notificacao.startsWith('https://') ? { notification_url: notificacao } : {}),
  };
}
export const lerPix = d => ({ id: String(d.id), status: statusMP(d.status), copia_cola: d.point_of_interaction?.transaction_data?.qr_code || null, qr_base64: d.point_of_interaction?.transaction_data?.qr_code_base64 || null, referencia: d.external_reference || null });
export async function criarPixMP(token, corpo, chaveIdem, f = fetch) {
  const r = await f('https://api.mercadopago.com/v1/payments', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Idempotency-Key': chaveIdem }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(20_000) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`Mercado Pago ${r.status}: ${d.message || JSON.stringify(d).slice(0, 200)}`); return lerPix(d);
}
export async function consultarMP(token, id, f = fetch) {
  const r = await f(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`Mercado Pago ${r.status}`); return lerPix(d);
}
/** Assinatura do webhook (x-signature "ts=..,v1=.."): HMAC-SHA256 de "id:{data.id};request-id:{x-request-id};ts:{ts};". */
export function assinaturaOk(segredo, { xSignature, xRequestId, dataId }) {
  const p = Object.fromEntries(String(xSignature || '').split(',').map(x => x.trim().split('=')));
  if (!p.ts || !p.v1) return false;
  const esperado = crypto.createHmac('sha256', segredo).update(`id:${String(dataId).toLowerCase()};request-id:${xRequestId};ts:${p.ts};`).digest('hex');
  try { return crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(p.v1)); } catch { return false; }
}

if (process.argv[1]?.endsWith('pix.mjs') && process.argv.includes('--autoteste')) {
  let f = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) f++; };
  const br = pixCopiaECola({ chave: '34.243.829/0001-37 (CNPJ)', nome: 'Place2u', cidade: 'Santos', valor: 960, txid: 'PP123' });
  ok(br.includes('011434243829000137') && br.includes('5406960.00') && /6304[0-9A-F]{4}$/.test(br), 'BR Code com CNPJ só dígitos, valor e CRC');
  ok(crc16('123456789') === '29B1', 'CRC16-CCITT confere com o vetor padrão');
  const c = corpoPix({ valor: 548.571, descricao: 'x', referencia: 'r', email: 'a@b.com', nome: 'Ana Maria Silva', documento: '123.456.789-09', notificacao: 'http://x', expiraMs: Date.parse('2026-12-01T12:00:00Z') });
  ok(c.transaction_amount === 548.57 && c.payer.last_name === 'Maria Silva' && c.payer.identification.type === 'CPF' && !c.notification_url && c.date_of_expiration === '2026-12-01T09:00:00.000-03:00', 'corpo do Pix do MP');
  const seg = 's3', ts = '1700000000', v1 = crypto.createHmac('sha256', seg).update('id:123;request-id:abc;ts:1700000000;').digest('hex');
  ok(assinaturaOk(seg, { xSignature: `ts=${ts},v1=${v1}`, xRequestId: 'abc', dataId: '123' }) && !assinaturaOk(seg, { xSignature: `ts=${ts},v1=00`, xRequestId: 'abc', dataId: '123' }), 'assinatura do webhook');
  console.log(f ? `\nPIX: ${f} falharam` : '\nPIX: todas as verificações passaram'); process.exit(f ? 1 : 0);
}
