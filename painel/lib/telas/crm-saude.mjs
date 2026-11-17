// Código auxiliar das telas /crm (Integração CRM) e /saude (Saúde do Oráculo). Só leitura:
// CRM por GET (crm.mjs, com cache) e Oráculo por arquivo (oraculo.mjs). Cada seção devolve HTML pronto;
// quem chama embrulha com ui.bloco, para uma seção quebrada não derrubar as outras.
import { execFile } from 'node:child_process';
import * as ui from '../ui.mjs';
import * as crm from '../crm.mjs';
import * as oraculo from '../oraculo.mjs';
import * as dados from '../dados.mjs';

const { h } = ui;
const cortar = (s, n = 100) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const dataHora = v => { const d = v == null || v === '' ? null : new Date(v); return d && !isNaN(d) ? ui.fmtDataHora(d) : '—'; };
const vazioValor = v => v == null || String(v).trim() === '' || v === '[]' || v === 'null';
const contar = (lista, pred) => lista.filter(pred).length;
const ROT_SPIN = dados.ROTULOS_SPIN;
const CAMPO_POR_ID = Object.fromEntries(Object.entries(dados.CRM_IDS.campos).map(([k, id]) => [id, k]));
const ROT_CAMPO = k => ROT_SPIN[k] || k;

// ====================================================================
// INTEGRAÇÃO CRM (/crm)
// ====================================================================

/** Etapas do funil SDR com a quantidade de negócios abertos, ao vivo do CRM. */
export async function etapas() {
  const f = await dados.funis();
  const sdr = f.sdr;
  if (!sdr) return ui.cartao('Funil SDR', ui.aviso('Não achei o funil SDR no CRM. Veja se o CRM está no ar.', 'alerta'));
  const abertos = (await dados.negociosAbertos()).filter(d => d.funilId === sdr.id);
  const dica = nome => /^Contato/i.test(nome) ? 'negócio criado a partir da decisão do David'
    : /Qualifica/i.test(nome) ? 'DOR, Objetivos e Produto ideal preenchidos (vira Qualificação)'
    : /^Reuni/i.test(nome) ? 'Status da reunião = Aguardando confirmação (ganho segue para o HAD)' : '';
  const cards = sdr.etapas.map((e, i) => {
    const n = contar(abertos, d => d.etapaId === e.id);
    return ui.kpi({ rotulo: e.nome, valor: ui.num(n), sub: dica(e.nome), icone: ['crm', 'funil', 'check'][i] || 'alvo', destaque: i === sdr.etapas.length - 1,
      como: `negócios abertos agora nesta etapa do funil "${sdr.nome}" (CRM, cache de 2 min)` });
  });
  const n = Math.max(2, Math.min(5, cards.length));
  return h`${ui.grade(n, cards)}`;
}

// Eventos do log que mostram gravação no CRM (sincronização) e como aparecem.
const SINC = {
  negocio_criado: { rotulo: 'Negócio criado', tom: 'ok' },
  lead_convertido: { rotulo: 'Lead convertido em negócio', tom: 'ok' },
  crm_atualizado: { rotulo: 'Campos atualizados', tom: 'info' },
  agendado_crm: { rotulo: 'Reunião criada', tom: 'destaque' },
  reagendado: { rotulo: 'Reunião reagendada', tom: 'destaque' },
  confirmacao_enviada: { rotulo: 'Reunião confirmada com o lead', tom: 'ok' },
  crm_registrado: { rotulo: 'Registro na linha do tempo', tom: 'tag' },
  crm_tarefa_humano: { rotulo: 'Tarefa para o time', tom: 'morno' },
  venda_paga: { rotulo: 'Pagamento confirmado', tom: 'ok' },
  contato_criado: { rotulo: 'Contato criado', tom: 'info' },
  contato_vinculado: { rotulo: 'Contato vinculado à conversa', tom: 'info' },
  crm_registraria: { rotulo: 'Simulação: gravaria', tom: 'neutro', simulado: true },
};

