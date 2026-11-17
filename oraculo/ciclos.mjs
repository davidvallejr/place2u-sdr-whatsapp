// Ciclos do negócio (lógica do Place Sprints / algoritmo portável) para UM produto que o lead descreveu na conversa.
// Funções puras, sem rede: o Oráculo passa os números que o LEAD disse e recebe as contas prontas para citar.
// Regra de ouro: ausente é null, nunca 0. Conta que depende de dado que falta não sai; o dado vira pergunta.
// Fontes: conhecimento/fontes-frameworks/{algoritmo-portavel,ciclos-do-negocio-logica,roas-equilibrio-logica,place-sprints-logica}.md
// Teste: node ciclos.mjs --autoteste

export const PREMISSAS = { segurancaDias: 7, cicloCompraDias: 30, leadTimePremissa: 21 };
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(+v)) ? null : +v;
const pct = v => { const n = num(v); return n === null ? null : n > 1 ? n / 100 : n; }; // aceita 16 ou 0,16
const r2 = n => Math.round(n * 100) / 100;
export const brl = n => n == null ? '—' : (n < 0 ? '−' : '') + 'R$ ' + Math.abs(n).toLocaleString('pt-BR', { minimumFractionDigits: Math.abs(n) < 100 ? 2 : 0, maximumFractionDigits: Math.abs(n) < 100 ? 2 : 0 });
const dias = n => n == null ? '—' : `${Math.round(n)} dia${Math.round(n) === 1 ? '' : 's'}`;

/** Normaliza o que o modelo extraiu da conversa. Campos: vendas_dia, vendas_mes (unidades), estoque (unidades), prazo_fornecedor_dias,
 *  preco, custo, comissao_pct, taxa_fixa, imposto_pct, frete, roas_atual, lucro_desejado_pct, prazo_recebimento_dias, prazo_pagamento_dias, produto (nome). */
export function entrada(n = {}) {
  const e = { produto: (n.produto || '').toString().slice(0, 60) || null, vendasDia: num(n.vendas_dia), vendasMes: num(n.vendas_mes), estoque: num(n.estoque),
    lead: num(n.prazo_fornecedor_dias), preco: num(n.preco), custo: num(n.custo), comissao: pct(n.comissao_pct), taxaFixa: num(n.taxa_fixa), imposto: pct(n.imposto_pct),
    frete: num(n.frete), roasAtual: num(n.roas_atual), lucroDesejado: pct(n.lucro_desejado_pct), receber: num(n.prazo_recebimento_dias), pagar: num(n.prazo_pagamento_dias) };
  e.vel = e.vendasDia ?? (e.vendasMes != null ? e.vendasMes / 30 : null);
  return e;
}

/** Estoque e compras: cobertura, ponto de reposição, quando e quanto pedir, venda em risco. */
export function estoque(e, agora = new Date(), P = PREMISSAS) {
  if (e.vel == null || e.vel <= 0 || e.estoque == null) return null;
  const leadInformado = e.lead != null, lead = e.lead ?? P.leadTimePremissa;
  const cobertura = e.estoque / e.vel;
  const ponto = Math.ceil(e.vel * (lead + P.segurancaDias));
  const diasAtePedir = (e.estoque - ponto) / e.vel;
  const pedirAgora = diasAtePedir <= 0;
  const dataPedir = pedirAgora ? null : new Date(agora.getTime() + Math.floor(diasAtePedir) * 864e5);
  const diasSem = Math.max(0, lead - cobertura);
  const risco = e.preco != null ? r2(e.vel * e.preco * diasSem) : null;
  const quanto = Math.max(0, Math.ceil(e.vel * (lead + P.cicloCompraDias + P.segurancaDias) - e.estoque));
  const zeraEm = new Date(agora.getTime() + cobertura * 864e5);
  return { cobertura: r2(cobertura), lead, leadInformado, ponto, pedirAgora, dataPedir, diasSem: r2(diasSem), risco, quanto, zeraEm, vel: r2(e.vel) };
}

