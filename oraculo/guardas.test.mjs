import test from 'node:test';
import assert from 'node:assert/strict';
import { contarEmojis, umEmoji } from './guardas.mjs';

test('mantém o primeiro emoji e tira os demais', () => {
  assert.equal(umEmoji('Boa 😊 Consigo te ajudar nisso 🚀 Amanhã 10h ou quinta 15h? 😉'), 'Boa 😊 Consigo te ajudar nisso Amanhã 10h ou quinta 15h?');
  assert.equal(contarEmojis(umEmoji('🔥🔥🔥 bora')), 1);
});
test('não mexe em mensagem com um emoji ou nenhum', () => {
  for (const t of ['Anotado, terça às 15h.', 'Boa, tu voltou na hora certa 🙂', 'R$ 16 mil pra 49 mil em 4 meses: 1) terça 10h ou 2) quinta 15h?']) assert.equal(umEmoji(t), t);
});
test('sequência composta conta como um emoji só (pele, ZWJ, bandeira)', () => {
  assert.equal(contarEmojis('👍🏽'), 1);
  assert.equal(contarEmojis('👨‍👩‍👧'), 1);
  assert.equal(contarEmojis('🇧🇷'), 1);
  assert.equal(umEmoji('Fechado 👍🏽 até já 👨‍👩‍👧'), 'Fechado 👍🏽 até já');
});
test('preserva quebras de linha e não deixa espaço antes de pontuação', () => {
  assert.equal(umEmoji('Oi 😊\nTudo certo 🙌, bora?'), 'Oi 😊\nTudo certo, bora?');
  assert.equal(umEmoji(null), '');
});
