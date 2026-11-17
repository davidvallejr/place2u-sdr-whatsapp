// Merovíngio — o módulo que faz o Oráculo evoluir: mede o que funciona, separa causa de coincidência e devolve um fator.
// Espec: conhecimento/fontes-frameworks/algoritmo-portavel.md §3.8 (prior e aprendizado) e §5 (invariantes).
//   fator(item) = clamp( p_est / p_geral , 0,70 , 1,35 ), com p_est = (k + 5·p_geral) / (n + 5)  — encolhe amostra pequena para a média
//   sem 8 casos no item e no geral → 1 · Wilson do item contém a taxa geral → 1 (é ruído)
// Escada de evidência (invariante 3: "aconteceu depois de" ≠ "aconteceu por causa de"):
//   anedota (n < 8) → ruído (Wilson contém o controle) → correlação (diverge, mas o lead escolheu o grupo) → causal (diverge E o grupo foi sorteado: teste A/B)
// Funções puras, sem rede. Teste: node merovingio.mjs --autoteste

export const PADRAO = { nMin: 8, forca: 5, min: 0.70, max: 1.35, z: 1.645 };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** Intervalo de Wilson para k sucessos em n (90% com z = 1,645). */
export function wilson(k, n, z = PADRAO.z) {
  if (!n) return [0, 1];
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

/** Taxa estimada do item, encolhida para o controle (prior com força 5). */
export const estimativa = (e, t, P = PADRAO) => (e.k + P.forca * (t.k / t.n)) / (e.n + P.forca);
/** Fator de um item contra o controle (geral ou o outro braço do teste). e = {k, n}, t = {k, n}. */
export function fator(e, t, P = PADRAO) {
  if (!t?.n || !e?.n || t.n < P.nMin || e.n < P.nMin) return 1;
  const pT = t.k / t.n; if (pT <= 0) return 1; // controle sem nenhum sucesso: não dá pra comparar razão
  const [lo, hi] = wilson(e.k, e.n, P.z); if (pT >= lo && pT <= hi) return 1;
  const pEst = (e.k + P.forca * pT) / (e.n + P.forca);
  return Math.round(clamp(pEst / pT, P.min, P.max) * 100) / 100;
}

/** Degrau da escada de evidência. aleatorio = o grupo foi sorteado (teste A/B); senão é observacional. */
export function escada(e, t, aleatorio = false, P = PADRAO) {
  if (!e?.n || e.n < P.nMin || !t?.n || t.n < P.nMin) return 'anedota';
  const pT = t.k / t.n, [lo, hi] = wilson(e.k, e.n, P.z);
  if (pT >= lo && pT <= hi) return 'ruido';
  return aleatorio ? 'causal' : 'correlacao';
}
export const ROTULO = { anedota: 'anedota (pouca amostra)', ruido: 'ruído (igual à média)', correlacao: 'correlação (não prova causa)', causal: 'causal (teste sorteado)' };

/** Avalia uma dimensão do aprendizado: { item: {usos, reunioes, vendas, ...} } contra o total da dimensão.
 *  aleatorio: compara cada braço com a soma dos outros (controle) — é o caso do teste A/B. */
export function avaliarDimensao(dim = {}, { metrica = 'reunioes', aleatorio = false } = {}, P = PADRAO) {
  const itens = Object.entries(dim).map(([nome, v]) => ({ nome, n: v.usos || 0, k: v[metrica] || 0 }));
  const tot = itens.reduce((a, x) => ({ n: a.n + x.n, k: a.k + x.k }), { n: 0, k: 0 });
  return itens.map(x => {
    const ctrl = aleatorio ? { n: tot.n - x.n, k: tot.k - x.k } : tot;
    const f = fator(x, ctrl, P), nivel = escada(x, ctrl, aleatorio, P);
    return { ...x, taxa: x.n ? x.k / x.n : 0, controle: ctrl.n ? ctrl.k / ctrl.n : 0, fator: f, nivel, direcao: f > 1 ? 'melhor' : f < 1 ? 'pior' : 'igual' };
  }).sort((a, b) => b.fator - a.fator || b.n - a.n);
}

/** Avalia todo o aprendizado do Oráculo. Só as dimensões em que o Oráculo DECIDE algo viram intervenção (case, abertura, diagnóstico, hora);
 *  perfil, faixa e objeção descrevem o lead (servem de leitura, não de alavanca). */
export const DIMENSOES = { cases: { rotulo: 'Case usado', aleatorio: false }, variantes: { rotulo: 'Abertura (teste A/B sorteado)', aleatorio: true }, contas: { rotulo: 'Diagnóstico com números', aleatorio: false }, horas: { rotulo: 'Hora da mensagem', aleatorio: false } };
export function avaliar(stat = {}, P = PADRAO) {
  const out = { avaliado: new Date().toISOString(), dimensoes: {} };
  for (const [d, cfg] of Object.entries(DIMENSOES)) {
    const reuniao = avaliarDimensao(stat[d], { metrica: 'reunioes', aleatorio: cfg.aleatorio }, P);
    const venda = avaliarDimensao(stat[d], { metrica: 'vendas', aleatorio: cfg.aleatorio }, P);
    out.dimensoes[d] = { rotulo: cfg.rotulo, aleatorio: cfg.aleatorio, itens: reuniao.map(x => ({ ...x, venda: venda.find(v => v.nome === x.nome) })) };
  }
  return out;
}

/** Fator que o Oráculo aplica na escolha (case): reunião pesa, venda confirma. Ruído e anedota ficam neutros (1). */
export function fatorDeEscolha(item) {
  if (!item || ['anedota', 'ruido'].includes(item.nivel)) return 1;
  const fv = item.venda && !['anedota', 'ruido'].includes(item.venda.nivel) ? item.venda.fator : 1;
  return Math.round(clamp(item.fator * fv, PADRAO.min, PADRAO.max) * 100) / 100;
}

/** Vencedor do teste A/B, só com evidência causal; senão null (segue 50/50). */
export function vencedorAB(av) {
  const it = av?.dimensoes?.variantes?.itens || [];
  const c = it.filter(x => x.nivel === 'causal' && x.fator > 1).sort((a, b) => b.fator - a.fator)[0];
  return c ? c.nome : null;
}

/** Texto para o prompt e para os aprendizados: o que está provado, o que é correlação e o que é ruído. */
export function texto(av) {
  if (!av?.dimensoes) return '';
  const L = [];
  for (const [d, x] of Object.entries(av.dimensoes)) {
    const fortes = x.itens.filter(i => ['causal', 'correlacao'].includes(i.nivel));
    if (!fortes.length) continue;
    L.push(`- ${x.rotulo}: ` + fortes.slice(0, 5).map(i => `${i.nome} → ${i.direcao === 'melhor' ? '↑' : '↓'} reunião ${Math.round(i.taxa * 100)}% vs ${Math.round(i.controle * 100)}% (fator ${String(i.fator).replace('.', ',')}, ${ROTULO[i.nivel]})`).join('; '));
  }
  const vab = vencedorAB(av);
  return `### Merovíngio (o que funciona, com nível de evidência)\n${L.length ? L.join('\n') : '- Ainda sem diferença acima do ruído: siga o método; nenhuma escolha está provada melhor que outra.'}${vab ? `\n- Teste A/B com evidência CAUSAL: a abertura "${vab}" gera mais reunião; ela passa a ser usada em 80% dos leads novos (20% seguem testando a outra).` : ''}\nRegra: só "causal" prova causa. "Correlação" é pista (o lead escolheu o grupo), não regra. Ruído e anedota: ignore.`;
}

// ---------- autoteste ----------
if (process.argv[1]?.endsWith('merovingio.mjs') && process.argv.includes('--autoteste')) {
  let falhas = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) falhas++; };
  const [lo, hi] = wilson(10, 100); ok(lo > 0.05 && lo < 0.07 && hi > 0.15 && hi < 0.17, `Wilson 10/100 ≈ [0,06 ; 0,16]: ${lo.toFixed(3)}–${hi.toFixed(3)}`);
  ok(fator({ k: 1, n: 5 }, { k: 30, n: 100 }) === 1, 'item com menos de 8 casos: fator 1 (anedota)');
  ok(fator({ k: 3, n: 10 }, { k: 30, n: 100 }) === 1, 'taxa do item dentro do Wilson do controle: fator 1 (ruído)');
  const f = fator({ k: 24, n: 40 }, { k: 30, n: 100 }); ok(f > 1.3 && f <= 1.35, `60% contra 30% em 40 casos: fator alto e limitado a 1,35 (${f})`);
  const g = fator({ k: 1, n: 40 }, { k: 30, n: 100 }); ok(g === 0.7, `2,5% contra 30%: fator no piso 0,70 (${g})`);
  const enc = estimativa({ k: 6, n: 10 }, { k: 20, n: 100 }); ok(Math.abs(enc - 7 / 15) < 1e-9, `amostra pequena encolhe para a média: 6 em 10 (60%) vs controle 20% → estimativa ${(enc * 100).toFixed(1)}%`);
  ok(escada({ k: 24, n: 40 }, { k: 30, n: 100 }, false) === 'correlacao' && escada({ k: 24, n: 40 }, { k: 30, n: 100 }, true) === 'causal', 'mesmo número: observacional = correlação, sorteado = causal');
  ok(escada({ k: 3, n: 10 }, { k: 30, n: 100 }, true) === 'ruido' && escada({ k: 3, n: 5 }, { k: 30, n: 100 }, true) === 'anedota', 'ruído e anedota não viram causa nem com sorteio');
  const stat = { variantes: { A_convite: { usos: 60, reunioes: 24, vendas: 2 }, B_diagnostico: { usos: 60, reunioes: 9, vendas: 0 } }, cases: { X: { usos: 30, reunioes: 15 }, Y: { usos: 30, reunioes: 3 }, Z: { usos: 4, reunioes: 4 } } };
  const av = avaliar(stat);
  const A = av.dimensoes.variantes.itens.find(i => i.nome === 'A_convite'); ok(A.nivel === 'causal' && A.fator > 1 && A.controle === 0.15, `A/B: braço A comparado com o B (controle 15%), causal, fator ${A.fator}`);
  ok(vencedorAB(av) === 'A_convite', 'vencedor do A/B só com evidência causal');
  ok(vencedorAB(avaliar({ variantes: { A_convite: { usos: 10, reunioes: 4 }, B_diagnostico: { usos: 10, reunioes: 3 } } })) === null, 'sem evidência: sem vencedor (segue 50/50)');
  const X = av.dimensoes.cases.itens.find(i => i.nome === 'X'), Z = av.dimensoes.cases.itens.find(i => i.nome === 'Z');
  ok(X.nivel === 'correlacao' && fatorDeEscolha(X) > 1 && fatorDeEscolha(Z) === 1, `case X correlação (fator de escolha ${fatorDeEscolha(X)}); case Z com 4 usos fica neutro`);
  ok(/causal/.test(texto(av)) && /80%/.test(texto(av)), 'texto do prompt traz o nível de evidência e a regra 80/20');
  console.log(falhas ? `\nMEROVÍNGIO: ${falhas} falharam.` : '\nMEROVÍNGIO: todas as verificações passaram.'); process.exit(falhas ? 1 : 0);
}
