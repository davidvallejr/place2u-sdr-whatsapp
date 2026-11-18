// Cases oficiais da Place2u (planilha do David: CANAL, NICHO, RESULTADO, SERVIÇO, CONSULTOR, LINK, HISTÓRIA).
// Lê o CSV, corrige grafia, limpa o link, liga ao cliente já conhecido quando a história cita o nome, marca duplicados
// e números que não batem (resultado × história). Case com divergência: só o RESULTADO pode ser citado; a história vai sem números.
// Funções puras. Teste: node cases-oficiais.mjs --autoteste
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

export function lerCSV(txt) { // CSV com aspas e quebras de linha dentro das células
  const L = []; let row = [], cel = '', q = false;
  for (let i = 0; i < txt.length; i++) { const ch = txt[i];
    if (q) { if (ch === '"' && txt[i + 1] === '"') { cel += '"'; i++; } else if (ch === '"') q = false; else cel += ch; continue; }
    if (ch === '"') q = true; else if (ch === ',') { row.push(cel); cel = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[i + 1] === '\n') i++; row.push(cel); L.push(row); row = []; cel = ''; } else cel += ch; }
  if (cel || row.length) { row.push(cel); L.push(row); }
  return L.filter(r => r.some(c => c.trim()));
}

const GRAFIA = { 'instrumentos musicas': 'Instrumentos musicais', 'arame farmado': 'Arame farpado', 'eletronicos': 'Eletrônicos', 'eletrica': 'Elétrica', 'impressao 3d': 'Impressão 3D', 'autopecas': 'Autopeças', 'cosmeticos': 'Cosméticos', 'multinicho': 'Multinicho', 'meias': 'Meias' };
const CANAL = c => String(c || '').replace(/tiktok shop/i, 'TikTok Shop').replace(/\s*\+\s*/g, ' + ').trim();
const CATS = [['Pet', ['pet']], ['Brinquedos & Infantil', ['infantil', 'brinqued']], ['Moda & Acessórios', ['moda', 'meia', 'plus size']], ['Beleza & Cosméticos', ['cosm']], ['Saúde & Suplementos', ['encapsul', 'suplement']],
  ['Automotivo', ['autope', 'som automot']], ['Ferramentas, Construção & Elétrica', ['tinta', 'arame', 'eletrica', 'eletric']], ['Eletrônicos & Informática', ['eletron', 'impressao 3d', 'instrument']], ['Limpeza & Embalagens', ['embalag']],
  ['Casa, Decoração & Utilidades', ['cama', 'mesa', 'banho']], ['MDF, Artesanato & Personalizados', ['mdf']]];
export const categoria = nicho => (CATS.find(([, ks]) => ks.some(k => norm(nicho).includes(k))) || ['Multinicho / Outros'])[0];
export const limparLink = u => { try { const x = new URL(String(u).trim()); return `${x.origin}${x.pathname}`; } catch { return ''; } };
const CONHECIDOS = ['Nutriage', 'Abdul']; // clientes que já estão na base de vitórias (a história cita o nome)
const num = (v, u) => parseFloat(String(v).replace(/\./g, '').replace(',', '.')) * (/^(m|milh)/.test(u || '') && u !== 'mil' ? 1000 : 1);
/** Par "de X pra Y" (em mil): o antes e o depois que o texto afirma. */
export function par(t) {
  const m = norm(t).match(/\bde\s*(?:r\$\s*)?(\d+[\d.,]*)\s*(k|mil|milhao|m)?\b.{0,40}?\s(?:pra|para)\s*(?:\+|mais de\s*)?(?:r\$\s*)?(\d+[\d.,]*)\s*(k|mil|milhao|m)\b/);
  return m ? [num(m[1], m[2]), num(m[3], m[4])] : null;
}
const especificidade = r => (par(r) ? 10 : 0) + (String(r).match(/\d/g) || []).length;
const semNumeros = t => String(t).replace(/(?:R\$\s*)?\+?\d[\d.,]*\s*(?:k|mil|milh[õo]es|milh[ãa]o|%|x)?/gi, '…').replace(/(…\s*)+/g, '… ').replace(/\s+/g, ' ').trim();

