// Código das telas de canais (Abordagem ativa, E-mail marketing, Reengajamento). Só o construtor de canais edita este arquivo.
// Só leitura: CRM por crm.mjs (GET) e arquivos do oraculo/email por oraculo.mjs. Nada aqui grava no CRM nem envia mensagem.
import * as crm from '../crm.mjs';
import * as dados from '../dados.mjs';
import * as oraculo from '../oraculo.mjs';
import * as ui from '../ui.mjs';
import * as L from './pipeline-vendas.mjs';

export const DIA = 864e5;

/** Dia da semana em Brasília (0 = domingo). */
export const diaSemanaSP = (agora = new Date()) => new Date(oraculo.diaSP(agora) + 'T12:00:00-03:00').getDay();

// ---------- plano diretor, seção 6 (lido do arquivo, não copiado) ----------
/** Tabelas da seção 6 do plano diretor: [{ cabecalho: [...], linhas: [[...], ...] }]. Vazio se o arquivo não existe. */
export function tabelasDoPlano() {
  const txt = oraculo.doc('plano-diretor-comercial.md') || '';
  const sec = txt.split(/^## /m).find(s => /^6\. /.test(s)) || '';
  const tabelas = []; let atual = null;
  for (const l of sec.split('\n')) {
    if (!l.startsWith('|')) { atual = null; continue; }
    const cel = l.split('|').slice(1, -1).map(s => s.trim());
    if (cel.every(c => /^:?-+:?$/.test(c))) continue; // linha separadora
    if (!atual) { atual = { cabecalho: cel, linhas: [] }; tabelas.push(atual); } else atual.linhas.push(cel);
  }
  return tabelas;
}
const tabelaPlano = (tabelas, primeiraCelula) => tabelas.find(t => t.cabecalho[0] === primeiraCelula) || null;

/** Faixas de faturamento da seção 6.2 do plano (oferta por faixa). idx = posições em faixaFaturamento(). */
export const FAIXAS = [
  { id: 'ate7', rotulo: 'Até R$ 7 mil, sem outro negócio', idx: [0], chavePlano: 'Até R$ 7 mil' },
  { id: '7a40', rotulo: 'R$ 7 mil a R$ 40 mil', idx: [1], chavePlano: 'R$ 7 mil a R$ 40 mil' },
  { id: 'acima40', rotulo: 'Acima de R$ 40 mil', idx: [2, 3, 4, 5], chavePlano: 'Acima de R$ 40 mil' },
  { id: 'sem', rotulo: 'Sem faturamento preenchido (ou fora das 6 faixas)', idx: null, chavePlano: 'Sem faturamento' },
];
/** Oferta e quem fala o preço, por faixa, da seção 6.2 do plano. */
export function ofertaDaFaixa(faixa) {
  const t = tabelaPlano(tabelasDoPlano(), 'Faixa');
  const l = t?.linhas.find(r => r[0].toLowerCase().startsWith(faixa.chavePlano.toLowerCase()) || (faixa.id === 'ate7' && /^Até R\$ 7 mil/.test(r[0])));
  return l ? { oferta: l[2], quem: l[3], perdidosPlano: l[1] } : null;
}

/** Sequência, mensagem e parada por motivo, da seção 6.3 do plano. */
export function sequenciaDoPlano(chave) {
  const t = tabelaPlano(tabelasDoPlano(), 'Motivo');
  const l = t?.linhas.find(r => r[0] === chave);
  return l ? { motivo: l[0], tamanho: l[1], mensagem: l[2], sequencia: l[3], parada: l[4] } : null;
}

/** Liga um motivo de perda do CRM à linha correspondente da seção 6.3. null = sem linha (ex.: "Cliente desistiu do projeto de marketplace"). */
export function linhaDoPlano({ motivo, tipo, etapa, funil }) {
  if (!motivo) return 'Sem motivo registrado';
  if (/aceite|pagamento/i.test(etapa || '')) return 'Perdido depois do aceite ou no pagamento';
  if (tipo === 'ipc') return /maturidade/i.test(motivo) ? 'Sem fit ou sem maturidade' : 'Não contatar';
  if (/Sumiu/i.test(motivo)) return 'Sumiu após proposta';
  if (/Orçamento/i.test(motivo)) return 'Orçamento';
  if (/^Timing$/i.test(motivo)) return funil === 'SDR' ? 'Timing perdido no SDR' : 'Timing perdido no Closer, sem mês de retorno';
  if (/concorr/i.test(motivo)) return 'Fechou com a concorrência';
  if (/maturidade|Produto incompat/i.test(motivo)) return 'Sem fit ou sem maturidade';
  if (/Não vê valor|Objeção|estruturar internamente/i.test(motivo)) return 'Não vê valor, objeção, fez internamente';
  return null;
}

// ---------- perdidos do CRM (negócios lost), com cache de 5 min ----------
export const RECENCIA = [
  { id: 'ate30', rotulo: '0 a 30 dias', ate: 30 },
  { id: 'de31a90', rotulo: '31 a 90 dias', ate: 90 },
  { id: 'de91a180', rotulo: '91 a 180 dias', ate: 180 },
  { id: 'mais180', rotulo: 'Mais de 180 dias', ate: Infinity },
];
export const recenciaDe = dias => RECENCIA.find(r => dias <= r.ate).id;

let memoPerdidos = null; // { ate, promessa }
/** Negócios perdidos do CRM, cada um com: { id, valor, motivo, tipo ('loss'|'ipc'|null), etapa, funil, faixa (id), recencia (id), diasDesde, perdidoEm, contatoDepois }.
 *  Só GET. Cache de 5 min; erro não fica em cache. */
export function perdidosCRM() {
  if (memoPerdidos && memoPerdidos.ate > Date.now()) return memoPerdidos.promessa;
  const promessa = carregarPerdidos().catch(e => { memoPerdidos = null; throw e; });
  memoPerdidos = { ate: Date.now() + 300_000, promessa };
  return promessa;
}
async function carregarPerdidos() {
  const [ds, motivos, ipcs, funis] = await Promise.all([
    crm.get('deals?select=id,contact_id,value,stage_id,loss_reason_id,ipc_reason_id,updated_at&status=eq.lost&order=updated_at.desc', { ttl: 300, todas: true, max: 5000 }),
    crm.get('loss_reasons?select=id,name', { ttl: 300 }),
    crm.get('ipc_reasons?select=id,name', { ttl: 300 }),
    dados.funis(),
  ]);
  const ids = ds.map(d => d.id), contatos = [...new Set(ds.map(d => d.contact_id).filter(Boolean))];
  const [fat, convs, atvs] = await Promise.all([
    crm.porIds('custom_field_values', 'entity_id,value', 'entity_id', ids, { ttl: 300, extra: `&field_id=eq.${dados.CRM_IDS.campos.faturamento}` }),
    crm.porIds('whatsapp_conversas', 'contact_id,ultima_mensagem_em', 'contact_id', contatos, { ttl: 300 }),
    crm.porIds('activities', 'contact_id,created_at', 'contact_id', contatos, { ttl: 300, extra: '&status=eq.done' }),
  ]);
  const nomeMotivo = new Map(motivos.map(m => [m.id, String(m.name || '').replace(/^\s*❌\s*PERDA:\s*/, '').trim()]));
  const nomeIpc = new Map(ipcs.map(m => [m.id, String(m.name || '').trim()]));
  const fatPorDeal = new Map(fat.map(f => [f.entity_id, f.value]));
  const ultimaConv = new Map(), ultimaAtv = new Map();
  for (const c of convs) if (c.ultima_mensagem_em && (!ultimaConv.get(c.contact_id) || c.ultima_mensagem_em > ultimaConv.get(c.contact_id))) ultimaConv.set(c.contact_id, c.ultima_mensagem_em);
  for (const a of atvs) if (a.created_at && (!ultimaAtv.get(a.contact_id) || a.created_at > ultimaAtv.get(a.contact_id))) ultimaAtv.set(a.contact_id, a.created_at);
  const agora = Date.now();
  return ds.map(d => {
    const etapa = funis.etapa[d.stage_id] || {};
    const sdr = !!funis.sdr && etapa.funilId === funis.sdr.id;
    const tipo = d.loss_reason_id ? 'loss' : d.ipc_reason_id ? 'ipc' : null;
    const motivo = tipo === 'loss' ? nomeMotivo.get(d.loss_reason_id) : tipo === 'ipc' ? nomeIpc.get(d.ipc_reason_id) : null;
    const quando = new Date(d.updated_at).getTime(), diasDesde = Math.floor((agora - quando) / DIA);
    const textoFat = fatPorDeal.get(d.id), faixaIdx = dados.faixaFaturamento(textoFat);
    const faixa = faixaIdx == null ? 'sem' : faixaIdx <= 0 ? 'ate7' : faixaIdx === 1 ? '7a40' : 'acima40';
    const depois = t => !!t && new Date(t).getTime() > quando;
    return {
      id: d.id, valor: d.value || 0, motivo: motivo || null, tipo, etapa: etapa.nome || '', funil: sdr ? 'SDR' : 'Closer',
      faixa, faturamento: textoFat || '', recencia: recenciaDe(diasDesde), diasDesde, perdidoEm: d.updated_at,
      contatoDepois: !!d.contact_id && (depois(ultimaConv.get(d.contact_id)) || depois(ultimaAtv.get(d.contact_id))),
      linhaPlano: linhaDoPlano({ motivo, tipo, etapa: etapa.nome, funil: sdr ? 'SDR' : 'Closer' }),
    };
  });
}

/** Rótulo de motivo para tela (sem prefixo do CRM). */
export const rotuloMotivo = p => p.motivo || 'Sem motivo registrado';

// ---------- filas do Pipeline Review, contadas ao vivo (a mesma conta da tela Pipeline) ----------
export const FILAS_ABORDAGEM = ['W6', 'E2', 'E3'];
export const FILAS_REENGAJAMENTO = ['D1', 'D2', 'D3', 'D4', 'E3', 'E4', 'E5'];
export const FILAS_EMAIL = ['E1', 'E2', 'E3', 'E4', 'E5'];
/** Cartão com as filas pedidas (ids do Pipeline Review), com o tamanho de agora. Se o CRM não responder, o cartão diz isso em vez de mostrar número velho. */
export async function cartaoFilas(titulo, ids, { sub = '', nota = '' } = {}) {
  let corpo;
  try {
    const B = await L.base(), todas = [...L.filasDe(B, 'sdr'), ...L.filasDe(B, 'closer')];
    const filas = ids.map(id => todas.find(q => q.id === id)).filter(Boolean);
    corpo = ui.h`${ui.tabela([
      { rotulo: 'Fila', valor: q => ui.h`<a href="/pipeline?aba=${q.id.startsWith('D') ? 'closer' : 'sdr'}#${q.id}">${q.nome}</a>` },
      { rotulo: 'Tamanho agora', valor: q => ui.num(q.total) },
      { rotulo: 'O que fazer', valor: q => q.oque },
    ], filas)}${ui.comoContamos(`mesma conta da tela Pipeline Review, lida do CRM às ${ui.fmtHora(new Date(B.agora))} (cache de 5 min). A regra de cada fila está lá. ${nota}`)}`;
  } catch (e) {
    console.error('[filas do pipeline] CRM:', e.message);
    corpo = ui.aviso('O CRM não respondeu agora, então as filas ficam sem tamanho. Veja a tela Pipeline Review em instantes.', 'alerta');
  }
  return ui.cartao(titulo, corpo, { sub });
}

// ---------- leitura de arquivos do Oráculo ----------
/** Data (AAAA-MM-DD, Brasília) N dias atrás. */
export const diaAtras = (n, agora = new Date()) => oraculo.diaSP(new Date(agora).getTime() - n * DIA);
/** Teto frio do dia e a conta dele, igual ao Oráculo (min de DISPARO_MAX_DIA e DISPARO_INSCRITOS_MAX; padrões 20 e 10). */
export function configFrio() {
  const v = oraculo.config().valores;
  const num = (k, p) => (v[k] === undefined || v[k] === '' || isNaN(+v[k]) ? p : +v[k]);
  return {
    teto: Math.min(num('DISPARO_MAX_DIA', 20), num('DISPARO_INSCRITOS_MAX', 10)),
    inscMin: num('DISPARO_INSCRITOS_MIN', 5), inscMax: num('DISPARO_INSCRITOS_MAX', 10), inscDias: num('DISPARO_INSCRITOS_DIAS', 90),
    gapMin: num('DISPARO_INSCRITOS_GAP_MIN', 25), gapMax: num('DISPARO_INSCRITOS_GAP_MAX', 75),
    fila40kLote: num('FILA40K_LOTE', 5), fila40kIntervalo: num('FILA40K_INTERVALO_MIN', 15), fila40kDias: num('FILA40K_DIAS_SEM_CONTATO', 14),
    aquecimentoDias: num('WARMUP_DIAS', 7),
  };
}
/** Telefone do estado do Oráculo: 55 + DDD + número (mesma regra do Oráculo). */
export const telNorm = s => { const d = String(s || '').replace(/\D/g, ''); return d.length === 10 || d.length === 11 ? '55' + d : d; };
/** Envios frios de um dia: disparos (inscritos, perdidos, 40k), boas-vindas e campanha de reengajar. Mesma conta do teto do Oráculo, sem o que está reservado.
 *  A campanha também grava em estado.disparos; por isso um telefone conta uma vez só. */
export function enviosFriosDoDia(estado, dia) {
  const doDia = t => !!t && oraculo.diaSP(t) === dia;
  const tels = new Set(Object.entries(estado.disparos || {}).filter(([, x]) => !x.pulado && doDia(x.t)).map(([tel]) => tel));
  for (const l of estado.campanha?.levas || []) for (const i of l.itens || []) if (i.status === 'enviado' && doDia(i.enviado_em)) tels.add(String(i.tel));
  return tels.size + Object.values(estado.boasvindas || {}).filter(x => !x.pulado && doDia(x.t)).length;
}
/** Teto frio de um dia, a conta única das telas Abordagem e Indicadores: { teto, usados, reservados, livre }. Reservados = horários pendentes do disparo de inscritos. */
export function tetoFrioDoDia(dia = oraculo.diaSP(), estado = oraculo.estado()) {
  const teto = configFrio().teto, usados = enviosFriosDoDia(estado, dia), d = estado.disparo_inscritos?.[dia];
  const reservados = d && !d.pausado ? (d.agenda || []).filter(s => s.status === 'pendente').length : 0;
  return { teto, usados, reservados, livre: Math.max(0, teto - usados - reservados) };
}