function detalheSinc(e) {
  switch (e.ev) {
    case 'crm_atualizado': return [`campos: ${(e.campos || []).map(ROT_CAMPO).join(', ') || 'nenhum campo novo'}`, e.etapa ? `etapa: ${e.etapa}` : ''].filter(Boolean).join(' · ');
    case 'agendado_crm': return `closer: ${e.closer || '—'} · ${dataHora(e.quando)}${e.google ? ' · no Google Agenda' : ' · sem Google Agenda'}`;
    case 'reagendado': return `de ${dataHora(e.de)} para ${dataHora(e.para)}`;
    case 'crm_registrado': return (e.negocio ? 'nota no contato e no negócio' : 'nota no contato (sem negócio aberto)') + (e.nota ? ` · ${cortar(e.nota, 80)}` : '');
    case 'crm_tarefa_humano': return `responsável: ${e.responsavel || '—'}${e.negocio ? ' · no negócio' : ' · sem negócio'}`;
    case 'crm_registraria': return e.tipo === 'tarefa' ? `tarefa para ${e.responsavel || '—'}: ${cortar(e.titulo, 70)}` : `nota ${e.negocio ? 'no contato e no negócio' : 'no contato'}: ${cortar(e.nota, 80)}`;
    case 'negocio_criado': return e.titulo ? `negócio: ${cortar(e.titulo, 80)}` : 'negócio novo';
    case 'lead_convertido': return 'lead da Caixa de Leads vira negócio, com origem e campos';
    case 'venda_paga': return 'negócio marcado como ganho';
    case 'contato_criado': return 'contato novo com o telefone da conversa';
    case 'contato_vinculado': return 'contato que já existia; conversa ligada a ele';
    case 'confirmacao_enviada': return 'campo Status da reunião vira Confirmada';
    default: return '';
  }
}

/** Nome do lead por conversa, achado nos eventos do log (o log guarda o nome nos eventos de decisão e envio). */
function nomesDasConversas(evs) {
  const m = new Map();
  for (const e of evs) if (e.conversa && (e.nome || e.nome_contato)) m.set(e.conversa, e.nome || e.nome_contato);
  return m;
}

/** Tabela de sincronização: eventos do Oráculo que gravam no CRM, últimos 7 dias, do mais novo para o mais antigo.
 *  f: '' (todos), 'gravado' (só o que foi gravado de verdade) ou 'simulado' (o que só seria gravado). */
export function sincronizacao(query = {}) {
  const f = query.f || '';
  const todos = oraculo.log(7);
  const nomes = nomesDasConversas(todos);
  const lista = todos
    .filter(e => SINC[e.ev])
    .filter(e => f === 'simulado' ? !!SINC[e.ev].simulado : f === 'gravado' ? !SINC[e.ev].simulado : true)
    .sort((a, b) => (a.t < b.t ? 1 : -1))
    .slice(0, 40);
  const filtro = ui.filtros('/crm', query, [
    { id: '', rotulo: 'Todos', n: null }, { id: 'gravado', rotulo: 'Gravado no CRM', n: null }, { id: 'simulado', rotulo: 'Só simulado', n: null },
  ]);
  const tab = ui.tabela([
    { rotulo: 'Quando', valor: e => dataHora(e.t), classe: 'nowrap' },
    { rotulo: 'Evento', valor: e => ui.selo(SINC[e.ev].rotulo, SINC[e.ev].tom) },
    { rotulo: 'Lead', valor: e => nomes.get(e.conversa) || '—' },
    { rotulo: 'Detalhe', valor: e => detalheSinc(e) },
  ], lista, { vazio: 'Nenhum registro no CRM nos últimos 7 dias' + (f ? ' com este filtro.' : '.') });
  return ui.cartao('Sincronização', h`${filtro}${tab}${ui.comoContamos(`eventos do log do Oráculo dos últimos 7 dias, até 40 linhas, do mais novo para o mais antigo. "Gravado" é o que o Oráculo gravou no CRM; "simulado" é o que gravaria, em rodada de teste.`)}`,
    { sub: 'Últimos eventos do Oráculo que gravam no CRM' });
}

