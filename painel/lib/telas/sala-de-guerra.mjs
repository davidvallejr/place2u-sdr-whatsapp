// Dados da Sala de guerra (tela Visão geral) e de parte da Agenda. Só leitura: CRM por GET e arquivos do Oráculo.
// Cada parte é uma função própria: a tela embrulha cada uma com ui.bloco, então uma falha não derruba as outras.
// ponytail: cache curto por função (60 a 300 s); o CRM é consultado só quando o cache venceu.
import crypto from 'node:crypto';
import * as dados from '../dados.mjs';
import * as crm from '../crm.mjs';
import * as oraculo from '../oraculo.mjs';

const DIA = 864e5;
const memo = dados.memo; // cache por chave, o mesmo de dados.mjs
const ids = lista => [...new Set((lista || []).filter(Boolean))];
const chaveDe = (prefixo, lista) => prefixo + crypto.createHash('sha1').update(lista.slice().sort().join()).digest('hex');
const agoraMs = () => Date.now();

/** Reuniões do CRM (activities tipo meeting) de 45 dias atrás em diante. { futuras, passadas, todas }. Cache 90 s em dados.js. */
export const reunioes = () => dados.reunioes({ diasAtras: 45 });

/** Status de confirmação do campo do negócio: { [negocioId]: 'Confirmada' | 'Aguardando confirmação' | ... }. */
export function confirmacaoDos(negocioIds) {
  const lista = ids(negocioIds);
  if (!lista.length) return Promise.resolve({});
  return memo(chaveDe('conf|', lista), 120, async () => {
    const linhas = await crm.porIds('custom_field_values', 'entity_id,value', 'entity_id', lista, { ttl: 120, extra: `&field_id=eq.${dados.CRM_IDS.campos.status_reuniao}` });
    const out = {}; for (const v of linhas) if (v.value) out[v.entity_id] = String(v.value);
    return out;
  });
}

/** Temperatura do Oráculo por contato do CRM: { [contatoId]: 'quente' | 'morno' | ... } (conversas dos últimos 30 dias com decisão). */
export function temperaturaDos(contatoIds) {
  const lista = ids(contatoIds);
  if (!lista.length) return Promise.resolve({});
  return memo(chaveDe('temp|', lista), 120, async () => {
    const convs = await crm.porIds('whatsapp_conversas', 'id,contact_id', 'contact_id', lista, { ttl: 120 });
    const dec = dados.decisoesPorConversa(30), out = {};
    for (const c of convs) if (dec[c.id]) out[c.contact_id] = dec[c.id].temperatura;
    return out;
  });
}

/** Mensagens de saída do chat do CRM: contagem entre `desde` (ISO) e agora. */
export const mensagensDesde = desde => crm.contar(`whatsapp_mensagens?direcao=eq.saida&enviada_em=gte.${desde}`, { ttl: 60 });

/** Confirmações registradas pelo Oráculo em cada reunião (valores são datas ou texto). Conta as que caem no período. */
const toquesNo = (r, periodo) => r.todas.reduce((s, x) => s + Object.values(x.confirmacoes || {}).filter(t => dados.noPeriodo(t, periodo)).length, 0);

/** Potes: reuniões marcadas pelo SDR David (doOraculo) hoje, na semana e no mês, contra as metas. `crm` traz a mesma conta com as reuniões de todo o CRM. */
export async function potes() {
  const r = await reunioes(), p = dados.periodos(), m = dados.metas();
  const conta = (per, soOraculo) => r.todas.filter(x => x.marcadaEm && dados.noPeriodo(x.marcadaEm, per) && (!soOraculo || x.doOraculo)).length;
  return { hoje: conta(p.hoje, true), semana: conta(p.semana, true), mes: conta(p.mes, true), crm: { hoje: conta(p.hoje), semana: conta(p.semana), mes: conta(p.mes) }, metas: m };
}

/** Os quatro números do dia, mais a próxima reunião. */
export async function hoje() {
  const r = await reunioes(), p = dados.periodos(), m = dados.metas();
  const leads = Object.values(dados.decisoesPorConversa(1)).filter(x => x.mensagensEnviadas > 0).length;
  const msgs = await mensagensDesde(dados.corte(0));
  const conf = await confirmacaoDos(r.futuras.map(x => x.negocioId));
  const confirmadas = r.futuras.filter(x => conf[x.negocioId] === 'Confirmada').length;
  return { leads, leadsMeta: m.leadsDia, msgs, futuras: r.futuras.length, confirmadas, toques: toquesNo(r, p.hoje), proxima: r.futuras[0] || null };
}

/** Ranking da semana por closer (reuniões criadas de segunda a domingo). */
export async function ranking() {
  const r = await reunioes(), semana = dados.periodos().semana, cont = {};
  for (const x of r.todas) if (x.marcadaEm && dados.noPeriodo(x.marcadaEm, semana)) { const k = x.closer || 'Sem closer'; cont[k] = (cont[k] || 0) + 1; }
  return Object.entries(cont).map(([nome, total]) => ({ nome, total })).sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome));
}

/** Últimas reuniões marcadas (pela data de criação no CRM). */
export async function ultimasMarcadas(n = 6) {
  const r = await reunioes();
  return r.todas.filter(x => x.marcadaEm).sort((a, b) => new Date(b.marcadaEm) - new Date(a.marcadaEm)).slice(0, n);
}

