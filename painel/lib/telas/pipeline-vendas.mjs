// Auxiliar das telas Pipeline, Vendas e Clientes. Só leitura: CRM (GET) e arquivos do Oráculo. Nada aqui grava nem envia.
// Um só "base" (cache de 5 min; o servidor aquece ao subir e renova a cada 4 min; vencido, mostra o anterior e renova por trás) alimenta as três telas.
import * as crm from '../crm.mjs';
import * as dados from '../dados.mjs';
import * as oraculo from '../oraculo.mjs';

const DIA = 864e5;
export const LIMITE = 40; // linhas por fila na tela; o total inteiro vai no cabeçalho da fila
const TIME_SDR = dados.TIME_SDR; // os vendedores vêm de dados.closers() e ficam em B.closers
const C = dados.CRM_IDS.campos;
// campos personalizados que não estão em CRM_IDS (ids do custom_fields do CRM)
export const CF = { faturamento: C.faturamento, statusReuniao: C.status_reuniao, dor: C.dor, produto: C.produto_ideal, origem: '79613d40-9ebe-49a9-bbbd-7c7bd269234c', fimCiclo: '0e7ed1b0-c177-4736-a5a4-46790b2bc393', prazo: 'fa7d18b9-9c6c-497a-9188-0ca5a5d242f7' };
const AGENDA = /agend|hor[aá]rio|reuni[aã]o|marcar|disponibilidade|agenda/i; // palavra de agenda numa mensagem nossa
const FALTA = /no[\s-]?show|n[aã]o compareceu|n[aã]o comparece|cliente n[aã]o com/i; // texto de resultado de falta
const TZ = 'America/Sao_Paulo';

export const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const cache = new Map();
/** Cache de resultado composto: a mesma chave dentro do prazo volta do cache; erro não fica guardado. */
export function memo(chave, seg, fn) {
  const c = cache.get(chave), agora = Date.now();
  if (c && (c.ate > agora || c.renovando)) return c.p;
  const p = Promise.resolve().then(fn), novo = { ate: agora + seg * 1000, p };
  if (c?.pronto && agora - c.ate < 30 * 60_000) { // venceu há menos de 30 min: devolve o anterior na hora e renova por trás
    c.renovando = true;
    p.then(() => { novo.pronto = true; cache.set(chave, novo); }, () => { c.renovando = false; });
    return c.p;
  }
  cache.set(chave, novo);
  p.then(() => { novo.pronto = true; }, () => cache.delete(chave));
  return p;
}
/** Dias inteiros desde um ISO até `ref`; null se não há data. */
export const dias = (iso, ref = Date.now()) => iso ? Math.floor((ref - new Date(iso).getTime()) / DIA) : null;
/** Dias até a data (negativo se já passou) — para vencimentos. */
const diasAte = (iso, ref) => iso ? Math.round((new Date(iso).getTime() - ref) / DIA) : null;
export const mediana = arr => { const a = arr.filter(x => x != null).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2); };
export const linkNegocio = id => id ? `${crm.URL_CRM}/deal/${id}` : null;
const dataCurta = iso => new Date(iso).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const dataDia = iso => new Date(iso).toLocaleDateString('pt-BR', { timeZone: TZ });
const porChave = (lista, k, fn = x => x) => { const m = {}; for (const x of lista) if (x[k]) (m[x[k]] ||= []).push(fn(x)); return m; };
async function emLotes(itens, n, fn) { // no máximo n chamadas ao CRM ao mesmo tempo
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => { while (i < itens.length) { const k = i++; out[k] = await fn(itens[k]); } }));
  return out;
}
/** Resumo das últimas mensagens de uma conversa (vêm do mais novo para o mais antigo). */
function resumoConversa(ms) {
  const ent = ms.filter(m => m.direcao === 'entrada'), sai = ms.filter(m => m.direcao === 'saida');
  return { ultima: ms[0]?.direcao || null, ultimaEntradaEm: ent[0]?.enviada_em || null, ultimaSaidaEm: sai[0]?.enviada_em || null, temEntrada: ent.length > 0, saidaAgenda: sai.some(m => AGENDA.test(m.conteudo || '')) };
}
/** Soma meses a uma data ISO e devolve AAAA-MM-DD (Brasília). */
const somaMeses = (iso, meses) => { const d = new Date(iso); d.setMonth(d.getMonth() + meses); return oraculo.diaSP(d); };