/** Como cada tipo de envio ou alerta grava no contato e no negócio, com a contagem dos últimos 7 dias (gravado e simulado). */
export function registros() {
  const evs = oraculo.log(7);
  const real = ev => e => e.ev === ev && !e.simulado;
  const sim = ev => e => e.ev === ev && !!e.simulado;
  const ehBriefing = e => String(e.nota || '').includes('Briefing da conversa');
  const ehHumano = e => String(e.nota || '').includes('Pediu atendimento humano');
  const MSG = ['abordagem', 'abordagem40k', 'followup', 'lembrete', 'boasvindas', 'disparo_inscritos'];
  const linhas = [
    { o: 'Briefing da conversa (resumo do lead, 1 por dia por conversa)', c: 'Nota na linha do tempo', n: 'Nota no negócio aberto ou ganho; sem negócio, fica só no contato',
      g: contar(evs, e => e.ev === 'crm_registrado' && ehBriefing(e)), s: contar(evs, e => e.ev === 'crm_registraria' && e.tipo === 'nota' && ehBriefing(e)) },
    { o: 'Pedido de atendimento humano', c: 'Nota na linha do tempo', n: 'Nota e tarefa para o responsável do negócio (ou closer de plantão)',
      g: contar(evs, e => e.ev === 'crm_tarefa_humano'), s: contar(evs, e => e.ev === 'crm_registraria' && e.tipo === 'tarefa') },
    { o: 'Conversa com decisão do SDR (campos SPIN)', c: 'Nada', n: 'Campos personalizados do negócio; etapa vai para Qualificação ou Reunião Confirmada',
      g: contar(evs, real('crm_atualizado')), s: 0 },
    { o: 'Reunião marcada', c: 'Nada', n: 'Atividade de reunião com o closer; campo Status da reunião = Aguardando confirmação; Google Agenda quando há agenda',
      g: contar(evs, real('agendado_crm')), s: contar(evs, sim('agendado_crm')) },
    { o: 'Confirmação da reunião ao lead', c: 'Nada', n: 'Campo Status da reunião = Confirmada',
      g: contar(evs, real('confirmacao_enviada')), s: 0 },
    { o: 'Reagendamento', c: 'Nada', n: 'Cancela a reunião antiga (status concluída, resultado Cancelada) e cria outra',
      g: contar(evs, real('reagendado')), s: 0 },
    { o: 'Lead novo que virou conversa', c: 'Cria ou vincula o contato à conversa', n: 'Cria o negócio na etapa Contato Estabelecido, ou converte o lead da Caixa de Leads',
      g: contar(evs, e => (e.ev === 'negocio_criado' || e.ev === 'lead_convertido') && !e.simulado), s: 0 },
    { o: 'Pagamento de venda (link pago)', c: 'Nada', n: 'Negócio vira ganho (won); link encerrado sem pagamento gera nota',
      g: contar(evs, real('venda_paga')), s: 0 },
    { o: 'Mensagem do Oráculo (abordagem, follow-up, lembrete, boas-vindas, disparo)', c: 'Nenhuma nota própria', n: 'A mensagem fica no chat do CRM (whatsapp_mensagens)',
      g: contar(evs, e => MSG.includes(e.ev) && !e.simulado), s: contar(evs, e => MSG.includes(e.ev) && !!e.simulado) },
    { o: 'Pedido de saída (opt-out)', c: 'Nada', n: 'Fica só no Oráculo, na lista de quem não pode receber mensagem. Não grava no CRM',
      g: 0, s: 0 },
  ];
  const tab = ui.tabela([
    { rotulo: 'O que acontece', valor: l => l.o },
    { rotulo: 'No contato', valor: l => l.c },
    { rotulo: 'No negócio', valor: l => l.n },
    { rotulo: 'Gravado (7 dias)', valor: l => ui.num(l.g), classe: 'nowrap' },
    { rotulo: 'Simulado (7 dias)', valor: l => ui.num(l.s), classe: 'nowrap' },
  ], linhas, { vazio: 'Sem regras para mostrar.' });
  return ui.cartao('O que fica registrado no CRM', h`${tab}${ui.comoContamos('contagem de eventos do log do Oráculo nos últimos 7 dias (Brasília). "Gravado" = a gravação aconteceu; "simulado" = a rodada de teste só mostrou que gravaria. O texto de cada coluna descreve o que o Oráculo faz no código; a contagem vem do log.')}`,
    { sub: 'Cada tipo de envio ou alerta, e o que ele grava' });
}

