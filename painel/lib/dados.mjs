// Dados compartilhados entre telas. Cada função junta CRM (só leitura) e arquivos do Oráculo, com cache.
// Regra: tela nova que precisa de um dado que outra tela também usa pede ao integrador para pôr aqui; não duplica consulta.
import fs from 'node:fs';
import path from 'node:path';
import * as crm from './crm.mjs';
import * as oraculo from './oraculo.mjs';

// ---------- espelho dos ids fixos do Oráculo (oraculo.mjs, bloco "CRM: ids fixos"). Se mudar lá, mudar aqui. ----------
export const CRM_IDS = {
  funilSDR: '5c258837', // começo do id do funil SDR
  etapaContato: '693ae45f-c68b-4c2a-8049-80c6a634069c', etapaQualificacao: '23ca7679-c07a-4600-93a2-24560c5c6123', etapaReuniao: '100cc9b2-c7f5-420a-8a58-f84eff127da5',
  campos: { forma_pagamento: '3ea709f0-dd21-41f0-9c6c-769c0c278e29', dor: '9ed9bc64-1d7c-476c-a896-3f59a449131a', objetivos: 'fde8eb54-a351-4080-b8fa-688a6b1f1231', produto_ideal: '4652e234-690a-4fad-8125-1176a4de76e4', justificativa_produto: 'ff664890-b8c9-41d8-88a6-94de06118779', nicho: '1d96c140-3844-4390-91b9-d9f717a7ff18', faturamento: '4aa10b91-c431-4325-b435-fae35acaeb86', marketplace_escolhido: 'bb32c566-ac50-418f-afa0-e64616ff8ad2', ja_vende: '6c9f59e4-08fb-4463-90d9-d90d8392b2d3', link_loja: '8278cfb3-bce8-43b0-9d23-089e5e415449', funcionarios: '6c4866f7-d852-4c31-943e-d0cb1469c04e', objecao: '237cf728-9e1c-41c9-aa86-72574928d6d3', status_reuniao: '2a3b7f55-be4e-4aa2-bae2-8e3e4d2e0b16', proximos_passos: 'c2ebca6c-12cb-43cb-8efd-4749c9e8d0fd' },
};
/** Rótulo de cada campo SPIN, na ordem da tela Integração CRM. */
export const ROTULOS_SPIN = { dor: 'DOR', objetivos: 'Objetivos', produto_ideal: 'Produto Ideal', justificativa_produto: 'Justificativa do produto', nicho: 'Nicho', faturamento: 'Faturamento', marketplace_escolhido: 'Marketplace escolhido', ja_vende: 'Já vende em', link_loja: 'Link da loja', funcionarios: 'Funcionários', objecao: 'Objeção', status_reuniao: 'Status da reunião', proximos_passos: 'Próximos passos' };
const CAMPO_POR_ID = Object.fromEntries(Object.entries(CRM_IDS.campos).map(([k, id]) => [id, k]));
/** As 6 faixas de faturamento do CRM, na ordem. */
export const FAIXAS_FATURAMENTO = ['Até R$ 7.000', 'R$ 7 Mil a R$40 Mil', 'R$ 40 Mil a R$ 100 Mil', 'R$100 Mil a R$300 Mil', 'R$300 Mil a R$1 Milhão', 'Acima de R$ 1 Milhão'];
const semEspaco = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
/** Posição da faixa de faturamento (0 a 5) ou null se o texto não é uma das 6 faixas. */
export const faixaFaturamento = v => { const i = FAIXAS_FATURAMENTO.findIndex(f => semEspaco(f) === semEspaco(v)); return i < 0 ? null : i; };

// ---------- cache de resultado composto ----------
const guardado = new Map(); // chave -> { ate, promessa }
export function memo(chave, segundos, fn) {
  const c = guardado.get(chave);
  if (c && c.ate > Date.now()) return c.promessa;
  const promessa = Promise.resolve().then(fn);
  guardado.set(chave, { ate: Date.now() + segundos * 1000, promessa });
  promessa.catch(() => guardado.delete(chave)); // erro não fica em cache
  return promessa;
}
/** Esvazia os caches de dados e do CRM (uso do integrador e do teste). */
export const limparCache = () => { guardado.clear(); crm.limparCache(); };

// ---------- datas ----------
const DIA = 864e5;
/** Começo do dia em Brasília, N dias atrás, como ISO. Use em filtros de data do CRM: o valor é o mesmo o dia todo, então o cache funciona.
 *  (Filtro com new Date().toISOString() muda a cada milissegundo e nunca usa o cache.) */
