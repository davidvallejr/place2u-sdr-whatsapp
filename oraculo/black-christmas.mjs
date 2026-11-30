// Black Christmas: 4 meses de consultoria, bônus aula de Liderança e Gestão Empresarial, Pix parcelado pelo VallePay (sem cartão de crédito):
// entrada hoje + o restante em Pix a cada 7, 10 ou 15 dias, o último até 7 dias antes do último encontro (total de 7 Pix).
// Funções puras: calendário dos Pix e texto da condição. Teste: node black-christmas.mjs --autoteste
const DIA = 864e5;
const isoSP = t => new Date(t - 3 * 3600_000).toISOString().slice(0, 10);
export const reaisCurto = v => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const br = iso => iso.split('-').reverse().slice(0, 2).join('/');
const reais = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Calendário: total (R$), entrada (fração 0..1 ou valor em R$ se > 1), início (ms), meses do pacote, intervalo (7|10|15), pix (total de Pix incluindo a entrada).
 *  O último Pix fica até 7 dias antes do último encontro (fim do pacote). Se o intervalo pedido não couber, encurta para o maior que cabe (7, 10 ou 15). */
export function calendarioPix({ total, entrada, inicio = Date.now(), meses = 4, intervalo = 15, pix = 8 }) { // pix = entrada + 7 parcelas
  const fim = inicio + meses * 30 * DIA, limite = fim - 7 * DIA, restantes = pix - 1;
  const valorEntrada = entrada > 1 ? entrada : Math.round(total * entrada * 100) / 100;
  const cabe = i => inicio + restantes * i * DIA <= limite;
  const passo = [intervalo, 15, 10, 7].filter(i => [7, 10, 15].includes(i)).find(cabe) ?? 7;
  const resto = Math.round((total - valorEntrada) * 100) / 100, parcela = Math.floor(resto / restantes * 100) / 100, ultima = Math.round((resto - parcela * (restantes - 1)) * 100) / 100;
  const datas = [{ n: 1, data: isoSP(inicio), valor: valorEntrada, entrada: true }];
  for (let k = 1; k <= restantes; k++) datas.push({ n: k + 1, data: isoSP(inicio + k * passo * DIA), valor: k === restantes ? ultima : parcela });
  return { passo, ultimoEncontro: isoSP(fim), limitePix: isoSP(limite), datas, soma: Math.round(datas.reduce((s, d) => s + d.valor, 0) * 100) / 100, cabe: Date.parse(datas[datas.length - 1].data) <= limite + DIA };
}

/** Texto da condição para o cliente (curto, para WhatsApp). Sem número se total/entrada não estiverem configurados. */
export function textoCondicao({ total = null, entrada = null, ate = null, intervalo = 15, pix = 8 } = {}, agora = Date.now()) {
  const base = '4 meses de consultoria com a gente, com bônus de uma aula de Liderança e Gestão Empresarial, e sem precisar de cartão de crédito: tu paga no Pix parcelado pelo VallePay';
  if (!total || !entrada) return `${base}, com uma entrada hoje e o restante em Pix a cada 7, 10 ou 15 dias, o último até 7 dias antes do nosso último encontro.${ate ? ` Vale até ${br(ate)}.` : ''}`;
  const c = calendarioPix({ total, entrada, inicio: agora, intervalo, pix });
  return `${base}, com entrada de ${entrada < 1 ? Math.round(entrada * 100) + '% (' + reais(c.datas[0].valor) + ')' : reais(c.datas[0].valor)} hoje e o restante em ${c.datas.length - 1} Pix de ${reais(c.datas[1].valor)} a cada ${c.passo} dias, o último em ${br(c.datas[c.datas.length - 1].data)} (antes do último encontro, em ${br(c.ultimoEncontro)}).${ate ? ` Vale até ${br(ate)}.` : ''}`;
}

if (process.argv[1]?.endsWith('black-christmas.mjs') && process.argv.includes('--autoteste')) {
  let falhas = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) falhas++; };
  const ini = Date.parse('2026-11-30T12:00:00-03:00');
  const c = calendarioPix({ total: 4800, entrada: 0.25, inicio: ini, intervalo: 15, pix: 7 });
  ok(c.datas.length === 7 && c.datas[0].valor === 1200 && c.soma === 4800 && c.passo === 15, '7 Pix: entrada 25% (R$ 1.200) + 6 de R$ 600, somando R$ 4.800, a cada 15 dias');
  ok(c.cabe && c.datas[6].data <= c.limitePix, 'o último Pix fica até 7 dias antes do último encontro');
  const c2 = calendarioPix({ total: 4800, entrada: 250, inicio: ini, intervalo: 7, pix: 7 });
  ok(c2.datas[0].valor === 250 && c2.soma === 4800 && c2.passo === 7 && Math.abs(c2.datas[1].valor - 758.33) < 0.01, 'entrada em reais (R$ 250) e o resto dividido, a cada 7 dias');
  const c3 = calendarioPix({ total: 4800, entrada: 0.25, inicio: ini, meses: 2, intervalo: 15, pix: 7 });
  ok(c3.passo === 7 && c3.cabe, 'pacote curto: o intervalo encurta para caber antes do último encontro');
  ok(/sem precisar de cartão/.test(textoCondicao()) && !/R\$/.test(textoCondicao()), 'sem valores configurados, o texto não cita número');
  const c4 = calendarioPix({ total: 4800, entrada: 0.2, inicio: ini, intervalo: 15 });
  ok(c4.datas.length === 8 && c4.datas[0].valor === 960 && c4.datas[1].valor < 600 && c4.soma === 4800 && c4.passo === 15 && c4.cabe, 'Black Christmas: 20% (R$ 960) + 7 Pix abaixo de R$ 600, a cada 15 dias, antes do último encontro');
  ok(/entrada de 20% \(R\$ 960,00\) hoje e o restante em 7 Pix de R\$ 548,57 a cada 15 dias/.test(textoCondicao({ total: 4800, entrada: 0.2, ate: '2026-12-05' }, ini)), 'com valores, o texto traz o calendário real');
  console.log(falhas ? `\nBLACK CHRISTMAS: ${falhas} falharam.` : '\nBLACK CHRISTMAS: todas as verificações passaram.'); process.exit(falhas ? 1 : 0);
}
