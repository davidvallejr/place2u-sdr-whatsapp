const numBR = t => Number(String(t).replace(/\./g, '').replace(',', '.'));
const src = (await import('node:fs')).readFileSync('new URL('../oraculo.mjs', import.meta.url)', 'utf8');
const fn = src.slice(src.indexOf('function contaConfere(txt) {'), src.indexOf('\n}\n', src.indexOf('function contaConfere(txt) {')) + 2);
const contaConfere = new Function('numBR', fn + '; return contaConfere;')(numBR);
const casos = [
  ['8.000 ÷ 10.000 × 100 = 80%', true], ['10 ÷ 100 = 10% de margem', true], ['30 + 20 + 10 = 60 vendas e 1.000 + 800 + 700 = 2.500 visitas: 60 ÷ 2.500 = 2,4%', true],
  ['4 ÷ 400 = 1%', true], ['20.000 − 2.000 − 10.000 = 8.000 de caixa', true], ['1 ÷ (0,20 − 0,10) = 1 ÷ 0,10 = 10', true], ['(100 − 80) ÷ 100 = 0,20, ou seja, 20% de margem', true],
  ['200 ÷ 10 = 25', false], ['30 + 20 + 10 = 70', false], ['10 ÷ 100 = 15%', false], ['R$ 59,90 × 8 = R$ 479,20', true], ['Margem R$ 20 − R$ 25 de Ads = R$ 5 de prejuízo', true],
];
let f = 0; for (const [t, esp] of casos) { const r = contaConfere(t); console.log(r === esp ? 'ok    ' : 'FALHOU', r, '|', t); if (r !== esp) f++; } console.log(f ? f + ' falharam' : 'todas certas');
const ex = [];
const errados = ex.filter(t => !contaConfere(t)); console.log(`\n${ex.length} descartados antes · ${ex.length - errados.length} estavam certos · ${errados.length} continuam reprovados:`); for (const t of errados) console.log('  ✗', t);