export const corte = (diasAtras = 0, agora = new Date()) => new Date(oraculo.diaSP(new Date(agora).getTime() - diasAtras * DIA) + 'T00:00:00-03:00').toISOString();
/** Períodos de contagem em Brasília: hoje, semana (segunda a domingo) e mês. Cada um { de, ate } em Date; `ate` é exclusivo. */
export function periodos(agora = new Date()) {
  const hoje = new Date(corte(0, agora)), [a, m] = oraculo.diaSP(agora).split('-').map(Number);
  const dow = new Date(oraculo.diaSP(agora) + 'T12:00:00-03:00').getUTCDay(), seg = new Date(hoje.getTime() - ((dow + 6) % 7) * DIA);
  const mes = new Date(`${a}-${String(m).padStart(2, '0')}-01T00:00:00-03:00`), prox = new Date(`${m === 12 ? a + 1 : a}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01T00:00:00-03:00`);
  return { hoje: { de: hoje, ate: new Date(hoje.getTime() + DIA) }, semana: { de: seg, ate: new Date(seg.getTime() + 7 * DIA) }, mes: { de: mes, ate: prox } };
}
/** true se a data cai dentro do período { de, ate }. */
export const noPeriodo = (quando, p) => { const t = new Date(quando).getTime(); return t >= p.de.getTime() && t < p.ate.getTime(); };

// ---------- metas e entradas do painel (única gravação: painel/dados/) ----------
const METAS_ARQ = path.join(oraculo.DADOS_DIR, 'metas.json');
export const METAS_PADRAO = { dia: 5, semana: 25, mes: 100, leadsDia: 30 };
/** Metas: { dia, semana, mes, leadsDia } (reuniões por dia, semana e mês; leads atendidos por dia). Sem arquivo vale o padrão 5, 25, 100, 30. */
export function metas() {
  try { const j = JSON.parse(fs.readFileSync(METAS_ARQ, 'utf8')); return Object.fromEntries(Object.entries(METAS_PADRAO).map(([k, p]) => [k, Number.isInteger(j[k]) && j[k] > 0 ? j[k] : p])); } catch { return { ...METAS_PADRAO }; }
}
/** Grava as metas (só a tela Alimentar chama). Aceita inteiros de 1 a 100000; devolve as metas gravadas ou lança erro com a mensagem para a tela. */
export function salvarMetas(novas) {
  const m = {};
  for (const k of Object.keys(METAS_PADRAO)) { const n = Number(novas?.[k]); if (!Number.isInteger(n) || n < 1 || n > 100000) throw new Error(`Meta inválida em "${k}": use um número inteiro maior que zero.`); m[k] = n; }
  fs.mkdirSync(oraculo.DADOS_DIR, { recursive: true });
  fs.writeFileSync(METAS_ARQ + '.tmp', JSON.stringify({ ...m, atualizado: new Date().toISOString() }, null, 1)); fs.renameSync(METAS_ARQ + '.tmp', METAS_ARQ);
  return m;
}
export const TIPOS_ENTRADA = ['lead', 'lista', 'case', 'conhecimento', 'objecao', 'resultado_reuniao'];
/** Registra uma entrada da tela Alimentar em painel/dados/<tipo>.jsonl (mesmo arquivo que a tela grava). tipo ∈ TIPOS_ENTRADA; dados = objeto simples (até 100 KB). Devolve a entrada gravada { t, tipo, dados }.
 *  Fica só no painel: não entra na fila do Oráculo nem no CRM. */
export function registrarEntrada(tipo, dados) {
  if (!TIPOS_ENTRADA.includes(tipo)) throw new Error('Tipo de entrada desconhecido: ' + tipo);
  const linha = JSON.stringify({ t: new Date().toISOString(), tipo, dados });
  if (linha.length > 100_000) throw new Error('Entrada grande demais (limite de 100 KB).');
  fs.mkdirSync(oraculo.DADOS_DIR, { recursive: true }); fs.appendFileSync(path.join(oraculo.DADOS_DIR, tipo + '.jsonl'), linha + '\n');
  return JSON.parse(linha);
}
/** Entradas gravadas pela tela Alimentar (um arquivo por tipo em painel/dados), da mais nova para a mais antiga. Filtro opcional por tipo. */
export function entradas(tipo = null) {
  const lista = [];
  for (const t of tipo ? [tipo] : TIPOS_ENTRADA) {
    let txt = ''; try { txt = fs.readFileSync(path.join(oraculo.DADOS_DIR, t + '.jsonl'), 'utf8'); } catch { continue; }
    for (const l of txt.split('\n')) { if (!l) continue; try { lista.push(JSON.parse(l)); } catch { } }
  }
  return lista.sort((a, b) => String(b.t).localeCompare(String(a.t)));
}