// ---------- base: uma carga por vez, guardada por 5 min ----------
let carga = null, guardada = null; // guardada = { B, ate }
const carregar = () => carga ||= carregarBase().then(B => { guardada = { B, ate: Date.now() + 300_000 }; return B; }).finally(() => { carga = null; });
/** Tudo que as três telas usam, de uma vez. Dentro de 5 min volta o guardado; vencido há menos de 30 min, volta o guardado e renova por trás. Lança erro se o CRM não responder. */
export function base() {
  const g = guardada, agora = Date.now();
  if (!g || agora - g.ate > 30 * 60_000) return carregar();
  if (g.ate <= agora) carregar().catch(() => { });
  return Promise.resolve(g.B);
}
export const CARREGANDO = new Error('Carregando os dados do CRM, atualize em instantes.');
/** Para tela: devolve o guardado na hora; sem nada guardado, espera a carga em curso até `ms` e, se não deu tempo, lança CARREGANDO (a tela mostra o aviso em vez de travar). */
export function baseRapida(ms = 2000) {
  if (guardada) return base();
  let t; return Promise.race([carregar(), new Promise((_, nao) => { t = setTimeout(nao, ms, CARREGANDO); })]).finally(() => clearTimeout(t));
}
/** Aquece ao subir e renova antes de vencer (4 min < 5 min), sempre uma carga por vez. Devolve o timer (já solto do processo). */
export function aquecer(cadaSeg = 240) {
  const roda = () => carregar().catch(e => console.error('[aquecimento da base] CRM:', String(e?.message || e).slice(0, 200)));
  roda(); return setInterval(roda, cadaSeg * 1000).unref();
}
async function carregarBase() {
  const agora = Date.now();
  const feitaEm = `&activities.status=eq.done&activities.date_time=gte.${dados.corte(365)}&activities.limit=1`; // filtro da atividade embutida: concluída, nos últimos 365 dias, só uma
  const [f, abertos, reu, pend, feitas, interac, pagos, ganhos, perdidos, motivos, ipc, dpr, produtos, convs, leadsTodos, closers, feitasLead] = await Promise.all([
    dados.funis(),
    dados.negociosAbertos(),
    dados.reunioes({ diasAtras: 60 }),
    crm.get('activities?select=id,type,title,date_time,responsible,deal_id,contact_id&status=eq.pending&order=date_time.asc', { todas: true, max: 20000, ttl: 120 }),
    // última atividade concluída (365 dias) de cada negócio: o CRM devolve só a mais recente por negócio, em vez das 38 mil atividades do ano
    crm.get(`deals?select=id,activities(date_time)&status=in.(open,won,lost)&order=id${feitaEm}&activities.order=date_time.desc`, { todas: true, max: 30000, ttl: 300 }),
    crm.get(`interactions?select=deal_id,type,created_at&type=in.(stage_change,funnel_transfer,note)&created_at=gte.${dados.corte(60)}&order=created_at.desc`, { todas: true, max: 20000, ttl: 300 }),
    crm.get('deal_payment_links?select=id,deal_id,amount,status,expires_at,paid_at,paid_amount,payment_method,installments,created_at&order=created_at.desc', { todas: true, ttl: 120 }),
    crm.get('deals?select=id,title,value,responsible,contact_id,organization_id,won_at,stage_id,created_at,updated_at&status=eq.won&order=won_at.desc', { todas: true, max: 5000, ttl: 300 }),
    crm.get('deals?select=id,title,value,responsible,contact_id,organization_id,stage_id,loss_reason_id,ipc_reason_id,created_at,updated_at&status=eq.lost&order=updated_at.desc', { todas: true, max: 5000, ttl: 300 }),
    crm.get('loss_reasons?select=id,name', { ttl: 600 }),
    crm.get('ipc_reasons?select=id,name', { ttl: 600 }),
    crm.get('deal_products?select=deal_id,product_id&order=deal_id,product_id', { todas: true, max: 20000, ttl: 300 }),
    crm.get('products?select=id,name', { ttl: 600 }),
    dados.conversasRecentes({ dias: 14, limite: 1000 }),
    crm.get('lead_inbox?select=id,title,contact_id,created_at,responsible,status&status=in.(new,discarded,auto_discarded)&order=id', { todas: true, max: 5000, ttl: 120 }),
    dados.closers(),
    // leads da caixa com alguma atividade concluída (histórico inteiro, ligação por lead_inbox_id). ponytail: lê a coluna inteira (22 mil linhas hoje); passando de 60 mil, buscar por lote de leads
    crm.get('activities?select=lead_inbox_id&status=eq.done&lead_inbox_id=not.is.null&order=id', { todas: true, max: 60000, ttl: 300 }),
  ]);
  const leads = leadsTodos.filter(l => !/\bteste\b/i.test(l.title || '')); // lead de teste do time não entra nas filas
  // valores dos campos personalizados (do negócio e da organização)
  // perdidos ficam de fora: nenhuma fila nem tela lê campo personalizado de negócio perdido
  const ids = [...new Set([...abertos.map(d => d.id), ...ganhos.map(d => d.id), ...reu.todas.map(r => r.negocioId)].filter(Boolean))];
  const orgs = abertos.map(d => d.empresaId).filter(Boolean);
  const sdrId = f.sdr?.id, closerId = f.funis.find(x => x.nome === 'Closer')?.id;
  const abertosSdr = abertos.filter(d => d.funilId === sdrId), abertosCloser = abertos.filter(d => d.funilId === closerId);
  // segunda leva, tudo em paralelo e em lotes grandes (o CRM atende poucas consultas por segundo: o que pesa é o número de chamadas)
  const [cfv, feitasContato, reuSdr, msgs] = await Promise.all([
    crm.porIds('custom_field_values', 'entity_id,field_id,value', 'entity_id', [...ids, ...orgs], { ttl: 300, lote: 150, extra: `&field_id=in.(${Object.values(CF).join(',')})&order=id` }),
    // contatos desses leads com atividade concluída nos últimos 365 dias (uma atividade por contato basta)
    crm.porIds('contacts', 'id,activities(id)', 'id', leads.map(l => l.contact_id), { ttl: 300, lote: 150, extra: `&order=id${feitaEm}` }),
    // negócios do funil SDR com qualquer reunião, sem limite de data (a regra de W3 e E1 não tem janela)
    crm.porIds('activities', 'deal_id', 'deal_id', abertosSdr.map(d => d.id), { ttl: 300, lote: 150, extra: '&type=eq.meeting&order=id' }),
    // mensagens das conversas da janela, 120 conversas por consulta, da mais nova para a mais antiga (antes era uma consulta por conversa)
    // ponytail: cada lote traz até 5000 mensagens (hoje são umas 900); se as conversas crescerem muito, baixar o lote
    crm.porIds('whatsapp_mensagens', 'conversa_id,direcao,conteudo,enviada_em', 'conversa_id', convs.map(c => c.id), { ttl: 300, lote: 120, extra: '&order=enviada_em.desc' }).catch(() => null),
  ]);
  // resumo das últimas 30 mensagens de cada conversa (null se o CRM não entregou as mensagens: a conversa fica fora das filas W1 a W3)
  const msgsConv = porChave(msgs || [], 'conversa_id'), resumo = {};
  for (const c of convs) resumo[c.id] = msgs ? resumoConversa((msgsConv[c.id] || []).sort((a, b) => String(b.enviada_em).localeCompare(String(a.enviada_em))).slice(0, 30)) : null;
  const feitaLead = new Set(feitasLead.map(a => a.lead_inbox_id)), comReuniao = new Set(reuSdr.map(a => a.deal_id));
  const valorCF = {}; for (const v of cfv) if (v.value != null && v.value !== '') (valorCF[v.entity_id] ||= {})[v.field_id] = v.value;
  const cv = (id, campo) => valorCF[id]?.[campo] ?? null;
  const campoNeg = (d, campo) => cv(d.id, campo) ?? cv(d.empresaId, campo) ?? null;
  // atividades: pendentes por negócio; última concluída por negócio e contatos com atividade
  const pendDeal = porChave(pend.filter(a => a.deal_id), 'deal_id');
  const ultFeita = {}; for (const d of feitas) if (d.activities?.[0]) ultFeita[d.id] = d.activities[0].date_time;
  const feitaContato = new Set(feitasContato.filter(c => c.activities?.length).map(c => c.id));
  // interações: última entrada de etapa, notas por negócio, transferências para closer
  const ultStage = {}, notas = porChave(interac.filter(i => i.type === 'note'), 'deal_id', i => i.created_at), transferencias = interac.filter(i => i.type === 'funnel_transfer');
  for (const i of interac) if (i.type !== 'note' && i.deal_id && (!ultStage[i.deal_id] || i.created_at > ultStage[i.deal_id])) ultStage[i.deal_id] = i.created_at;
  const convPorContato = {}; for (const c of convs) if (c.contatoId && !convPorContato[c.contatoId]) convPorContato[c.contatoId] = c;
  // negócios no mesmo formato (abertos já vêm de dados.negociosAbertos; ganhos e perdidos são montados aqui)
  const enr = d => ({ id: d.id, titulo: d.title, valor: d.value || 0, dono: d.responsible || '', contatoId: d.contact_id, empresaId: d.organization_id, funilId: f.etapa[d.stage_id]?.funilId || null, funil: f.etapa[d.stage_id]?.funil || '', etapa: f.etapa[d.stage_id]?.nome || '(etapa removida)', idadeDias: dias(d.created_at), atualizadoEm: d.updated_at, wonAt: d.won_at || null });
  const ganhosE = ganhos.map(enr);
  const perdidosE = perdidos.map(d => ({ ...enr(d), motivo: motivos.find(m => m.id === d.loss_reason_id)?.name || ipc.find(m => m.id === d.ipc_reason_id)?.name || '', semMotivo: !d.loss_reason_id && !d.ipc_reason_id }));
  const todos = {}; for (const d of [...abertos, ...ganhosE, ...perdidosE]) todos[d.id] = d;
  const abertoSet = new Set(abertos.map(d => d.id));
  const dealPorContato = {}; for (const d of abertos) if (d.contatoId && (!dealPorContato[d.contatoId] || d.funilId === sdrId)) dealPorContato[d.contatoId] = d;
  const openPorContato = porChave(abertos, 'contatoId');
  const reuPorNeg = porChave(reu.todas, 'negocioId');
  const produtosPorDeal = porChave(dpr, 'deal_id', x => x.product_id), nomeProd = Object.fromEntries(produtos.map(p => [p.id, String(p.name || '').trim()]));
  const pagosPorDeal = new Set(pagos.map(p => p.deal_id));
  return { agora, closers, f, sdrId, closerId, abertos, abertosSdr, abertosCloser, abertoSet, comReuniao, reu, pendTodas: pend, pendDeal, ultFeita, feitaContato, feitaLead, ultStage, notas, transferencias, resumo, convs, convPorContato, dealPorContato, openPorContato, reuPorNeg, leads, ganhos: ganhosE, perdidos: perdidosE, todos, produtosPorDeal, nomeProd, pagos, pagosPorDeal, cv, campoNeg, dpr, produtos };
}