/** Os quatro números dos últimos 30 dias. Cada um com a conta que o define. */
export async function ultimos30() {
  const r = await reunioes(), desde = dados.corte(30), dec = dados.decisoesPorConversa(30);
  const atendidos = Object.values(dec).filter(x => x.mensagensEnviadas > 0), leads = atendidos.length;
  const agendaram = atendidos.filter(x => x.agendou).length; // mesma população do denominador: leads atendidos pelo Oráculo que tiveram reunião marcada por ele
  const msgs = await mensagensDesde(desde);
  const marcadas = r.todas.filter(x => x.marcadaEm && new Date(x.marcadaEm) >= new Date(desde));
  const ainda = marcadas.filter(x => x.status === 'pending' && new Date(x.quando).getTime() > agoraMs()).length;
  return { leads, msgs, marcadas: marcadas.length, marcadasOraculo: marcadas.filter(x => x.doOraculo).length, ainda, agendaram, taxa: leads ? agendaram / leads : 0 };
}

/** Funil do SDR (últimos 30 dias): conversas conduzidas, negócio no CRM, em qualificação ou além, reunião confirmada ou além. */
export async function funil() {
  const [q, f] = await Promise.all([dados.qualificacao({ dias: 30 }), dados.funis()]);
  const dec = dados.decisoesPorConversa(30);
  const conduzidas = new Set(Object.values(dec).filter(x => x.mensagensEnviadas > 0).map(x => x.conversaId));
  const sdr = f.sdr, ordemSdr = nome => sdr?.etapas.find(e => e.nome === nome)?.ordem ?? null;
  const base = q.filter(x => conduzidas.has(x.conversaId));
  const comNegocio = base.filter(x => x.negocio);
  const alemDoSdr = x => sdr && x.negocio.funil !== sdr.nome; // negócio já está fora do funil SDR: passou da etapa de reunião
  const emQual = comNegocio.filter(x => alemDoSdr(x) || (ordemSdr(x.negocio.etapa) ?? 0) >= 4);
  const reuniao = comNegocio.filter(x => alemDoSdr(x) || (ordemSdr(x.negocio.etapa) ?? 0) >= 5);
  return { etapas: [
    { rotulo: 'Conversas conduzidas', valor: conduzidas.size },
    { rotulo: 'Negócio no CRM', valor: comNegocio.length },
    { rotulo: 'Em qualificação ou além', valor: emQual.length },
    { rotulo: 'Reunião confirmada ou além', valor: reuniao.length },
  ], semSdr: !sdr };
}

/** Mensagens de saída por dia (últimos 14 dias, Brasília) e reuniões criadas no dia. */
export async function porDia(dias = 14) {
  const r = await reunioes();
  const linhas = await crm.get(`whatsapp_mensagens?select=enviada_em&direcao=eq.saida&enviada_em=gte.${dados.corte(dias - 1)}`, { ttl: 120, todas: true, max: 20000 });
  const chaves = Array.from({ length: dias }, (_, i) => oraculo.diaSP(agoraMs() - (dias - 1 - i) * DIA));
  const msgs = {}, reun = {};
  for (const m of linhas) { const k = oraculo.diaSP(m.enviada_em); msgs[k] = (msgs[k] || 0) + 1; }
  for (const x of r.todas) if (x.marcadaEm) { const k = oraculo.diaSP(x.marcadaEm); reun[k] = (reun[k] || 0) + 1; }
  return chaves.map(k => ({ dia: k, msgs: msgs[k] || 0, reunioes: reun[k] || 0 }));
}

/** Temperatura, encaixe no ICP e objeções das conversas com decisão do Oráculo (últimos 30 dias). */
export async function leadsOraculo() {
  const q = await dados.qualificacao({ dias: 30 }), dec = dados.decisoesPorConversa(30);
  const contar = (lista, chave) => lista.reduce((m, x) => { const k = chave(x); m[k] = (m[k] || 0) + 1; return m; }, {});
  const objecoes = contar(Object.values(dec).flatMap(x => x.objecoes), o => o);
  return { total: q.length, temperatura: contar(q, x => x.temperatura || 'indefinido'), icp: contar(q, x => x.icp.faixa), objecoes, humano: q.filter(x => x.pediuHumano) };
}

/** Cases que mais geram reunião (últimos 30 dias): usos = conversas em que o Oráculo usou o case; reuniões = dessas, as que marcaram reunião. */
export async function cases() {
  const dec = dados.decisoesPorConversa(30), mapa = {};
  for (const c of Object.values(dec)) for (const nome of c.cases) {
    const m = (mapa[nome] ||= { nome, usos: 0, reunioes: 0 });
    m.usos++; if (c.agendou) m.reunioes++;
  }
  return Object.values(mapa).sort((a, b) => b.reunioes - a.reunioes || b.usos - a.usos).slice(0, 8);
}

/** Resultado das reuniões que já deviam ter acontecido nos últimos 30 dias (do CRM). Lista de { rotulo, valor }. */
export async function resultados() {
  const r = await reunioes(), agora = agoraMs(), desde = new Date(dados.corte(30)), cont = {};
  for (const x of r.todas) {
    const t = new Date(x.quando).getTime();
    if (t >= desde.getTime() && t < agora) { const k = x.resultado.rotulo; cont[k] = (cont[k] || 0) + 1; }
  }
  return Object.entries(cont).map(([rotulo, valor]) => ({ rotulo, valor })).sort((a, b) => b.valor - a.valor);
}

/** Base do David: o que está guardado no Oráculo e no painel. */
export function base() {
  return { fila: oraculo.fila().length, cases: oraculo.cases().length, docs: oraculo.conhecimento().length, entradas: dados.entradas().length };
}