// ---------- estado do Oráculo ----------
const PARADO_MIN = 60; // ponytail: sinal de vida = data de modificação de estado.json e do log; de madrugada o Oráculo passa 20 min sem gravar nada, por isso 60. Melhor seria o Oráculo gravar um arquivo de batimento a cada rodada
/** Estado do Oráculo para o selo da barra lateral e a tela Saúde. Só lê arquivos (não chama o CRM).
 *  { rodando, pausado, risco: { nivel, motivo, desde }, abordagemPausada, foraDaJanela, ultimoSinal, rotulo, tom, desde, detalhe } */
export function estadoOraculo(agora = Date.now()) {
  const p = oraculo.pausas(), e = oraculo.estado(), cfg = oraculo.config().valores;
  const sinais = Object.values(p.sinais).filter(Boolean).map(s => new Date(s).getTime());
  const ultimoSinal = sinais.length ? new Date(Math.max(...sinais)).toISOString() : null;
  const rodando = !!ultimoSinal && agora - new Date(ultimoSinal).getTime() < PARADO_MIN * 60_000;
  const nivel = e.risco?.nivel || (p.pausadoRisco ? 'total' : null);
  const risco = { nivel, motivo: e.risco?.motivo || p.textoRisco || '', desde: e.risco?.desde ? new Date(e.risco.desde).toISOString() : null };
  const hora = Number(new Intl.DateTimeFormat('en-GB', { timeZone: oraculo.TZ, hour: '2-digit', hour12: false }).format(new Date(agora))) % 24;
  const j = oraculo.janela(cfg), fds = /^(Sat|Sun)/.test(new Date(agora).toLocaleDateString('en-US', { timeZone: oraculo.TZ, weekday: 'short' }));
  const ini = j.ini, fim = fds ? j.fimFds : j.fim; // sábado e domingo fecham em HORA_FIM_FDS, igual ao Oráculo
  const foraDaJanela = !(ini === fim || (ini < fim ? hora >= ini && hora < fim : hora >= ini || hora < fim));
  let rotulo = 'Rodando', tom = 'ok', desde = ultimoSinal, detalhe = 'O Oráculo deu sinal de vida há pouco.';
  if (!ultimoSinal) { rotulo = 'Sem Oráculo'; tom = 'neutro'; detalhe = 'Não achei os arquivos do Oráculo nesta máquina.'; }
  else if (!rodando) { rotulo = 'Parado'; tom = 'erro'; detalhe = `Sem sinal de vida há mais de ${PARADO_MIN} min.`; }
  else if (p.pausado) { rotulo = 'Pausado'; tom = 'erro'; detalhe = 'Arquivo PAUSADO na pasta do Oráculo: nenhuma rodada acontece.'; }
  else if (nivel === 'total') { rotulo = 'Pausa por risco'; tom = 'erro'; desde = risco.desde || desde; detalhe = risco.motivo; }
  else if (nivel) { rotulo = 'Frio pausado'; tom = 'morno'; desde = risco.desde || desde; detalhe = risco.motivo; }
  else if (foraDaJanela) { rotulo = 'Só observando'; tom = 'info'; detalhe = `Fora da janela de envio (${j.texto}).`; }
  return { rodando, pausado: p.pausado, risco, abordagemPausada: p.pausadoAbordagem, foraDaJanela, ultimoSinal, rotulo, tom, desde, detalhe };
}

// ---------- funis, etapas, negócios ----------
/** Funis e etapas do CRM.
 *  { funis: [{ id, nome, ativo, etapas: [{ id, nome, ordem }] }], etapa: { [id]: { id, nome, ordem, funilId, funil } }, sdr: funil SDR ou null } */
export const funis = () => memo('funis', 300, async () => {
  const [fs_, es] = await Promise.all([crm.get('funnels?select=id,name,active&order=name', { ttl: 300 }), crm.get('funnel_stages?select=id,funnel_id,name,order&order=order', { ttl: 300 })]);
  const lista = fs_.map(f => ({ id: f.id, nome: f.name, ativo: f.active, etapas: es.filter(e => e.funnel_id === f.id).map(e => ({ id: e.id, nome: e.name.trim(), ordem: e.order })) }));
  const etapa = {}; for (const f of lista) for (const e of f.etapas) etapa[e.id] = { ...e, funilId: f.id, funil: f.nome };
  return { funis: lista, etapa, sdr: lista.find(f => f.id.startsWith(CRM_IDS.funilSDR)) || null };
});