// ---------- renovações ----------
export const FAIXAS_RENOVACAO = ['vencidos', 'até 30 dias', '31 a 60 dias', '61 a 90 dias'];
const DATA_ISO = /^\d{4}-\d{2}-\d{2}/;

/** Renovações: negócios ganhos com a data fim do ciclo (ou estimada), até 90 dias à frente. { linhas, semData }. Usada em Clientes e em Indicadores. */
export function renovacoes(B, hoje) {
  const linhas = []; let semData = 0;
  for (const g of B.ganhos) {
    let fim = B.cv(g.id, CF.fimCiclo), estimada = false;
    if (!fim || !DATA_ISO.test(fim)) {
      const m = Number(String(B.cv(g.id, CF.prazo) || '').match(/\d+/)?.[0]);
      fim = m && g.wonAt ? somaMeses(g.wonAt, m) : null; estimada = !!fim;
    }
    if (!fim || !DATA_ISO.test(fim)) { semData++; continue; }
    const dd = Math.round((new Date(fim + 'T00:00:00-03:00') - new Date(hoje + 'T00:00:00-03:00')) / 864e5);
    if (dd > 90) continue;
    const faixa = dd < 0 ? FAIXAS_RENOVACAO[0] : dd <= 30 ? FAIXAS_RENOVACAO[1] : dd <= 60 ? FAIXAS_RENOVACAO[2] : FAIXAS_RENOVACAO[3];
    linhas.push({ contatoId: g.contatoId, titulo: g.titulo || '(sem título)', link: linkNegocio(g.id), dono: g.dono || '—', dd, faixa, fim, estimada });
  }
  return { linhas: linhas.sort((a, b) => a.dd - b.dd), semData };
}
// ---------- helpers de linha ----------
const prox = (B, id) => { const p = (B.pendDeal[id] || []).find(a => new Date(a.date_time).getTime() >= B.agora); return p ? `${p.type} · ${dataCurta(p.date_time)}` : ''; };
const vencida = (B, id) => (B.pendDeal[id] || []).find(a => new Date(a.date_time).getTime() < B.agora) || null;
const parado = (B, d) => dias(B.ultFeita[d.id], B.agora) ?? d.idadeDias;
const linhaDeal = (B, d, obs = '') => ({ titulo: d.titulo || '(sem título)', link: linkNegocio(d.id), etapa: d.etapa, dono: d.dono || '—', dias: parado(B, d), prox: prox(B, d.id), obs, dealId: d.id });
const linhaConv = (B, c, d, obs = '') => ({ titulo: c.nome, link: d ? linkNegocio(d.id) : null, etapa: d ? d.etapa : 'sem negócio aberto', dono: d?.dono || '—', dias: dias(c.ultimaMensagemEm, B.agora), prox: d ? prox(B, d.id) : '', obs, dealId: d?.id || null });
const linhaReu = (B, r, extra) => ({ titulo: r.nome || '(sem nome)', link: linkNegocio(r.negocioId), etapa: `reunião ${dataDia(r.quando)}`, dono: r.closer || '—', dias: dias(r.quando, B.agora), prox: extra || '', obs: '', dealId: r.negocioId });
const linhaLead = (B, l, etapa) => ({ titulo: l.title || '(sem título)', link: null, etapa, dono: l.responsible || '—', dias: dias(l.created_at, B.agora), prox: '', obs: '' });
const semAtividadeLead = (B, l) => !B.feitaLead.has(l.id) && !(l.contact_id && B.feitaContato.has(l.contact_id));
const recente = (iso, n, B) => !!iso && dias(iso, B.agora) <= n;
const sdrOk = (B, d) => d.funilId === B.sdrId;
const naoAvancado = (d) => !/negocia|aceite verbal|pagamento/i.test(d.etapa);
const reuFalta = r => r.status === 'done' && (r.resultado.tipo === 'no_show' || FALTA.test(r.textoResultado));
const temReuFutura = (B, id) => (B.reuPorNeg[id] || []).some(x => x.status === 'pending' && new Date(x.quando).getTime() > B.agora);
const temReuPosterior = (B, r) => (B.reuPorNeg[r.negocioId] || []).some(x => new Date(x.quando) > new Date(r.quando));
const vendedor = (B, n) => B.closers.some(t => norm(t) === norm(n));
const lista = nomes => nomes.length > 1 ? nomes.slice(0, -1).join(', ') + ' e ' + nomes.at(-1) : nomes.join('');

