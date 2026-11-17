// Ofertas de valor para destravar negócios (reciprocidade): reunião com especialista, ajuda prática (cadastro, diagnóstico, planilha)
// ou concessão aprovada. O mentor escolhe UMA oferta do catálogo por negócio e encaixa nos buracos da agenda do closer.
// O Merovíngio mede: negócio que recebeu a sugestão avançou de etapa em até 7 dias? Por oferta, contra a média (correlação, não causa).
// Catálogo editável: conhecimento/ofertas-valor.json (o David decide o que pode ser cedido). Funções puras. Teste: node ofertas.mjs --autoteste
import * as MEROV from './merovingio.mjs';

export const CATALOGO_PADRAO = [
  { id: 'especialista', tipo: 'especialista', nome: 'Reunião de 20 min com um especialista', entrega: 'o especialista do canal (Shopee, Mercado Livre, Amazon ou Ads) olha o caso dele e responde a dúvida técnica que trava a decisão', quando: 'dúvida técnica, medo de não dar certo, "preciso entender melhor", sócio cético', aprovacao: false },
  { id: 'diagnostico', tipo: 'ajuda', nome: 'Diagnóstico da conta ao vivo (15 min)', entrega: 'abrimos a conta ou a loja dele na tela e mostramos 3 pontos que estão custando venda hoje', quando: 'já vende e acha que "está bom assim", ou não acredita que dá pra melhorar', aprovacao: false },
  { id: 'cadastro', tipo: 'ajuda', nome: 'Cadastrar junto os 3 primeiros produtos', entrega: 'uma sessão em que fazemos com ele o cadastro (título, fotos, ficha técnica, preço) dos 3 produtos principais', quando: 'nunca vendeu em marketplace, acha difícil ou trabalhoso começar', aprovacao: false },
  { id: 'anuncios', tipo: 'ajuda', nome: 'Revisão de 3 anúncios com antes e depois', entrega: 'reescrevemos título e primeira foto de 3 anúncios dele e mandamos o antes e depois', quando: 'já vende, anúncio fraco, dúvida se o método funciona pra ele', aprovacao: false },
  { id: 'margem', tipo: 'ajuda', nome: 'Planilha de margem preenchida com os números dele', entrega: 'preço, custo, comissão, frete e Ads de 1 a 3 produtos: quanto sobra por venda e o ROAS de equilíbrio', quando: 'objeção de preço ou de caixa, não sabe se o canal dá lucro', aprovacao: false },
  { id: 'plano30', tipo: 'ajuda', nome: 'Plano dos primeiros 30 dias', entrega: 'um plano curto e personalizado do que acontece em cada semana depois de fechar', quando: '"vou pensar", insegurança sobre o que vem depois, decisor que quer ver o caminho', aprovacao: false },
  { id: 'decisor', tipo: 'especialista', nome: 'Conversa de 15 min com o sócio ou decisor', entrega: 'o closer e o especialista explicam direto pra quem decide, com a conta do custo de não agir', quando: '"preciso falar com meu sócio/esposa", decisão travada em outra pessoa', aprovacao: false },
  { id: 'um_canal', tipo: 'concessao', nome: 'Começar por um canal só', entrega: 'escopo menor no início (um marketplace) e expansão depois de provar resultado', quando: 'caixa apertado, medo de investir em tudo de uma vez', aprovacao: true },
  { id: 'cadastro_bonus', tipo: 'concessao', nome: 'Primeira leva de cadastros feita pela equipe', entrega: 'a equipe cadastra os primeiros produtos para ele começar a vender mais rápido', quando: 'cliente quente travado no trabalho operacional de começar', aprovacao: true },
];

/** Catálogo efetivo: o arquivo do David (se válido) ou o padrão. */
export function catalogo(arquivo) {
  const l = Array.isArray(arquivo) ? arquivo.filter(o => o?.id && o?.nome && o?.entrega && o.ativo !== false) : [];
  return l.length ? l : CATALOGO_PADRAO;
}

/** Buracos da agenda do closer hoje: janelas livres de pelo menos `minimo` minutos entre agora e o fim do expediente (horário de Brasília).
 *  ocupados: [[ini, fim]] em ms. Reunião do CRM sem fim vira 1 h. */