/** Campos SPIN preenchidos por negócio aberto do funil SDR, ao vivo do CRM. */
export async function camposSpin() {
  const f = await dados.funis();
  const sdr = f.sdr;
  if (!sdr) return ui.cartao('Campos SPIN', ui.aviso('Não achei o funil SDR no CRM.', 'alerta'));
  const abertos = (await dados.negociosAbertos()).filter(d => d.funilId === sdr.id);
  const N = abertos.length;
  const ids = abertos.map(d => d.id);
  const valores = ids.length ? await crm.porIds('custom_field_values', 'entity_id,field_id,value', 'entity_id', ids, { ttl: 120, extra: '&entity=eq.deal' }) : [];
  const preenchidos = {};
  for (const v of valores) {
    const campo = CAMPO_POR_ID[v.field_id];
    if (!campo || vazioValor(v.value)) continue;
    (preenchidos[campo] ||= new Set()).add(v.entity_id);
  }
  if (!N) return ui.cartao('Preenchimento dos campos SPIN', ui.vazio('Nenhum negócio aberto no funil SDR agora.'), { sub: 'Por negócio do funil SDR' });
  const barras = Object.keys(ROT_SPIN).map(k => ui.barra({ rotulo: ROT_SPIN[k], valor: preenchidos[k]?.size || 0, total: N, max: N }));
  return ui.cartao('Preenchimento dos campos SPIN', h`<div class="barras">${barras}</div>${ui.comoContamos(`em quantos dos ${ui.num(N)} negócios abertos do funil SDR o campo tem valor preenchido, agora (CRM, cache de 2 min). Campo vazio não conta.`)}`,
    { sub: `Ao vivo, por negócio aberto do funil SDR (${ui.num(N)} agora)` });
}

/** Números de WhatsApp do CRM: nome e estado (sem telefone). */
export async function numeros() {
  const lista = await crm.get('whatsapp_numeros?select=id,nome,estado,ativo,atualizado_em&order=nome', { ttl: 120, todas: true, max: 200 });
  const ESTADO = { open: ['Conectado', 'ok'], connecting: ['Conectando', 'morno'], close: ['Desconectado', 'erro'] };
  const tab = ui.tabela([
    { rotulo: 'Número', valor: n => n.nome || '(sem nome)' },
    { rotulo: 'Estado', valor: n => { const e = ESTADO[n.estado]; return e ? ui.selo(e[0], e[1]) : ui.selo(n.estado || 'sem estado', 'neutro'); } },
    { rotulo: 'Ativo', valor: n => n.ativo ? 'sim' : 'não' },
    { rotulo: 'Última atualização', valor: n => dataHora(n.atualizado_em), classe: 'nowrap' },
  ], lista, { vazio: 'Nenhum número de WhatsApp cadastrado no CRM.' });
  const conectados = contar(lista, n => n.estado === 'open' && n.ativo);
  return ui.cartao('Números de WhatsApp do CRM', h`${ui.kpi({ rotulo: 'Conectados', valor: `${ui.num(conectados)} de ${ui.num(lista.length)}`, como: 'números com estado "open" e ativos, entre os cadastrados em whatsapp_numeros' })}${tab}`,
    { sub: 'Nome e estado de cada número (o telefone não aparece aqui)' });
}

const GATILHOS = { lead_created: 'Lead criado', stage_changed: 'Mudança de etapa', lead_no_activity: 'Lead sem atividade', deal_created: 'Negócio criado', deal_won: 'Negócio ganho' };
const ACOES = { create_task: 'Criar tarefa', create_followup: 'Criar follow-up', update_responsible: 'Trocar responsável', add_tag: 'Adicionar tag', move_stage: 'Mover de etapa', send_message: 'Enviar mensagem' };

/** Automações do CRM (tabela automations). f: '' (todas), 'ativas' ou 'inativas'. */
export async function automacoes(query = {}) {
  const f = query.auto || '';
  const todas = await crm.get('automations?select=id,name,trigger,trigger_config,action,actions,active,run_count,last_run_at&order=name', { ttl: 300, todas: true, max: 1000 });
  const lista = todas
    .filter(a => f === 'ativas' ? a.active : f === 'inativas' ? !a.active : true)
    .sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0) || (b.run_count || 0) - (a.run_count || 0));
  const gatilho = a => { const ev = a.trigger_config?.event; const base = GATILHOS[a.trigger] || a.trigger || '—'; return ev && ev !== a.trigger ? `${base} (${ev})` : base; };
  const acao = a => { const lista2 = Array.isArray(a.actions) && a.actions.length ? a.actions.map(x => ACOES[x.type] || x.type) : [ACOES[a.action] || a.action || '—']; return lista2.join(' → '); };
  const filtro = ui.filtros('/crm', query, [
    { id: '', rotulo: 'Todas', n: todas.length }, { id: 'ativas', rotulo: 'Ativas', n: contar(todas, a => a.active) }, { id: 'inativas', rotulo: 'Paradas', n: contar(todas, a => !a.active) },
  ], { nome: 'auto' });
  const tab = ui.tabela([
    { rotulo: 'Automação', valor: a => a.name || '(sem nome)' },
    { rotulo: 'Gatilho', valor: a => gatilho(a) },
    { rotulo: 'Ação', valor: a => acao(a) },
    { rotulo: 'Ativa', valor: a => ui.selo(a.active ? 'ativa' : 'parada', a.active ? 'ok' : 'neutro') },
    { rotulo: 'Execuções', valor: a => ui.num(a.run_count || 0), classe: 'nowrap' },
    { rotulo: 'Última execução', valor: a => dataHora(a.last_run_at), classe: 'nowrap' },
  ], lista, { vazio: 'Nenhuma automação com este filtro.' });
  return ui.cartao('Automações do CRM', h`${filtro}${tab}${ui.comoContamos('todas as linhas da tabela automations (cache de 5 min). "Execuções" é o total que o CRM conta desde a criação de cada automação.')}`,
    { sub: 'Gatilho, ação, se está ativa e quantas vezes rodou' });
}