const dias = (iso, agora = Date.now()) => iso ? Math.floor((agora - new Date(iso).getTime()) / DIA) : null;
/** Negócios abertos, com etapa e funil.
 *  [{ id, titulo, valor, etapaId, etapa, ordem, funilId, funil, dono, contatoId, empresaId, origemId, criadoEm, atualizadoEm, fechamentoPrevisto, idadeDias, diasParado, tags }]
 *  diasParado conta desde a última alteração do negócio no CRM (updated_at), não desde a última atividade. */
export const negociosAbertos = () => memo('negocios', 120, async () => {
  const [ds, f] = await Promise.all([crm.get('deals?select=id,title,value,stage_id,responsible,contact_id,organization_id,origin_id,created_at,updated_at,expected_close_date,tags&status=eq.open&order=updated_at.desc', { todas: true, max: 20000 }), funis()]);
  return ds.map(d => { const e = f.etapa[d.stage_id] || {}; return { id: d.id, titulo: d.title, valor: d.value || 0, etapaId: d.stage_id, etapa: e.nome || '(etapa removida)', ordem: e.ordem ?? null, funilId: e.funilId || null, funil: e.funil || '(sem funil)', dono: d.responsible || '', contatoId: d.contact_id, empresaId: d.organization_id, origemId: d.origin_id, criadoEm: d.created_at, atualizadoEm: d.updated_at, fechamentoPrevisto: d.expected_close_date, idadeDias: dias(d.created_at), diasParado: dias(d.updated_at), tags: d.tags || [] }; });
});

// ---------- reuniões ----------
const PREFIXOS = [[/^\s*\[no show\]/i, 'no_show', 'Não compareceu'], [/^\s*cancelad/i, 'cancelada', 'Cancelada'], [/^\s*parcialmente qualificado/i, 'parcial', 'Parcialmente qualificado'], [/^\s*qualificado/i, 'qualificado', 'Qualificado'], [/^\s*desqualificado/i, 'desqualificado', 'Desqualificado']];
/** Lê o resultado de uma reunião pelo começo do texto que o closer grava no CRM.
 *  { tipo: por_acontecer | sem_resultado | no_show | cancelada | parcial | qualificado | desqualificado | feita, rotulo, produto: 'Assessoria' | 'Consultoria' | null } */
export function resultadoReuniao({ status, result, date_time }, agora = Date.now()) {
  if (status === 'pending') return new Date(date_time).getTime() > agora ? { tipo: 'por_acontecer', rotulo: 'Por acontecer', produto: null } : { tipo: 'sem_resultado', rotulo: 'Sem resultado no CRM', produto: null };
  const r = String(result || ''), p = PREFIXOS.find(([re]) => re.test(r));
  return { tipo: p ? p[1] : 'feita', rotulo: p ? p[2] : 'Feita', produto: r.slice(0, 60).match(/Assessoria|Consultoria/)?.[0] || null };
}
/** Reuniões (atividades do tipo meeting) dos últimos `diasAtras` dias em diante.
 *  { futuras: [...] (mais próxima primeiro), passadas: [...] (mais recente primeiro), todas: [...] }
 *  Cada uma: { id, titulo, quando, closer, status, resultado: { tipo, rotulo, produto }, textoResultado, google (true se está no Google Agenda),
 *              contatoId, nome, telefone, negocioId, marcadaEm, doOraculo (marcada pelo SDR David), conversaId (se o Oráculo sabe), confirmacoes: { [etapa]: ISO } } */
export const reunioes = ({ diasAtras = 60 } = {}) => memo('reunioes|' + diasAtras, 90, async () => {
  const [acts, doOraculoCrm] = await Promise.all([
    crm.get(`activities?select=id,title,date_time,responsible,status,result,google_event_id,google_synced,contact_id,deal_id,created_at,contacts(name,phone)&type=eq.meeting&date_time=gte.${corte(diasAtras)}&order=date_time.asc`, { ttl: 90, todas: true, max: 10000 }),
    crm.get(`activities?select=id&type=eq.meeting&notes=ilike.Agendado por*&date_time=gte.${corte(diasAtras)}`, { ttl: 300, todas: true }).catch(() => []),
  ]);
  const est = oraculo.estado().reunioes || {}, porAtividade = {};
  for (const [conversaId, r] of Object.entries(est)) if (r?.atividade) porAtividade[r.atividade] = { conversaId, confirmacoes: r.enviados || {} };
  for (const e of oraculo.log(Math.min(diasAtras, 90), { ev: 'agendado_crm' })) if (e.atividade) porAtividade[e.atividade] ||= { conversaId: e.conversa, confirmacoes: {} };
  const idsOraculo = new Set([...doOraculoCrm.map(a => a.id), ...Object.keys(porAtividade)]);
  const agora = Date.now();
  const todas = acts.map(a => ({
    id: a.id, titulo: a.title, quando: a.date_time, closer: a.responsible || '', status: a.status, resultado: resultadoReuniao(a, agora), textoResultado: a.result || '', google: !!(a.google_event_id || a.google_synced),
    contatoId: a.contact_id, nome: a.contacts?.name || String(a.title || '').replace(/^Reunião Place2u &\s*/i, ''), telefone: a.contacts?.phone || '', negocioId: a.deal_id, marcadaEm: a.created_at,
    doOraculo: idsOraculo.has(a.id), conversaId: porAtividade[a.id]?.conversaId || null, confirmacoes: porAtividade[a.id]?.confirmacoes || {},
  }));
  return { futuras: todas.filter(r => new Date(r.quando).getTime() > agora && r.status === 'pending'), passadas: todas.filter(r => !(new Date(r.quando).getTime() > agora && r.status === 'pending')).reverse(), todas };
});