export function buracos(ocupados, agora = Date.now(), { inicioH = 9, fimH = 19, minimo = 45 } = {}) {
  const dia = new Date(agora - 3 * 3600_000).toISOString().slice(0, 10), base = Date.parse(dia + 'T00:00:00-03:00');
  const ini = Math.max(agora, base + inicioH * 3600_000), fim = base + fimH * 3600_000; if (ini >= fim) return [];
  const oc = ocupados.map(([a, b]) => [a, b || a + 3600_000]).filter(([a, b]) => b > ini && a < fim).sort((x, y) => x[0] - y[0]);
  const livres = []; let cur = ini;
  for (const [a, b] of oc) { if (a - cur >= minimo * 60_000) livres.push([cur, a]); cur = Math.max(cur, b); }
  if (fim - cur >= minimo * 60_000) livres.push([cur, fim]);
  return livres.map(([a, b]) => ({ ini: a, fim: b, min: Math.round((b - a) / 60_000) }));
}
export const hm = t => new Date(t).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).replace(':00', 'h').replace(':', 'h');
export const textoBuracos = l => l.map(b => `${hm(b.ini)} às ${hm(b.fim)}`).join(', ');

/** Bloco do catálogo para o prompt, com o que o Merovíngio já aprendeu de cada oferta. */
export function blocoCatalogo(cat, aprendizado = {}) {
  return cat.map(o => { const a = aprendizado[o.id]; return `- [${o.id}] ${o.nome}${o.aprovacao ? ' (CONCESSÃO: só sugerir dizendo "se o David aprovar")' : ''}: ${o.entrega}. Serve quando: ${o.quando}.${a ? ` Medido: ${a}` : ''}`; }).join('\n');
}

/** Merovíngio sobre as ofertas. sugestoes: [{ deal, oferta, t, etapa, avancou: true|false|null }] (null = ainda dentro dos 7 dias). */
export function avaliarOfertas(sugestoes = []) {
  const fechadas = sugestoes.filter(s => s.avancou === true || s.avancou === false); const geral = { k: fechadas.filter(s => s.avancou).length, n: fechadas.length };
  const out = {};
  for (const id of [...new Set(fechadas.map(s => s.oferta))]) { const l = fechadas.filter(s => s.oferta === id), e = { k: l.filter(s => s.avancou).length, n: l.length };
    const degrau = MEROV.escada(e, geral, false), f = MEROV.fator(e, geral);
    out[id] = `${e.k} de ${e.n} avançaram em 7 dias (média geral ${geral.n ? Math.round(100 * geral.k / geral.n) : 0}%) · ${MEROV.ROTULO[degrau] || degrau}${f !== 1 ? ` · fator ${String(f).replace('.', ',')}` : ''}`; }
  return { geral, porOferta: out };
}

if (process.argv[1]?.endsWith('ofertas.mjs') && process.argv.includes('--autoteste')) {
  let falhas = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) falhas++; };
  const T = h => Date.parse(`2026-11-17T${String(h).padStart(2, '0')}:00:00-03:00`);
  const b = buracos([[T(10), T(11)], [T(14), T(15)], [T(16)]], T(8));
  ok(b.length === 4 && b.map(x => x.min).join() === '60,180,60,120', 'buracos: 9–10, 11–14, 15–16 e 17–19 (reunião sem fim vira 1 h)');
  const b2 = buracos([[T(10), T(11)], [T(14), T(15)], [T(16)]], T(8)); ok(textoBuracos(b2).startsWith('09h às 10h'), 'texto do buraco em horário de Brasília');
  ok(buracos([], T(20)).length === 0, 'depois do expediente não há buraco');
  ok(buracos([[T(9), T(19)]], T(8)).length === 0, 'agenda cheia: nenhum buraco');
  ok(catalogo([]).length === CATALOGO_PADRAO.length && catalogo([{ id: 'x', nome: 'X', entrega: 'y' }]).length === 1, 'catálogo do arquivo substitui o padrão');
  ok(/se o David aprovar/.test(blocoCatalogo(CATALOGO_PADRAO)), 'concessão sempre condicionada à aprovação');
  const sug = [...Array(10)].map((_, i) => ({ oferta: 'cadastro', avancou: i < 7 })).concat([...Array(20)].map((_, i) => ({ oferta: 'margem', avancou: i < 4 })));
  const av = avaliarOfertas(sug); ok(av.geral.n === 30 && /7 de 10/.test(av.porOferta.cadastro) && /correla/.test(av.porOferta.cadastro), 'Merovíngio: cadastro 7/10 contra média = correlação');
  console.log(falhas ? `\nOFERTAS: ${falhas} falharam.` : '\nOFERTAS: todas as verificações passaram.'); process.exit(falhas ? 1 : 0);
}