// ---------- filas ----------
// Cada fila: id, lente ('sdr' ou 'closer'), nome, regra, oque, lista(B) -> linhas. Filas de e-mail não enviam nada: a lista só ajuda o David a decidir.
export const FILAS = [
  // ===== Como SDR =====
  { id: 'W1', lente: 'sdr', nome: 'W1 Responder agora: lead respondeu e ninguém voltou', regra: 'Conversa cuja última mensagem é do lead, sem mensagem nossa depois. Janela: conversas com movimento nos últimos 14 dias.', oque: 'SDR David responde hoje, começando pelos do funil SDR e pelos mais recentes.',
    lista: B => B.convs.filter(c => B.resumo[c.id]?.ultima === 'entrada').sort((a, b) => String(b.ultimaMensagemEm).localeCompare(String(a.ultimaMensagemEm))).map(c => { const d = B.dealPorContato[c.contatoId]; return linhaConv(B, c, d, d && sdrOk(B, d) ? 'funil SDR' : 'fora do funil SDR'); }) },
  { id: 'W2', lente: 'sdr', nome: 'W2 Retomar conversa morna', regra: 'Conversa cuja última mensagem é nossa, há mais de 72 h, e com ao menos uma mensagem do lead antes. Janela de 14 dias.', oque: 'Um toque com pergunta de faturamento ou horário, sem preço para quem não está quente, dentro do teto anti-bombardeio. Quem: SDR David.',
    lista: B => B.convs.filter(c => { const r = B.resumo[c.id]; return r?.ultima === 'saida' && r.temEntrada && dias(r.ultimaSaidaEm, B.agora) >= 3; }).map(c => linhaConv(B, c, B.dealPorContato[c.contatoId], `nossa última há ${dias(B.resumo[c.id].ultimaSaidaEm, B.agora)} d`)) },
  { id: 'W3', lente: 'sdr', nome: 'W3 Oferecer horário com conversa no chat', regra: 'Negócio SDR aberto, com faturamento preenchido, sem reunião no negócio, sem mensagem nossa com palavra de agenda, e com conversa no chat (janela de 14 dias).', oque: 'Oferecer dois horários nas próximas 48 horas. Até R$ 7 mil, preço só com lead quente. Quem: SDR David.',
    lista: B => B.abertosSdr.filter(d => B.campoNeg(d, CF.faturamento) && !B.comReuniao.has(d.id) && B.convPorContato[d.contatoId] && !B.resumo[B.convPorContato[d.contatoId].id]?.saidaAgenda).map(d => linhaDeal(B, d, `faturamento: ${B.campoNeg(d, CF.faturamento)}`)) },
  { id: 'W4', lente: 'sdr', nome: 'W4 Confirmar reunião dos próximos 7 dias', regra: 'Reunião pendente em até 7 dias com o campo "Status Confirmação da reunião" vazio, "Aguardando confirmação" ou "Não respondeu" (campo do negócio).', oque: 'Confirmar agora, de novo na véspera e antes da reunião. Quem: SDR David.',
    lista: B => B.reu.futuras.filter(r => diasAte(r.quando, B.agora) <= 7).filter(r => ['', 'aguardando confirmacao', 'nao respondeu'].includes(norm(B.cv(r.negocioId, CF.statusReuniao) ?? ''))).map(r => linhaReu(B, r, `status: ${B.cv(r.negocioId, CF.statusReuniao) || 'vazio'}`)) },
  { id: 'W5', lente: 'sdr', nome: 'W5 Resgatar falta dos últimos 14 dias', regra: 'Reunião concluída com resultado de falta (no show ou não compareceu), nos últimos 14 dias, sem reunião posterior no mesmo negócio, com negócio aberto.', oque: 'Resgatar hoje. Quem: SDR David.',
    lista: B => B.reu.todas.filter(r => reuFalta(r) && r.negocioId && B.abertoSet.has(r.negocioId) && dias(r.quando, B.agora) >= 0 && dias(r.quando, B.agora) <= 14 && !temReuPosterior(B, r)).map(r => linhaDeal(B, B.todos[r.negocioId], `falta em ${dataDia(r.quando)}`)) },
  { id: 'W6', lente: 'sdr', nome: 'W6 Primeiro contato dos novos sem nenhuma atividade', regra: 'Lead da caixa com status novo e sem atividade concluída (nem no lead, em qualquer data, nem no contato dele nos últimos 365 dias).', oque: 'Primeiro contato por WhatsApp. Antes, conferir se já está no disparo diário de inscritos da Abordagem ativa. Quem: SDR David.',
    lista: B => B.leads.filter(l => l.status === 'new' && semAtividadeLead(B, l)).map(l => linhaLead(B, l, 'caixa de leads · novo')) },
  { id: 'H1', lente: 'sdr', nome: 'H1 Briefing antes do closer', regra: 'Transferência SDR para closer nos últimos 60 dias sem nota no próprio negócio nas 48 h antes (nota = registro do tipo nota no negócio). Um negócio aparece uma vez.', oque: 'Gestor completa o briefing antes de o closer assumir.',
    lista: B => { const vistos = new Set(); return B.transferencias.filter(t => t.deal_id && B.todos[t.deal_id] && B.todos[t.deal_id].funilId === B.closerId).filter(t => { const T = new Date(t.created_at).getTime(); return !(B.notas[t.deal_id] || []).some(n => { const N = new Date(n).getTime(); return N <= T && N >= T - 48 * 3600e3; }); }).filter(t => { if (vistos.has(t.deal_id)) return false; vistos.add(t.deal_id); return true; }).map(t => ({ ...linhaDeal(B, B.todos[t.deal_id]), etapa: B.todos[t.deal_id].etapa, prox: `transferido há ${dias(t.created_at, B.agora)} d` })); } },
  { id: 'H2', lente: 'sdr', nome: 'H2 Reuniões com resultado pendente', regra: 'Reunião com data passada e status ainda pendente (últimos 60 dias).', oque: 'Closer registra o resultado; gestor baixa em lote as de mais de 30 dias.',
    lista: B => B.reu.todas.filter(r => r.status === 'pending' && new Date(r.quando).getTime() < B.agora).map(r => linhaReu(B, r, dias(r.quando, B.agora) > 30 ? 'mais de 30 dias' : '')) },
  { id: 'H3', lente: 'sdr', nome: 'H3 Tarefas vencidas do time SDR', regra: () => `Tarefa, follow-up ou ligação pendente com data passada, dos responsáveis ${lista(TIME_SDR)}.`, oque: 'Gestor revisa e baixa em lote o que venceu há mais de 30 dias.',
    lista: B => B.pendTodas.filter(a => ['task', 'follow_up', 'call'].includes(a.type) && TIME_SDR.some(n => norm(n) === norm(a.responsible)) && new Date(a.date_time).getTime() < B.agora).map(a => ({ titulo: a.title || a.type, link: linkNegocio(a.deal_id), etapa: a.type, dono: a.responsible || '—', dias: dias(a.date_time, B.agora), prox: `venceu ${dataDia(a.date_time)}`, obs: dias(a.date_time, B.agora) > 30 ? 'mais de 30 dias' : '', dealId: a.deal_id })) },
  { id: 'H4', lente: 'sdr', nome: 'H4 Próximo passo no pronto para repasse', regra: 'Negócio na etapa Pronto para Repasse do funil SDR sem atividade pendente com data de hoje em diante.', oque: 'SDR marca o próximo passo ou repassa. Quem: SDR (humano).',
    lista: B => B.abertosSdr.filter(d => /pronto para repasse/i.test(d.etapa) && !(B.pendDeal[d.id] || []).some(a => new Date(a.date_time).getTime() >= B.agora)).map(d => linhaDeal(B, d)) },
  { id: 'H5', lente: 'sdr', nome: 'H5 Valor nos negócios do funil SDR', regra: 'Negócio aberto no funil SDR com valor vazio ou zero.', oque: 'SDR ou gestor preenche o valor.',
    lista: B => B.abertosSdr.filter(d => !d.valor).map(d => linhaDeal(B, d)) },
  { id: 'E1', lente: 'sdr', nome: 'E1 Convidar para o WhatsApp quem tem faturamento e não tem conversa no chat', regra: 'Negócio SDR aberto, com faturamento preenchido, sem reunião e sem conversa no chat.', oque: 'E-mail com botão Falar no WhatsApp. Envio de e-mail fora desta versão (sem chave do ActiveCampaign): a lista serve para decidir.',
    lista: B => B.abertosSdr.filter(d => B.campoNeg(d, CF.faturamento) && !B.comReuniao.has(d.id) && !B.convPorContato[d.contatoId]).map(d => linhaDeal(B, d)) },
  { id: 'E2', lente: 'sdr', nome: 'E2 Novos sem nenhum contato há 14 dias ou mais', regra: 'Lead da caixa com status novo, sem atividade concluída, com 14 dias ou mais.', oque: 'E-mail de boas-vindas com um caso (fora desta versão: sem envio). Quem responder vai para o SDR David.',
    lista: B => B.leads.filter(l => l.status === 'new' && dias(l.created_at, B.agora) >= 14 && semAtividadeLead(B, l)).map(l => linhaLead(B, l, 'caixa de leads · novo')) },
  { id: 'E3', lente: 'sdr', nome: 'E3 Descartados sem nenhum contato', regra: 'Lead descartado (manual ou automático) sem atividade concluída. O motivo do descarte não existe no registro, então não dá para segmentar por motivo.', oque: 'Decisão do David antes de qualquer envio. Nada é enviado nesta versão.',
    lista: B => B.leads.filter(l => l.status !== 'new' && semAtividadeLead(B, l)).map(l => linhaLead(B, l, l.status === 'discarded' ? 'descartado (manual)' : 'descartado (automático)')) },
  { id: 'E4', lente: 'sdr', nome: 'E4 Faltas com negócio aberto, de 15 a 60 dias', regra: 'Reunião com resultado de falta entre 15 e 60 dias atrás, sem reunião posterior no mesmo negócio, com negócio aberto.', oque: 'E-mail com link para remarcar (fora desta versão). Quem remarcar vai para o closer.',
    lista: B => B.reu.todas.filter(r => reuFalta(r) && r.negocioId && B.abertoSet.has(r.negocioId) && dias(r.quando, B.agora) >= 15 && dias(r.quando, B.agora) <= 60 && !temReuPosterior(B, r)).map(r => linhaDeal(B, B.todos[r.negocioId], `falta em ${dataDia(r.quando)}`)) },
  { id: 'E5', lente: 'sdr', nome: 'E5 Negócio parado no contato inicial', regra: 'Negócio em Contato Estabelecido sem toque (atividade concluída, nota ou WhatsApp) há 30 dias ou mais. WhatsApp conta só nas conversas da janela de 14 dias.', oque: 'E-mail com um caso (fora desta versão). Quem responder vai para o SDR David.',
    lista: B => B.abertos.filter(d => /contato estabelecido/i.test(d.etapa)).filter(d => { const c = B.convPorContato[d.contatoId]; const ult = [B.ultFeita[d.id], B.notas[d.id]?.[0], c?.ultimaMensagemEm].filter(Boolean).sort().pop(); return !ult || dias(ult, B.agora) >= 30; }).map(d => linhaDeal(B, d)) },
  // ===== Como closer =====
  { id: 'A1', lente: 'closer', nome: 'A1 Negociação com passo vencido', regra: 'Negócio aberto em Negociação com atividade pendente com data passada.', oque: 'Closer dono marca o próximo passo ou fecha a atividade hoje. SDR só avisa o closer no alerta interno, sem escrever ao lead.',
    lista: B => B.abertosCloser.filter(d => /negocia/i.test(d.etapa) && vencida(B, d.id)).map(d => ({ ...linhaDeal(B, d), prox: `vencida em ${dataDia(vencida(B, d.id).date_time)}` })) },
  { id: 'A2', lente: 'closer', nome: 'A2 Negociação sem passo futuro', regra: 'Negócio aberto em Negociação sem nenhuma atividade pendente com data de hoje em diante.', oque: 'Humano marca data de retorno ou fecha, em até 24 horas. SDR e e-mail: fora.',
    lista: B => B.abertosCloser.filter(d => /negocia/i.test(d.etapa) && !(B.pendDeal[d.id] || []).some(a => new Date(a.date_time).getTime() >= B.agora)).map(d => linhaDeal(B, d)) },
  { id: 'A3', lente: 'closer', nome: 'A3 Negociação há mais de 14 dias', regra: 'Negócio aberto em Negociação cuja última entrada na etapa (interação de etapa ou transferência) foi há mais de 14 dias. Sem interação, vale a última alteração do negócio.', oque: 'Closer dono decide com o David: ganhar, perder com motivo, ou mover para Reativação com data. SDR e e-mail: fora.',
    lista: B => B.abertosCloser.filter(d => /negocia/i.test(d.etapa) && dias(B.ultStage[d.id] || d.atualizadoEm, B.agora) > 14).map(d => linhaDeal(B, d, `na etapa há ${dias(B.ultStage[d.id] || d.atualizadoEm, B.agora)} d`)) },
  { id: 'A4', lente: 'closer', nome: 'A4 Negociação entre 7 e 14 dias', regra: 'Negócio aberto em Negociação com última entrada na etapa entre 7 e 14 dias atrás.', oque: 'Humano acompanha. Nenhuma ação do SDR ou do e-mail.',
    lista: B => B.abertosCloser.filter(d => { const n = dias(B.ultStage[d.id] || d.atualizadoEm, B.agora); return /negocia/i.test(d.etapa) && n >= 7 && n <= 14; }).map(d => linhaDeal(B, d)) },
  { id: 'B1', lente: 'closer', nome: 'B1 Aceite verbal sem link', regra: 'Negócio aberto em Aceite verbal sem nenhum link de pagamento.', oque: 'Humano gera o link hoje, ou registra no CRM o meio de pagamento usado. SDR e e-mail: nada.',
    lista: B => B.abertosCloser.filter(d => /aceite verbal/i.test(d.etapa) && !B.pagosPorDeal.has(d.id)).map(d => linhaDeal(B, d)) },
  { id: 'B2', lente: 'closer', nome: 'B2 Pagamento sem link', regra: 'Negócio aberto em Pagamento sem nenhum link de pagamento.', oque: 'Humano confirma com o cliente o meio de pagamento e registra. SDR e e-mail: nada.',
    lista: B => B.abertosCloser.filter(d => /^pagamento/i.test(d.etapa) && !B.pagosPorDeal.has(d.id)).map(d => linhaDeal(B, d)) },
  { id: 'B3', lente: 'closer', nome: 'B3 Link pendente perto do vencimento', regra: 'Link de pagamento pendente com vencimento em até 7 dias, negócio aberto.', oque: 'Closer dono faz contato humano antes do vencimento. SDR só manda lembrete curto, sem preço novo, se o closer pedir.',
    lista: B => B.pagos.filter(p => p.status === 'pending' && p.expires_at && diasAte(p.expires_at, B.agora) <= 7 && B.abertoSet.has(p.deal_id)).map(p => ({ ...linhaDeal(B, B.todos[p.deal_id]), prox: `vence ${dataDia(p.expires_at)}`, obs: `R$ ${Number(p.amount || 0).toLocaleString('pt-BR')}` })) },
  { id: 'C1', lente: 'closer', nome: 'C1 Falta sem nova reunião', regra: 'Negócio aberto, com reunião concluída nos últimos 30 dias com resultado de falta, sem reunião pendente futura no mesmo negócio, e com etapa fora de Negociação, Aceite verbal e Pagamento.', oque: 'SDR David oferece 2 horários de 15 minutos no WhatsApp, com o mesmo closer, um toque por lead, sem preço, teto de 5 a 10 por dia. Closer confirma a agenda.',
    lista: B => { const vistos = new Set(); return B.reu.todas.filter(r => reuFalta(r) && r.negocioId && B.abertoSet.has(r.negocioId) && dias(r.quando, B.agora) <= 30).filter(r => { const d = B.todos[r.negocioId]; if (!d || !naoAvancado(d) || temReuFutura(B, r.negocioId) || vistos.has(r.negocioId)) return false; vistos.add(r.negocioId); return true; }).map(r => linhaDeal(B, B.todos[r.negocioId], `falta em ${dataDia(r.quando)}`)); } },
  { id: 'C3', lente: 'closer', nome: 'C3 Reunião dos próximos 7 dias sem briefing mínimo', regra: 'Reunião pendente em até 7 dias e negócio sem DOR, Faturamento mensal ou Produto Ideal preenchidos.', oque: 'SDR David faz as 3 perguntas de qualificação no WhatsApp antes da reunião, sem preço. Closer recebe o resumo.',
    lista: B => B.reu.futuras.filter(r => r.negocioId && diasAte(r.quando, B.agora) <= 7).filter(r => !B.cv(r.negocioId, CF.dor) || !B.cv(r.negocioId, CF.faturamento) || !B.cv(r.negocioId, CF.produto)).map(r => linhaReu(B, r, 'falta: ' + [!B.cv(r.negocioId, CF.dor) && 'DOR', !B.cv(r.negocioId, CF.faturamento) && 'faturamento', !B.cv(r.negocioId, CF.produto) && 'produto ideal'].filter(Boolean).join(', '))) },
  { id: 'C4', lente: 'closer', nome: 'C4 Reunião passada sem desfecho', regra: 'Reunião com status pendente e data já passada (últimos 60 dias).', oque: 'Closer registra o desfecho. SDR e e-mail: nada.',
    lista: B => B.reu.todas.filter(r => r.status === 'pending' && new Date(r.quando).getTime() < B.agora).map(r => linhaReu(B, r)) },
  { id: 'D1', lente: 'closer', nome: 'D1 Sumiu após proposta', regra: 'Negócio perdido com motivo "Sumiu após proposta" há até 30 dias, no funil Closer, sem outro negócio aberto no mesmo contato e sem atividade concluída nos últimos 7 dias. Perdido há = última alteração do negócio.', oque: 'Closer dono aprova a lista. SDR David manda 1 mensagem curta de retomada, com pergunta de contexto e sem preço, teto de 5 a 10 por dia. E-mail só reforça após 14 dias, sem preço.',
    lista: B => B.perdidos.filter(d => /sumiu/i.test(d.motivo) && d.funilId === B.closerId && dias(d.atualizadoEm, B.agora) <= 30 && !(B.openPorContato[d.contatoId] || []).length && !recente(B.ultFeita[d.id], 7, B)).map(d => linhaDeal(B, d, d.motivo)) },
  { id: 'D2', lente: 'closer', nome: 'D2 Timing (lista para o humano)', regra: 'Negócio perdido com motivo Timing, no funil Closer, perdido nos últimos 30 dias. Sem campo de data de retorno, o SDR não reabre ninguém desta lista.', oque: 'Humano define e registra a data de retorno. Só depois o SDR reabre na data, no WhatsApp, sem preço. E-mail fora.',
    lista: B => B.perdidos.filter(d => /timing/i.test(d.motivo) && d.funilId === B.closerId && dias(d.atualizadoEm, B.agora) <= 30).map(d => linhaDeal(B, d, d.motivo)) },
  { id: 'D3', lente: 'closer', nome: 'D3 Orçamento ou não vê valor', regra: 'Negócio perdido com motivo Orçamento ou Não vê valor na assessoria, perdido há 14 a 30 dias, no funil Closer. A exclusão de quem já recebeu o e-mail de Black Friday não está conferida nesta versão.', oque: 'E-mail com conteúdo, sem preço (fora desta versão). SDR David só se o faturamento do lead tiver mudado no CRM.',
    lista: B => B.perdidos.filter(d => /or[cç]amento|n[aã]o v[êe] valor/i.test(d.motivo) && d.funilId === B.closerId && dias(d.atualizadoEm, B.agora) >= 14 && dias(d.atualizadoEm, B.agora) <= 30).map(d => linhaDeal(B, d, d.motivo)) },
  { id: 'D4', lente: 'closer', nome: 'D4 Outros motivos (sem ação)', regra: 'Negócio perdido no funil Closer nos últimos 30 dias com motivo de concorrente, estruturou por dentro, sem maturidade, produto incompatível ou cliente desistiu.', oque: 'Ninguém agora. Contagem apenas. Não reabrir pelo SDR.',
    lista: B => B.perdidos.filter(d => /concorr|estrutur|maturidade|incompat|desistiu/i.test(d.motivo) && d.funilId === B.closerId && dias(d.atualizadoEm, B.agora) <= 30).map(d => linhaDeal(B, d, d.motivo)) },
  { id: 'E1c', lente: 'closer', nome: 'E1 Tarefas vencidas dos vendedores', regra: B => `Atividades pendentes com data passada, dos vendedores ${lista(B.closers)}.`, oque: 'Cada closer fecha o que já não vale e reagenda o que vale. SDR e e-mail: nada.',
    lista: B => B.pendTodas.filter(a => vendedor(B, a.responsible) && new Date(a.date_time).getTime() < B.agora).map(a => ({ titulo: a.title || a.type, link: linkNegocio(a.deal_id), etapa: a.type, dono: a.responsible || '—', dias: dias(a.date_time, B.agora), prox: '', obs: dias(a.date_time, B.agora) > 30 ? 'mais de 30 dias' : '', dealId: a.deal_id })) },
  { id: 'E2c', lente: 'closer', nome: 'E2 Negócio no Closer com dono fora dos vendedores', regra: B => `Negócio aberto no funil Closer com dono fora de ${lista(B.closers)}.`, oque: 'David decide se passa para um dos vendedores ou fica com o dono atual. SDR e e-mail: nada.',
    lista: B => B.abertosCloser.filter(d => !vendedor(B, d.dono)).map(d => linhaDeal(B, d)) },
  { id: 'F1', lente: 'closer', nome: 'F1 Registro: abertos do Closer sem valor ou sem produto', regra: 'Negócio aberto no funil Closer com valor vazio ou zero, ou sem nenhum produto ligado.', oque: 'Humano preenche ou fecha. Ação de registro, sem SDR e sem e-mail.',
    lista: B => B.abertosCloser.filter(d => !d.valor || !B.produtosPorDeal[d.id]?.length).map(d => linhaDeal(B, d, [!d.valor && 'sem valor', !B.produtosPorDeal[d.id]?.length && 'sem produto'].filter(Boolean).join(', '))) },
  { id: 'F2', lente: 'closer', nome: 'F2 Registro: perdidos sem motivo', regra: 'Negócio perdido sem motivo de perda e sem motivo de IPC. Lista o histórico inteiro.', oque: 'Humano preenche em lote. Ação de registro.',
    lista: B => B.perdidos.filter(d => d.semMotivo).map(d => linhaDeal(B, d, 'sem motivo')) },
];