// ---------- vendedores (closers) e time SDR: o único lugar do painel com esses nomes ----------
const CLOSERS_PADRAO = 'Luis Fernando+Amanda Augusto > Ricardo Gomes > Gabriela Rezende';
const semRepetir = nomes => { const visto = new Set(); return nomes.map(n => String(n || '').trim()).filter(n => n && !visto.has(n.toLowerCase()) && visto.add(n.toLowerCase())); };
/** Vendedores na ordem do Oráculo: CLOSERS_ORDEM do oraculo/.env ("A+B > C > D"); sem a chave, vale o padrão da casa. Não chama o CRM. */
export const closersDoOraculo = () => semRepetir(String(oraculo.config().valores.CLOSERS_ORDEM || CLOSERS_PADRAO).split(/[>+,]/));
/** Vendedores do Oráculo mais quem tiver reunião por acontecer no CRM. Se o CRM não responder, devolve só os do Oráculo. */
export const closers = () => memo('closers', 120, async () => semRepetir([...closersDoOraculo(), ...(await reunioes({ diasAtras: 45 }).then(r => r.futuras.map(x => x.closer), () => []))]));
/** Time SDR humano (responsáveis das tarefas do funil SDR). ponytail: lista fixa; o CRM não marca quem é SDR */
export const TIME_SDR = ['Rayssa Silva', 'Julia Aguiar', 'Gabriela Rezende', 'Camila Placer', 'Carlos Eduardo', 'Isabelle Cristina'];

// ---------- números internos e de teste (ficam fora das contas de lead) ----------
const fim8 = t => String(t || '').replace(/\D/g, '').slice(-8);
/** Finais (8 dígitos) dos telefones internos: os números de WhatsApp do próprio CRM e os telefones de alerta do Oráculo. Nunca mostrar na tela. */
export const internos = () => memo('internos', 300, async () => {
  const ns = await crm.get('whatsapp_numeros?select=telefone', { ttl: 300 }).catch(() => []);
  return new Set([...ns.map(n => n.telefone), ...oraculo.telefonesInternos()].map(fim8).filter(f => f.length === 8));
});
/** true se a conversa ou o contato é do time ou de teste: telefone interno ou "teste" no nome. `ints` = resultado de internos(). */
export const ehInterno = (ints, { telefone, nome }) => ints.has(fim8(telefone)) || /\bteste\b/i.test(String(nome || ''));

// ---------- conversas ----------
/** Decisões e eventos do Oráculo por conversa, lidos do log dos últimos `diasLog` dias.
 *  { [conversaId]: { conversaId, nome, decisoes: [evento decisao...], eventos: [outros eventos da conversa...], ultima (última decisão), temperatura, objecoes: [tags],
 *                    cases: [nomes], pediuHumano, agendou, mensagensEnviadas, primeiraEm, ultimaEm } }
 *  Cada decisão do log: { t, conversa, nome, acao (responder|aguardar|humano), classificacao, motivo, agendamento, objecao, case, mensagens: [textos], resumo, venda, simulado } */
