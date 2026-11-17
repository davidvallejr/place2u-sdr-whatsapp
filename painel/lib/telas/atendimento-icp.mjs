// Código auxiliar das telas Atendimento e Qualificação. Só os construtores dessas duas telas editam este arquivo.
// Lê o CRM só por GET (crm.mjs) e o Oráculo só por arquivo (oraculo.mjs). Tudo com cache curto.
import * as crm from '../crm.mjs';
import * as dados from '../dados.mjs';
import * as oraculo from '../oraculo.mjs';

// Cache de resultado composto: promessa compartilhada; erro não fica guardado.
const guardado = new Map();
function memo(chave, segundos, fn) {
  const c = guardado.get(chave);
  if (c && c.ate > Date.now()) return c.p;
  const p = Promise.resolve().then(fn);
  guardado.set(chave, { ate: Date.now() + segundos * 1000, p });
  p.catch(() => { if (guardado.get(chave)?.p === p) guardado.delete(chave); });
  return p;
}

const decisoes = () => memo('decisoes', 60, () => dados.decisoesPorConversa(30));

// ---------- Atendimento: lista de conversas ----------
/** Conversas do chat do CRM com movimento nos últimos 30 dias, com os sinais do Oráculo e das reuniões.
 *  [{ id, nome, telefone, ultimaMensagemEm, semResposta (última mensagem é do lead), oraculo (o SDR David já decidiu algo), temperatura|null,
 *     pediuHumano, temReuniao (reunião futura no Oráculo ou no CRM), motivo (da última decisão), objecoes }] */
export function conversas() {
  return memo('conversas', 60, async () => {
    const [cs, dec, reun] = await Promise.all([
      dados.conversasRecentes({ dias: 30, limite: 500 }),
      decisoes(),
      dados.reunioes({ diasAtras: 30 }),
    ]);
    const comReuniao = new Set(reun.futuras.map(r => r.conversaId).filter(Boolean));
    return cs.map(c => {
      const d = dec[c.id] || null;
      return {
        id: c.id, nome: c.nome, telefone: c.telefone, ultimaMensagemEm: c.ultimaMensagemEm,
        semResposta: !!c.aguardandoDesde, // aguardando_resposta_desde preenchido = último lado a falar é o lead (conferido com as mensagens)
        oraculo: !!d, temperatura: d?.temperatura || null, pediuHumano: !!d?.pediuHumano,
        temReuniao: comReuniao.has(c.id) || !!d?.agendou, motivo: d?.ultima?.motivo || '', objecoes: d?.objecoes || [],
      };
    });
  });
}

/** Filtros da lista de conversas. '' = todas. */
export const FILTROS_CONVERSAS = [
  { id: '', rotulo: 'Todas' }, { id: 'quentes', rotulo: 'Quentes' }, { id: 'humano', rotulo: 'Pedem humano' },
  { id: 'reuniao', rotulo: 'Com reunião' }, { id: 'sem_resposta', rotulo: 'Sem resposta' },
];
export function passa(r, filtro) {
  switch (filtro) {
    case 'quentes': return r.temperatura === 'quente';
    case 'humano': return r.pediuHumano;
    case 'reuniao': return r.temReuniao;
    case 'sem_resposta': return r.semResposta;
    default: return true;
  }
}

/** Detalhe de uma conversa: mensagens do chat (até 200), decisões do Oráculo (mais nova primeiro), eventos do Oráculo e a linha de qualificação (negócio, campos, ICP, briefing). */
export async function detalhe(id) {
  const [msgs, dec, quali] = await Promise.all([dados.mensagens(id, { limite: 200 }), decisoes(), dados.qualificacao({ dias: 30 })]);
  const d = dec[id] || null;
  return {
    msgs,
    decisoes: d ? [...d.decisoes].reverse() : [],
    eventos: d ? [...d.eventos].slice(-12).reverse() : [],
    q: quali.find(x => x.conversaId === id) || null,
  };
}

// ---------- Atendimento: abordagem ativa (disparos do Oráculo, lidos do log) ----------
let cacheAbordagem = { ate: 0, v: [] };
/** Envios de abordagem ativa dos últimos `dias` dias, mais novo primeiro. Ignora o que foi só simulado.
 *  [{ quando, nome, telefone, fila, caso, mensagem, enviado (true|false), erro }] */
export function abordagem({ dias = 30 } = {}) {
  if (cacheAbordagem.ate > Date.now()) return cacheAbordagem.v;
  const evs = oraculo.log(dias, { ev: ['abordagem', 'erro_abordagem', 'abordagem40k', 'erro_abordagem40k'] }).filter(e => !e.simulado).reverse();
  const v = evs.map(e => {
    const erro = e.ev.startsWith('erro_');
    const msg = Array.isArray(e.mensagens) ? e.mensagens[0] : e.mensagens;
    return {
      quando: e.t, nome: e.nome || '', telefone: e.telefone || '', fila: e.ev.includes('40k') ? 'Fila 40k' : 'Inscritos',
      caso: e.case || '', mensagem: typeof msg === 'string' ? msg : '', enviado: !erro, erro: erro ? String(e.erro || '') : '',
    };
  });
  cacheAbordagem = { ate: Date.now() + 30_000, v };
  return v;
}

// ---------- Qualificação: perdidos ----------
const CAMPO_POR_ID = Object.fromEntries(Object.entries(dados.CRM_IDS.campos).map(([k, id]) => [id, k]));
/** Negócios perdidos nos últimos 90 dias, com ICP calculado pelos campos do CRM (sem o texto da conversa).
 *  [{ id, lead, titulo, valor, motivo, perdidoEm, dono, campos, icp }] ordenado pelo score. */
export function perdidos() {
  return memo('perdidos', 300, async () => {
    const ds = await crm.get(`deals?select=id,title,value,contact_id,organization_id,responsible,updated_at,loss_reason_id&status=eq.lost&updated_at=gte.${dados.corte(90)}&order=updated_at.desc`, { ttl: 300, todas: true, max: 3000 });
    const [motivos, contatos, valores] = await Promise.all([
      crm.get('loss_reasons?select=id,name', { ttl: 300, todas: true }),
      crm.porIds('contacts', 'id,name', 'id', ds.map(d => d.contact_id), { ttl: 300 }),
      crm.porIds('custom_field_values', 'entity_id,field_id,value', 'entity_id', ds.flatMap(d => [d.id, d.organization_id]), { ttl: 300 }),
    ]);
    const nomeMotivo = Object.fromEntries(motivos.map(m => [m.id, m.name]));
    const nomeContato = Object.fromEntries(contatos.map(c => [c.id, c.name]));
    const porEntidade = {};
    for (const v of valores) { const k = CAMPO_POR_ID[v.field_id]; if (k && v.value) (porEntidade[v.entity_id] ||= {})[k] = v.value; }
    return ds.map(d => {
      const campos = { ...(porEntidade[d.organization_id] || {}), ...(porEntidade[d.id] || {}) };
      return {
        id: d.id, lead: nomeContato[d.contact_id] || d.title || '(sem nome)', titulo: d.title, valor: d.value || 0,
        motivo: nomeMotivo[d.loss_reason_id] || 'Sem motivo no CRM', perdidoEm: d.updated_at, dono: d.responsible || '',
        campos, icp: dados.icp({ ...campos }),
      };
    }).sort((a, b) => b.icp.score - a.icp.score);
  });
}