/** Filas de uma lente, com o filtro por dono aplicado. [{ id, nome, regra, oque, linhas, total }]. total é a conta sem filtro. */
export function filasDe(B, lente, dono = '') {
  return FILAS.filter(q => q.lente === lente).map(q => {
    const todas = q.lista(B);
    const linhas = dono ? todas.filter(l => norm(l.dono) === norm(dono)) : todas;
    return { id: q.id, nome: q.nome, regra: typeof q.regra === 'function' ? q.regra(B) : q.regra, oque: q.oque, linhas, total: todas.length };
  });
}

/** Foto do funil: uma linha por etapa do funil, com quantidade, valor, idade mediana e dias sem atividade mediana (negócios abertos). */
export function foto(B, funilNome, dono = '') {
  const fun = B.f.funis.find(x => x.nome === funilNome);
  if (!fun) return { etapas: [], total: { n: 0, valor: 0 } };
  const negs = B.abertos.filter(d => d.funilId === fun.id && (!dono || norm(d.dono) === norm(dono)));
  const etapas = fun.etapas.map(e => { const xs = negs.filter(d => d.etapa === e.nome); return { etapa: e.nome, n: xs.length, valor: xs.reduce((s, d) => s + (d.valor || 0), 0), idade: mediana(xs.map(d => d.idadeDias)), parado: mediana(xs.map(d => parado(B, d))) }; });
  return { etapas, total: { n: negs.length, valor: negs.reduce((s, d) => s + (d.valor || 0), 0) } };
}

/** Donos para o filtro: os vendedores, o time SDR e quem aparece nos negócios abertos. */
export const donos = B => [...new Set([...B.closers, ...TIME_SDR, ...B.abertos.map(d => d.dono)].map(x => String(x || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
export { somaMeses, diasAte, dataDia, dataCurta, emLotes, LIMITE as LIMITE_LISTA };