/** Margem e Ads: margem antes do anúncio, ROAS de equilíbrio, ROAS alvo, lucro real com o ROAS atual. */
export function margem(e) {
  if (e.preco == null || e.preco <= 0 || e.custo == null) return null;
  const comissao = e.comissao != null ? e.preco * e.comissao : null, imposto = e.imposto != null ? e.preco * e.imposto : null;
  const faltam = [e.comissao == null && 'comissão do canal (%)', e.frete == null && 'frete que ele paga por venda'].filter(Boolean);
  const mrs = e.preco - e.custo - (comissao || 0) - (e.taxaFixa || 0) - (imposto || 0) - (e.frete || 0);
  const mpct = mrs / e.preco;
  const out = { margemRS: r2(mrs), margemPct: r2(mpct * 100), parcial: faltam.length > 0, faltam, semMargem: mrs <= 0 };
  if (mrs > 0) {
    out.roasEquilibrio = r2(1 / mpct);
    if (e.lucroDesejado != null) { const ads = mpct - e.lucroDesejado; out.pctMaxAds = r2(ads * 100); out.roasAlvo = ads > 0 ? r2(1 / ads) : null; out.adsPorVenda = ads > 0 ? r2(ads * e.preco) : null; }
    if (e.roasAtual != null && e.roasAtual > 0) {
      out.lucroComRoasAtual = r2(mrs - e.preco / e.roasAtual);
      out.situacaoAds = e.roasAtual < out.roasEquilibrio ? 'prejuizo' : !out.roasAlvo ? 'lucro' : e.roasAtual < out.roasAlvo ? 'lucro_abaixo_do_alvo' : 'no_alvo';
    }
  }
  return out;
}

/** Ciclo de caixa: dias que o lead financia a operação do próprio bolso. */
export function caixa(e, est) {
  const estoqueDias = est?.cobertura ?? null;
  if (e.receber == null || e.pagar == null || estoqueDias == null) return null;
  return { ciclo: r2(e.receber + estoqueDias - e.pagar), receber: e.receber, estoqueDias, pagar: e.pagar };
}

/** Tudo junto + o que falta perguntar (em ordem de valor). */
export function calcular(n, agora = new Date()) {
  const e = entrada(n || {}), est = estoque(e, agora), mg = margem(e), cx = caixa(e, est);
  const faltam = [];
  if (e.vel == null) faltam.push('quantas unidades vende por dia ou por mês do produto principal');
  if (e.vel != null && e.estoque == null) faltam.push('quantas unidades tem em estoque hoje');
  if (est && !est.leadInformado) faltam.push('quantos dias o fornecedor leva pra entregar');
  if (e.preco != null && e.custo == null) faltam.push('quanto custa o produto pra ele (custo por unidade)');
  if (mg?.parcial) faltam.push(...mg.faltam);
  if (mg && !mg.semMargem && e.roasAtual == null) faltam.push('qual ROAS os anúncios dão hoje');
  if (est && (e.receber == null || e.pagar == null)) faltam.push('em quantos dias recebe do marketplace e em quantos paga o fornecedor');
  const chaves = [est && 'estoque', mg && 'margem', mg?.roasEquilibrio && 'roas', mg?.situacaoAds && 'ads_atual', cx && 'caixa'].filter(Boolean);
  return { entrada: e, estoque: est, margem: mg, caixa: cx, faltam: [...new Set(faltam)], chaves };
}