export function decisoesPorConversa(diasLog = 30) {
  const mapa = {};
  for (const e of oraculo.log(diasLog)) {
    if (!e.conversa || e.ev?.startsWith('pulo_')) continue;
    const c = (mapa[e.conversa] ||= { conversaId: e.conversa, nome: '', decisoes: [], eventos: [], ultima: null, temperatura: 'indefinido', objecoes: [], cases: [], pediuHumano: false, agendou: false, mensagensEnviadas: 0, primeiraEm: e.t, ultimaEm: e.t });
    c.ultimaEm = e.t; if (e.nome) c.nome = e.nome;
    if (e.ev === 'decisao') {
      if (e.simulado) continue;
      c.decisoes.push(e); c.ultima = e;
      if (e.classificacao) c.temperatura = e.classificacao;
      if (e.objecao && !c.objecoes.includes(e.objecao)) c.objecoes.push(e.objecao);
      if (e.case && !c.cases.includes(e.case)) c.cases.push(e.case);
      if (e.acao === 'humano') c.pediuHumano = true;
      if (e.acao === 'responder') c.mensagensEnviadas += (e.mensagens || []).length;
    } else { c.eventos.push(e); if (e.ev === 'agendado_crm') c.agendou = true; }
  }
  for (const k of Object.keys(mapa)) if (/\bteste\b/i.test(mapa[k].nome)) delete mapa[k]; // conversa de teste do time não é lead
  return mapa;
}

/** Conversas de WhatsApp do CRM com movimento nos últimos `dias` dias, da mais recente para a mais antiga.
 *  Sem os números internos e os contatos de teste (ver ehInterno).
 *  [{ id, numeroId, telefone, nome, contatoId, status (aberta|aguardando|encerrada), naoLidas, ultimaMensagem, ultimaMensagemEm, aguardandoDesde, doOraculo (o Oráculo já decidiu algo nela) }] */
export const conversasRecentes = ({ dias: d = 30, limite = 500 } = {}) => memo(`conversas|${d}|${limite}`, 60, async () => {
  const cs = await crm.get(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,nao_lidas,ultima_mensagem,ultima_mensagem_em,aguardando_resposta_desde,contacts(name)&ultima_mensagem_em=gte.${corte(d)}&order=ultima_mensagem_em.desc&limit=${Math.min(1000, limite)}`, { ttl: 60 });
  const dec = decisoesPorConversa(Math.max(d, 30)), resp = oraculo.estado().respondidas || {}, ints = await internos();
  return cs.filter(c => !ehInterno(ints, { telefone: c.telefone, nome: c.contacts?.name || c.nome_contato })).map(c => ({ id: c.id, numeroId: c.numero_id, telefone: c.telefone, nome: c.contacts?.name || c.nome_contato || dec[c.id]?.nome || c.telefone, contatoId: c.contact_id, status: c.status, naoLidas: c.nao_lidas || 0, ultimaMensagem: c.ultima_mensagem || '', ultimaMensagemEm: c.ultima_mensagem_em, aguardandoDesde: c.aguardando_resposta_desde, doOraculo: !!(dec[c.id]?.decisoes.length || resp[c.id]) }));
});

/** Mensagens de uma conversa, da mais antiga para a mais nova (as últimas `limite`).
 *  [{ id, direcao (entrada|saida), tipo (texto|audio|imagem|video|figurinha), conteudo, status, enviadaEm, enviadoPor, doOraculo (saída enviada pelo Oráculo), transcricao (áudio transcrito pelo Oráculo, se houver) }] */
export const mensagens = (conversaId, { limite = 200 } = {}) => {
  if (!/^[0-9a-f-]{36}$/i.test(String(conversaId))) return Promise.reject(new Error('Conversa inválida.'));
  return memo(`msgs|${conversaId}|${limite}`, 60, async () => {
    const ms = await crm.get(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,status,enviado_por,enviada_em&conversa_id=eq.${conversaId}&order=enviada_em.desc&limit=${Math.min(1000, limite)}`, { ttl: 60 });
    const e = oraculo.estado(), meus = e.meus_wa || {}, tr = e.transcricoes || {};
    return ms.reverse().map(m => ({ id: m.id, direcao: m.direcao, tipo: m.tipo, conteudo: m.conteudo || '', status: m.status, enviadaEm: m.enviada_em, enviadoPor: m.enviado_por, doOraculo: m.direcao === 'saida' && !!meus[m.wa_id], transcricao: tr[m.id] || null }));
  });
};