// ====================================================================
// SAÚDE DO ORÁCULO (/saude)
// ====================================================================

// Processos: consulta a lista de processos desta máquina, por 20 s (não repete a cada abertura).
let cacheProcessos = { t: 0, valor: null };
/** Processos do Oráculo rodando (comando termina em oraculo.mjs, sem argumentos = serviço; os modos de teste têm flags). */
export function processos() {
  if (cacheProcessos.valor && Date.now() - cacheProcessos.t < 20_000) return Promise.resolve(cacheProcessos.valor);
  return new Promise(resolve => {
    execFile('ps', ['-axo', 'pid=,lstart=,command='], { timeout: 4000 }, (erro, saida) => {
      let valor;
      if (erro) valor = { ok: false, lista: [] };
      else {
        const lista = [];
        for (const l of String(saida).split('\n')) {
          const m = l.match(/^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+[\d:]+\s+\d{4})\s+(.*)$/);
          if (m && /oraculo\.mjs\s*$/.test(m[3])) lista.push({ pid: m[1], inicio: new Date(m[2]) });
        }
        valor = { ok: true, lista };
      }
      cacheProcessos = { t: Date.now(), valor };
      resolve(valor);
    });
  });
}

/** Estado do Oráculo: pausa manual, pausa por risco, abordagem fria e risco atual (só arquivos). */
export function estadoAgora() {
  const p = oraculo.pausas(), e = oraculo.estado(), r = dados.estadoOraculo();
  const risco = e.risco || {};
  const nivel = risco.nivel ? ({ total: 'total (tudo pausado)', frio: 'frio (só abordagem fria)' }[risco.nivel] || risco.nivel) : (p.pausadoRisco ? 'total (tudo pausado)' : 'nenhum');
  return { p, r, risco, nivel };
}

/** Erros dos últimos 2 dias (log), agrupados por tipo e mensagem (números trocados por #). */
export function errosRecentes() {
  const evs = oraculo.log(2).filter(e => /^erro/.test(e.ev || ''));
  const grupos = new Map();
  for (const e of evs) {
    const msg = cortar(ui.semHtml(e.erro || e.motivo || e.nota || '(sem texto no log)'), 160);
    const chave = e.ev + '|' + msg.replace(/\d+/g, '#').slice(0, 120);
    const g = grupos.get(chave) || { ev: e.ev, msg, n: 0, ultima: e.t };
    g.n++;
    if (String(e.t) > String(g.ultima)) g.ultima = e.t;
    grupos.set(chave, g);
  }
  return { total: evs.length, grupos: [...grupos.values()].sort((a, b) => b.n - a.n || (String(a.ultima) < String(b.ultima) ? 1 : -1)) };
}

/** Últimas linhas do histórico de risco (risco.md): [{ quando, texto }], mais nova primeiro. */
export function historicoRisco(limite = 20) {
  const linhas = [];
  for (const l of String(oraculo.risco() || '').split('\n')) {
    const m = l.match(/^-\s*(\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}:\d{2})\s*·\s*(.*)$/);
    if (m) linhas.push({ quando: m[1], texto: m[2] });
  }
  return linhas.reverse().slice(0, limite);
}

