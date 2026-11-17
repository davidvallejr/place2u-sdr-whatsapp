// Apoio das telas Objeções e Playbooks: lê os arquivos de conhecimento do Oráculo (só leitura) e conta objeções.
// Código do construtor dessas telas. Nada aqui escreve em lugar nenhum.
import * as oraculo from '../oraculo.mjs';
import * as dados from '../dados.mjs';
import * as crm from '../crm.mjs';
import * as ui from '../ui.mjs';

/** As seis tags do campo Objeção do CRM (as mesmas que roteiam a Régua 7). Rótulos e exemplos vêm do banco de objeções. */
export const TIPOS_OBJECAO = [
  { tag: 'obj-preco', rotulo: 'Preço', desc: 'Tá caro, desconto, percentual' },
  { tag: 'obj-dinheiro', rotulo: 'Dinheiro', desc: 'Não cabe no caixa agora' },
  { tag: 'obj-timing', rotulo: 'Tempo e momento', desc: 'Não é a hora, sem tempo, resultado demora' },
  { tag: 'obj-necessidade', rotulo: 'Necessidade e autonomia', desc: 'Faço sozinho, tenho alguém, só Ads, curso, nicho, margem' },
  { tag: 'obj-concorrencia', rotulo: 'Concorrência', desc: 'Mais barato, maiores, freelancer, já tentei' },
  { tag: 'obj-decisao', rotulo: 'Decisão e confiança', desc: 'Vou pensar, sócio, garantia, contrato, mês a mês' },
];

// Cache próprio de contas (a leitura do log e as contagens do CRM não devem rodar a cada abertura).
const guardado = new Map();
export async function memo(chave, seg, fn) {
  const c = guardado.get(chave);
  if (c && c.ate > Date.now()) return c.valor;
  const valor = await fn();
  guardado.set(chave, { valor, ate: Date.now() + seg * 1000 });
  return valor;
}

/** Texto de um arquivo de conhecimento do Oráculo; '' se não existir ou se o nome for inválido. */
export function lerConhecimento(arquivo) {
  try { return oraculo.conhecimentoTexto(arquivo) || ''; } catch { return ''; }
}

/** Primeira seção "## ..." cujo título bate com a regex. Devolve { titulo, texto } ou null. */
export function secao(texto, re) {
  return ui.secoesMd(texto || '', 2).find(s => re.test(s.titulo)) || null;
}

/** Lê o banco de objeções: [{ letra, titulo, fichas: [{ id, titulo, bloco, blocoTitulo, campos, ponte: [{ letra, texto }], tag, regua }] }].
 *  Cada ficha tem o formato "### A1. Título" seguido de bullets "- **Rótulo:** texto" e de sub-bullets "  - P: ..." (P.O.N.T.E.). */
export function fichasObjecoes(texto = '') {
  const blocos = []; let bloco = null, ficha = null;
  for (const l of texto.split('\n')) {
    const b = l.match(/^## BLOCO ([A-Z]) — (.+)$/);
    if (b) { bloco = { letra: b[1], titulo: b[2].trim(), fichas: [] }; blocos.push(bloco); ficha = null; continue; }
    const f = l.match(/^### ([A-Z]\d+)\. (.+)$/);
    if (f && bloco) { ficha = { id: f[1], titulo: f[2].trim(), bloco: bloco.letra, blocoTitulo: bloco.titulo, campos: {}, ponte: [], tag: null, regua: null }; bloco.fichas.push(ficha); continue; }
    if (/^## /.test(l)) { bloco = null; ficha = null; continue; }
    if (!ficha) continue;
    const p = l.match(/^\s+- ([PONTE])[:.]\s*(.*)$/);
    if (p) { ficha.ponte.push({ letra: p[1], texto: p[2].trim() }); continue; }
    const c = l.match(/^- \*\*(.+?):\*\*\s*(.*)$/);
    if (c) ficha.campos[c[1].trim()] = c[2].trim();
  }
  for (const b of blocos) for (const f of b.fichas) {
    const t = f.campos['Tag'] || '';
    f.tag = t.match(/obj-[a-z]+/)?.[0] || null;
    f.regua = t.match(/Régua 7 (E\d+)/)?.[1] || null;
  }
  return blocos.filter(b => b.fichas.length);
}

/** Objeções do Oráculo nos últimos 30 dias (log de decisões). Por tag: conversas, as que viraram reunião e usos (decisões com a tag). */
export function contagemOraculo() {
  return memo('objecoes|Oráculo', 120, () => {
    const dec = dados.decisoesPorConversa(30), reun = oraculo.estado().reunioes || {};
    const porTag = Object.fromEntries(TIPOS_OBJECAO.map(t => [t.tag, { conversas: 0, reunioes: 0, usos: 0 }]));
    for (const c of Object.values(dec)) {
      const tags = new Set(c.decisoes.map(d => d.objecao).filter(t => porTag[t]));
      for (const t of tags) { porTag[t].conversas++; if (c.agendou || reun[c.conversaId]) porTag[t].reunioes++; }
      for (const d of c.decisoes) if (porTag[d.objecao]) porTag[d.objecao].usos++;
    }
    return porTag;
  });
}

/** Como o CRM grava o campo Objeção (rótulo livre, não a tag). Agrupado na tag pelo índice do banco de objeções:
 *  "Experiência ruim anterior" é a E3 (já tentei) e "Garantia em contrato" é E4/E6 (decisão). Confirmar com o David se mudar. */
export const ROTULOS_CRM = {
  'obj-preco': ['Preço'],
  'obj-dinheiro': ['Dinheiro/caixa'],
  'obj-timing': ['Timing/prioridade'],
  'obj-necessidade': ['Necessidade/faço sozinho'],
  'obj-concorrencia': ['Concorrência', 'Experiência ruim anterior'],
  'obj-decisao': ['Decisão/pensar', 'Garantia em contrato'],
};

/** Registros no CRM com o campo Objeção em cada tag (soma dos rótulos do CRM). Sem filtro de data. Lança erro se o CRM estiver fora. */
export function contagemCrm() {
  return memo('objecoes|crm', 300, async () => {
    const campo = dados.CRM_IDS.campos.objecao;
    const pares = await Promise.all(Object.entries(ROTULOS_CRM).map(async ([tag, rotulos]) => {
      const n = await Promise.all(rotulos.map(r => crm.contar(`custom_field_values?select=entity_id&field_id=eq.${campo}&value=eq.${encodeURIComponent(r)}`, { ttl: 300 })));
      return [tag, n.reduce((a, b) => a + b, 0)];
    }));
    return Object.fromEntries(pares);
  });
}

/** Linhas de cases.tsv (sem cabeçalho): [data, cliente, nicho, categoria, canal, tempo, resultado, serviço, fonte, publicado]. */
export const CASE = { data: 0, cliente: 1, nicho: 2, categoria: 3, canal: 4, tempo: 5, resultado: 6, servico: 7, fonte: 8, publicado: 9 };