// ---------- ICP ----------
/** Faixas do ICP: A ≥ 70, B ≥ 45, C ≥ 25, D ≥ 0, com a ação de cada uma. */
export const FAIXAS_ICP = [
  { faixa: 'A', nome: 'ICP quente', min: 70, acao: 'oferecer 2 horários já' },
  { faixa: 'B', nome: 'ICP morno', min: 45, acao: 'completar SPIN e oferecer horário' },
  { faixa: 'C', nome: 'Fora do momento', min: 25, acao: '1 pergunta; régua fria se não evoluir' },
  { faixa: 'D', nome: 'Fora do ICP', min: 0, acao: 'redirecionar com elegância ou encerrar' },
];
const PONTOS_FAT = [0, 12, 25, 30, 30, 30], PONTOS_TIME = { '1a5': 4, '6a10': 8, maisde10: 10 };
const FABRICA = /fabric|importa|distribu|marca pr[oó]pria|produ[cç][aã]o pr[oó]pria|produz|confec[cç]/i, REVENDE = /revend|compra (e|para|pra) (re)?vend|atacad|dropship/i;
/** Score do ICP (0 a 100) pelas regras da casa. Função pura.
 *  entrada: { faturamento (texto da faixa), ja_vende (texto ou lista), dor, objetivos, funcionarios ('1 à 5' | '6 à 10' | 'mais de 10'), texto (texto livre onde se procura a origem do produto), desqualificado (true manda para D) }
 *  saída: { score, faixa: 'A'|'B'|'C'|'D', nome, acao, criterios: [{ nome, pontos, max, motivo }], falta: [o que falta descobrir] } */
export function icp(c = {}) {
  const criterios = [], falta = [], tem = v => (Array.isArray(v) ? v.length > 0 : String(v ?? '').trim() !== '' && !/^(null|nao|não|nenhum|\[\])$/i.test(String(v).trim()));
  const fat = faixaFaturamento(c.faturamento);
  criterios.push({ nome: 'Faturamento', pontos: fat == null ? 0 : PONTOS_FAT[fat], max: 30, motivo: fat == null ? 'não informado' : FAIXAS_FATURAMENTO[fat] });
  if (fat == null) falta.push('Faturamento mensal');
  const txt = [c.texto, c.nicho, c.dor, c.objetivos].filter(Boolean).join(' '); // ponytail: origem do produto por palavra-chave no texto; trocar por campo do CRM se um dia existir
  const origem = FABRICA.test(txt) ? 20 : REVENDE.test(txt) ? 10 : 0;
  criterios.push({ nome: 'Origem do produto', pontos: origem, max: 20, motivo: origem === 20 ? 'fabrica, importa ou distribui' : origem === 10 ? 'revende' : 'não apareceu na conversa' });
  if (!origem) falta.push('Origem do produto (fabrica, importa, distribui ou revende)');
  const ativa = tem(c.ja_vende) || (fat != null && fat >= 2);
  criterios.push({ nome: 'Operação ativa', pontos: ativa ? 15 : 0, max: 15, motivo: tem(c.ja_vende) ? 'já vende em marketplace' : ativa ? 'fatura R$ 40 mil ou mais' : 'não confirmada' });
  if (!ativa) falta.push('Onde já vende');
  criterios.push({ nome: 'Dor clara', pontos: tem(c.dor) ? 15 : 0, max: 15, motivo: tem(c.dor) ? 'registrada no CRM' : 'não registrada' }); if (!tem(c.dor)) falta.push('Dor principal');
  criterios.push({ nome: 'Objetivo claro', pontos: tem(c.objetivos) ? 10 : 0, max: 10, motivo: tem(c.objetivos) ? 'registrado no CRM' : 'não registrado' }); if (!tem(c.objetivos)) falta.push('Objetivo');
  const time = PONTOS_TIME[semEspaco(c.funcionarios)] || 0;
  criterios.push({ nome: 'Time', pontos: time, max: 10, motivo: time ? String(c.funcionarios) : 'não informado' }); if (!time) falta.push('Tamanho do time');
  const score = criterios.reduce((s, x) => s + x.pontos, 0);
  const f = c.desqualificado ? FAIXAS_ICP[3] : FAIXAS_ICP.find(x => score >= x.min);
  return { score, faixa: f.faixa, nome: f.nome, acao: f.acao, criterios, falta };
}

/** Temperatura e ICP de cada conversa em que o SDR David já decidiu algo (log dos últimos `dias` dias), com o negócio e os campos SPIN do CRM.
 *  [{ conversaId, nome, telefone, status, ultimaMensagemEm, temperatura, objecoes, pediuHumano, temReuniao, decisoes (quantas), mensagensEnviadas, motivo (da última decisão), resumo (briefing da última decisão),
 *     negocio: { id, titulo, status, etapa, funil, dono, valor } | null, campos: { dor, objetivos, produto_ideal, ... }, icp: { score, faixa, nome, acao, criterios, falta } }] */
/** Pessoa do chat: o mesmo telefone (últimos 8 dígitos) é a mesma pessoa; sem telefone, o mesmo contato; sem nada, a própria conversa.
 *  Cada número de WhatsApp vira uma conversa no CRM, então uma pessoa pode ter várias. */