// Valores do .env que podem aparecer (não sensíveis). Os demais: só se estão definidos (sim/não).
const GUARDAS = {
  ESPERA_S: ['Espera depois da última mensagem do lead', 's'],
  HUMANO_MIN: ['Pausa quando um humano respondeu', 'min'],
  HORA_INICIO: ['Janela de envio: começa às', 'h'],
  HORA_FIM: ['Janela de envio: termina às (segunda a sexta)', 'h'],
  HORA_FIM_FDS: ['Janela de envio: termina às (sábado e domingo)', 'h'],
  CAMPANHA_FDS: ['Campanha de reengajar roda no sábado e domingo', ''],
  MAX_POR_HORA: ['Máximo de mensagens por hora', ''],
  MAX_POR_CONVERSA_DIA: ['Máximo de mensagens por conversa por dia', ''],
  INTERVALO_S: ['Intervalo do loop do Oráculo', 's'],
  FOLLOWUP_H: ['Horas de silêncio até o follow-up', 'h'],
  MAX_FOLLOWUPS: ['Máximo de follow-ups por conversa', ''],
  DISPARO_POR_HORA: ['Disparo frio por hora', ''],
  DISPARO_MAX_DIA: ['Teto diário do disparo frio', ''],
  RISCO_ENTREGA_MIN: ['Minutos até considerar a mensagem sem entrega', 'min'],
  RISCO_LIMITE_FRIO: ['% de não entrega que pausa a abordagem fria', '%'],
  RISCO_LIMITE_TOTAL: ['% de não entrega que pausa tudo', '%'],
  RISCO_COOLDOWN_MIN: ['Espera antes de retomar depois de pausa de risco', 'min'],
  WARMUP_DIAS: ['Dias de aquecimento do número frio', 'dias'],
  AUDIO_VOZ: ['Notas de voz na voz do David', ''],
  AUDIO_MAX_CONVERSA_DIA: ['Máximo de áudios por conversa por dia', ''],
  BOASVINDAS: ['Boas-vindas a lead novo', ''],
  CLOSERS: ['Closers que recebem reunião', ''],
};
const SENSIVEIS_DEFINIDAS = { ALERTA_TELEFONE: 'Telefone que recebe o alerta de agendamento', SHEET_WEBHOOK_BF: 'Webhook da planilha BF', CRM_PASSWORD: 'Senha do CRM (não mostrada)' };

/** Guardas do atendimento com os valores reais não sensíveis, e se as chaves sensíveis estão definidas (sem valor). */
export function guardas() {
  const c = oraculo.config();
  const linhas = Object.entries(c.valores).map(([k, v]) => {
    const g = GUARDAS[k];
    return { chave: k, rotulo: g ? g[0] : k, valor: g && g[1] && v !== '' ? `${v} ${g[1]}` : (v === '' ? '(vazio)' : v) };
  });
  const defs = Object.entries(SENSIVEIS_DEFINIDAS).filter(([k]) => k in c.definidas).map(([k, rot]) => ({ chave: k, rotulo: rot, valor: c.definidas[k] ? 'definido (valor não aparece aqui)' : 'não definido' }));
  return { linhas, defs, totalDefinidas: Object.values(c.definidas).filter(Boolean).length, totalChaves: Object.keys(c.definidas).length };
}

/** Quedas do número de WhatsApp (estado.quedas), das mais novas para as mais antigas. */
export function quedas(limite = 10) {
  const q = Array.isArray(oraculo.estado().quedas) ? oraculo.estado().quedas : [];
  return [...q].reverse().slice(0, limite);
}

/** Estado do e-mail marketing (email-bf): o que existe e quais chaves de envio faltam, sem valor. */
export function emailEstado() {
  const e = oraculo.emailBf();
  const recortes = e.recortes ? Object.keys(e.recortes).filter(k => !k.startsWith('_')).length : 0;
  const chaves = Object.entries(e.chaves || {});
  const faltam = chaves.filter(([k, ok]) => !ok && /AC|ACTIVE|ACTIVECAMPAIGN/i.test(k)).map(([k]) => k);
  const logs = e.logs || [];
  return { existe: e.existe, recortes, perdidos: Array.isArray(e.perdidos) ? e.perdidos.length : 0, previas: (e.previas || []).length, logs: logs.length, ultimoLog: logs.length ? logs[logs.length - 1].arquivo : null, chavesConhecidas: chaves.length, faltam };
}

export { dataHora, cortar, ROT_SPIN };