const dataBR = d => d ? d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }) : '—';
/** Bloco para o prompt: números prontos (o modelo cita, não recalcula) + o que falta. Vazio se não há conta nenhuma. */
export function texto(c) {
  if (!c || !c.chaves.length) return c?.faltam?.length && c.entrada && Object.values(c.entrada).some(v => v != null) ? `## Contas do lead\nAinda não dá pra calcular nada com segurança. Para a próxima conta, falta (pergunte UMA coisa por vez, de forma natural): ${c.faltam.slice(0, 2).join('; ')}.` : '';
  const L = linhas(c);
  return `## Contas do lead (calculadas pelo sistema com os números que ELE disse; método Place Sprints)\n${L.map(x => '- ' + x).join('\n')}\nComo usar: cite no máximo UMA conta por mensagem, com o número exato daqui (não recalcule, não arredonde diferente, não invente outro número). Mostre o que o número significa pra ele e puxe para a conversa de 15 min com o especialista ("na call a gente faz isso pros teus outros produtos"). Se algo está como PREMISSA ou PARCIAL, diga que é estimativa.${c.faltam.length ? `\nFalta para fechar a conta (pergunte UMA coisa, só se couber): ${c.faltam.slice(0, 2).join('; ')}.` : ''}`;
}
/** As contas em frases curtas (sem instrução ao modelo): briefing do closer, notas da reunião, painel. */
export function linhas(c) {
  if (!c || !c.chaves?.length) return [];
  const e = c.entrada, L = [];
  const nome = e.produto ? ` (${e.produto})` : '';
  if (c.estoque) { const s = c.estoque;
    L.push(`Estoque${nome}: vende ${s.vel.toLocaleString('pt-BR')} un/dia e tem ${e.estoque} un → cobertura de ${dias(s.cobertura)} (acaba por volta de ${dataBR(s.zeraEm)}).`);
    L.push(`Ponto de reposição: ${s.ponto} un (prazo do fornecedor ${dias(s.lead)}${s.leadInformado ? '' : ' — PREMISSA da casa, ele não informou; diga que é estimativa e pergunte o prazo real'} + ${PREMISSAS.segurancaDias} dias de segurança). ${s.pedirAgora ? 'Já passou do ponto: precisa pedir AGORA.' : `Pedir até ${dataBR(s.dataPedir)}.`}`);
    if (s.diasSem > 0) L.push(`Se pedir hoje, fica cerca de ${dias(s.diasSem)} sem produto${s.risco != null ? ` → ${brl(s.risco)} de venda em risco` : ''}.`);
    L.push(`Quanto pedir para cobrir prazo + 30 dias + segurança: ~${s.quanto} un.`); }
  if (c.margem) { const m = c.margem;
    if (m.semMargem) L.push(`Margem${nome}: ${brl(e.preco)} de preço − custos = ${brl(m.margemRS)} por venda ANTES do anúncio: sem margem, cada venda perde dinheiro.${m.parcial ? ' (conta parcial: falta ' + m.faltam.join(' e ') + ')' : ''}`);
    else { L.push(`Margem antes do anúncio${nome}: ${brl(m.margemRS)} por venda (${m.margemPct.toLocaleString('pt-BR')}% do preço)${m.parcial ? ' — PARCIAL, falta ' + m.faltam.join(' e ') + ', então a margem real é menor' : ''}.`);
      L.push(`ROAS de equilíbrio (zero a zero): ${m.roasEquilibrio.toLocaleString('pt-BR')}. Abaixo disso o anúncio dá prejuízo.`);
      if (m.roasAlvo) L.push(`Para lucrar ${(e.lucroDesejado * 100).toLocaleString('pt-BR')}%: no máximo ${m.pctMaxAds.toLocaleString('pt-BR')}% do preço em Ads (${brl(m.adsPorVenda)} por venda) → ROAS alvo ${m.roasAlvo.toLocaleString('pt-BR')}.`);
      if (m.situacaoAds) L.push(`Com o ROAS atual de ${e.roasAtual.toLocaleString('pt-BR')}, sobra ${brl(m.lucroComRoasAtual)} por venda: ${m.situacaoAds === 'prejuizo' ? 'está pagando para vender (abaixo do equilíbrio)' : m.situacaoAds === 'lucro_abaixo_do_alvo' ? 'dá lucro, mas abaixo do que ele quer' : m.situacaoAds === 'lucro' ? 'dá lucro (acima do equilíbrio)' : 'dentro do alvo'}.`); } }
  if (c.caixa) L.push(`Ciclo de caixa: recebe em ${dias(c.caixa.receber)} + estoque parado ${dias(c.caixa.estoqueDias)} − paga o fornecedor em ${dias(c.caixa.pagar)} = ${dias(c.caixa.ciclo)} financiando a operação do próprio bolso${c.caixa.ciclo > 0 ? ' (por isso vender mais pode apertar o caixa)' : ''}.`);
  return L;
}
/** Dinheiro na mesa: venda em risco ou prejuízo por venda nos anúncios (para priorizar o lead). */
export function urgencia(c) {
  if (!c) return null; const risco = c.estoque?.risco || 0, perdaAds = c.margem?.situacaoAds === 'prejuizo' ? Math.abs(c.margem.lucroComRoasAtual || 0) : 0, semMargem = !!c.margem?.semMargem;
  return risco >= 2000 || perdaAds > 0 || semMargem ? { risco, perdaAds, semMargem } : null;
}

/** Números citáveis (para o filtro de preço não confundir conta do lead com preço da Place2u). */
export function numerosCitaveis(c) {
  if (!c) return [];
  const out = [];
  const add = v => { if (v == null) return; const s = brl(v); out.push(s, s.replace('R$ ', 'R$'), String(Math.round(Math.abs(v))), Math.round(Math.abs(v)).toLocaleString('pt-BR')); };
  if (c.estoque) [c.estoque.risco, c.estoque.quanto, c.estoque.ponto].forEach(add);
  if (c.margem) [c.margem.margemRS, c.margem.adsPorVenda, c.margem.lucroComRoasAtual].forEach(add);
  if (c.entrada) [c.entrada.preco, c.entrada.custo].forEach(add);
  return [...new Set(out.filter(x => x && x.length >= 3))];
}