export const chavePessoa = c => { const d = String(c.telefone || '').replace(/\D/g, '').slice(-8); return d ? 'tel:' + d : c.contatoId ? 'ct:' + c.contatoId : 'cv:' + (c.conversaId ?? c.id); };
/** Junta as linhas de conversas (mais recente primeiro) numa linha por pessoa: soma decisões e mensagens, une objeções e conversaIds, pega o primeiro negócio. */
export function pessoas(linhas) {
  const grupos = new Map();
  for (const r of linhas) {
    const k = chavePessoa(r), g = grupos.get(k);
    if (!g) { grupos.set(k, { ...r, conversaIds: [...r.conversaIds], objecoes: [...r.objecoes] }); continue; }
    g.conversaIds.push(...r.conversaIds);
    g.decisoes += r.decisoes; g.mensagensEnviadas += r.mensagensEnviadas;
    g.temReuniao ||= r.temReuniao; g.pediuHumano ||= r.pediuHumano;
    for (const o of r.objecoes) if (!g.objecoes.includes(o)) g.objecoes.push(o);
    g.negocio ||= r.negocio;
    g.campos = { ...r.campos, ...g.campos };
  }
  return [...grupos.values()].map(g => ({ ...g, icp: icp({ ...g.campos, texto: [g.resumo, g.motivo].filter(Boolean).join(' '), desqualificado: g.temperatura === 'desqualificado' }) }));
}
export const qualificacao = ({ dias: d = 30 } = {}) => memo('qualificacao|' + d, 120, async () => {
  const dec = decisoesPorConversa(d), ids = Object.keys(dec).filter(id => dec[id].decisoes.length);
  if (!ids.length) return [];
  const [todasConvs, f, ints] = await Promise.all([crm.porIds('whatsapp_conversas', 'id,telefone,nome_contato,contact_id,status,ultima_mensagem_em,contacts(name)', 'id', ids, { ttl: 120 }), funis(), internos()]);
  const convs = todasConvs.filter(c => !ehInterno(ints, { telefone: c.telefone, nome: c.contacts?.name || c.nome_contato })); // número interno e contato de teste não são lead
  const contatos = convs.map(c => c.contact_id).filter(Boolean);
  const deals = contatos.length ? await crm.porIds('deals', 'id,title,status,stage_id,responsible,value,contact_id,organization_id,updated_at', 'contact_id', contatos, { ttl: 120 }) : [];
  const peso = s => (s === 'open' ? 2 : s === 'won' ? 1 : 0), melhor = {};
  for (const dl of deals) { const a = melhor[dl.contact_id]; if (!a || peso(dl.status) > peso(a.status) || (peso(dl.status) === peso(a.status) && dl.updated_at > a.updated_at)) melhor[dl.contact_id] = dl; }
  const entidades = Object.values(melhor).flatMap(dl => [dl.id, dl.organization_id]).filter(Boolean);
  const valores = entidades.length ? await crm.porIds('custom_field_values', 'entity_id,field_id,value', 'entity_id', entidades, { ttl: 120 }) : [];
  const porEntidade = {}; for (const v of valores) { const k = CAMPO_POR_ID[v.field_id]; if (k && v.value) (porEntidade[v.entity_id] ||= {})[k] = v.value; }
  const reun = oraculo.estado().reunioes || {};
  const linhas = convs.map(c => {
    const x = dec[c.id], dl = melhor[c.contact_id] || null, campos = dl ? { ...(porEntidade[dl.organization_id] || {}), ...(porEntidade[dl.id] || {}) } : {};
    const e = dl ? f.etapa[dl.stage_id] : null;
    return {
      conversaId: c.id, conversaIds: [c.id], contatoId: c.contact_id, nome: c.contacts?.name || c.nome_contato || x.nome || c.telefone, telefone: c.telefone, status: c.status, ultimaMensagemEm: c.ultima_mensagem_em,
      temperatura: x.temperatura, objecoes: x.objecoes, pediuHumano: x.pediuHumano, temReuniao: !!reun[c.id] || x.agendou, decisoes: x.decisoes.length, mensagensEnviadas: x.mensagensEnviadas, motivo: x.ultima?.motivo || '', resumo: x.ultima?.resumo || '',
      negocio: dl ? { id: dl.id, titulo: dl.title, status: dl.status, etapa: e?.nome || '', funil: e?.funil || '', dono: dl.responsible || '', valor: dl.value || 0 } : null,
      campos, icp: icp({ ...campos, texto: [x.ultima?.resumo, x.ultima?.motivo].filter(Boolean).join(' '), desqualificado: x.temperatura === 'desqualificado' }),
    };
  }).sort((a, b) => String(b.ultimaMensagemEm).localeCompare(String(a.ultimaMensagemEm)));
  return pessoas(linhas);
});
