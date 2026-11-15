// Medição real do anti-bombardeio: toques proativos por pessoa nos últimos 7 dias, nas mensagens de saída do chat do CRM.
// Só leitura (crm.get). Cache: as consultas ficam no cache do crm.mjs (120 s) e as de conversas no porIds.
import * as crm from '../crm.mjs';
import * as dados from '../dados.mjs';

const DIA = 864e5;
// Tetos por situação (plano, seção 5.1). "Cliente ativo" não dá para separar daqui: entra em base fria.
export const TETOS = { quente: 4, andamento: 3, fria: 1 };
export const ROTULO_SITUACAO = { quente: 'Quente', andamento: 'Em andamento', fria: 'Base fria ou sem negócio aberto' };
const ULTIMOS8 = tel => String(tel || '').replace(/\D/g, '').slice(-8);

/** Toques por pessoa nos últimos 7 dias corridos.
 *  Toque proativo = bloco de mensagens nossas (com até 30 min entre elas) que não vem logo depois de uma mensagem do lead. Resposta a lead não conta.
 *  Pessoa = contato do CRM; sem contato, últimos 8 dígitos do telefone. */
export async function medicao(agora = Date.now()) {
  const inicio7 = agora - 7 * DIA;
  // 8 dias de janela para saber a mensagem anterior da primeira de 7 dias
  const msgs = await crm.get(`whatsapp_mensagens?select=conversa_id,direcao,enviada_em&enviada_em=gte.${dados.corte(8, new Date(agora))}&order=enviada_em.asc`, { ttl: 120, todas: true, max: 20000 });
  const porConversa = {};
  for (const m of msgs) (porConversa[m.conversa_id] ||= []).push(m);
  const ids = Object.keys(porConversa);
  const convs = ids.length ? await crm.porIds('whatsapp_conversas', 'id,telefone,nome_contato,contact_id,contacts(name)', 'id', ids, { ttl: 120 }) : [];
  const conv = Object.fromEntries(convs.map(c => [c.id, c])), ints = await dados.internos();

  const pessoas = new Map();
  let saidasNaJanela = 0;
  for (const [cid, lista] of Object.entries(porConversa)) {
    const c = conv[cid] || {};
    if (dados.ehInterno(ints, { telefone: c.telefone, nome: c.contacts?.name || c.nome_contato })) continue; // número do time ou contato de teste: não é lead
    const chave = c.contact_id ? 'c:' + c.contact_id : (ULTIMOS8(c.telefone) ? 't:' + ULTIMOS8(c.telefone) : 'v:' + cid);
    // Um toque = um bloco de saídas (mensagens seguidas, com até 30 min entre elas) que não responde a uma mensagem do lead.
    let anterior = null; // { direcao, quando } da mensagem logo antes
    for (const m of lista) {
      const quando = new Date(m.enviada_em).getTime();
      if (m.direcao === 'saida' && quando >= inicio7) {
        saidasNaJanela++;
        const p = pessoas.get(chave) || { chave, contatoId: c.contact_id || null, nome: c.contacts?.name || c.nome_contato || c.telefone || 'Sem nome', toques: 0, saidas: 0 };
        p.saidas++;
        const novoBloco = !anterior || (anterior.direcao === 'saida' && quando - anterior.quando > 30 * 60e3);
        if (novoBloco && (!anterior || anterior.direcao !== 'entrada')) p.toques++;
        pessoas.set(chave, p);
      }
      anterior = { direcao: m.direcao, quando };
    }
  }
  const tocadas = [...pessoas.values()].filter(p => p.toques > 0);

  // Situação estimada pelo que o CRM tem: reunião nos últimos 7 dias ou negócio em Negociação/Aceite/Pagamento = quente; outro negócio aberto = em andamento.
  const abertos = await dados.negociosAbertos();
  const reun = await dados.reunioes({ diasAtras: 8 });
  const comNegocio = new Set(abertos.map(n => n.contatoId).filter(Boolean));
  const quente = new Set([
    ...abertos.filter(n => /Negocia|Aceite|Pagamento/i.test(n.etapa)).map(n => n.contatoId),
    ...reun.todas.filter(r => new Date(r.quando).getTime() >= agora - 7 * DIA).map(r => r.contatoId),
  ].filter(Boolean));

  const lista = tocadas.map(p => {
    const situacao = p.contatoId && quente.has(p.contatoId) ? 'quente' : p.contatoId && comNegocio.has(p.contatoId) ? 'andamento' : 'fria';
    return { ...p, situacao, teto: TETOS[situacao], acima: p.toques > TETOS[situacao] };
  }).sort((a, b) => (b.acima - a.acima) || (b.toques - a.toques) || a.nome.localeCompare(b.nome, 'pt-BR'));

  return {
    janela: { de: new Date(inicio7), ate: new Date(agora) },
    pessoasTocadas: tocadas.length,
    toquesTotal: tocadas.reduce((s, p) => s + p.toques, 0),
    saidasTotal: saidasNaJanela,
    acimaTeto: lista.filter(p => p.acima).length,
    pessoas: lista,
    conversasLidas: ids.length,
  };
}