/** Junta números novos aos já guardados (o que veio null não apaga o que já se sabia). */
export const juntar = (antes = {}, novos = {}) => { const o = { ...antes }; for (const [k, v] of Object.entries(novos || {})) if (v !== null && v !== undefined && v !== '') o[k] = v; return o; };

// ---------- autoteste ----------
if (process.argv[1] && process.argv[1].endsWith('ciclos.mjs') && process.argv.includes('--autoteste')) {
  let falhas = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) falhas++; };
  const hoje = new Date('2026-11-17T12:00:00-03:00');
  // ROAS (exemplos da calculadora): margem 20% → equilíbrio 5; lucro desejado 15% → ROAS alvo 20
  let c = calcular({ preco: 100, custo: 80, comissao_pct: 0, frete: 0, lucro_desejado_pct: 15 }, hoje);
  ok(c.margem.margemPct === 20 && c.margem.roasEquilibrio === 5, 'margem 20% → ROAS de equilíbrio 5');
  ok(c.margem.roasAlvo === 20 && c.margem.adsPorVenda === 5, 'lucro 15% → ROAS alvo 20, R$ 5 de Ads por venda');
  c = calcular({ preco: 100, custo: 50, comissao_pct: 16, taxa_fixa: 6, frete: 10, roas_atual: 4 }, hoje);
  ok(c.margem.margemRS === 18 && c.margem.situacaoAds === 'prejuizo' && c.margem.lucroComRoasAtual === -7, 'comissão 16% + taxa 6 + frete 10 → margem R$ 18, ROAS 4 dá prejuízo de R$ 7');
  c = calcular({ preco: 30, custo: 28, comissao_pct: 14, frete: 5 }, hoje);
  ok(c.margem.semMargem && !c.margem.roasEquilibrio, 'sem margem: não calcula ROAS');
  // estoque: 10/dia, 150 un, fornecedor 20 dias → cobertura 15, ponto 270, pedir agora, 5 dias sem produto, risco 10×5×50
  c = calcular({ vendas_dia: 10, estoque: 150, prazo_fornecedor_dias: 20, preco: 50 }, hoje);
  ok(c.estoque.cobertura === 15 && c.estoque.ponto === 270 && c.estoque.pedirAgora, 'cobertura 15 d, ponto 270 un, pedir agora');
  ok(c.estoque.diasSem === 5 && c.estoque.risco === 2500, '5 dias sem produto → R$ 2.500 em risco');
  ok(c.estoque.quanto === 420, 'quanto pedir: 10 × (20+30+7) − 150 = 420');
  c = calcular({ vendas_mes: 300, estoque: 1000, prazo_fornecedor_dias: 15 }, hoje);
  ok(c.estoque.vel === 10 && !c.estoque.pedirAgora && c.estoque.dataPedir.toISOString().slice(0, 10) === '2027-02-03', 'vende 300/mês = 10/dia; ponto 220 un; pedir em 78 dias (03/02)');
  c = calcular({ vendas_dia: 10, estoque: 150, preco: 50 }, hoje);
  ok(c.estoque.lead === 21 && !c.estoque.leadInformado && c.faltam.some(f => /fornecedor/.test(f)), 'sem prazo: usa premissa 21 d, rotula e pergunta');
  ok(/PREMISSA/.test(texto(c)), 'texto avisa que é premissa');
  c = calcular({ vendas_dia: 10, estoque: 150, prazo_fornecedor_dias: 20, prazo_recebimento_dias: 30, prazo_pagamento_dias: 0 }, hoje);
  ok(c.caixa.ciclo === 45, 'ciclo de caixa 30 + 15 − 0 = 45 dias');
  c = calcular({ preco: 100 }, hoje);
  ok(!c.chaves.length && c.faltam.some(f => /custo/.test(f)) && /falta/i.test(texto(c)), 'só o preço: não calcula, pede o custo');
  ok(texto(calcular({}, hoje)) === '', 'sem número nenhum: bloco vazio');
  ok(entrada({ estoque: 0 }).estoque === 0 && entrada({ estoque: null }).estoque === null, 'zero é zero, ausente é null');
  ok(juntar({ preco: 50, custo: 20 }, { preco: null, estoque: 10 }).preco === 50, 'número novo null não apaga o antigo');
  ok(numerosCitaveis(calcular({ vendas_dia: 10, estoque: 150, prazo_fornecedor_dias: 20, preco: 50 }, hoje)).includes('R$ 2.500'), 'números citáveis incluem o risco');
  console.log(falhas ? `\nCICLOS: ${falhas} falharam.` : '\nCICLOS: todas as verificações passaram.'); process.exit(falhas ? 1 : 0);
}