/** Linhas da planilha → cases normalizados + alertas para o David conferir. */
export function normalizar(linhas) {
  const [cab, ...rows] = linhas, idx = n => cab.findIndex(c => norm(c).startsWith(n));
  const I = { canal: idx('canal'), nicho: idx('nicho'), res: idx('resultado'), serv: idx('servi'), cons: idx('consultor'), link: idx('link'), hist: idx('hist') };
  const cases = [], alertas = [];
  rows.forEach((r, k) => {
    const n = k + 2, nicho = GRAFIA[norm(r[I.nicho])] || String(r[I.nicho] || '').trim(), canal = CANAL(r[I.canal]), resultado = String(r[I.res] || '').trim().replace(/\s+/g, ' '), historia = String(r[I.hist] || '').trim().replace(/\s+/g, ' ');
    if (!canal && !resultado) return;
    const cliente = CONHECIDOS.find(c => norm(historia).includes(norm(c))) || '';
    const c = { linha: n, oficial: true, cliente: cliente || `${nicho} · ${canal} (case ${n - 1})`, anonimo: !cliente, nicho, categoria: categoria(nicho), canal, resultado, servico: String(r[I.serv] || '').trim().replace(/^./, s => s.toUpperCase()).replace(/(?<=^.)(.*)/, s => s.toLowerCase()),
      consultor: String(r[I.cons] || '').trim(), link: limparLink(r[I.link]), historia, depoimento: /feedback/i.test(resultado), alerta: null, duplicado_de: null };
    // duplicado: mesma história de outro case
    const dup = historia.length > 60 && cases.find(x => norm(x.historia) === norm(historia));
    if (dup) { const fica = especificidade(resultado) > especificidade(dup.resultado) ? c : dup, sai = fica === c ? dup : c; sai.duplicado_de = fica.linha;
      alertas.push(`Linhas ${dup.linha} e ${n} têm a mesma história ("${dup.resultado}" × "${resultado}"): ficou a linha ${fica.linha} ("${fica.resultado}", mais específica). Confirme se são o mesmo cliente.`); }
    // divergência: maior número da história bem acima do maior número do resultado
    // divergência: resultado e história afirmam "de X pra Y" com números diferentes (dia × mês, marco antigo × hoje não é conflito)
    const pr = par(resultado), ph = par(historia), dif = (a, b) => Math.abs(a - b) / Math.max(a, b) > 0.2;
    if (!c.depoimento && pr && ph && (dif(pr[0], ph[0]) || dif(pr[1], ph[1]))) {
      c.alerta = `resultado "${resultado}" × história "de ${ph[0]}k para ${ph[1]}k"`;
      alertas.push(`Linha ${n} (${nicho}, ${canal}): o RESULTADO diz "${resultado}", mas a HISTÓRIA diz de ${ph[0]} mil para ${ph[1]} mil. Até você confirmar, o Oráculo cita só o resultado.`);
    }
    cases.push(c);
  });
  return { cases: cases.filter(c => !c.duplicado_de), todos: cases, alertas };
}

/** Formato da base do Oráculo (mesmos campos de cases.tsv + extras do oficial). */
export function paraBase(c) {
  const hist = c.alerta ? semNumeros(c.historia) : c.historia;
  const conquista = c.depoimento ? `Depoimento do cliente. ${hist}` : `${c.resultado}${hist ? `. ${hist}` : ''}`;
  return { data: '', cliente: c.cliente, categoria: c.categoria, nicho: c.nicho, canal: c.canal, tempo: '', conquista: conquista.slice(0, 700), produto: c.servico, oficial: true, anonimo: c.anonimo, link: c.link, consultor: c.consultor, resultado: c.resultado, alerta: c.alerta };
}

if (process.argv[1]?.endsWith('cases-oficiais.mjs') && process.argv.includes('--autoteste')) {
  let falhas = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) falhas++; };
  const csv = 'CANAL,NICHO,RESULTADO,SERVIÇO,CONSULTOR,LINK,HISTÓRIA\nAmazon,Instrumentos musicas,94k em 14 dias,ASSESSORIA,Larissa,https://www.instagram.com/reel/AAA/?utm_source=ig&stkn=x,\n' +
    'Shopee,Moda,de 80k pra 300k,ASSESSORIA,Sophia,https://www.instagram.com/reel/BBB/,"Em 2 meses saiu de 100mil para +800mil, com ""copa"".\nInverno também."\n' +
    'Mercado Livre,Encapsulado,de 27k pra 465k/mes,ASSESSORIA,Giovanna,x,Nutriage chegou estagnado nos 30k e cresceu com comunicação e anúncios na plataforma toda\n' +
    'Mercado Livre,Encapsulado,mais de 100k,ASSESSORIA,Giovanna,x,Nutriage chegou estagnado nos 30k e cresceu com comunicação e anúncios na plataforma toda\nShopee,Embalagens,Feedback cliente,ASSESSORIA,Bianca,,Melhoramos o carrossel e depois o ads.\n';
  const L = lerCSV(csv); ok(L.length === 6 && L[2][6].includes('"copa"') && L[2][6].includes('\n'), 'CSV com aspas e quebra de linha dentro da célula');
  const { cases, todos, alertas } = normalizar(L);
  ok(todos[0].nicho === 'Instrumentos musicais' && todos[0].link === 'https://www.instagram.com/reel/AAA/' && todos[0].categoria === 'Eletrônicos & Informática', 'grafia corrigida, link sem rastreio, categoria');
  ok(todos[1].alerta && alertas.some(a => /Linha 3/.test(a)), 'divergência resultado × história (80k→300k × 800 mil) vira alerta');
  ok(todos[2].cliente === 'Nutriage' && !todos[2].anonimo && todos[3].duplicado_de === 4 && !todos[2].duplicado_de && cases.length === 4, 'liga ao cliente conhecido e, no duplicado, fica o mais específico (de 27k pra 465k)');
  ok(par('saiu de pouco mais de 100mil para +800mil')?.join() === '100,800' && par('platô de 12mil para +40k')?.join() === '12,40' && par('21k em 1 dia') === null, 'lê o par de X pra Y');
  ok(todos[0].cliente === 'Instrumentos musicais · Amazon (case 1)' && todos[0].anonimo, 'case sem nome ganha rótulo, sem inventar cliente');
  const b = paraBase(todos[1]); ok(!/800/.test(b.conquista) && b.conquista.startsWith('de 80k pra 300k'), 'case com divergência: história entra sem números');
  ok(paraBase(todos[4]).conquista.startsWith('Depoimento do cliente') && todos[4].depoimento, 'feedback vira depoimento (sem número)');
  console.log(falhas ? `\nCASES OFICIAIS: ${falhas} falharam.` : '\nCASES OFICIAIS: todas as verificações passaram.'); process.exit(falhas ? 1 : 0);
}
