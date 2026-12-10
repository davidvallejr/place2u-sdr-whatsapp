#!/usr/bin/env node
// Oráculo SDR — vigia o inbox de WhatsApp do CRM Place2u e responde leads com foco em agendar.
// Fluxo: GET conversas aguardando → transcreve áudios → monta contexto (lead, negócio, cases) →
//        claude -p gera JSON → POST whatsapp-send → registra. Kill switch: arquivo PAUSADO nesta pasta.
//
//   node oraculo.mjs                 # loop contínuo (produção)
//   node oraculo.mjs --simular       # gera as respostas e mostra, não envia
//   node oraculo.mjs --uma <id>      # só uma conversa (com --simular para testar)
//   node oraculo.mjs --teste arquivo.json  # offline: usa conversas exportadas (inbox/sem-resposta.json)
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as CICLOS from './ciclos.mjs';
import * as MEROV from './merovingio.mjs';
import * as SEM from './semantica.mjs';
import * as VEND from './vendedor.mjs';
import * as OFV from './ofertas.mjs';
import * as CADENCIA from './cadencia.mjs';
import { umEmoji } from './guardas.mjs'; // guardas por regras na saída do modelo (funções puras; teste: node --test oraculo/guardas.test.mjs)
import * as BX from './black-christmas.mjs'; // Black Christmas: 4 meses de consultoria, bônus e Pix parcelado (VallePay)
import * as CASOS from './cases-oficiais.mjs'; // cases oficiais (planilha do David): prioridade, vídeo e história // cadência D0–D12: dia e toque dos retornos e agendamentos // ofertas de valor (especialista, ajuda prática, concessão) e buracos da agenda do closer
import * as MENTOR from './mentor.mjs'; // mentor de negociação: plano de fechamento para o vendedor (mensagem, áudio, vídeo bolinha, gatilhos) // ritmo do vendedor (ciclo, reuniões por venda, projeção) e resumo do dia no WhatsApp dele // busca por significado (embeddings): framework e case pelo sentido da conversa // Merovíngio: mede o que funciona (escada de evidência) e devolve o fator que faz o Oráculo evoluir // contas do Place Sprints (estoque, margem, ROAS, caixa) com os números que o lead disse

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const flag = k => process.argv.includes(k);
const AUTOTESTE = flag('--autoteste-agenda') || flag('--autoteste-conhecimento') || flag('--autoteste-funil'); // offline: não lê .env nem estado.json, não grava nada e sai antes do login
const SIMULAR = flag('--simular') || flag('--teste') || flag('--lembretes-teste') || flag('--funil-simular'); // --lembretes-teste só simula: nunca envia
const SO_UMA = arg('--uma', '');
const MSG_FAKE = arg('--mensagem', ''); // só em --simular --uma: finge que o lead acabou de mandar este texto
const TESTE = arg('--teste', '');

// ---------- config (.env simples, sem dependência) ----------
function lerEnv() {
  const e = {};
  for (const f of ['.env.example', '.env']) {
    const p = path.join(HERE, f);
    if (!fs.existsSync(p)) continue;
    for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
      const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !l.trim().startsWith('#')) e[m[1]] = m[2];
    }
  }
  return e;
}
const env = AUTOTESTE ? {} : lerEnv();
const CFG = {
  consultoriaDireta: (env.CONSULTORIA_DIRETA || 'sim') !== 'nao', mpProducao: env.MP_PRODUCAO === 'sim',
  funilImpacto: env.FUNIL_IMPACTO !== 'nao', funilLigacaoH: +env.FUNIL_LIGACAO_H || 48, // 3º toque com imagem de impacto e, sem resposta, sugestão de ligação à SDR
  funilAtivo: env.FUNIL_ATIVO === 'sim', funilMaxDia: +env.FUNIL_MAX_DIA || 6, // retomarFunil: desligada por padrão; teto de envios por dia
  campanhaAtiva: env.CAMPANHA_ATIVA === 'sim', campanhaLevasDia: +env.CAMPANHA_LEVAS_DIA || 2, // reengajar: desligada por padrão; máx. de levas de 7 por dia
  assMin1: +(env.ASSESSORIA_MIN_1_CONTA || 3000), assMin2: +(env.ASSESSORIA_MIN_2_CONTAS || 4200), // assessoria 7 a 40 mil: minimo mensal
  c40Min1: +(env.CONSULTORIA_40K_1_CONTA || 3300), c40Min2: +(env.CONSULTORIA_40K_2_CONTAS || 4500), // consultoria acima de 40 mil: minimo + 300
  parcelasAcima6: +(env.PARCELAS_ACIMA_6_MESES || 10), anchorPct: +(env.ANCORA_PCT || 1.4), // parcelas sem juros acima de 6 meses; ancora de 40 pct
  url: env.CRM_URL || 'https://crm.place2u.com.br',
  email: env.CRM_EMAIL, senha: env.CRM_PASSWORD,
  remetente: env.REMETENTE || 'David, fundador da Place2u', assinatura: env.ASSINATURA || 'David do Valle via WhatsApp',
  alerta: (env.ALERTA_TELEFONE || '').replace(/\D/g, ''), alertaPago: (env.ALERTA_PAGO_TELEFONES || env.ALERTA_TELEFONE || '').split(',').map(t => t.replace(/\D/g, '')).filter(Boolean),
  digitaCps: env.DIGITA_CPS === undefined ? 4 : +env.DIGITA_CPS, digitaMaxS: +env.DIGITA_MAX_S || 75, esperaS: +env.ESPERA_S || 120, esperaMinS: +env.ESPERA_MIN_S || 60, esperaMaxS: +env.ESPERA_MAX_S || 240, gapMinS: +env.ENVIO_GAP_MIN_S || 90, gapMaxS: +env.ENVIO_GAP_MAX_S || 180, maxHoraNumero: +env.MAX_MSG_HORA_NUMERO || 12, humanoMin: +env.HUMANO_MIN || 10,
  hIni: env.HORA_INICIO !== undefined && env.HORA_INICIO !== '' ? +env.HORA_INICIO : 6, hFim: env.HORA_FIM !== undefined && env.HORA_FIM !== '' ? +env.HORA_FIM : 21, hFimFds: +env.HORA_FIM_FDS || 0, campanhaFds: env.CAMPANHA_FDS === 'sim', // 0 é válido (24h)
  provedorIA: env.IA_PROVEDOR || 'claude', openaiModelo: env.OPENAI_MODELO || 'gpt-5-mini', // IA_PROVEDOR=openai: as respostas saem pela OpenAI (a Anthropic fica só para construir o sistema)
  followupIA: env.FOLLOWUP_IA === 'sim', openaiModeloSimples: env.OPENAI_MODELO_SIMPLES || 'gpt-5-nano', // régua sem IA (modelos prontos); tarefas internas no modelo mais barato
  quenteParaSdr: env.QUENTE_PARA_SDR !== 'nao', // lead quente que não agendou na hora: SDR recebe a ligação para agendar
  imagemIA: env.IMAGEM_IA === 'sim', openaiKey: env.OPENAI_API_KEY || '', imagemModelo: env.IMAGEM_IA_MODELO || 'gpt-image-2', imagemMaxDia: +env.IMAGEM_IA_MAX_DIA || 10, // imagens geradas pela IA (ChatGPT) com marca d'água Place2u: desligado por padrão
  ensino: env.ENSINO !== 'nao', ensinoMaxDia: +env.ENSINO_MAX_DIA || 60, posReuniao: env.POS_REUNIAO !== 'nao', posReuniaoMaxDia: +env.POS_REUNIAO_MAX_DIA || 8, // acompanhamento educativo pós-reunião (ligado por padrão; POS_REUNIAO=nao desliga)
  funilNovasDia: +env.FUNIL_NOVAS_DIA || 3, // negociações sem conversa no CRM: aberturas por dia
  corrigirAgenda: env.CORRIGIR_AGENDA !== 'nao', // realoca conflitos e pede OK do closer fora do expediente (só lead quente)
  nutricao: env.NUTRICAO !== 'nao', nutricaoMaxDia: +env.NUTRICAO_MAX_DIA || 6, // acompanhamento em áudio de quem está em negociação (até 15 toques)
  aceiteCloser: env.ACEITE_CLOSER !== 'nao', // pergunta ao closer se ele faz cada reunião (SIM/NÃO); NÃO passa para o próximo
  emailMarketing: env.EMAIL_MARKETING === 'sim', emailMaxDia: +env.EMAIL_MAX_DIA || 20, emailLote: +env.EMAIL_LOTE || 50, // e-mail personalizado pelas réguas do ActiveCampaign (começa desligado)
  cardAgenda: env.CARD_AGENDA !== 'nao', // card de agenda (reunião marcada / novo horário) feito por código
  sorteioPct: env.SORTEIO_ORACULO_PCT === undefined || env.SORTEIO_ORACULO_PCT === '' ? 50 : +env.SORTEIO_ORACULO_PCT, resgateH: +env.SORTEIO_RESGATE_H || 2, // sorteio dos leads novos: % que fica só com o Oráculo (0 desliga); grupo humano sem resposta em N h é socorrido
  sdrsLigacao: (env.SDRS_LIGACAO || 'Gabriela Rezende, Rayssa Silva, Julia Aguiar').split(',').map(x => x.trim()).filter(Boolean), // quem recebe as ligações que o Oráculo passa
  resumoHoras: (env.RESUMO_HORAS || '8,11,14,16').split(',').map(Number).filter(n => n >= 0 && n < 24), resumoDias: (env.RESUMO_DIAS || '1,2,3,4,5').split(',').map(Number), // resumo do dia no WhatsApp de cada vendedor (horas e dias da semana: 0=dom)
  time: (env.TIME_PAPEIS || 'Amanda Augusto:closer, Luis Fernando:closer, Ricardo Gomes:closer, David do valle:closer, Gabriela Rezende:treinamento, Rayssa Silva:treinamento, Julia Aguiar:sdr').split(',').map(x => x.split(':').map(y => y.trim())).filter(x => x[0]).map(([nome, papel]) => ({ nome, papel: papel || 'closer' })), // quem recebe o pipeline review e conversa com o mentor
  timeFones: (env.TIME_TELEFONES || '').split(',').map(x => x.split(':')).filter(p => p.length === 2).reduce((o, [n, t]) => (o[n.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')] = t.replace(/\D/g, ''), o), {}), // telefones do time que não estão em CLOSERS_TELEFONES (ex.: Julia)
  mentorTime: env.MENTOR_TIME !== 'nao', discordAquisicao: env.DISCORD_AQUISICAO_WEBHOOK || '', discordHoras: (env.DISCORD_HORAS || '8,13').split(',').map(Number), // Discord #aquisição: pedido às SDRs para ligar e confirmar as reuniões, por closer confMaxRodada: +env.CONFIRMACOES_POR_RODADA || 12,
  metas: (env.META_VENDAS || '').split(',').map(x => x.split(':').map(y => y.trim())).filter(x => x[0] && x[1]).reduce((o, [n, v, r]) => (o[n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')] = { vendas: +v || null, valor: +String(r || '').replace(/\D/g, '') || null }, o), {}), // META_VENDAS="Nome:vendas:valor, ..." (sem meta: sugerida)
  metaHoras: (env.META_HORAS || '8,14').split(',').map(Number),
  mentorHora: +(env.MENTOR_HORA ?? 9), mentorPorVendedor: +env.MENTOR_POR_VENDEDOR || 3, mentorMaxDia: +env.MENTOR_MAX_DIA || 40, mentorNota: env.MENTOR_NOTA_CRM !== 'nao', // mentor de negociação: hora do envio diário, negócios por vendedor, teto do dia, nota no negócio do CRM
  semantica: env.SEMANTICA !== 'nao', concorrencia: Math.max(1, +env.CONCORRENCIA || 3), // conversas pensadas ao mesmo tempo (o envio segue um a um, no ritmo)
  fwImgDia: env.FW_IMG_DIA === undefined || env.FW_IMG_DIA === '' ? 3 : +env.FW_IMG_DIA, modoCuidado: env.MODO_CUIDADO === 'sim', msgMax: +env.MSG_MAX || 0, // modo cuidado: mensagens curtas e diretas, pouca imagem carrosselDia: env.CARROSSEL_DIA === undefined || env.CARROSSEL_DIA === '' ? 2 : +env.CARROSSEL_DIA, // 0 desliga // carrosséis por lead por dia (cada um 4 a 7 imagens) frameworkSempre: env.FRAMEWORK_SEMPRE !== 'nao', // toda resposta ensina um framework (FRAMEWORK_SEMPRE=nao volta ao modo por tema) maxHora: +env.MAX_POR_HORA || 40, maxConvDia: +env.MAX_POR_CONVERSA_DIA || 5, maxRespostaHora: +env.MAX_RESPOSTA_HORA || 40, maxRespostasConvDia: +env.MAX_RESPOSTAS_CONVERSA_DIA || 80, ativaMin: +env.CONVERSA_ATIVA_MIN || 90, ativaJanelaH: +env.CONVERSA_ATIVA_JANELA_H || 3, // conversa ativa: lead respondendo agora → o Oráculo continua respondendo a qualquer hora (texto, framework, imagem)
  webhookBF: env.SHEET_WEBHOOK_BF || '',
  audioConf: env.AUDIO_CONFIRMACAO === 'sim', audioBV: env.AUDIO_BOASVINDAS === 'sim', // áudios de confirmação e de boas-vindas só saem depois da aprovação do David
  audio: (env.AUDIO_VOZ || 'nao') === 'sim', audioMaxDia: +env.AUDIO_MAX_CONVERSA_DIA || 2,
  modelo: env.MODELO || 'opus', intervaloS: +env.INTERVALO_S || 30, loginExclusivo: (env.LOGIN_EXCLUSIVO || 'sim') !== 'nao',
  fila40kLote: +env.FILA40K_LOTE || 5, fila40kIntervaloMin: +env.FILA40K_INTERVALO_MIN || 15, fila40kDiasSemContato: +env.FILA40K_DIAS_SEM_CONTATO || 14,
  silenciarTime: env.SILENCIAR_TIME === 'sim', // nenhuma mensagem de WhatsApp para closers/SDRs (CRM e Discord continuam)
  numerosIgnorar: (env.NUMEROS_IGNORAR || '5513997559198,5513991692731').split(',').map(x => x.replace(/\D/g, '')).filter(Boolean).map(x => x.length <= 11 ? '55' + x : x), // números do David: o SDR nunca agenda, responde nem faz follow-up
  numerosTimeAuto: env.NUMEROS_TIME_AUTO !== 'nao', // número novo conectado no CRM (ex.: das SDRs) entra no rodízio sozinho
  numeroReserva: (env.NUMERO_RESERVA || '').split(',').map(x => x.trim()).filter(Boolean), numeroFrioReserva: (env.NUMERO_FRIO_RESERVA || '').split(',').map(x => x.trim()).filter(Boolean), // reserva: assume quando o principal sai de 'open'
  numeroFrio: env.NUMERO_FRIO || '', disparoHora: +env.DISPARO_POR_HORA || 0, disparoDia: +env.DISPARO_MAX_DIA || 20, disparoLote: +env.DISPARO_LOTE || 1, disparoIntervaloMin: +env.DISPARO_INTERVALO_MIN || 5, numeroNome: env.NUMERO_NOME || 'Conexao 2 - sdr',
  inscMin: +env.DISPARO_INSCRITOS_MIN || 5, inscMax: +env.DISPARO_INSCRITOS_MAX || 10, inscDias: +env.DISPARO_INSCRITOS_DIAS || 90, inscGapMin: +env.DISPARO_INSCRITOS_GAP_MIN || 25, inscGapMax: +env.DISPARO_INSCRITOS_GAP_MAX || 75, // disparo diário de inscritos
  riscoEntregaMin: +env.RISCO_ENTREGA_MIN || 10, riscoFrio: +env.RISCO_LIMITE_FRIO || 0.5, riscoTotal: +env.RISCO_LIMITE_TOTAL || 0.8, riscoCooldownMin: +env.RISCO_COOLDOWN_MIN || 60, warmupDias: +env.WARMUP_DIAS || 7,
  boasVindas: (env.BOASVINDAS || 'sim') !== 'nao', bvAtrasoMin: +env.BOASVINDAS_ATRASO_MIN || 3, bvHoraIni: +env.BOASVINDAS_HORA_INI || 6, bvHoraFim: +env.BOASVINDAS_HORA_FIM || 23,
  casesOficiaisUrl: env.CASES_OFICIAIS_URL ?? 'https://docs.google.com/spreadsheets/d/1G0--CxAYy_uOOMwScs_gmZcnkTowcTJuU-Y9H2hxH6Q/export?format=csv&gid=0', // planilha de cases oficiais (lida 1x por dia)
  cadenciaIntervalos: (env.CADENCIA_INTERVALOS || '1,2,3').split(',').map(Number).filter(n => n > 0), // quem conversou e parou: pausa de 1 dia → toque, 2 dias → toque, 3 dias → encerra e arquiva
  cadenciaDias: (env.CADENCIA_DIAS || '1,3,5,8,12').split(',').map(Number).filter(n => n > 0).sort((a, b) => a - b),
  followupH: +env.FOLLOWUP_H || 20, maxFollowups: +env.MAX_FOLLOWUPS || 2, followupHumanoH: +env.FOLLOWUP_HUMANO_H || 4, followupLote: +env.FOLLOWUP_LOTE || 3, tickMin: +env.VARREDURA_MIN || 15, bvLote: +env.BOASVINDAS_LOTE || 3,
  // agenda: ordem de prioridade ("+" = mesmo nível, ">" = próximo nível), quem atende fora do horário comercial, bloqueio em volta de cada reunião e WhatsApp de cada vendedor
  ordem: lerOrdem(env.CLOSERS_ORDEM || 'Luis Fernando+Amanda Augusto > Ricardo Gomes > Gabriela Rezende'),
  closersFora: (env.CLOSERS_FORA || 'Amanda Augusto, Luis Fernando').split(',').map(normNome).filter(Boolean),
  bloqueioMin: +env.REUNIAO_BLOQUEIO_MIN || 1, agendaGoogle: env.AGENDA_GOOGLE !== 'nao', agendaGoogleExtra: (env.AGENDA_GOOGLE_EXTRA || '').split(',').map(x => x.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')).filter(Boolean), // Google Agenda dos closers bloqueia horário (AGENDA_GOOGLE=nao desliga)
  closerFonesAlt: lerFones(env.CLOSERS_TELEFONES_ALT || (AUTOTESTE ? 'Amanda Augusto:5511999990009' : '')), // segundo número do closer (usado quando ele não responde no principal)
  closerFones: lerFones(env.CLOSERS_TELEFONES || (AUTOTESTE ? 'Amanda Augusto:5511999990001, Luis Fernando:5511999990002, Ricardo Gomes:5511999990003, Gabriela Rezende:5511999990004' : '')) /* telefones reais só no .env */,
};
const TZ = 'America/Sao_Paulo';
const agoraSP = () => new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));

// rampa do e-mail: EMAIL_RAMPA="2026-11-24:40, 2026-12-01:80" (a partir da data, o teto diário passa a ser o número); antes da 1ª data vale EMAIL_MAX_DIA
const rampaEmail = (txt, base, agora = new Date()) => { const hoje = new Date(agora.getTime() - 3 * 3600e3).toISOString().slice(0, 10); let v = base; for (const [d, n] of String(txt || '').split(',').map(x => x.trim().split(':')).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x[0]) && +x[1] > 0).sort()) if (hoje >= d) v = +n; return v; };
{ const base = CFG.emailMaxDia; Object.defineProperty(CFG, 'emailMaxDia', { get: () => rampaEmail(env.EMAIL_RAMPA, base), enumerable: true }); }

// ---------- estado persistente ----------
const ESTADO = path.join(HERE, 'estado.json');
const estado = !AUTOTESTE && fs.existsSync(ESTADO) ? JSON.parse(fs.readFileSync(ESTADO, 'utf8')) : {};
estado.respondidas ||= {};   // conversa_id -> ISO da última mensagem do lead já tratada
estado.transcricoes ||= {};  // mensagem_id -> texto
estado.envios ||= [];        // [{t, conversa_id}] para limites
estado.ancora ||= {};        // conversa_id -> true (piada dos 50 mil já usada)
estado.agendados ||= {};
estado.followups ||= {};
estado.cards ||= {};         // conversa_id -> case do card já enviado
estado.disparos ||= {};
estado.disparo_inscritos ||= {}; // dia AAAA-MM-DD -> {alvo, disponiveis, pausado, agenda}
estado.optout ||= {};        // telefone (55+DDD+número) -> {t, texto}: pediu para parar, nenhum envio proativo
estado.meus_wa ||= {};
estado.risco ||= { nivel: null, motivo: '', desde: 0, limpo_desde: 0, retomadas: {} };
estado.erros_envio ||= [];
estado.aprovacoes ||= {};     // pedidos de OK ao closer para reunião fora do expediente, por conversa
estado.quedas ||= [];        // [{t, de, para}] transições de estado do número
estado.fila_midia ||= [];    // cards/áudios esperando a vez no orçamento de envio
estado.fila_confirmacao ||= []; // confirmações de reunião que o ritmo segurou: saem nas rodadas seguintes, uma por vez, até 30 min
estado.funil ||= {};         // deal_id -> {n, t, conversa_id, etapa, status, resp, nome, aviso}: régua de retomada do funil (no máx. 2 toques)
estado.crm_reg ||= {};       // chave do evento -> {t}: o que já foi gravado na linha do tempo do CRM (rodada repetida não grava duas vezes)
for (const [k, v] of Object.entries(estado.crm_reg)) if (Date.now() - v.t > 30 * 864e5) delete estado.crm_reg[k];
estado.boasvindas ||= {};
estado.reunioes ||= {};      // conversa_id -> {quando, closer, atividade, nome, nicho, enviados:{}}    // lead_inbox.id -> {t, conversa_id|pulado}
estado.boasvindas_desde ||= new Date().toISOString(); // só leads que chegaram depois de ligar a frente   // timestamps de falhas do whatsapp-send       // wa_id -> 1 : mensagens enviadas pelo Oráculo (distingue do humano que usa o mesmo login)      // telefone -> {t, conversa_id, nome} abordagens ativas feitas     // conversa_id -> {n, t} follow-ups já enviados     // conversa_id -> 'data hora' já criado no CRM (evita atividade duplicada)
const MODO_MANUAL = ['--transcrever-conv', '--cide-previa', '--conflito-teste', '--dono', '--natal-cafe-previa', '--coleta-previa', '--enviar-pessoal', '--crm-post', '--crm-patch', '--agenda-david-previa', '--agenda-humano-previa', '--clientes', '--closer-previa', '--plano-carteira', '--transferir-carteira', '--falas', '--bx-previa', '--bx-disparo-previa', '--saude', '--cases-oficiais', '--modelos-meta', '--crm-get', '--status-conversas', '--cadencia', '--impacto-previa', '--planilha-ofertas', '--jogadas', '--redesenhar-carrosseis', '--carrosseis', '--carrossel', '--resumo-vendedor', '--mentor', '--discord-confirmacoes', '--feedback-previa', '--imagens-frameworks', '--ensino-previa', '--ensino-amostra', '--numeros', '--qualificar', '--agendar', '--reatribuir', '--enviar-midia', '--audio-teste', '--aprender', '--boasvindas-teste', '--disparar', '--disparo-inscritos-simular', '--simular', '--teste', '--uma', '--lembretes-teste', '--cancelar', '--agenda', '--indisponivel', '--autoteste-agenda', '--autoteste-conhecimento', '--autoteste-funil', '--funil-lista', '--funil-simular', '--funil-retomar'].some(f => process.argv.includes(f));
if (!estado.regua_pausas_v1 && !MODO_MANUAL) { estado.followups = {}; estado.regua_pausas_v1 = new Date().toISOString(); } // régua nova (pausas 1-2-3): a contagem da régua antiga não vale
const salvar = () => { if (MODO_MANUAL) return; try { fs.writeFileSync(ESTADO + '.tmp', JSON.stringify(estado, null, 1)); fs.renameSync(ESTADO + '.tmp', ESTADO); } catch (e) { try { fs.rmSync(ESTADO + '.tmp', { force: true }); } catch { } console.error('[estado] não gravou (o arquivo anterior fica intacto):', String(e?.message || e).slice(0, 120)); } }; // grava atômico: disco cheio nunca deixa o estado vazio // ponytail: modos manuais nunca gravam (evita sobrescrever o estado do serviço em andamento)

const LOG = path.join(HERE, 'log');
const log = (obj) => {
  if (AUTOTESTE) return;
  const linha = JSON.stringify({ t: new Date().toISOString(), ...obj });
  console.log(linha.slice(0, 400));
  fs.appendFileSync(path.join(LOG, agoraSP().toISOString().slice(0, 10) + '.jsonl'), linha + '\n');
};

// ---------- CRM: auth + REST + functions ----------
let anon = null, sessao = estado.sessao || null;
async function chaveAnon() {
  if (anon) return anon;
  const html = await (await fetch(CFG.url + '/')).text();
  const asset = html.match(/\/assets\/index-[^"]+\.js/)[0];
  const js = await (await fetch(CFG.url + asset)).text();
  anon = js.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)[0];
  return anon;
}
async function login() {
  if (!CFG.email || !CFG.senha) throw new Error('Preencha CRM_EMAIL e CRM_PASSWORD em oraculo/.env');
  const r = await fetch(`${CFG.url}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: await chaveAnon(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: CFG.email, password: CFG.senha }),
  });
  if (!r.ok) throw new Error('Login no CRM falhou: ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  sessao = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at, user_id: j.user?.id };
  estado.sessao = sessao; salvar();
  return sessao;
}
async function token() {
  if (!sessao || sessao.expires_at * 1000 - Date.now() < 120_000) {
    if (sessao?.refresh_token) {
      const r = await fetch(`${CFG.url}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST', headers: { apikey: await chaveAnon(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: sessao.refresh_token }),
      });
      if (r.ok) { const j = await r.json(); sessao = { ...sessao, access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at }; estado.sessao = sessao; salvar(); return sessao.access_token; }
    }
    await login();
  }
  return sessao.access_token;
}
async function hdr() { return { apikey: await chaveAnon(), Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }; }
async function GET(p) {
  const r = await fetch(`${CFG.url}/rest/v1/${p}`, { headers: await hdr() });
  if (r.status === 401) { sessao = null; return GET(p); }
  if (!r.ok) throw new Error(`GET ${p.split('?')[0]} → ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
async function FN(nome, body) {
  const r = await fetch(`${CFG.url}/functions/v1/${nome}`, { method: 'POST', headers: await hdr(), body: JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${nome} → ${r.status} ${t.slice(0, 200)}`);
  try { return JSON.parse(t); } catch { return t; }
}

// ---------- CRM: ids fixos (funil SDR e campos personalizados) ----------
const CRM = {
  funilSDR: '5c258837', etapaContato: '693ae45f-c68b-4c2a-8049-80c6a634069c', etapaQualificacao: '23ca7679-c07a-4600-93a2-24560c5c6123', etapaReuniao: '100cc9b2-c7f5-420a-8a58-f84eff127da5',
  campos: { forma_pagamento: '3ea709f0-dd21-41f0-9c6c-769c0c278e29', dor: '9ed9bc64-1d7c-476c-a896-3f59a449131a', objetivos: 'fde8eb54-a351-4080-b8fa-688a6b1f1231', produto_ideal: '4652e234-690a-4fad-8125-1176a4de76e4', justificativa_produto: 'ff664890-b8c9-41d8-88a6-94de06118779', nicho: '1d96c140-3844-4390-91b9-d9f717a7ff18', faturamento: '4aa10b91-c431-4325-b435-fae35acaeb86', marketplace_escolhido: 'bb32c566-ac50-418f-afa0-e64616ff8ad2', ja_vende: '6c9f59e4-08fb-4463-90d9-d90d8392b2d3', link_loja: '8278cfb3-bce8-43b0-9d23-089e5e415449', funcionarios: '6c4866f7-d852-4c31-943e-d0cb1469c04e', objecao: '237cf728-9e1c-41c9-aa86-72574928d6d3', status_reuniao: '2a3b7f55-be4e-4aa2-bae2-8e3e4d2e0b16', proximos_passos: 'c2ebca6c-12cb-43cb-8efd-4749c9e8d0fd' },
};
const OPC = {
  faturamento: ['Até R$ 7.000', 'R$ 7 Mil a R$40 Mil', 'R$ 40 Mil a R$ 100 Mil', 'R$100 Mil a R$300 Mil', 'R$300 Mil a R$1 Milhão', 'Acima de R$ 1 Milhão'],
  funcionarios: ['1 à 5', '6 à 10', 'mais de 10'],
  objecao: ['Preço', 'Dinheiro/caixa', 'Timing/prioridade', 'Necessidade/faço sozinho', 'Concorrência', 'Decisão/pensar', 'Experiência ruim anterior', 'Garantia em contrato'],
  produto_ideal: ['Assessoria', 'Consultoria', 'Place Prime', 'Place Performance'],
};

// ---------- conhecimento ----------
const CONH = path.join(HERE, 'conhecimento');
const persona = fs.readFileSync(path.join(HERE, 'persona.md'), 'utf8').replace('{{REMETENTE}}', CFG.remetente);
const baseConhecimento = ['pilares-de-prova.md', 'metodo-ponte.md', 'mapa-de-dores-e-desejos.md', 'banco-de-objecoes.md', 'historia-e-socios.md', 'metodologia.md', 'mensagens-prontas.md', 'playbooks.md', 'voz-david.md', 'copy-gatilhos-whatsapp.md', 'onboarding.md', 'digest/processo-sdr.md']
  .filter(f => fs.existsSync(path.join(CONH, f))).map(f => `\n\n<referencia arquivo="${f}">\n${fs.readFileSync(path.join(CONH, f), 'utf8')}\n</referencia>`).join('');
const SYSTEM_FILE = path.join(HERE, MODO_MANUAL ? '.system-prompt.manual.md' : '.system-prompt.md'); // rodada manual (--simular, --uma...) usa arquivo próprio: o serviço lê o dele a cada resposta e só muda de prompt quando reinicia
if (!AUTOTESTE) fs.writeFileSync(SYSTEM_FILE, persona + '\n\n# Base de conhecimento Place2u (fonte da verdade — não invente fora dela)' + baseConhecimento);

const cases = fs.readFileSync(path.join(CONH, 'cases.tsv'), 'utf8').split('\n').filter(Boolean).map(l => {
  const [data, cliente, categoria, nicho, canal, tempo, conquista, produto] = l.split('\t');
  return { data, cliente, categoria, nicho, canal, tempo, conquista, produto };
});
// Cases oficiais (planilha CASES_OFICIAIS_URL, lida todo dia): entram na frente, com o vídeo (Reels) e a história do que a Place2u fez.
const CASES_OF_ARQ = path.join(CONH, 'cases-oficiais.json');
function carregarCasesOficiais() {
  let l = []; try { l = JSON.parse(fs.readFileSync(CASES_OF_ARQ, 'utf8')).cases || []; } catch { return 0; }
  for (let i = cases.length - 1; i >= 0; i--) if (cases[i].oficial) cases.splice(i, 1);
  cases.unshift(...l.map(CASOS.paraBase)); return l.length;
}
carregarCasesOficiais();
/** Uma linha de case para os prompts: oficial vem marcado, com o vídeo e a regra de não inventar nome. */
const linhaCase = c => c.oficial
  ? `- [CASE OFICIAL${c.link ? `, vídeo para mandar: ${c.link}` : ''}] ${c.anonimo ? `cliente de ${c.nicho} (${c.canal}); NÃO cite nome, diga "um cliente nosso de ${c.nicho.toLowerCase()} na/no ${c.canal}"` : `${c.cliente} (${c.nicho}, ${c.canal})`} · ${c.produto}: ${c.conquista}`
  : `- ${c.cliente} (${c.categoria} / ${c.nicho}, ${c.canal}, ${c.produto || ''}${c.tempo ? ', ' + c.tempo : ''}): ${c.conquista}`;
async function sincronizarCasesOficiais(forcar = false) { // 1x por dia: baixa a planilha, normaliza, grava e recarrega; alertas novos vão para o David
  if (!CFG.casesOficiaisUrl || (!forcar && (MODO_MANUAL || estado.cases_oficiais_dia === diaSP(Date.now())))) return null;
  const r = await fetch(CFG.casesOficiaisUrl, { redirect: 'follow' }); if (!r.ok) throw new Error('planilha de cases ' + r.status);
  const txt = await r.text(); if (!/^\s*CANAL/i.test(txt)) throw new Error('planilha de cases sem o cabeçalho esperado (CANAL, NICHO, RESULTADO…)');
  const n = CASOS.normalizar(CASOS.lerCSV(txt));
  fs.writeFileSync(CASES_OF_ARQ, JSON.stringify({ atualizado: new Date().toISOString(), fonte: CFG.casesOficiaisUrl, cases: n.cases, alertas: n.alertas, descartados: n.todos.filter(c => c.duplicado_de).map(c => ({ linha: c.linha, duplicado_de: c.duplicado_de })) }, null, 1));
  const k = carregarCasesOficiais(); estado.cases_oficiais_dia = diaSP(Date.now());
  const chave = crypto.createHash('sha1').update(n.alertas.join('|')).digest('hex');
  if (n.alertas.length && estado.cases_alertas !== chave && !MODO_MANUAL) await alertar(`📚 Planilha de cases absorvida: ${k} cases oficiais na base do Oráculo.\n\nPara você conferir na planilha:\n${n.alertas.map(a => '• ' + a).join('\n')}`).catch(() => {});
  estado.cases_alertas = chave; salvar(); log({ ev: 'cases_oficiais', cases: k, alertas: n.alertas.length });
  return { k, alertas: n.alertas };
}
const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const GENERICAS = new Set(['mercado', 'livre', 'shopee', 'amazon', 'tiktok', 'venda', 'vendas', 'vende', 'vendo', 'loja', 'conta', 'produto', 'produtos', 'marca', 'propria', 'cliente', 'empresa', 'assessoria', 'consultoria', 'place2u', 'julia', 'david', 'online', 'canal', 'canais', 'anuncio', 'anuncios', 'faturamento', 'resultado', 'crescimento', 'meses', 'muito', 'mais', 'tambem', 'ainda', 'agora', 'hoje', 'para', 'pela', 'pelo', 'esta', 'esse', 'essa', 'isso', 'aqui', 'entao', 'porque', 'como', 'quando', 'tenho', 'tudo', 'gente', 'estou', 'fazer', 'minha', 'meus', 'minhas', 'voce', 'voces']);
// ponytail: mapa pequeno de sinônimos para casar o que o lead fala com a categoria do case
const SINONIMOS = {
  moda: ['roupa', 'roupas', 'calca', 'camisa', 'camiseta', 'vestido', 'bota', 'botas', 'bone', 'chapeu', 'tricot', 'calcado', 'calcados', 'sapato', 'tenis', 'camisaria', 'confeccao', 'country', 'fitness', 'intima', 'lingerie', 'moda', 'bolsa', 'biquini'],
  beleza: ['cosmetico', 'cosmeticos', 'perfume', 'perfumes', 'creme', 'maquiagem', 'cabelo', 'capilar', 'beleza', 'skincare', 'esmalte'],
  saude: ['suplemento', 'suplementos', 'whey', 'vitamina', 'encapsulado', 'encapsulados', 'farmacia', 'saude'],
  casa: ['casa', 'decoracao', 'decor', 'utensilio', 'utensilios', 'cama', 'mesa', 'banho', 'cozinha', 'organizador', 'tecido', 'tecidos', 'cortina', 'vaso', 'cachepot'],
  bebe: ['bebe', 'infantil', 'baby', 'kids', 'crianca', 'brinquedo', 'brinquedos', 'enxoval'],
  pet: ['pet', 'cachorro', 'gato', 'racao', 'petshop'],
  construcao: ['construcao', 'ferramenta', 'ferramentas', 'eletrica', 'material', 'marcenaria', 'madeira', 'moveis', 'planejados'],
  alimentos: ['alimento', 'alimentos', 'doce', 'doces', 'aplique', 'comestivel', 'cafe', 'chocolate', 'bebida'],
  eletronicos: ['eletronico', 'eletronicos', 'celular', 'informatica', 'cabo', 'fone'],
  impressao: ['impressao', '3d', 'personalizado', 'personalizados', 'chaveiro', 'chaveiros', 'brinde', 'brindes', 'sublimacao'],
  automotivo: ['automotivo', 'carro', 'moto', 'motos', 'caminhao', 'bike'],
  papelaria: ['papelaria', 'caderno', 'adesivo', 'etiqueta', 'escolar'],
};
const raizP = w => w.replace(/(oes|aes|ais|eis|es|s)$/, '').slice(0, 7); // raiz simples: singular/plural e gênero próximos
const palavras = s => new Set(norm(s).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !GENERICAS.has(w)));
function temas(pl) { const t = new Set(); for (const [k, ws] of Object.entries(SINONIMOS)) if (ws.some(w => pl.has(w))) t.add(k); return t; }
let merovAv = null; try { merovAv = JSON.parse(fs.readFileSync(path.join(HERE, 'merovingio.json'), 'utf8')); } catch { }
const fatorDoCase = nome => { const it = merovAv?.dimensoes?.cases?.itens?.find(i => norm(i.nome) === norm(nome)); return it ? MEROV.fatorDeEscolha(it) : 1; };
const sem = SEM.criar({ chave: CFG.semantica ? CFG.openaiKey : '', arquivo: path.join(HERE, 'embeddings.json'), log: o => log(o) });
const semIdx = { fw: [], cases: new Map(), pronto: false }, embTurno = {}, fwFonte = {};
async function prepararSemantica() { // vetores dos frameworks e dos cases (uma vez; depois vem do cache)
  if (!sem.ativo || AUTOTESTE) return;
  const fws = fs.readdirSync(path.join(CONH, 'digest')).filter(f => /^fw.*\.md$/.test(f));
  const tFw = fws.map(f => lerArq(path.join(CONH, 'digest', f)).split(/^## (?:Perguntas SPIN|O que olhar|Como a Place2u entra|Não fazer)/m)[0].slice(0, 2500));
  const tCs = cases.map(c => `${c.cliente}. ${c.categoria} / ${c.nicho}. ${c.canal}. ${c.conquista}`);
  const v = await sem.vetores([...tFw, ...tCs]);
  semIdx.fw = fws.map((f, i) => ({ id: f, vec: v[i] })); cases.forEach((c, i) => semIdx.cases.set(c, v[fws.length + i])); semIdx.pronto = v.some(Boolean);
  log({ ev: 'semantica_pronta', frameworks: semIdx.fw.filter(x => x.vec).length, cases: [...semIdx.cases.values()].filter(Boolean).length });
}
const fwSemantico = convId => SEM.melhor(embTurno[convId], semIdx.fw, { minimo: 0.3, excluir: new Set(estado.fw_usados?.[convId] || []) })?.id || null;
function escolherCases(textoLead, dadosCRM, canalLead, n = 4, vec = null) {
  const pl = palavras(textoLead), rl = new Set([...pl].map(raizP)), pc = palavras(dadosCRM), tl = temas(new Set([...pl, ...pc])), falaAds = /\bads\b|\broas\b|\bacos\b|campanha|anuncio pago|trafego pago|impress|clique/i.test(norm(String(textoLead || '')));
  return cases.map(c => {
    let s = 0;
    const pcase = palavras(c.categoria + ' ' + c.nicho);
    for (const w of pcase) { if (pc.has(w)) s += 4; else if (pl.has(w)) s += 2; }
    for (const t of temas(pcase)) if (tl.has(t)) s += 3;
    if (canalLead && norm(c.canal).includes(norm(canalLead))) s += 2;
    { let m = 0; for (const w of new Set([...palavras(c.conquista)].map(raizP))) if (rl.has(w) && ++m >= 4) break; s += m * 1.5; } // o que o lead falou aparece na história do case (camiseta estampada = camisetas estampadas)
    if (/\d/.test(c.conquista)) s += 1; // case com número vale mais
    if (falaAds && /\broas\b|\bacos\b|\btacos\b|\bads\b/i.test(c.conquista)) s += 3; // lead que fala de Ads: prefere case com resultado de Ads (ROAS, ACOS, TACOS)
    if (vec) { const cv = semIdx.cases.get(c); if (cv) s += Math.max(0, SEM.cos(vec, cv) - 0.2) * 25; } // sentido da conversa: case parecido com o que o lead está vivendo sobe
    if (c.oficial && s > 0) s *= c.alerta ? 1.15 : 1.3; // case oficial (planilha do David, com vídeo e história) vem antes da vitória solta
    s *= fatorDoCase(c.cliente); // Merovíngio: case que gera reunião/venda acima do ruído sobe; o que derruba desce (0,70 a 1,35)
    return { c, s };
  }).sort((a, b) => b.s - a.s || (b.c.data > a.c.data ? 1 : -1)).slice(0, n).map(x => x.c);
}

// ---------- horários sugeridos (próximos dias úteis, 10h e 15h) ----------
const SLOT_MIN = 60, GRADE_INI = 9 * 60, GRADE_FIM = 20 * 60, COMERCIAL_FIM = 19 * 60; // reuniões em horas inteiras: 09, 10, 11, 13, 14, 15, 16, 17, 18 e 19 (sem 12h), seg–sex; sem intervalo entre elas
const chaveSlot = d => { const l = new Date(d.toLocaleString('en-US', { timeZone: TZ })); return `${l.getFullYear()}-${String(l.getMonth() + 1).padStart(2, '0')}-${String(l.getDate()).padStart(2, '0')} ${String(l.getHours()).padStart(2, '0')}:${String(l.getMinutes()).padStart(2, '0')}`; };
function ajustarGrade(quando) { // encaixa um horário na grade de horas inteiras (arredonda para a hora mais próxima; 12h vai para 13h)
  const l = new Date(quando.toLocaleString('en-US', { timeZone: TZ })); const m = l.getHours() * 60 + l.getMinutes();
  const ini = Math.min(GRADE_INI, ...prioridadesDoDia(quando).map(x => x.ini)); // janela de prioridade (CLOSERS_PRIORIDADE) pode abrir antes das 09h
  let alvo = Math.max(ini, Math.min(GRADE_FIM - SLOT_MIN, Math.round(m / SLOT_MIN) * SLOT_MIN)); if (alvo === 12 * 60) alvo = 13 * 60; // não há reunião às 12h
  return new Date(quando.getTime() + (alvo - m) * 60_000);
}
// ---------- agenda: regras puras (sem rede e sem estado; quem testa é --autoteste-agenda) ----------
function normNome(s) { return (s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function lerOrdem(txt) { return txt.split('>').map(n => n.split('+').map(normNome).filter(Boolean)).filter(n => n.length); } // "A+B > C" -> [[a, b], [c]]
function lerFones(txt) { return Object.fromEntries(txt.split(',').map(x => x.split(':')).filter(p => p.length === 2).map(([n, t]) => [normNome(n), t.replace(/\D/g, '')]).filter(([n, t]) => n && t)); }
function lerIndisponiveis(txt) { // "Nome:AAAA-MM-DD, Nome:AAAA-MM-DD..AAAA-MM-DD" -> [{nome, de, ate}]
  return (txt || '').split(',').map(x => x.match(/^\s*(.+?)\s*:\s*(\d{4}-\d{2}-\d{2})(?:\s*\.\.\s*(\d{4}-\d{2}-\d{2}))?\s*$/)).filter(Boolean).map(m => ({ nome: normNome(m[1]), de: m[2], ate: m[3] || m[2] }));
}
function lerPrioridade(txt) { // "Nome:AAAA-MM-DD HH:MM-HH:MM, ..." -> [{nome, dia, ini, fim}] (minutos); a reunião precisa COMEÇAR antes do fim
  const DIAS = { dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6 };
  const semana = t => { t = normNome(t); if (t === 'todos') return [0, 1, 2, 3, 4, 5, 6]; const m = t.match(/^(dom|seg|ter|qua|qui|sex|sab)(?:-(dom|seg|ter|qua|qui|sex|sab))?$/); if (!m) return null; const a = DIAS[m[1]], b = DIAS[m[2] || m[1]], l = []; for (let d = a; ; d = (d + 1) % 7) { l.push(d); if (d === b) break; } return l; };
  return (txt || '').split(',').map(x => x.match(/^\s*(.+?)\s*:\s*(\d{4}-\d{2}-\d{2}|[a-zA-Z-]+)\s+(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/)).filter(Boolean).map(m => ({ nome: normNome(m[1]), dia: /^\d/.test(m[2]) ? m[2] : null, dias: /^\d/.test(m[2]) ? null : semana(m[2]), ini: +m[3] * 60 + +m[4], fim: +m[5] * 60 + +m[6] })).filter(x => x.dia || x.dias);
}
let priorCache = { t: 0, lista: [] };
function prioridades() { // CLOSERS_PRIORIDADE relida do .env a cada 30 s (sem reiniciar); o autoteste ignora
  if (typeof AUTOTESTE !== 'undefined' && AUTOTESTE) return [];
  if (Date.now() - priorCache.t > 30_000) { try { priorCache = { t: Date.now(), lista: lerPrioridade(lerEnv().CLOSERS_PRIORIDADE) }; } catch { priorCache.t = Date.now(); } }
  return priorCache.lista;
}
const prioridadesDoDia = quando => { const d = diaSP(quando), dow = new Date(new Date(quando).toLocaleString('en-US', { timeZone: TZ })).getDay(); return prioridades().filter(x => x.dia ? x.dia === d : x.dias.includes(dow)); }; // data fixa ou dia da semana (seg-sex, todos)
function prioridadeEm(quando) { // nomes (normalizados) com prioridade nesse horário
  const l = new Date(new Date(quando).toLocaleString('en-US', { timeZone: TZ })), hm = l.getHours() * 60 + l.getMinutes();
  return [...new Set(prioridadesDoDia(quando).filter(x => hm >= x.ini && hm < x.fim).map(x => x.nome))];
}
function foraNoDia(nome, quando, indisp) { const d = diaSP(quando), n = normNome(nome); return indisp.some(x => x.nome === n && d >= x.de && d <= x.ate); }
// ocupado: tem reunião a menos de bloqueioMin do horário (com 20, a das 10h00 bloqueia 9h41 a 10h19 e libera 9h40 e 10h20) ou está indisponível no dia
function ocupado(nome, quando, oc, { bloqueioMin, indisp = [] }) { const t = +new Date(quando); return (oc[nome] || []).some(x => Math.abs(x - t) < bloqueioMin * 60_000) || foraNoDia(nome, t, indisp); }
// compromisso do Google Agenda [ini, fim) → pontos na agenda: com a regra do ocupado(), bloqueiam exatamente os inícios em (ini − bloqueio, fim)
function pontosDeBloqueio(ini, fim, bloqueioMin) { const B = Math.max(1, bloqueioMin) * 60_000; if (!(fim > ini)) return [ini]; const pts = []; for (let p = ini; p < fim - B; p += B) pts.push(p); pts.push(Math.max(ini, fim - B)); return pts; }
function semReuniao(oc, nome, quando) { // cópia da agenda sem UMA reunião (a que está sendo remarcada)
  const t = +new Date(quando), l = [...(oc[nome] || [])], i = l.indexOf(t); if (i > -1) l.splice(i, 1); return { ...oc, [nome]: l };
}
// quem recebe: o primeiro nível que tiver alguém livre. Dentro do nível: menos reuniões no dia, depois em ±3 dias, depois no total; no empate, quem recebeu reunião há mais tempo. Vazio = ninguém livre
function escolherVendedores(quando, oc, niveis, { bloqueioMin, indisp = [], excluir = [], ultima = {}, pesos = {} }) {
  const t = +new Date(quando), dia = diaSP(t), l = n => oc[n] || [];
  const noDia = n => l(n).filter(x => diaSP(x) === dia).length, naSemana = n => l(n).filter(x => Math.abs(x - t) <= 3 * 864e5).length;
  for (const nivel of niveis) {
    const livres = nivel.filter(n => !excluir.includes(n) && !ocupado(n, t, oc, { bloqueioMin, indisp }));
    const pz = n => pesos[n] || 1; // peso proporcional (conversão e meta): quem fecha mais e está mais longe da meta recebe proporcionalmente mais
    if (livres.length) return livres.sort((a, b) => (noDia(a) / pz(a) - noDia(b) / pz(b)) || (naSemana(a) / pz(a) - naSemana(b) / pz(b)) || (l(a).length / pz(a) - l(b).length / pz(b)) || ((ultima[a] || 0) - (ultima[b] || 0)));
  }
  return [];
}
// plano de redistribuição: em ordem de horário, cada reunião de quem saiu vai para quem está livre; cada escolha já ocupa a agenda de quem recebeu (duas vizinhas nunca caem na mesma pessoa). Sem vaga = precisa remarcar
function planoRedistribuicao(acts, fora, oc, niveisDe, regra) {
  const o = Object.fromEntries(Object.entries(oc).map(([n, l]) => [n, [...l]])), ultima = { ...regra.ultima }, plano = [], remarcar = [];
  [...acts].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time)).forEach((a, i) => {
    const t = Date.parse(a.date_time), [para] = escolherVendedores(t, o, niveisDe(t), { ...regra, ultima, excluir: [fora] });
    if (!para) { remarcar.push(a); return; }
    plano.push({ a, para }); (o[para] ||= []).push(t); ultima[para] = Date.now() + i;
  });
  return { plano, remarcar };
}
const chaveAviso = (atividade, tipo, nome, quando) => `${atividade}|${tipo}|${normNome(nome)}|${new Date(quando).toISOString()}`; // um aviso por reunião, tipo, vendedor e horário
const marcarAviso = (livro, chave) => { if (livro[chave]) return false; livro[chave] = Date.now(); return true; }; // falso = já avisado

// ---------- agenda: leitura do CRM ----------
// ---------- Agenda do sistema de consultoria (Place Prime, consultoria.playtodigital.com.br) — pedido do David, 10/12 ----------
// Um timer do root (agenda-salas.timer) exporta a cada minuto: agenda-salas.json (código da sala de cada reunião, casado pelo id do Google)
// e agenda-ocupados.json (reuniões marcadas + agendas externas por especialista). O Oráculo não agenda em cima desses bloqueios e manda o link da sala.
const PRIME_URL = (env.PLACE_PRIME_URL || 'https://consultoria.playtodigital.com.br').replace(/\/$/, '');
function lerJsonLocal(arq, padrao) { try { return JSON.parse(fs.readFileSync(path.join(HERE, arq), 'utf8')); } catch { return padrao; } }
function linkSalaPrime(googleEventId) { if (!googleEventId) return null; const e = lerJsonLocal('agenda-salas.json', []).find(x => x.gid === googleEventId && x.sala && x.status !== 'cancelado'); return e ? `${PRIME_URL}/sala/${e.sala}` : null; }
const tokensNome = n => normNome(n).split(/\s+/).filter(w => w.length > 2 && !['dos', 'das', 'de', 'do', 'da'].includes(w));
function mesmaPessoa(a, b) { const x = tokensNome(a), y = tokensNome(b); if (!x.length || !y.length || x[0] !== y[0]) return false; const [menor, maior] = x.length <= y.length ? [x, y] : [y, x]; return menor.every(w => maior.includes(w)); }
let agendaCache = { t: 0, ocupados: {}, ultima: {} }; // ocupados: vendedor -> [horário real em ms de cada reunião pendente]; ultima: vendedor -> quando recebeu a mais recente
async function agendaOcupada(force) {
  if (!force && Date.now() - agendaCache.t < 60_000) return agendaCache.ocupados;
  const acts = await GET(`activities?select=responsible,date_time,created_at&type=eq.meeting&status=eq.pending&date_time=gte.${new Date(Date.now() - 3600_000).toISOString()}&date_time=lte.${new Date(Date.now() + 21 * 864e5).toISOString()}&limit=2000`);
  const oc = {}, ultima = {}; const cl = await carregarClosers().catch(() => null);
  const canon = n => cl?.todos?.find(x => normNome(x.name) === normNome(n))?.name || n;
  for (const a of acts) { if (!a.responsible) continue; const n = canon(a.responsible); (oc[n] ||= []).push(Date.parse(a.date_time)); ultima[n] = Math.max(ultima[n] || 0, Date.parse(a.created_at) || 0); }
  if (CFG.agendaGoogle && !AUTOTESTE && cl?.todos) { const g = await agendaGoogle(cl); for (const [n, evs] of Object.entries(g)) { const doCrm = [...(oc[n] || [])]; for (const e of evs) { if (doCrm.some(x => Math.abs(x - e.ini) <= 5 * 60_000)) continue; (oc[n] ||= []).push(...pontosDeBloqueio(e.ini, e.fim, CFG.bloqueioMin)); } } } // o evento que o próprio CRM criou para a reunião não conta duas vezes
  if (env.AGENDA_PRIME !== 'nao' && cl?.todos) { const pr = lerJsonLocal('agenda-ocupados.json', {}); for (const [pessoa, blocos] of Object.entries(pr)) { const c = cl.todos.find(x => mesmaPessoa(x.name, pessoa)); if (!c) continue; const doCrm = [...(oc[c.name] || [])]; for (const bl of blocos) { const ini = Date.parse(bl.ini), fim = Date.parse(bl.fim); if (!(fim > Date.now()) || doCrm.some(x => Math.abs(x - ini) <= 5 * 60_000)) continue; (oc[c.name] ||= []).push(...pontosDeBloqueio(ini, fim, CFG.bloqueioMin)); } } } // bloqueios da agenda do sistema de consultoria
  agendaCache = { t: Date.now(), ocupados: oc, ultima }; return oc;
}
// Google Agenda de cada closer (função google-calendar-events do CRM, só leitura): compromissos pessoais também ocupam o horário.
// Cache de 5 min; falha de um closer não derruba nada (fica só com as reuniões do CRM). Dia inteiro não bloqueia (folga é CLOSERS_INDISPONIVEIS).
// Grava agenda-google.json só com início/fim (sem título) para o painel desenhar os bloqueios.
let googleCache = { t: 0, porCloser: {}, status: {} };
async function agendaGoogle(cl) {
  if (Date.now() - googleCache.t < 300_000) return googleCache.porCloser;
  const alvo = cl.todos.filter(x => x.active && x.email && (CFG.ordem.flat().includes(normNome(x.name)) || CFG.closersFora.includes(normNome(x.name)) || CFG.agendaGoogleExtra.includes(normNome(x.name))));
  const porCloser = {}, status = {}, tMin = new Date(Date.now() - 3600_000).toISOString(), tMax = new Date(Date.now() + 21 * 864e5).toISOString();
  for (const u of alvo) {
    try { const r = await FN('google-calendar-events', { responsibleEmail: u.email, timeMin: tMin, timeMax: tMax });
      if (r?.notConnected) { status[u.name] = 'nao_conectado'; continue; }
      porCloser[u.name] = (r?.events || []).filter(e => !e.allDay && e.start && e.end).map(e => ({ ini: Date.parse(e.start.dateTime || e.start), fim: Date.parse(e.end.dateTime || e.end) })).filter(e => e.fim > e.ini);
      status[u.name] = 'ok';
    } catch (e) { status[u.name] = 'erro: ' + String(e).slice(0, 80); if (googleCache.porCloser[u.name]) porCloser[u.name] = googleCache.porCloser[u.name]; }
  }
  googleCache = { t: Date.now(), porCloser, status };
  if (!MODO_MANUAL) try { fs.writeFileSync(path.join(HERE, 'agenda-google.json'), JSON.stringify({ t: new Date().toISOString(), status, ocupado: Object.fromEntries(Object.entries(porCloser).map(([n, l]) => [n, l.map(e => [new Date(e.ini).toISOString(), new Date(e.fim).toISOString()])])) })); } catch {}
  if (Object.values(status).some(s => s !== 'ok')) log({ ev: 'agenda_google', status });
  return porCloser;
}
let indispCache = { t: 0, lista: [] };
function indisponiveis() { // CLOSERS_INDISPONIVEIS é relida do .env no máximo a cada 30 s: marcar folga não exige reiniciar o serviço
  if (!AUTOTESTE && Date.now() - indispCache.t > 30_000) { try { indispCache = { t: Date.now(), lista: lerIndisponiveis(lerEnv().CLOSERS_INDISPONIVEIS) }; } catch { indispCache.t = Date.now(); } }
  return indispCache.lista;
}
const pesosManuais = () => { try { return Object.fromEntries(String(lerEnv().CLOSERS_PESOS || '').split(',').map(x => x.split(':')).filter(p => p.length === 2 && +p[1] > 0).map(([n, v]) => [normNome(n), +v])); } catch { return {}; } };
const regraAgenda = () => { const auto = (typeof estado !== 'undefined' && estado.pesos_closers?.p) || {}, man = pesosManuais(), pesos = {}; // CLOSERS_PESOS (David) vale por cima do peso automático; a chave é o nome como está no CRM
  for (const u of (nomesClosers.todos || [])) { const k = normNome(u.name); if (man[k]) pesos[u.name] = man[k]; else if (auto[k] || auto[u.name]) pesos[u.name] = auto[k] || auto[u.name]; }
  return { bloqueioMin: CFG.bloqueioMin, indisp: indisponiveis(), ultima: agendaCache.ultima, pesos }; };
const poolDoHorario = quando => { const l = new Date(quando.toLocaleString('en-US', { timeZone: TZ })); const dow = l.getDay(), hm = l.getHours() * 60 + l.getMinutes(); return { comercial: dow >= 1 && dow <= 5 && hm >= GRADE_INI && hm < COMERCIAL_FIM }; };
function livresNoSlot(quando, oc, nomes) { const r = regraAgenda(); return nomes.filter(n => !ocupado(n, quando, oc, r)); }
let nomesClosers = { t: 0, comercial: [], fora: [], todos: [] }; // nomes como estão no CRM (list-users)
async function carregarClosers() {
  if (Date.now() - nomesClosers.t < 600_000) return nomesClosers; // ponytail: cache de 10 min; vendedor ativado ou desativado no CRM entra sem reiniciar
  const u = await FN('list-users', {}); const arr = Array.isArray(u) ? u : (u.users || u.data || []);
  const ativos = arr.filter(x => x.active), daOrdem = CFG.ordem.flat();
  nomesClosers = { t: Date.now(), comercial: ativos.filter(x => daOrdem.includes(normNome(x.name))).map(x => x.name), fora: ativos.filter(x => CFG.closersFora.includes(normNome(x.name))).map(x => x.name), todos: arr };
  return nomesClosers;
}
function niveisDoHorario(quando, cl) { // níveis com os nomes do CRM, só ativos; fora do horário comercial só entra quem está em CLOSERS_FORA
  const { comercial } = poolDoHorario(new Date(quando));
  const pri = prioridadeEm(quando), topo = cl.todos.filter(x => x.active && pri.includes(normNome(x.name))).map(x => x.name); // CLOSERS_PRIORIDADE: recebe antes de todos, inclusive fim de semana
  const ativos = cl.todos.filter(x => x.active && (comercial || CFG.closersFora.includes(normNome(x.name))) && !topo.includes(x.name));
  return [topo, ...CFG.ordem.map(nivel => ativos.filter(x => nivel.includes(normNome(x.name))).map(x => x.name))].filter(n => n.length);
}
async function proximosSlotsLivres(n = 2, aPartirDe = new Date(), espalhar = true) { // slots da grade com pelo menos um closer comercial livre
  const oc = await agendaOcupada(); const cl = await carregarClosers(); const out = []; const nomes = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  let t = new Date(Math.max(aPartirDe.getTime(), Date.now() + 90 * 60_000)); t = ajustarGrade(t); if (t < aPartirDe) t = new Date(t.getTime() + SLOT_MIN * 60_000);
  let ultimoDia = '';
  for (let i = 0; i < 400 && out.length < n; i++, t = new Date(t.getTime() + SLOT_MIN * 60_000)) {
    const l = new Date(t.toLocaleString('en-US', { timeZone: TZ })); const hm = l.getHours() * 60 + l.getMinutes();
    const pri = cl.todos.filter(x => x.active && prioridadeEm(t).includes(normNome(x.name))).map(x => x.name);
    if (l.getHours() === 12) continue;
    if (pri.length) { if (!livresNoSlot(t, oc, pri).length) continue; } // janela de prioridade (CLOSERS_PRIORIDADE): vale também no fim de semana e antes das 09h
    else {
      if (l.getDay() === 0 || l.getDay() === 6 || hm < GRADE_INI || hm >= COMERCIAL_FIM) continue; // só horário comercial é oferecido; 19h em diante e fim de semana dependem do OK do closer
      if (!livresNoSlot(t, oc, cl.comercial).length && !livresNoSlot(t, oc, cl.fora).length) continue;
    }
    const dia = chaveSlot(t).slice(0, 10); if (espalhar && dia === ultimoDia) continue; // um horário por dia, dias diferentes
    const hoje = chaveSlot(new Date()).slice(0, 10), amanha = chaveSlot(new Date(Date.now() + 864e5)).slice(0, 10);
    out.push({ quando: t, texto: `${dia === hoje ? 'hoje' : dia === amanha ? 'amanhã' : nomes[l.getDay()]} (${l.getDate()}/${l.getMonth() + 1}) às ${String(l.getHours()).padStart(2, '0')}:${String(l.getMinutes()).padStart(2, '0')}` });
    ultimoDia = dia;
    if (espalhar && out.length === 1) t = new Date(t.getTime() + 5 * 3600_000); // segundo horário em outro turno/dia
  }
  return out;
}
let horariosCache = { t: 0, lista: [] };
function horariosSugeridos() { return horariosCache.lista.length ? horariosCache.lista.map(h => h.texto) : ['próximo dia útil às 09:00 ou às 14:00']; }
function horariosParaPrompt() { const l = (horariosCache.amplo && horariosCache.amplo.length) ? horariosCache.amplo : horariosCache.lista; return l.length ? l.map(h => h.texto).join(' | ') : 'próximo dia útil às 09:00 ou às 14:00'; } // ele pediu dia/turno? escolha 2 que batam; se já escolheu um, use agendamento
async function atualizarHorarios() { try { horariosCache = { t: Date.now(), lista: await proximosSlotsLivres(2), amplo: await proximosSlotsLivres(14, new Date(), false) }; } catch (e) { log({ ev: 'erro_horarios', erro: String(e).slice(0, 120) }); } }

// ---------- transcrição ----------
const PY = env.ORACULO_PY || env.RADAR_PY || process.env.ORACULO_PY || path.join(HERE, '..', 'inbox', 'venv', 'bin', 'python'); // ORACULO_PY no .env para outro interpretador (VPS/Docker)
const MIDIAS = path.join(HERE, 'midias'); fs.mkdirSync(MIDIAS, { recursive: true });
async function transcrever(msgs) {
  const falhou = t => typeof t === 'string' && t.startsWith('[áudio não transcrito') && !(estado.transc_retry ||= {})[t.length + '|' + t.slice(0, 40)];
  const pend = msgs.filter(m => (m.tipo === 'audio' || m.tipo === 'video') && (!estado.transcricoes[m.id] || (falhou(estado.transcricoes[m.id]) && !(estado.transc_refeita ||= {})[m.id]))); // áudio e vídeo bolinha (lead e time); o que falhou pelo bug do PyAV é refeito uma vez
  for (const m of pend) if (estado.transcricoes[m.id]) estado.transc_refeita[m.id] = Date.now();
  if (!pend.length) return;
  const arquivos = [];
  for (const m of pend) {
    try {
      const { url } = await FN('whatsapp-midia', { mensagem_id: m.id });
      if (!url) continue;
      const f = path.join(MIDIAS, m.id + (m.tipo === 'video' ? '.mp4' : '.ogg'));
      fs.writeFileSync(f, Buffer.from(await (await fetch(url)).arrayBuffer()));
      arquivos.push([m.id, f]);
    } catch (e) { log({ ev: 'erro_midia', id: m.id, erro: String(e) }); }
  }
  if (!arquivos.length) return;
  const r = spawnSync(PY, ['-I', path.join(HERE, 'transcrever.py'), ...arquivos.map(a => a[1])], { encoding: 'utf8', timeout: 300_000 });
  try {
    const j = JSON.parse(r.stdout.trim().split('\n').pop());
    for (const [id, f] of arquivos) { estado.transcricoes[id] = j[f] || ''; fs.rmSync(f, { force: true }); }
    salvar();
  } catch (e) { log({ ev: 'erro_transcricao', erro: String(e), stderr: (r.stderr || '').slice(-300) }); }
}

const contaErro = (e, numero) => { if (e?.adiado || e?.ritmo) return; if (!/→ 4\d\d/.test(String(e))) { estado.erros_envio.push({ t: Date.now(), numero: numero || null }); salvar(); } }; // só 5xx/rede contam como risco; erro do número frio nunca pausa as respostas do número ativo
const ehMinha = m => m.direcao === 'saida' && (!!estado.meus_wa[m.wa_id] || (CFG.loginExclusivo && m.enviado_por === sessao?.user_id));
// ---------- planilha BF (REGISTRO DE AÇÕES + datas dos toques) ----------
const PEND_PLANILHA = path.join(HERE, 'planilha-pendente.jsonl'); // fila local enquanto o webhook não existe
async function planilha(ev) {
  const linha = JSON.stringify({ t: new Date().toISOString(), ...ev });
  if (!CFG.webhookBF || SIMULAR) { fs.appendFileSync(PEND_PLANILHA, linha + '\n'); return; }
  try {
    const r = await fetch(CFG.webhookBF, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: linha, redirect: 'follow' });
    if (!r.ok) throw new Error('webhook ' + r.status);
  } catch (e) { log({ ev: 'erro_planilha', erro: String(e).slice(0, 150) }); fs.appendFileSync(PEND_PLANILHA, linha + '\n'); }
}
async function reenviarPendentes() { // chamado a cada rodada quando o webhook existe
  if (!CFG.webhookBF || !fs.existsSync(PEND_PLANILHA)) return;
  const linhas = fs.readFileSync(PEND_PLANILHA, 'utf8').split('\n').filter(Boolean); if (!linhas.length) return;
  fs.writeFileSync(PEND_PLANILHA, '');
  for (const l of linhas) { try { await planilha(JSON.parse(l)); } catch {} }
}

const variantesTel = t => { const v = new Set([t]); const m = t.match(/^55(\d\d)9(\d{8})$/); if (m) v.add(`55${m[1]}${m[2]}`); const n = t.match(/^55(\d\d)(\d{8})$/); if (n) v.add(`55${n[1]}9${n[2]}`); return [...v]; };
// ---------- contexto do lead ----------
async function contextoLead(conv) {
  const ctx = { nome: conv.nome_contato, telefone: conv.telefone };
  if (!conv.contact_id) return ctx;
  try {
    const [c] = await GET(`contacts?select=name,email,organization_id,notes&id=eq.${conv.contact_id}`);
    if (c) { ctx.nome = c.name || ctx.nome; ctx.email = c.email; ctx.notas_contato = c.notes; ctx.organization_id = c.organization_id; }
    const deals = await GET(`deals?select=id,title,value,status,responsible,stage_id,notes,created_at&contact_id=eq.${conv.contact_id}&order=updated_at.desc&limit=20`);
    if (c?.organization_id) { const [o] = await GET(`organizations?select=name,segment,website,instagram,estimated_revenue,employee_count&id=eq.${c.organization_id}`); if (o) ctx.empresa = o; }
    if (deals.length) { // aberto primeiro; sem aberto, o mais recente (como antes): nunca move um negócio ganho só porque é mais antigo que um perdido
      const d = deals.find(x => x.status === 'open') || deals[0]; ctx.negocio_id = d.id; ctx.negocio = { titulo: d.title, status: d.status, closer: d.responsible, criado: d.created_at?.slice(0, 10), notas: d.notes, stage_id: d.stage_id };
      ctx.outros_negocios = deals.filter(x => x.id !== d.id && (x.status === 'won' || x.status === 'open')).length; ctx.ja_cliente = deals.some(x => x.status === 'won');
      const [st] = await GET(`funnel_stages?select=name,funnels(name)&id=eq.${d.stage_id}`); if (st) { ctx.negocio.etapa = st.name; ctx.negocio.funil = st.funnels?.name || ''; }
      try { const [a] = await GET(`activities?select=id,date_time,responsible&contact_id=eq.${conv.contact_id}&type=eq.meeting&status=eq.pending&date_time=gte.${new Date().toISOString()}&order=date_time.asc&limit=1`); if (a) ctx.reuniao_ja_marcada = { quando: quandoTxt(a.date_time), quando_iso: a.date_time, com: a.responsible, atividade_id: a.id }; } catch {} // o modelo sabe que ele já tem reunião (marcada por qualquer SDR)
      const cfv = await GET(`custom_field_values?select=field_id,value,custom_fields(name)&entity_id=eq.${d.id}`).catch(() => []);
      ctx.campos_raw = cfv; ctx.campos = {};
      for (const v of cfv) if (v.value && v.custom_fields?.name) ctx.campos[v.custom_fields.name] = v.value;
      if (!Object.keys(ctx.campos).length) delete ctx.campos;
    }
  } catch (e) { log({ ev: 'erro_contexto', conversa: conv.id, erro: String(e) }); }
  return ctx;
}

// ---------- geração ----------
const SCHEMA = JSON.stringify({
  type: 'object', additionalProperties: false,
  properties: {
    acao: { type: 'string', enum: ['responder', 'aguardar', 'humano'] },
    mensagens: { type: 'array', items: { type: 'string' }, maxItems: 1, description: CFG.modoCuidado ? `UMA mensagem curta e direta, até ${CFG.msgMax || 300} caracteres, focada na dor dele e no próximo passo, terminando em pergunta` : 'UMA mensagem com a ideia inteira; nunca duas. Até ~500 caracteres, ou até ~1.000 quando ensina o framework da vez (parágrafos curtos)' },
    classificacao: { type: 'string', enum: ['quente', 'morno', 'frio', 'desqualificado', 'indefinido'] },
    motivo: { type: 'string' },
    qualificacao: { type: ['object', 'null'], additionalProperties: false, description: 'o que você JÁ sabe para o especialista entrar preparado (preencha sempre que houver agendamento; senão null)', properties: { dor: { type: 'string', description: 'a dor dele com as palavras dele' }, decisor: { type: 'string', description: 'quem decide e se vai estar na reunião (ex.: ele e o sócio vão estar)' }, momento: { type: 'string', description: 'quando ele quer começar se fizer sentido (ex.: ainda este mês)' }, compromisso: { type: 'string', description: 'o compromisso que ele assumiu (ex.: se o plano fizer sentido, começa em dezembro)' }, temperatura: { type: 'string', enum: ['alta', 'media', 'baixa'] } }, required: ['dor', 'decisor', 'momento', 'compromisso', 'temperatura'] },
    agendamento: { type: ['object', 'null'], additionalProperties: false, properties: { data: { type: 'string', description: 'YYYY-MM-DD' }, hora: { type: 'string', description: 'HH:MM (24h, horário de Brasília)' }, texto: { type: 'string', description: 'como ficou combinado, ex. terça 17/11 às 15h' }, motivo_remarcacao: { type: ['string', 'null'], description: 'SÓ quando o lead já tinha reunião marcada e está MUDANDO o horário: o motivo em poucas palavras (ex.: compromisso de trabalho, imprevisto, ajuste de agenda da Place2u, não conseguiu no horário). Primeira marcação: null' } }, required: ['data', 'hora', 'texto', 'motivo_remarcacao'], description: 'preencher SOMENTE quando o lead confirmou dia e hora' },
    crm: { type: 'object', additionalProperties: false, description: 'campos do negócio no CRM, preenchidos com o que a conversa já revelou (SPIN). null no que ainda não se sabe', properties: {
      dor: { type: ['string', 'null'], description: 'a dor principal nas palavras do lead, 1-2 frases' },
      objetivos: { type: ['string', 'null'], description: 'o que ele quer alcançar, 1-2 frases' },
      produto_ideal: { type: ['string', 'null'], enum: ['Assessoria', 'Consultoria', 'Place Prime', 'Place Performance', null] },
      justificativa_produto: { type: ['string', 'null'], description: 'por que esse produto encaixa no cenário dele' },
      nicho: { type: ['string', 'null'] },
      faturamento: { type: ['string', 'null'], enum: ['Até R$ 7.000', 'R$ 7 Mil a R$40 Mil', 'R$ 40 Mil a R$ 100 Mil', 'R$100 Mil a R$300 Mil', 'R$300 Mil a R$1 Milhão', 'Acima de R$ 1 Milhão', null] },
      marketplace_escolhido: { type: ['string', 'null'], description: 'canal(is) onde ele quer crescer/entrar' },
      ja_vende: { type: ['array', 'null'], items: { type: 'string' }, description: 'marketplaces onde já vende (Mercado Livre, Shopee, Amazon, TikTok Shop, Magazine Luiza, Outros)' },
      link_loja: { type: ['string', 'null'] },
      funcionarios: { type: ['string', 'null'], enum: ['1 à 5', '6 à 10', 'mais de 10', null] },
      objecao: { type: ['string', 'null'], enum: ['Preço', 'Dinheiro/caixa', 'Timing/prioridade', 'Necessidade/faço sozinho', 'Concorrência', 'Decisão/pensar', 'Experiência ruim anterior', 'Garantia em contrato', null] },
      proximos_passos: { type: ['string', 'null'], description: '1 frase: o que falta para agendar/qualificar' },
    }, required: ['dor', 'objetivos', 'produto_ideal', 'justificativa_produto', 'nicho', 'faturamento', 'marketplace_escolhido', 'ja_vende', 'link_loja', 'funcionarios', 'objecao', 'proximos_passos'] },
    resumo: { type: 'string', description: 'briefing para o closer, 4-6 frases em prosa corrida na voz do David (sem rótulos como SITUAÇÃO:/PROBLEMA:): quem é, o que vende e onde, números que deu, o que trava, o que ele quer, objeções ou alertas de escopo, e o que o closer deve levar pra reunião' },
    objecao: { type: ['string', 'null'], description: 'tag obj-* se houve objeção' },
    case_usado: { type: ['string', 'null'], description: 'nome do cliente do case citado, exatamente como na lista' },
    audio_texto: { type: ['string', 'null'], description: 'o MESMO conteúdo da resposta dito como o David FALA no WhatsApp, 12 a 40 segundos (35 a 100 palavras): informal e corrido, com "tu" (não "você"), "pra" (não "para"), "tá", "tô", "aí", "né", "beleza?", "tá bom?", "estamos juntos", frases curtas e soltas, sem português de redação, sem link, sem emoji, sem sigla solta. Pode abrir com "Oi, tudo bem? David do Valle aqui, da Place2u." no primeiro contato. USE na maioria das respostas em que a conversa já engrenou; só texto fica chato. Deixe null só em respostas de uma linha ou quando houver link/número para copiar' },
    venda: { type: ['object', 'null'], additionalProperties: false, description: 'SÓ quando o lead é QUENTE e disse claramente qual oferta quer fechar. Direta (até 7 mil): teste_1_mes ou pacote_4_meses. Assessoria (7 a 40 mil) e consultoria acima de 40 mil: assessoria_pacote ou consultoria_40k_pacote, com meses de 6 a 12 e contas 1 ou 2. null em qualquer outro caso', properties: { oferta: { type: 'string', enum: ['teste_1_mes', 'pacote_4_meses', 'assessoria_pacote', 'consultoria_40k_pacote'] }, meses: { type: ['integer', 'null'], description: 'so para pacote: 6 a 12' }, contas: { type: ['integer', 'null'], enum: [1, 2, null], description: 'quantas contas ou marketplaces: 1 ou 2' } }, required: ['oferta', 'meses', 'contas'] },
    nivel_posreuniao: { type: ['string', 'null'], enum: ['N0', 'N1', 'N2', 'N3', 'desconhecido', null], description: 'SÓ no modo pós-reunião: nível de conhecimento do lead (N0 sem noção, N1 vende mas não sabe precificar, N2 operador com dúvida pontual, N3 técnico) ou desconhecido; senão null' },
    reuniao_confirmada: { type: ['boolean', 'null'], description: 'true SÓ quando o lead JÁ tem reunião marcada (reuniao_ja_marcada nos dados) e acabou de confirmar que vai (👍, confirmado, sim, combinado, estarei lá). Nesse caso a resposta é UMA linha curta, sem pergunta; senão null' },
    mentoria_grupo: { type: ['string', 'null'], enum: ['ofertada', 'quer', null], description: 'SÓ no fluxo da Mentoria em Grupo (R$ 997, lead de baixa consciência e dinheiro muito curto): ofertada = você apresentou a mentoria nesta resposta; quer = o lead disse que quer entrar. Senão null' },
    tipo_toque: { type: ['string', 'null'], description: 'SÓ no modo ACOMPANHAMENTO EM ÁUDIO: o id do tipo de toque que você usou (da lista oferecida); senão null' },
    fonte_noticia: { type: ['string', 'null'], description: 'URL da fonte, SÓ quando a mensagem cita notícia ou dado de mercado; senão null' },
    pausa: { type: ['object', 'null'], additionalProperties: false, description: 'SÓ quando o lead der a entender que está ocupado, sem tempo, dirigindo, em reunião ou pediu para falar depois: horas de espera até você voltar a chamar (2 a 72) e o motivo. A mensagem é UMA frase curta e gentil dizendo quando você volta. Senão null', properties: { horas: { type: 'number' }, motivo: { type: 'string' } }, required: ['horas', 'motivo'] },
    imagem_ia: { type: ['object', 'null'], additionalProperties: false, description: 'SÓ em momento de alto impacto: pede uma imagem gerada pela IA. anuncio = exemplo de imagem de anúncio de alta conversão do produto/nicho dele (quando duvida da qualidade das imagens); fluxo = fluxo desenhado do processo (máx. 5 etapas); lembrete = card visual com a informação-chave que o lead precisa lembrar (dia e hora da reunião, o próximo passo combinado, os 3 pontos que ele disse que quer resolver), só com dados do CRM ou da conversa; framework = diagrama simples do framework da micro-aula que você acabou de explicar (funil de Ads impressão→clique→venda, formação de preço, matriz BCG ou Ansoff, ciclo financeiro, P.L.A.C.E., AIDA), com no máximo 5 rótulos curtos e a etapa dele destacada, sem números; atencao = imagem de impacto que ilustra uma ideia (o custo de esperar, a vitrine que não converte) para prender a atenção no fechamento. Senão null', properties: { tipo: { type: 'string', enum: ['anuncio', 'fluxo', 'lembrete', 'atencao', 'framework'] }, pedido: { type: 'string', description: 'descrição visual da imagem em português: produto/nicho do lead, cena, estilo; para fluxo, as etapas em ordem. Sem números inventados e sem prometer resultado' }, legenda: { type: 'string', description: 'uma frase curta que acompanha a imagem' } }, required: ['tipo', 'pedido', 'legenda'] },
    numeros: { type: ['object', 'null'], additionalProperties: false, description: 'SÓ números que o LEAD disse explicitamente na conversa sobre o produto principal dele (nunca estime, nunca preencha com o que você acha). Unidades em número; % como número (16 = 16%). null em tudo que ele não disse; o objeto inteiro null se ele não deu número nenhum', properties: {
      produto: { type: ['string', 'null'] }, vendas_dia: { type: ['number', 'null'], description: 'unidades por dia' }, vendas_mes: { type: ['number', 'null'], description: 'unidades por mês' }, estoque: { type: ['number', 'null'], description: 'unidades em estoque hoje' },
      prazo_fornecedor_dias: { type: ['number', 'null'] }, preco: { type: ['number', 'null'], description: 'preço de venda em R$' }, custo: { type: ['number', 'null'], description: 'custo do produto por unidade em R$' },
      comissao_pct: { type: ['number', 'null'], description: 'comissão do canal em %' }, taxa_fixa: { type: ['number', 'null'], description: 'taxa fixa por venda em R$' }, imposto_pct: { type: ['number', 'null'] }, frete: { type: ['number', 'null'], description: 'frete pago pelo vendedor por venda em R$' },
      roas_atual: { type: ['number', 'null'] }, lucro_desejado_pct: { type: ['number', 'null'] }, prazo_recebimento_dias: { type: ['number', 'null'] }, prazo_pagamento_dias: { type: ['number', 'null'] },
    }, required: ['produto', 'vendas_dia', 'vendas_mes', 'estoque', 'prazo_fornecedor_dias', 'preco', 'custo', 'comissao_pct', 'taxa_fixa', 'imposto_pct', 'frete', 'roas_atual', 'lucro_desejado_pct', 'prazo_recebimento_dias', 'prazo_pagamento_dias'] },
    ligacao: { type: ['object', 'null'], additionalProperties: false, description: 'SÓ quando a VOZ converte mais que o texto: lead quente travado na decisão, faturamento de 40 mil ou mais querendo entender melhor, pediu para falar com alguém ou por ligação, objeção que não se resolve por mensagem, sumiu depois de mostrar interesse. Uma SDR do time liga para ele. Na mensagem, diga que alguém do time vai ligar (sem prometer horário exato se ele não disse). null no resto', properties: {
      motivo: { type: 'string', description: 'por que ligar, 1 frase' }, melhor_horario: { type: ['string', 'null'], description: 'quando ele disse que pode falar, se disse' }, roteiro: { type: 'string', description: '3 a 5 tópicos curtos do que a SDR deve perguntar/mostrar na ligação, separados por " | "' },
    }, required: ['motivo', 'melhor_horario', 'roteiro'] },
    duvida_sem_base: { type: ['string', 'null'], description: 'a pergunta do lead, nas palavras dele, QUANDO a base de conhecimento não tinha a resposta e você respondeu de forma genérica ou desviou (ex.: prazo de algo específico, integração com sistema X, como funciona um detalhe do contrato). O time responde uma vez e vira base. null quando a base respondia' },
    card_numero: { type: ['string', 'null'], description: 'se citou um case com número forte, o número em até 22 caracteres para virar imagem (ex.: "R$ 2 mil → R$ 38 mil", "+322% em 1 mês"); senão null' },
  },
  required: ['acao', 'mensagens', 'classificacao', 'motivo', 'qualificacao', 'agendamento', 'objecao', 'case_usado', 'card_numero', 'numeros', 'ligacao', 'duvida_sem_base', 'imagem_ia', 'tipo_toque', 'fonte_noticia', 'pausa', 'mentoria_grupo', 'reuniao_confirmada', 'nivel_posreuniao', 'audio_texto', 'crm', 'resumo', 'venda'],
});
const ROTULOS = { dor: 'DOR (o que trava)', objetivos: 'Objetivos', produto_ideal: 'Produto ideal (Assessoria/Consultoria/Place Prime)', justificativa_produto: 'Justificativa do produto', nicho: 'Nicho em que atua', faturamento: 'Faturamento mensal (faixa)', marketplace_escolhido: 'Marketplace escolhido', ja_vende: 'Já vende em quais marketplaces', link_loja: 'Link da loja', funcionarios: 'Quantos funcionários', objecao: 'Objeção' };
function camposVazios(ctx) {
  const nomes = { dor: 'DOR', objetivos: 'Objetivos', produto_ideal: 'Produto Ideal', justificativa_produto: 'Justificativa do Produto', nicho: 'Nicho em que atua', faturamento: 'Faturamento mensal?', marketplace_escolhido: 'Marketplace escolhido', ja_vende: 'Já vende nos marketplaces? Se sim, quais?', link_loja: 'Link da loja', funcionarios: 'Quantos funcionários tem na empresa?', objecao: 'Objeção' };
  const c = ctx.campos || {}; return Object.entries(nomes).filter(([, n]) => !String(c[n] || '').trim()).map(([k]) => ROTULOS[k]);
}
function montarPrompt(conv, ctx, msgs, extra = '', enxuto = false) { // enxuto (retomada do funil): sem horários livres, Black Friday nem consultoria direta
  const transcript = msgs.map(m => {
    const quem = m.direcao === 'entrada' ? 'LEAD' : (ehMinha(m) ? 'VOCÊ' : 'PLACE2U (humano)');
    let txt = m.conteudo || '';
    if (m.tipo === 'audio') txt = `[áudio] ${estado.transcricoes[m.id] || '(sem transcrição)'}`; // inclusive o áudio que o David mandou: o Oráculo precisa saber o que foi combinado
    if (m.tipo === 'imagem') txt = '[imagem]' + (txt ? ' ' + txt : '');
    if (m.tipo === 'video') txt = '[vídeo]' + (estado.transcricoes[m.id] ? ' (fala) ' + estado.transcricoes[m.id] : '') + (txt ? ' ' + txt : '');
    const quando = new Date(m.enviada_em).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return `${quando} ${quem}: ${txt}`;
  }).join('\n');
  const textoLead = msgs.filter(m => m.direcao === 'entrada').map(m => m.conteudo || estado.transcricoes[m.id] || '').join(' ');
  const textoTodos = msgs.map(m => m.conteudo || estado.transcricoes[m.id] || '').join(' '); // o opener do SDR costuma nomear o nicho
  const dadosCRM = [ctx.empresa?.segment, ctx.campos?.['Nicho em que atua'], ctx.negocio?.titulo, ctx.empresa?.name].filter(Boolean).join(' ');
  const conta = re => (textoLead.match(re) || []).length;
  const canais = [['Shopee', conta(/shopee|shopi|chopi|chupita/gi)], ['Mercado Livre', conta(/mercado ?livre|mercado ?olivo|\bml\b/gi)], ['Amazon', conta(/amazon/gi)], ['TikTok', conta(/tiktok/gi)]].sort((a, b) => b[1] - a[1]);
  const canal = canais[0][1] > 0 ? canais[0][0] : (ctx.campos?.['Marketplace escolhido'] || '');
  const cs = escolherCases(textoTodos, dadosCRM, canal, 4, embTurno[conv.id] || null);
  const lbf = enxuto || estado.vendas?.[conv.id]?.status === 'paid' ? null : (leadDaFila(conv.telefone) || leadDoEmailBF(conv.telefone));
  const bf = enxuto ? '' : ofertaBF(lbf) + (lbf?.origem === 'email-bf' ? `\nEste lead recebeu o e-mail de Black Friday e foi ELE quem chamou no WhatsApp (negócio anterior perdido: ${lbf['Motivo da perda'] || 'sem motivo registrado'}). Reconheça a condição pelo nome, sem reexplicar tudo, faça 1 pergunta sobre como está a operação hoje e leve pra conversa de 15 min com o especialista.` : '');
  const ancoraUsada = !!estado.ancora[conv.id];
  const direta = enxuto ? null : blocoDireta(ctx, conv.id); const faixaTxt = enxuto ? null : blocoFaixa(ctx, conv.id);
  const conhTxt = blocoConhecimento(ctx, canal, msgs.filter(m => m.direcao === 'entrada').slice(-3).map(m => m.conteudo || estado.transcricoes[m.id] || '').join(' '), !!estado.agendados[conv.id], conv.id); // só as 3 últimas falas do lead: assunto antigo não fica preso no prompt
  const contasLead = CICLOS.calcular(estado.numeros?.[conv.id]), urg = CICLOS.urgencia(contasLead), contasTxt = CICLOS.texto(contasLead);
  const contasBloco = contasTxt ? `\n\n${contasTxt}${urg ? `\nPRIORIDADE: tem dinheiro na mesa (${urg.risco ? 'R$ ' + Math.round(urg.risco).toLocaleString('pt-BR') + ' de venda em risco' : urg.perdaAds ? 'anúncio dando prejuízo por venda' : 'produto sem margem'}). Se ele está aberto, ofereça o horário MAIS PRÓXIMO da lista: cada dia parado custa dinheiro pra ele.` : ''}\n` : '';
  return (CFG.modoCuidado ? `## MODO CUIDADO (prioridade sobre qualquer outra instrução de formato)\nMensagem CURTA e DIRETA (até ${CFG.msgMax || 300} caracteres), UMA ideia só, copy focada na DOR dele e em fazer a conversa AVANÇAR: reconheça o que ele disse, mostre o ganho para o caso dele em 1 frase e termine numa pergunta fácil de responder (ou em 2 horários, se ele já está pronto). Nada de aula, lista, passo a passo ou textão. Não peça imagem/carrossel; no máximo um case em meia frase.\nFORMATO QUE AGENDA EM POUCAS MENSAGENS: (a) ABSORVA a dor com as palavras dele; (b) ENSINE PARCIALMENTE: o primeiro passo prático do caso dele (o que fazer, não o como completo); (c) mostre o CAMINHO do sucesso em 1 frase (o que muda em 30 a 90 dias); (d) um CASE que conecta (mesmo nicho ou canal) com número GRANDE e concreto, desde que seja real (ex.: \"saiu de 30 mil para 180 mil por mês\"; dado de mercado só se estiver na base); (e) convite com ESCASSEZ REAL: 2 horários livres do especialista. Gatilhos permitidos e sempre verdadeiros: prova social, autoridade, reciprocidade, compromisso, escassez de agenda. Nunca invente número.\nROTEIRO (consultor, nunca desesperado; uma etapa por mensagem): 1) DIRECIONAR: entender o negócio (canal, o que vende, faturamento) com UMA pergunta por vez; 2) ALINHAR: a dor real nas palavras dele e o custo de não agir (use os números dele se tiver); 3) ESTRUTURAR: mostrar em 1 frase o caminho (o que muda e por onde começa) e, se couber, meia frase de case do mesmo nicho; 4) QUALIFICAR antes de agendar: quem decide (se houver sócio, ele vem junto) e o momento; 5) COMPROMISSO: antes de oferecer horário, pergunte algo como \"se o especialista te mostrar um caminho que faça sentido, tu tem condição de começar ainda este mês?\". Só agende quem disse sim ou quem tem dor clara e decide sozinho. Quem não tem momento agora: sem pressão, deixe a porta aberta.\nSEM PERFIL OU SEM SINAL: se ele não vende nem vai vender, procura emprego/parceria, é fornecedor ou concorrente, ou só responde monossílabo sem interesse depois de 2 trocas, responda UMA vez, cordial e curto, SEM pergunta, e não puxe mais assunto (classificacao desqualificado ou frio). Não faça interrogatório.\nPOSTURA: a agenda do especialista é concorrida e a gente escolhe com quem trabalha; não implore, não repita oferta, não mande duas mensagens seguidas sem resposta.\nHORÁRIO: só ofereça 2 horários quando ele mostrou interesse claro ou pediu para conversar. NÃO ofereça horário se ele está ocupado/dirigindo/pediu para falar depois (aí use acao = responder com UMA frase curta combinando quando volta, e preencha pausa), se perguntou quem está falando, se acabou de chegar sem dizer o que precisa (aí faça UMA pergunta sobre o negócio dele) ou se já recebeu horário na mensagem anterior sem responder.\nLIGAÇÃO: se ele pedir para falar por ligação ou disser que por mensagem não consegue explicar, preencha o campo ligacao (motivo, roteiro e melhor horário) e diga que alguém do time liga; não insista em reunião por mensagem.\n\n` : '') + contasBloco + blocoDoTime() + `## Dados do lead (CRM)\n${JSON.stringify(ctx, null, 1)}\n\n## Conversa (mais antiga → mais recente; horário de Brasília)\n${transcript}\n\n## Cases disponíveis para esta conversa (use no máximo 1, no formato situação → ação → número)\n${cs.map(linhaCase).join('\n')}\n(Case oficial: pode mandar o link do vídeo junto, como prova, e explicar o que a Place2u fez. Use só os números escritos.)\n\n${enxuto ? '' : `## Horários livres (use os que batem com o que ele pediu; dois no máximo por mensagem; se ele já escolheu um, preencha agendamento). Se os dados do lead trazem reuniao_ja_marcada e ele pede para mudar o horário, é uma REMARCAÇÃO: a lista abaixo já é a agenda livre real dos closers; ofereça até dois horários dela que respeitem o que ele pediu e, quando ele escolher, preencha agendamento (o horário antigo é liberado sozinho para outra pessoa). Nunca confirme horário que não esteja na lista\n${horariosParaPrompt()}\n\n`}## Campos do CRM ainda vazios (preencha pelo bloco crm quando souber; a próxima pergunta deve buscar um deles, em ordem de importância)\n${camposVazios(ctx).map(x => '- ' + x).join('\n') || '- nenhum'}\n\n${bf ? bf + '\n\n' : ''}${direta ? direta.trim() + '\n\n' : ''}${faixaTxt ? faixaTxt.trim() + '\n\n' : ''}${conhTxt}${aprendizadosTxt}\n## Situação\nAgora: ${agoraSP().toLocaleString('pt-BR')} (${['domingo','segunda','terça','quarta','quinta','sexta','sábado'][agoraSP().getDay()]}). Se o lead confirmou dia e hora — inclusive com um simples 'ok', 'pode ser', 'confirmado' ou 👍 a um horário que você ofereceu — preencha agendamento com a data em YYYY-MM-DD (calcule a partir de hoje) e hora HH:MM, e faça uma pergunta de preenchimento na mesma resposta. Preencha o bloco crm com tudo que a conversa já revelou; os campos que destravam o negócio no CRM são DOR, Objetivos e Produto Ideal (com justificativa) — se algum estiver vazio, a sua próxima pergunta deve buscá-lo de forma natural (SPIN), sem interrogatório. ${ancoraUsada ? 'A piada dos 50 mil JÁ foi usada nesta conversa — não repita.' : ''}\n${extra || 'A última mensagem é do LEAD e está sem resposta. Decida a ação e, se for responder, escreva de 1 a 3 mensagens curtas como ' + CFG.remetente + ', sem assinar.'}${conv.viaOutro ? ' AVISO: o número por onde você falava com ele caiu; esta resposta sai de outro número seu. Comece com uma frase curta avisando que está respondendo por este número pra ele não ficar sem retorno.' : ''}${estado.agendados[conv.id] ? ' Reunião JÁ marcada (' + estado.agendados[conv.id] + '): não reagende nem repita confirmação; responda ao que ele disse e, se houver campo vazio importante, faça UMA pergunta natural para preenchê-lo.' : ''} Responda só o JSON.`;
}
// custo de IA por dia (todas as chamadas: respostas, lembretes, ensino, e-mail…): estado.custos[AAAA-MM-DD] = { usd, chamadas }. O painel mostra custo por dia e por reunião
function contarCusto(out) { try { if (SIMULAR || TESTE) return; /* testes e simulações não entram no teto diário */ const usd = Number(out?.total_cost_usd); if (!Number.isFinite(usd)) return; const d = diaSP(Date.now()); estado.custos ||= {}; const c = (estado.custos[d] ||= { usd: 0, chamadas: 0 }); c.usd = Math.round((c.usd + usd) * 10000) / 10000; c.chamadas++; for (const k of Object.keys(estado.custos)) if (Date.now() - Date.parse(k + 'T12:00:00-03:00') > 90 * 864e5) delete estado.custos[k]; } catch {} }

// ---------- provedor de IA: OpenAI (ia-openai.mjs) com o mesmo formato de saída do claude -p ----------
const IA_OPENAI = path.join(HERE, 'ia-openai.mjs');
const PRECOS_OPENAI = { 'gpt-5-mini': [0.25, 2], 'gpt-5-nano': [0.05, 0.4], 'gpt-4.1-mini': [0.4, 1.6], 'gpt-4.1-nano': [0.1, 0.4] };
const modeloPara = schema => !schema || schema === SCHEMA || schema === SCHEMA_CLOSER || (typeof SCHEMA_AGENDA_DAVID !== 'undefined' && schema === SCHEMA_AGENDA_DAVID) || (typeof SCHEMA_AGENDA_HUMANO !== 'undefined' && schema === SCHEMA_AGENDA_HUMANO) ? CFG.openaiModelo : CFG.openaiModeloSimples; // conversa com lead: mini; resumo, jogadas, mentor, confirmação etc.: nano
const pedidoOpenAI = (prompt, schema, web) => JSON.stringify({ model: modeloPara(schema), system: fs.readFileSync(SYSTEM_FILE, 'utf8'), prompt, schema, web: !!web && env.IA_BUSCA_WEB === 'sim' }); // busca na web cobra à parte: só com IA_BUSCA_WEB=sim
const envOpenAI = (schema = null) => { const [pin, pout] = PRECOS_OPENAI[modeloPara(schema)] || [+(env.OPENAI_PRECO_IN || 0.25), +(env.OPENAI_PRECO_OUT || 2)]; return { ...process.env, OPENAI_API_KEY: CFG.openaiKey, OPENAI_PRECO_IN: String(pin), OPENAI_PRECO_OUT: String(pout), OPENAI_ESFORCO: env.OPENAI_ESFORCO || 'low' }; };
const usaOpenAI = () => CFG.provedorIA === 'openai';
const TETO_IA = () => +(env.IA_TETO_DIA || 1.5); // US$ por dia (estimado): passou, a IA para até amanhã
function noTetoIA(schema = null) {
  if (TESTE || SIMULAR) return false; // testes e simulações: fora do teto (e da conta)
  const c = estado?.custos?.[diaSP(Date.now())]?.usd || 0, teto = TETO_IA(); if (!teto) return false;
  if (schema && schema !== SCHEMA && c >= teto * 0.6) return true; // tarefas internas param em 60%: o resto do teto fica para responder lead
  if (c >= teto * 0.8 && estado.teto_ia_aviso !== diaSP(Date.now()) && !MODO_MANUAL) { estado.teto_ia_aviso = diaSP(Date.now()); salvar(); alertar(`💸 IA do Oráculo já gastou ~US$ ${c.toFixed(2)} hoje (teto US$ ${teto.toFixed(2)}). Se chegar no teto, ela para até amanhã. Para mudar: IA_TETO_DIA no .env.`).catch(() => {}); }
  if (c >= teto) { if (estado.teto_ia_parou !== diaSP(Date.now())) { estado.teto_ia_parou = diaSP(Date.now()); salvar(); log({ ev: 'teto_ia_atingido', usd: c, teto }); } return true; }
  return false;
}
const SAIDA_TETO = JSON.stringify({ is_error: true, result: 'teto diário de IA atingido (IA_TETO_DIA)' });
const argsIA = args => ({ prompt: args[args.length - 1], schema: args.includes('--json-schema') ? args[args.indexOf('--json-schema') + 1] : null, web: args.includes('WebSearch') || args.includes('WebFetch') });
function spawnIA(args, opts = {}) { if (!usaOpenAI()) return spawn('claude', args, opts); const a = argsIA(args); if (noTetoIA(a.schema)) return spawn(process.execPath, ['-e', `process.stdout.write(${JSON.stringify(SAIDA_TETO)})`]); const f = spawn(process.execPath, [IA_OPENAI], { env: envOpenAI(a.schema) }); f.stdin.end(pedidoOpenAI(a.prompt, a.schema, a.web)); return f; }
function spawnSyncIA(args, opts = {}) { if (!usaOpenAI()) return spawnSync('claude', args, opts); const a = argsIA(args); if (noTetoIA(a.schema)) return { stdout: SAIDA_TETO, stderr: '', status: 0 }; return spawnSync(process.execPath, [IA_OPENAI], { ...opts, input: pedidoOpenAI(a.prompt, a.schema, a.web), env: envOpenAI(a.schema) }); }
function gerarComBuscaA(prompt) { // igual a gerarComBusca, mas assíncrona: vários e-mails em paralelo sem travar o resto do Oráculo
  return new Promise((ok, falha) => {
    const f = spawnIA(['-p', '--model', CFG.modelo, '--output-format', 'json', '--no-session-persistence', '--tools', 'WebSearch', '--allowedTools', 'WebSearch', '--json-schema', SCHEMA_NUTRICAO, '--system-prompt-file', SYSTEM_FILE, prompt], { cwd: HERE }); let so = '', se = '';
    const t = setTimeout(() => { f.kill(); falha(new Error('claude -p (busca) timeout')); }, 300_000);
    f.stdout.on('data', d => { so += d; }); f.stderr.on('data', d => { se += d; }); f.on('error', e => { clearTimeout(t); falha(e); });
    f.on('close', () => { clearTimeout(t); try { const out = JSON.parse(so); contarCusto(out); if (out.is_error) throw new Error('claude -p: ' + out.result); const j = out.structured_output || (typeof out.result === 'string' ? JSON.parse(out.result.replace(/^```json|```$/g, '')) : out.result); if (j && Array.isArray(j.mensagens)) j.mensagens = j.mensagens.map(semTravessao); ok(j); } catch (e) { falha(new Error('claude -p (busca) sem JSON: ' + (se || so).slice(0, 200) + ' ' + e.message)); } });
  });
}
function gerarComBusca(prompt) { // mesma persona, com WebSearch liberado: só para a cadência de consciência (fatos com fonte)
  const r = spawnSyncIA(['-p', '--model', CFG.modelo, '--output-format', 'json', '--no-session-persistence', '--tools', 'WebSearch', '--allowedTools', 'WebSearch', '--json-schema', SCHEMA_NUTRICAO, '--system-prompt-file', SYSTEM_FILE, prompt], { encoding: 'utf8', timeout: 300_000, maxBuffer: 20e6, cwd: HERE });
  let out; try { out = JSON.parse(r.stdout); } catch { throw new Error('claude -p (busca) sem JSON: ' + (r.stderr || r.stdout).slice(0, 300)); } contarCusto(out);
  if (out.is_error) throw new Error('claude -p: ' + out.result);
  const j = out.structured_output || (typeof out.result === 'string' ? JSON.parse(out.result.replace(/^```json|```$/g, '')) : out.result);
  if (j && Array.isArray(j.mensagens)) j.mensagens = j.mensagens.map(semTravessao);
  return j;
}
const SCHEMA_NUTRICAO = JSON.stringify({ type: 'object', additionalProperties: false, properties: { mensagens: { type: 'array', items: { type: 'string' }, maxItems: 1 }, fonte: { type: ['string', 'null'], description: 'URL da fonte do fato citado, ou null se a mensagem não cita fato de mercado' }, fato: { type: ['string', 'null'] } }, required: ['mensagens', 'fonte', 'fato'] });
const semTravessao = t => String(t || '').replace(/\s*[—–]\s*/g, ', ').replace(/(\S)\s+-\s+(\S)/g, '$1, $2').replace(/^[-–—]\s+/gm, '').replace(/,\s*,/g, ',').replace(/\s{2,}/g, ' '); // ponytail: a casa não usa travessão/hífen separador
const polir = t => umEmoji(semTravessao(t)); // resposta do modelo para o lead (gerar e gerarA): sem travessão e no máximo 1 emoji por mensagem, como pede a persona
function gerarA(prompt, opts = {}) { // igual a gerar(), sem travar o processo: várias conversas pensam ao mesmo tempo
  if (process.env.MOSTRAR_PROMPT) return Promise.resolve(gerar(prompt, opts));
  const ferramentas = opts.web ? ['--tools', 'WebFetch', 'WebSearch', '--allowedTools', 'WebFetch', 'WebSearch'] : ['--tools', ''];
  return new Promise((ok, falha) => {
    const f = spawnIA(['-p', '--model', CFG.modelo, '--output-format', 'json', '--no-session-persistence', ...ferramentas, '--json-schema', opts.schema || SCHEMA, '--system-prompt-file', SYSTEM_FILE, prompt], { cwd: HERE }); let so = '', se = '';
    const t = setTimeout(() => { f.kill(); falha(new Error('claude -p timeout')); }, opts.web ? 360_000 : 240_000);
    f.stdout.on('data', d => { so += d; }); f.stderr.on('data', d => { se += d; }); f.on('error', e => { clearTimeout(t); falha(e); });
    f.on('close', () => { clearTimeout(t); try { const out = JSON.parse(so); contarCusto(out); if (out.is_error) throw new Error('claude -p: ' + out.result); const j = out.structured_output || (typeof out.result === 'string' ? JSON.parse(out.result.replace(/^```json|```$/g, '')) : out.result); if (j && typeof j.case_usado === 'string') j.case_usado = j.case_usado.split(' (')[0].trim() || null; if (j && Array.isArray(j.mensagens)) j.mensagens = j.mensagens.map(polir); ok({ ...j, custo: out.total_cost_usd, ms: out.duration_ms }); } catch (e) { falha(new Error('claude -p sem JSON: ' + (se || so).slice(0, 200) + ' ' + e.message)); } });
  });
}
function gerar(prompt, opts = {}) {
  if (process.env.MOSTRAR_PROMPT) { console.log(prompt); return { acao: 'aguardar', mensagens: [], classificacao: 'indefinido', motivo: 'MOSTRAR_PROMPT', agendamento: null, objecao: null, case_usado: null }; }
  const ferramentas = opts.web ? ['--tools', 'WebFetch', 'WebSearch', '--allowedTools', 'WebFetch', 'WebSearch'] : ['--tools', ''];
  const r = spawnSyncIA(['-p', '--model', CFG.modelo, '--output-format', 'json', '--no-session-persistence', ...ferramentas, '--json-schema', SCHEMA, '--system-prompt-file', SYSTEM_FILE, prompt], { encoding: 'utf8', timeout: opts.web ? 360_000 : 240_000, maxBuffer: 20e6, cwd: HERE });
  let out; try { out = JSON.parse(r.stdout); } catch { throw new Error('claude -p sem JSON: ' + (r.stderr || r.stdout).slice(0, 300)); } contarCusto(out);
  if (out.is_error) throw new Error('claude -p: ' + out.result);
  const j = out.structured_output || (typeof out.result === 'string' ? JSON.parse(out.result.replace(/^```json|```$/g, '')) : out.result);
  if (j && typeof j.case_usado === 'string') j.case_usado = j.case_usado.split(' (')[0].trim() || null;
  if (j && Array.isArray(j.mensagens)) j.mensagens = j.mensagens.map(polir);
  return { ...j, custo: out.total_cost_usd, ms: out.duration_ms };
}

// ---------- limites ----------
function podeEnviar(convId, tipo = 'proativo') { // resposta a lead não fica presa no teto proativo
  if (tipo !== 'resposta' && estado.arquivados?.[convId]) return 'arquivado'; // régua concluída: só volta se o lead escrever
  const h = Date.now() - 3600_000, d = Date.now() - 86400_000;
  estado.envios = estado.envios.filter(e => e.t > d);
  if (tipo !== 'resposta' && estado.envios.filter(e => e.t > h).length >= CFG.maxHora) return 'limite_hora'; // resposta a quem está conversando não disputa o teto geral (o ritmo de respostas cuida disso)
  if (estado.envios.filter(e => e.conversa_id === convId).length >= (tipo === 'resposta' ? CFG.maxRespostasConvDia : CFG.maxConvDia)) return 'limite_conversa'; // resposta: teto alto, só proteção contra robô respondendo robô
  return null;
}
const ROBO = /agradece seu contato|em que (lhe )?atendemos|como podemos ajudar\?|assim que poss[ií]vel estarei|mensagem autom[aá]tica|hor[aá]rio de atendimento/i;

// ---------- card de case (recorte estratégico em imagem) ----------
const RECORTES = path.join(HERE, 'recortes'); fs.mkdirSync(RECORTES, { recursive: true });
async function enviarCard(conv, r) {
  if (!r.case_usado || !r.card_numero || estado.cards[conv.id]) return;
  const c = cases.find(x => norm(x.cliente) === norm(r.case_usado)) || cases.find(x => norm(x.cliente).includes(norm(r.case_usado)));
  if (!c || c.anonimo) return; // case oficial sem nome: o vídeo é a prova (não monta card com rótulo interno)
  const arq = path.join(RECORTES, norm(c.cliente).replace(/[^a-z0-9]+/g, '-') + '-' + Date.now() + '.png');
  const sub = [c.categoria, c.canal, c.produto, c.tempo].map(x => (x || '').replace(/^'+/, '').trim()).filter(x => x && x !== "'").join(' · ');
  const texto = (c.conquista || '').replace(/\[link\].*$/, '').replace(/\(editado\).*$/, '').slice(0, 220).trim();
  const py = spawnSync(PY, ['-I', path.join(HERE, 'card.py'), arq, c.cliente, sub, r.card_numero, texto], { encoding: 'utf8', timeout: 60_000 });
  if (py.status !== 0) { log({ ev: 'erro_card', erro: (py.stderr || '').slice(-200) }); return; }
  await enviarMidia(conv.id, arq, 'Resultado real, com número: ' + c.cliente + ' (' + (c.canal || '').trim() + ').');
  estado.cards[conv.id] = c.cliente; salvar();
}


// ---------- imagem gerada pela IA (ChatGPT / OpenAI) com marca d'água Place2u ----------
const IMAGENS_IA = path.join(HERE, 'imagens-ia'); fs.mkdirSync(IMAGENS_IA, { recursive: true });
estado.imagens_ia ||= { dia: '', n: 0, conversas: {} };
const ESTILO_BASE = 'Direção Place2u (Prompt Mestre de Imagens v2.0): peça educativa estilo post do Instagram, em português do Brasil, fundo branco ou azul petróleo (#123B46), texto em grafite (#202629) ou branco, UM único destaque em laranja (#F56A22) no ponto principal; tipografia sem serifa, grande e legível, muito espaço em branco, 3 a 5 elementos no máximo; uma decisão por peça. Proibido: roxo, amarelo, gradiente chamativo, 3D, ícones genéricos, marca d\'água, logotipos de terceiros, texto pequeno, texto ilegível ou com erro de acento.';
const ESTILO_IMAGEM = { framework: `${ESTILO_BASE} Formato: diagrama didático escolhido pela relação entre as ideias (sequência = fluxo, repetição = ciclo, dois critérios = matriz 2x2, comparação = antes/depois). Cada bloco com rótulo de 1 a 3 palavras, escrito EXATAMENTE como no pedido. Sem números nem percentuais.`, lembrete: `${ESTILO_BASE} Card de lembrete com no máximo 3 linhas de texto curto. Use SOMENTE as informações dadas no pedido; não invente números, datas, nomes nem logos.`, atencao: `${ESTILO_BASE} Ilustração limpa e profissional (metáfora simples) com no máximo 5 palavras de texto. Sem números, sem prometer resultado.`, anuncio: 'Imagem de anúncio de marketplace brasileiro de altíssima conversão: produto em destaque, iluminação de estúdio, fundo limpo, composição profissional, 1 a 3 palavras de texto no máximo, em português. Sem logos de terceiros, sem preços, sem números de resultado, sem marca d\'água.', fluxo: `${ESTILO_BASE} Diagrama de fluxo limpo com no máximo 5 etapas ligadas por setas, textos curtos; destaque laranja só na etapa principal.` };
async function gerarImagemIA(tipo, pedido) { // devolve o caminho do PNG já com marca d'água, ou null
  if (!CFG.openaiKey) { log({ ev: 'imagem_ia_sem_chave' }); return null; }
  const hoje = diaSP(Date.now()); if (estado.imagens_ia.dia !== hoje) estado.imagens_ia = { ...estado.imagens_ia, dia: hoje, n: 0 };
  if (estado.imagens_ia.n >= CFG.imagemMaxDia) { log({ ev: 'imagem_ia_teto_dia' }); return null; }
  const corpo = { model: CFG.imagemModelo, prompt: `${ESTILO_IMAGEM[tipo] || ESTILO_IMAGEM.anuncio}\n\n${pedido}`.slice(0, 3800), size: '1024x1024', n: 1 };
  if (/^dall-e/.test(CFG.imagemModelo)) corpo.response_format = 'b64_json';
  const r = await fetch('https://api.openai.com/v1/images/generations', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CFG.openaiKey }, body: JSON.stringify(corpo) });
  if (!r.ok) { log({ ev: 'erro_imagem_ia', status: r.status, erro: (await r.text()).replace(CFG.openaiKey, '***').slice(0, 250) }); return null; } // a chave nunca vai para o log
  const b64 = (await r.json())?.data?.[0]?.b64_json; if (!b64) { log({ ev: 'erro_imagem_ia', erro: 'resposta sem imagem' }); return null; }
  const base = path.join(IMAGENS_IA, `${tipo}-${Date.now()}`), bruto = base + '-bruto.png', final = base + '.png';
  fs.writeFileSync(bruto, Buffer.from(b64, 'base64'));
  const py = spawnSync(PY, ['-I', path.join(HERE, 'marca.py'), bruto, final], { encoding: 'utf8', timeout: 60_000 });
  if (py.status !== 0) { log({ ev: 'erro_marca_dagua', erro: (py.stderr || '').slice(-200) }); return null; }
  estado.imagens_ia.n++; salvar(); log({ ev: 'imagem_ia_gerada', tipo, arquivo: path.basename(final) }); return final;
}
const IMG_FW = { // um diagrama fixo por framework (gerado uma vez e reaproveitado: mesma imagem para todos, sem erro de texto novo a cada envio)
  'fw-ads-diagnostico.md': ['Onde o anúncio trava', "Funil vertical de 3 degraus com o diagnóstico ao lado de cada um. Degrau 1 'Poucas impressões' → 'Título e palavras-chave'. Degrau 2 'Muitas impressões, poucos cliques' → 'Imagem de capa'. Degrau 3 'Muitos cliques, poucas vendas' → 'Oferta e preço'. Título no topo: 'Onde o anúncio trava'."],
  'fwa-anuncio-sem-conversao.md': ['Onde o anúncio trava', "Funil vertical de 3 degraus com o diagnóstico ao lado de cada um. Degrau 1 'Poucas impressões' → 'Título e palavras-chave'. Degrau 2 'Muitas impressões, poucos cliques' → 'Imagem de capa'. Degrau 3 'Muitos cliques, poucas vendas' → 'Oferta e preço'. Título no topo: 'Onde o anúncio trava'."],
  'fwa-ads-sem-retorno.md': ['Onde o anúncio trava', "Funil vertical de 3 degraus com o diagnóstico ao lado de cada um. Degrau 1 'Poucas impressões' → 'Título e palavras-chave'. Degrau 2 'Muitas impressões, poucos cliques' → 'Imagem de capa'. Degrau 3 'Muitos cliques, poucas vendas' → 'Oferta e preço'. Título no topo: 'Onde o anúncio trava'."],
  'fw-precificacao.md': ['O que sai do teu preço', "Barra horizontal dividida em 5 blocos em sequência, da esquerda para a direita: 'Custo', 'Comissão', 'Frete', 'Imposto', 'Margem' (o bloco 'Margem' destacado). Título no topo: 'O que sai do teu preço'."],
  'fwa-preco-sem-margem.md': ['O que sai do teu preço', "Barra horizontal dividida em 5 blocos em sequência, da esquerda para a direita: 'Custo', 'Comissão', 'Frete', 'Imposto', 'Margem' (o bloco 'Margem' destacado). Título no topo: 'O que sai do teu preço'."],
  'fwb-lucro-por-pedido.md': ['Lucro por pedido', "Escada descendente de 5 degraus: 'Receita', 'Custo', 'Comissão', 'Frete e Ads', 'Lucro' (o último degrau 'Lucro' destacado). Título no topo: 'Lucro por pedido'."],
  'fwc-roas-equilibrio.md': ['ROAS de equilíbrio', "Régua horizontal com três marcos da esquerda para a direita: 'Prejuízo', 'Equilíbrio', 'Alvo' (o marco 'Alvo' destacado). Abaixo, em letras menores e legíveis: 'Equilíbrio = 1 ÷ margem'. Título no topo: 'ROAS de equilíbrio'."],
  'fwc-ads-roas-funil-orcamento.md': ['Funil do ROAS', "Funil vertical de 3 níveis: topo 'ROAS menor: alcance', meio 'ROAS médio: equilíbrio', fundo 'ROAS maior: lucro'. Título no topo: 'Funil do ROAS'."],
  'fwb-curva-abc-margem.md': ['Curva ABC × margem', "Matriz 2 por 2. Eixo vertical 'Vende muito' em cima e 'Vende pouco' embaixo; eixo horizontal 'Margem alta' à esquerda e 'Margem baixa' à direita. Quadrantes: 'Estrela', 'Abacaxi disfarçado', 'Interrogação', 'Abacaxi'. Título no topo: 'Curva ABC × margem'."],
  'fw-estrategia-crescimento.md': ['Onde crescer', "Matriz 2 por 2 de crescimento. Quadrantes: 'Vender mais do mesmo', 'Novo canal', 'Novo produto', 'Diversificar'. Título no topo: 'Onde crescer'."],
  'fwb-cobertura-reposicao.md': ['Cobertura de estoque', "Linha do tempo horizontal com 3 marcos: 'Estoque hoje', 'Ponto de reposição' (destacado), 'Ruptura'. Abaixo, em letras legíveis: 'Cobertura = estoque ÷ vendas por dia'. Título no topo: 'Cobertura de estoque'."],
  'fw-ciclos-operacao.md': ['Ciclo do caixa', "Ciclo circular com 4 etapas ligadas por setas: 'Comprar', 'Estocar', 'Vender', 'Receber'. No centro: 'Caixa'. Título no topo: 'Ciclo do caixa'."],
  'fwb-full-estoque-parado.md': ['Estoque parado é caixa travado', "Dois blocos lado a lado: 'Estoque que gira' com seta para 'Caixa livre', e 'Parado há 60 dias' (destacado) com seta para 'Caixa travado'. Título no topo: 'Estoque parado'."],
  'fwb-medir-antes-depois.md': ['Antes × depois', "Duas colunas lado a lado: 'Anúncio que mudou' e 'Anúncios parecidos sem mudança', cada uma com 'Antes' e 'Depois', e uma seta de comparação entre elas. Título no topo: 'Funcionou mesmo?'."],
  'fwb-foco-pouco-e-ordem.md': ['Poucas ações, na ordem certa', "Pirâmide de 3 níveis: topo 'Poucas ações de alto impacto' (destacado), meio 'Ações médias', base 'O resto espera'. Título no topo: 'Foco'."],
  'fw-metodo-place-aida.md': ['Método P.L.A.C.E.', "Cinco blocos em sequência ligados por setas: 'Pesquisa', 'Layout', 'Aceleração', 'Coleta', 'Escala'. Título no topo: 'Método P.L.A.C.E.'."],
  'fw-pesquisa-mercado.md': ['Antes de anunciar', "Quatro blocos em sequência ligados por setas: 'Demanda', 'Concorrência', 'Preço', 'Decisão' (destacado). Título no topo: 'Pesquisa de mercado'."],
  'fw-posicionamento-autoridade.md': ['Como a gente pensa', "Quatro blocos em sequência ligados por setas: 'Consumidor', 'Estratégia', 'Anúncio', 'Métricas'. Título no topo: 'Gestão aplicada ao marketplace'."],
  'fwa-comecar-do-zero.md': ['Por onde começar', "Quatro degraus subindo: 'Pesquisa', 'Preço', 'Anúncio', 'Ads'. Título no topo: 'Por onde começar'."],
  'fwd-ritmo-e-tendencia.md': ['Ritmo de venda', "Três blocos em sequência ligados por setas: 'Vendas em 28 dias', 'dividido por 28', 'Vendas por dia' (destacado). Abaixo, em letras legíveis: 'Compare com os últimos 14 dias'. Título no topo: 'Ritmo de venda'."],
  'fwd-gargalo-ao-escalar.md': ['Gargalo ao escalar', "Quatro degraus subindo, em ordem: 'Prazo do fornecedor', 'Estoque', 'Caixa', 'Ads'. Abaixo, em letras legíveis: 'Resolve de baixo pra cima'. Título no topo: 'Antes de crescer'."],
  'fwd-reinvestimento.md': ['Onde reinvestir', "Dois caminhos saindo de um bloco 'Caixa do mês': um para 'Estoque' e outro para 'Ads', ambos chegando em 'Onde rende mais?' (destacado). Abaixo, em letras legíveis: 'Nunca mais do que o caixa gerou'. Título no topo: 'Onde reinvestir'."],
  'fwd-ads-entrar-escalar-reduzir.md': ['Ads: entrar, escalar, reduzir', "Três blocos lado a lado: 'Entrar' com a nota 'verba pequena', 'Escalar' com a nota 'aos poucos, confere em 7 e 14 dias' (destacado) e 'Reduzir' com a nota 'sem retorno'. Título no topo: 'Ads: o passo certo'."],
  'fwd-estado-da-conta.md': ['Estado da conta', "Três blocos lado a lado: 'Crescimento', 'Estagnação', 'Queda'. Abaixo, em letras legíveis: 'Últimos 14 dias contra os 14 anteriores'. Título no topo: 'Como está a tua conta'."],
  'fwd-conversao-benchmark.md': ['Conversão', "Dois blocos lado a lado: 'Teu melhor anúncio' (referência) e 'Anúncio com gap'. Abaixo, três sinais em linha: 'Preço', 'Frete grátis', 'Fotos'. Título no topo: 'Compare com a tua própria conta'."],
  'fwd-ciclo-de-caixa.md': ['Ciclo de caixa', "Equação em blocos: 'Dias de estoque' mais 'Prazo de recebimento' menos 'Prazo de pagamento' igual a 'Ciclo de caixa' (destacado). Título no topo: 'Ciclo de caixa'."],
  'fwa-escala-travada-canal-produto.md': ['Onde crescer', "Matriz 2 por 2 de crescimento. Quadrantes: 'Vender mais do mesmo', 'Novo canal', 'Novo produto', 'Diversificar'. Título no topo: 'Onde crescer'."],
};
// ---------- carrossel educativo (estilo Instagram) de cada framework: roteiro pela IA a partir da micro-aula, arte por código ----------
// Roteiro em conhecimento/carrosseis/<framework>.json (vai para o git); imagens em imagens-ia/carrossel/<framework>/NN.png (cache).
// As contas dos exemplos são conferidas pelo código: exemplo com conta errada é descartado (número errado nunca vai para o lead).
const CARR_DIR = path.join(CONH, 'carrosseis'), CARR_IMG = path.join(HERE, 'imagens-ia', 'carrossel');
const SCHEMA_CARR = JSON.stringify({ type: 'object', additionalProperties: false, properties: {
  titulo: { type: 'string', description: 'título da capa, até 55 caracteres, promessa clara (ex.: "Cobertura de estoque: quando pedir de novo")' },
  gancho: { type: 'string', description: 'subtítulo da capa, até 140 caracteres: a dor que o post resolve' },
  passos: { type: 'array', minItems: 3, maxItems: 5, items: { type: 'object', additionalProperties: false, properties: {
    titulo: { type: 'string', description: 'até 45 caracteres, verbo no imperativo' }, texto: { type: 'string', description: 'até 190 caracteres, simples, tratando por "tu"' },
    formula: { type: ['string', 'null'], description: 'a fórmula do passo, até 80 caracteres, se houver; senão null' },
    exemplo: { type: ['string', 'null'], description: 'exemplo com números simples e conta CERTA (ex.: "Tem 200 e vende 10 por dia: 200 ÷ 10 = 20 dias"), até 130 caracteres; null se não couber' } }, required: ['titulo', 'texto', 'formula', 'exemplo'] } },
  fechamento: { type: 'string', description: 'frase-resumo marcante, até 100 caracteres' },
  pergunta: { type: 'string', description: 'pergunta para o lead responder com o caso dele, até 110 caracteres' },
}, required: ['titulo', 'gancho', 'passos', 'fechamento', 'pergunta'] });
const numBR = t => Number(String(t).replace(/\./g, '').replace(',', '.'));
function contaConfere(txt) { // confere as contas do texto ("a op b op c = d = e", com parênteses, R$ e %); false se alguma estiver errada
  const valor = seg => { let t = String(seg).replace(/R\$\s*/g, '').trim(), pct = /%\s*$/.test(t); t = t.replace(/%\s*$/, '').trim(); if (!t) return null;
    const js = t.replace(/(\d[\d.]*(?:,\d+)?)/g, n => String(numBR(n))).replace(/[×x*]/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
    if (!/^[\d.\s()+\-*/]+$/.test(js) || !/\d/.test(js)) return null; try { const v = Function('"use strict";return (' + js + ')')(); return Number.isFinite(v) ? { v, pct } : null; } catch { return null; } };
  for (const m of String(txt || '').matchAll(/[\d(][\d.,\s()+\-−×x*÷\/=%R$]*=[\d.,\s()+\-−×x*÷\/=%R$]*\d%?/g)) {
    const partes = m[0].split('=').map(valor); if (partes.some(x => x === null) || partes.length < 2) continue; // trecho que não é só conta: não julga
    for (let k = 1; k < partes.length; k++) { const a = partes[k - 1].v, b = partes[k].v, tol = x => Math.max(0.6, Math.abs(x) * 0.02);
      const igual = Math.abs(a - b) <= tol(b) || (partes[k].pct && Math.abs(a * 100 - b) <= tol(b)) || (partes[k - 1].pct && Math.abs(a - b * 100) <= tol(a));
      if (!igual) return false; }
  }
  return true;
}
async function roteiroCarrossel(fw, forcar = false) {
  const arq = path.join(CARR_DIR, fw.replace(/\.md$/, '.json'));
  if (!forcar && fs.existsSync(arq)) return JSON.parse(fs.readFileSync(arq, 'utf8'));
  const micro = lerArq(path.join(CONH, 'digest', fw)); if (!micro) return null;
  const prompt = `## MODO CARROSSEL EDUCATIVO (post de Instagram da Place2u, não é conversa com lead)\nTransforme o framework abaixo num carrossel que ENSINA o passo a passo: capa com gancho, de 3 a 5 passos (1 por imagem, com fórmula quando houver e um exemplo com números simples e CONTA CERTA), frase de fechamento e uma pergunta para o lead responder com o caso dele. Português simples, tratando por "tu", sem jargão sem explicar, sem preço da Place2u, sem promessa de resultado.\n\n## Framework (${fw})\n${micro.split(/^## (?:Divergências|Lacunas)/m)[0].slice(0, 6000)}\n\nResponda só o JSON.`;
  const r = await gerarA(prompt, { schema: SCHEMA_CARR });
  for (const p of r.passos || []) { if (p.exemplo && !contaConfere(p.exemplo)) { log({ ev: 'carrossel_exemplo_descartado', fw, exemplo: p.exemplo }); p.exemplo = null; } if (p.formula && /=\s*\d/.test(p.formula) && !contaConfere(p.formula)) p.formula = null; }
  const limpo = { titulo: r.titulo, gancho: r.gancho, passos: r.passos, fechamento: r.fechamento, pergunta: r.pergunta, framework: fw, gerado_em: new Date().toISOString() };
  fs.mkdirSync(CARR_DIR, { recursive: true }); fs.writeFileSync(arq, JSON.stringify(limpo, null, 1)); log({ ev: 'carrossel_roteiro', fw, passos: r.passos?.length, custo: r.custo });
  return limpo;
}
async function imagensCarrossel(fw, forcar = false) { // PNGs do carrossel (gera o roteiro e as imagens na primeira vez)
  const dir = path.join(CARR_IMG, fw.replace(/\.md$/, ''));
  if (!forcar && fs.existsSync(dir)) { const l = fs.readdirSync(dir).filter(f => /^\d+\.png$/.test(f)).sort(); if (l.length >= 4) return l.map(f => path.join(dir, f)); }
  const rot = await roteiroCarrossel(fw, forcar); if (!rot) return [];
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  return desenharCarrossel(fw, rot, dir);
}
const VISAO_DIR = path.join(HERE, 'conhecimento', 'imagens', 'visao-geral');
async function desenharCarrossel(fw, rot, dir) { // texto exato por código; mapa do renderizador oficial (pacote de imagens v2.0) como 2º slide quando houver
  const tmp = path.join(dir, 'roteiro.json'); fs.writeFileSync(tmp, JSON.stringify(rot)); const args = ['-I', path.join(HERE, 'carrossel.py'), tmp, dir];
  const spec = path.join(VISAO_DIR, fw.replace(/\.md$/, '.json'));
  if (fs.existsSync(spec)) { const vdir = path.join(dir, 'visao'); fs.mkdirSync(vdir, { recursive: true });
    const v = await spawnA(PY, ['-I', path.join(HERE, 'conhecimento', 'imagens', 'renderizador_referencia.py'), spec, vdir], { timeout: 60_000 });
    const png = fs.readdirSync(vdir).find(f => f.endsWith('.png')); if (v.status === 0 && png) args.push(path.join(vdir, png)); else log({ ev: 'erro_visao_geral', fw, erro: (v.stderr || '').slice(-200) }); }
  const r = await spawnA(PY, args, { timeout: 120_000 }); if (r.status !== 0) { log({ ev: 'erro_carrossel', fw, erro: (r.stderr || '').slice(-200) }); return []; }
  return fs.readdirSync(dir).filter(f => /^\d+\.png$/.test(f)).sort().map(f => path.join(dir, f));
}
async function redesenharCarrosseis() { // só refaz as imagens a partir dos roteiros já aprovados (sem chamar o modelo)
  let ok = 0; for (const f of fs.readdirSync(CARR_DIR).filter(f => f.endsWith('.json'))) { const fw = f.replace(/\.json$/, '.md'), dir = path.join(CARR_IMG, f.replace(/\.json$/, ''));
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const l = await desenharCarrossel(fw, JSON.parse(fs.readFileSync(path.join(CARR_DIR, f), 'utf8')), dir); if (l.length) ok++; console.log((l.length ? 'ok ' : 'ERRO ') + fw + ' · ' + l.length + ' slides'); }
  return ok;
}
const temCarrossel = fw => !!fw && fs.existsSync(path.join(CARR_DIR, fw.replace(/\.md$/, '.json')));
function podeCarrossel(convId, fw) { const l = (estado.fw_img_lead ||= {})[convId] || []; return !l.some(x => x.fw === fw) && l.filter(x => x.carrossel && Date.now() - x.t < 864e5).length < CFG.carrosselDia; }
async function enviarCarrossel(conv, fw) {
  if (!podeCarrossel(conv.id, fw)) return;
  const imgs = await imagensCarrossel(fw); if (!imgs.length) return;
  for (const [i, arq] of imgs.entries()) { await enviarMidia(conv.id, arq, ''); if (i < imgs.length - 1) await new Promise(r => setTimeout(r, 2500 + Math.random() * 2000)); } // em sequência, como um carrossel
  ((estado.fw_img_lead ||= {})[conv.id] ||= []).push({ fw, t: Date.now(), carrossel: true }); salvar(); log({ ev: 'carrossel_enviado', conversa: conv.id, fw, imagens: imgs.length });
}

async function imagemDoFramework(arqFw) { // devolve o PNG em cache do framework; gera na primeira vez
  const d = IMG_FW[arqFw]; if (!d) return null; const dir = path.join(HERE, 'imagens-ia', 'fw'), alvo = path.join(dir, d[0].normalize('NFD').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase() + '.png');
  if (fs.existsSync(alvo)) return alvo; const novo = await gerarImagemIA('framework', d[1]); if (!novo) return null; fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(novo, alvo); return alvo;
}
async function enviarImagemIA(conv, ia) { // no máximo 2 por conversa
  if (!CFG.imagemIA || (!ia?.pedido && !ia?.fw) || !(ia.naConversa ? podeImagemFw(conv.id, ia.fw) : podeImagem(conv.id))) return; // card/imagem: 1 por dia; desenho do framework na conversa: regra própria
  const arq = ia.fw ? await imagemDoFramework(ia.fw) : await gerarImagemIA(ia.tipo, ia.pedido); if (!arq) return;
  await enviarMidia(conv.id, arq, (ia.legenda || '').slice(0, 300));
  estado.imagens_ia.conversas[conv.id] = (estado.imagens_ia.conversas[conv.id] || 0) + 1;
  if (ia.naConversa) { ((estado.fw_img_lead ||= {})[conv.id] ||= []).push({ fw: ia.fw, t: Date.now() }); salvar(); log({ ev: 'framework_imagem', conversa: conv.id, fw: ia.fw }); } else marcarImagem(conv.id);
}

// ---------- áudio na voz do David acompanha o texto (só texto fica chato) ----------
function enfileirarAudio(conv, texto, r = null) { // enfileira o áudio da mesma mensagem; o dreno envia no ritmo, depois do texto
  if (!CFG.audio || !conv?.id) return;
  const fala = String(r?.audio_texto || texto || '').replace(/https?:\/\/\S+/g, '').replace(/[*_~`]/g, '').trim();
  if (fala.split(/\s+/).length < 14 || fala.length > 600) return; // curto demais (<5 s) ou longo demais (>60 s) não vira áudio
  estado.fila_midia.push({ tipo: 'audio', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, texto: fala, t: Date.now() }); salvar();
}

// ---------- nota de voz na voz do David (local) ----------
const VOZ = path.join(HERE, 'voz'); const PYVOZ = path.join(VOZ, 'venv', 'bin', 'python');
estado.audios ||= {}; // conversa_id -> [timestamps]
function similaridade(a, b) { const A = new Set(palavras(a)), B = new Set(palavras(b)); let i = 0; for (const w of A) if (B.has(w)) i++; return A.size ? i / A.size : 0; }
function spawnA(cmd, args, { timeout = 240_000 } = {}) { // como spawnSync, mas sem travar o Oráculo enquanto a voz é gerada (leva minutos)
  return new Promise(resolve => { let out = '', err = '', t; const c = spawn(cmd, args); t = setTimeout(() => { c.kill('SIGKILL'); }, timeout);
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
    c.on('close', code => { clearTimeout(t); resolve({ status: code, stdout: out, stderr: err }); }); c.on('error', e => { clearTimeout(t); resolve({ status: 1, stdout: '', stderr: String(e) }); }); });
}

// ---------- pronúncia: o motor de voz lê em inglês; escreve como se fala em português só para o áudio (o texto continua igual) ----------
const PRONUNCIA = [ // [padrão, como falar]; ajustável: PRONUNCIA_PLACE2U e PRONUNCIA_DAVID no .env
  [/\bPlace\s?2\s?u\b/gi, env.PRONUNCIA_PLACE2U || 'Plêis'], [/\bPlace\b/g, env.PRONUNCIA_PLACE2U || 'Plêis'], [/\bDavid\b/g, env.PRONUNCIA_DAVID || 'Deividi'],
  [/\bShopee\b/gi, 'Chopi'], [/\bTikTok\b/gi, 'Tique toque'], [/\bAds\b/g, 'Édis'], [/\bROAS\b/g, 'Rôas'], [/\bACOS\b/g, 'Ácos'], [/\bFull\b/g, 'Fúl'], [/\bCRM\b/g, 'Cê erre ême'], [/\bERP\b/g, 'É erre pê'], [/\bSKU\b/g, 'Ésse cá u'], [/\bBlack Friday\b/gi, 'Blék Fraidei'], [/\bCyber Monday\b/gi, 'Saiber Mândei'],
];
// fala do David: "tu", "pra", "tá", "tô", sem português de redação (o áudio tem que soar como ele fala)
const coloquial = t => String(t || '')
  .replace(/\bcom você\b/gi, 'contigo').replace(/\b(para|pra) você\b/gi, 'pra tu').replace(/(^|[.!?]\s+|,\s+)[Vv]ocê\b/g, (m, a) => a + 'tu').replace(/\b(que|se|e|como|quando|porque|só|já) você\b/gi, (m, a) => a + ' tu')
  .replace(/\bpara\b/gi, m => m[0] === 'P' ? 'Pra' : 'pra').replace(/\bestá\b/gi, m => m[0] === 'E' ? 'Tá' : 'tá').replace(/\bestou\b/gi, m => m[0] === 'E' ? 'Tô' : 'tô').replace(/\bpelo\b/g, 'pelo');
const falarPt = t => PRONUNCIA.reduce((x, [re, to]) => x.replace(re, to), coloquial(t));
let audioOcupado = false; // uma geração de voz por vez, em segundo plano
async function enviarAudio(conv, texto) {
  if (!CFG.audio || !texto || !fs.existsSync(PYVOZ) || !fs.existsSync(path.join(VOZ, 'referencia.ogg'))) return false;
  const hoje = (estado.audios[conv.id] || []).filter(t => Date.now() - t < 864e5);
  if (hoje.length >= CFG.audioMaxDia) return false;
  const arq = path.join(VOZ, 'out', conv.id.slice(0, 8) + '-' + Date.now() + '.ogg'); fs.mkdirSync(path.join(VOZ, 'out'), { recursive: true });
  const falado = falarPt(texto);
  const g = await spawnA(PYVOZ, ['-I', path.join(VOZ, 'falar.py'), falado, arq], { timeout: 480_000 });
  let j; try { j = JSON.parse(g.stdout.trim().split('\n').pop()); } catch { log({ ev: 'erro_audio', erro: (g.stderr || g.stdout).slice(-300) }); return false; }
  if (!j.ok || j.segundos < 5 || j.segundos > 60) { log({ ev: 'erro_audio', erro: j.erro || ('duração ' + j.segundos) }); return false; }
  // QA: transcreve de volta e compara com o texto
  const t = await spawnA(PY, ['-I', path.join(HERE, 'transcrever.py'), arq], { timeout: 240_000 });
  let ouvido = ''; try { ouvido = Object.values(JSON.parse(t.stdout.trim().split('\n').pop()))[0] || ''; } catch {}
  const sim = Math.max(similaridade(falado.replace(/\[pausa\]/g, ' '), ouvido), similaridade(texto.replace(/\[pausa\]/g, ' '), ouvido)); // a transcrição pode voltar com a grafia falada ou com a original
  if (sim < 0.6) { log({ ev: 'audio_reprovado', conversa: conv.id, similaridade: Math.round(sim * 100) / 100, ouvido: ouvido.slice(0, 200) }); return false; }
  const b64 = fs.readFileSync(arq).toString('base64');
  const r = await crm({ conversa_id: conv.id, texto: '', midia: { base64: `data:audio/ogg;base64,${b64}`, nome: path.basename(arq), tipo: 'audio', mime: 'audio/ogg' } });
  if (r?.wa_id) estado.meus_wa[r.wa_id] = 1; marcarEnvio(conv.id);
  (estado.audios[conv.id] ||= []).push(Date.now()); salvar();
  log({ ev: 'audio_enviado', conversa: conv.id, segundos: j.segundos, similaridade: Math.round(sim * 100) / 100, device: j.device, palavras_por_s: Math.round(10 * falado.split(/\s+/).length / Math.max(j.segundos, 1)) / 10 }); // o David fala de 2,2 a 4,2 palavras por segundo
  return true;
}

// ---------- ritmo humano: orçamento global de envio ----------
const reduzido = () => estado.risco?.reduzido_ate && Date.now() < estado.risco.reduzido_ate; // após queda: metade do ritmo por 24h
// resposta a lead que escreveu: vale das 7h às 23h, todos os dias (o lead iniciou a conversa; não é envio proativo)
// conversa ativa: o lead escreveu nos últimos CONVERSA_ATIVA_MIN minutos respondendo a uma mensagem nossa (das últimas CONVERSA_ATIVA_JANELA_H horas): enquanto ele responde, o Oráculo responde, a qualquer hora
const conversaAtiva = convId => !!convId && Date.now() - (estado.conversa_ativa?.[convId] || 0) < CFG.ativaMin * 60_000;
const janelaResposta = (d = agoraSP(), convId = null) => (d.getHours() >= CFG.hIni && d.getHours() < 23) || conversaAtiva(convId);
const janelaEm = (d, c = CFG) => { const fds = d.getDay() === 0 || d.getDay() === 6, h = d.getHours(); return h >= c.hIni && h < (fds && c.hFimFds ? c.hFimFds : c.hFim); }; // d: horário de São Paulo
const agendaExtra = () => !!env.AGENDA_DAVID_EXTRA_ATE && Date.now() < Date.parse(env.AGENDA_DAVID_EXTRA_ATE); // janela extra pedida pelo David (ex.: domingo à noite para encher a agenda de amanhã)
function podeEnviarAgora(tipo = 'proativo', convId = null) {
  if (tipo === 'agenda_extra') return agendaExtra() && Date.now() >= (estado.proximo_envio_em || 0); // resposta a lead: teto próprio e intervalo menor; proativo (boas-vindas, abordagem, lembrete, follow-up, mídia): teto do número
  if (MODO_MANUAL && !process.argv.includes('--uma')) return true;
  if (SIMULAR) return true; // simulação nunca envia: horário e ritmo não se aplicam (dá para testar a qualquer hora)
  if (!janelaEm(agoraSP()) && !((tipo === 'resposta' && janelaResposta(agoraSP(), convId)) || (tipo === 'midia' && conversaAtiva(convId)) || (tipo === 'confirmacao' && janelaResposta(agoraSP())))) return false; // fora da janela: nada sai, a fila espera a manhã; resposta ao lead que escreveu segue das 7h às 23h
  const h = Date.now() - 3600_000, ultHora = estado.envios.filter(e => e.t > h);
  const fator = reduzido() ? 0.5 : 1;
  if (tipo === 'agenda') return ultHora.filter(e => e.tipo === 'agenda').length < (+env.AGENDA_MAX_HORA || 8); // abertura da agenda (meta 40 reuniões/mês): cota própria, não disputa com follow-up; o espaçamento vem do intervalo da campanha e da fila do envio
  if (tipo === 'confirmacao') return true; // confirmação de reunião é prioridade: não disputa cota; a fila única do envio só espaça as mensagens
  if (tipo === 'midia') return Date.now() >= (estado.proximo_envio_em || 0) - CFG.gapMinS * 500; // imagem, card e áudio acompanham um texto que já saiu
  if (tipo === 'feedback') { if (ultHora.filter(e => e.tipo === 'feedback').length >= 10) return false; return Date.now() >= (estado.proximo_envio_em || 0); } // pergunta de como foi a reunião: cota própria
  if (tipo === 'ensino') { if (ultHora.filter(e => e.tipo === 'ensino').length >= 16) return false; return Date.now() >= (estado.proximo_envio_em || 0); } // cadência de ensino: cota própria (8 por hora no total, 4 por número), respeitando o intervalo entre envios
  if (tipo === 'resposta') { if (ultHora.filter(e => e.tipo === 'resposta').length >= Math.floor(CFG.maxRespostaHora * fator)) return false; return Date.now() >= (estado.proximo_envio_em || 0) - CFG.gapMinS * 500; }
  const nums = Math.max(1, 1 + CFG.numeroReserva.length); // principal + reservas abertos (hoje: o do David e o da Julia): o teto por hora vale por número
  if (ultHora.length >= Math.floor(CFG.maxHoraNumero * fator * nums)) return false;
  return Date.now() >= (estado.proximo_envio_em || 0);
}
// ---------- clientes ativos (lista do HAD em clientes-nao-contatar.csv): NUNCA recebem mensagem nem e-mail do Oráculo ----------
// Casa por e-mail do contato no CRM ou pelo nome exato da organização; daí saem os contatos, telefones e conversas bloqueados. Recalcula a cada 30 min.
const CLIENTES = { t: 0, emails: new Set(), nomes: new Set(), contatos: new Set(), fones: new Set(), convs: new Set() };
const normEmpresa = s => norm(s).replace(/\b(ltda|me|epp|eireli|s\.?a\.?)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function lerClientesArquivo() {
  const arq = path.join(HERE, 'clientes-nao-contatar.csv'); if (!fs.existsSync(arq)) return false;
  const emails = new Set(), nomes = new Set();
  for (const lin of fs.readFileSync(arq, 'utf8').split(/\r?\n/).slice(1)) {
    const [nome, email] = lin.split(';').map(x => String(x || '').replace(/^"|"$/g, '').trim());
    if (email && /@/.test(email)) emails.add(email.toLowerCase().replace(/\s+/g, ''));
    const n = normEmpresa(nome); if (n.length >= 4 && n !== 'teste') nomes.add(n);
  }
  CLIENTES.emails = emails; CLIENTES.nomes = nomes; return true;
}
async function atualizarClientes(forcar = false) {
  if (!forcar && Date.now() - CLIENTES.t < 30 * 60_000) return;
  if (!lerClientesArquivo()) return;
  const contatos = new Set(), fones = new Set(), convs = new Set();
  const orgs = (await GETTodos('organizations?select=id,name')).filter(o => CLIENTES.nomes.has(normEmpresa(o.name))).map(o => o.id);
  const lista = [...CLIENTES.emails];
  const achados = [];
  for (let i = 0; i < lista.length; i += 40) achados.push(...await GET(`contacts?select=id,phone,email,organization_id&email=in.(${lista.slice(i, i + 40).map(e => `"${e}"`).join(',')})`));
  for (let i = 0; i < orgs.length; i += 40) achados.push(...await GET(`contacts?select=id,phone,email,organization_id&organization_id=in.(${orgs.slice(i, i + 40).join(',')})`));
  // e-mail no CRM com maiúsculas/espaços: compara normalizado
  for (const c of achados) { if (!c?.id) continue; contatos.add(c.id); const t = normTel(c.phone); if (t.length >= 12) for (const v of variantesTel(t)) fones.add(v); }
  const ids = [...contatos];
  for (let i = 0; i < ids.length; i += 40) for (const cv of await GET(`whatsapp_conversas?select=id,telefone&contact_id=in.(${ids.slice(i, i + 40).join(',')})`)) { convs.add(cv.id); const t = normTel(cv.telefone); if (t.length >= 12) for (const v of variantesTel(t)) fones.add(v); }
  Object.assign(CLIENTES, { t: Date.now(), contatos, fones, convs });
  log({ ev: 'clientes_bloqueados', emails: CLIENTES.emails.size, organizacoes: orgs.length, contatos: contatos.size, telefones: fones.size, conversas: convs.size });
}
function ehCliente({ conversa_id, contact_id, telefone, email } = {}) {
  if (conversa_id && CLIENTES.convs.has(conversa_id)) return true;
  if (contact_id && CLIENTES.contatos.has(contact_id)) return true;
  if (email && CLIENTES.emails.has(String(email).toLowerCase().replace(/\s+/g, ''))) return true;
  const t = normTel(telefone); if (t.length >= 12 && variantesTel(t).some(v => CLIENTES.fones.has(v))) return true;
  return false;
}
async function avisarCliente(conv) { // uma vez por conversa: o cliente escreveu no número do SDR → o time de CS atende
  estado.cliente_avisado ||= {}; if (estado.cliente_avisado[conv.id]) return; estado.cliente_avisado[conv.id] = Date.now(); salvar();
  log({ ev: 'cliente_nao_respondido', conversa: conv.id });
  try { await alertar(`👤 Cliente ativo escreveu no WhatsApp do SDR (${conv.nome_contato || conv.telefone}). O Oráculo NÃO respondeu — o time de CS deve atender.`); } catch {}
}

// ---------- ponto único de envio ao CRM: uma fila serial, 1 mensagem a cada intervalo do orçamento (vale para todos os fluxos) ----------
let filaCRM = Promise.resolve();
let gabiConvs = new Set(), gabiId = null, gabiCacheT = 0;
async function atualizarGabi() { if (Date.now() - gabiCacheT < 5 * 60_000) return; gabiCacheT = Date.now(); try { const n = (await GET('whatsapp_numeros?select=id,nome')).find(x => /gabi/i.test(x.nome || '') && /closer/i.test(x.nome || '')); gabiId = n?.id || null; if (gabiId) gabiConvs = new Set((await GETTodos(`whatsapp_conversas?select=id&numero_id=eq.${gabiId}`)).map(c => c.id)); } catch { } }
const ehNumeroCloser = body => !!gabiId && (body.numero_id === gabiId || gabiConvs.has(body.conversa_id));
// ---------- Um número por pessoa (pedido do David, 10/12): cada pessoa fala sempre com o MESMO número nosso ----------
// Dono = número da conversa em que a pessoa escreveu por último; se ela nunca escreveu, o da conversa mais recente.
// Envio por outro número é desviado para a conversa do dono; se o dono é número de closer, o Oráculo não manda (o closer está falando);
// se o dono está fora do ar, o envio espera (erro .adiado) em vez de chamar a pessoa por outro número. Número desativado no CRM perde a posse.
const donoCache = new Map();
const telDoTime = tel => { const vs = variantesTel(normTel(tel || '')); const l = [CFG.alerta, env.ALERTA_TELEFONE_ALT, env.JURIDICO_DESTINO, ...Object.values(CFG.timeFones || {})].filter(Boolean).flatMap(t => variantesTel(normTel(String(t)))); return ignorado(tel) || vs.some(v => l.includes(v)); };
async function numeroDono(tel) {
  const t = normTel(tel || ''); if (!t) return null; const c = donoCache.get(t); if (c && Date.now() - c.t < 120_000) return c.d;
  const vs = variantesTel(t), ns = await GET('whatsapp_numeros?select=id,nome,estado,ativo');
  const convs = (await GET(`whatsapp_conversas?select=id,numero_id,ultima_mensagem_em,created_at&or=(${vs.map(v => `telefone.eq.${v}`).join(',')})&order=ultima_mensagem_em.desc.nullslast&limit=20`)).filter(cv => ns.find(n => n.id === cv.numero_id)?.ativo);
  let d = null;
  if (convs.length) {
    const [ent] = await GET(`whatsapp_mensagens?select=conversa_id,created_at&conversa_id=in.(${convs.map(cv => cv.id).join(',')})&direcao=eq.entrada&order=created_at.desc&limit=1`).catch(() => []);
    const cv = (ent && convs.find(x => x.id === ent.conversa_id)) || convs[0], n = ns.find(x => x.id === cv.numero_id);
    d = { numero_id: cv.numero_id, conversa_id: cv.id, nome: n?.nome || '', estado: n?.estado || '' };
  }
  donoCache.set(t, { t: Date.now(), d }); return d;
}
async function aplicarDono(body, { resposta = false } = {}) { // devolve o body ajustado ou lança erro (.adiado / .bloqueado)
  if (env.UM_NUMERO_POR_PESSOA === 'nao') return body;
  let tel = body.telefone, numAtual = body.numero_id;
  if (body.conversa_id) { const [cv] = await GET(`whatsapp_conversas?select=telefone,numero_id&id=eq.${body.conversa_id}`).catch(() => []); if (cv) { tel ||= cv.telefone; numAtual = cv.numero_id; } }
  if (!tel || telDoTime(tel) || telInterno(tel)) return body;
  const dono = await numeroDono(tel).catch(() => null); if (!dono || dono.numero_id === numAtual) return body;
  if (/closer|gabi/i.test(dono.nome)) { const e = new Error(`pessoa já conversa com o número ${dono.nome}`); e.bloqueado = true; e.adiado = true; e.ritmo = true; throw e; }
  if (dono.estado !== 'open') { if (resposta) { log({ ev: 'resposta_por_outro_numero_dono_fora', dono: dono.nome }); return body; } const e = new Error(`número dono (${dono.nome}) fora do ar: envio espera`); e.adiado = true; e.ritmo = true; throw e; } // quem escreveu nunca fica sem resposta: com o dono fora do ar a resposta sai pelo número ativo (e ele vira o dono)
  log({ ev: 'envio_desviado_numero_dono', de: numAtual || null, para: dono.nome });
  const { numero_id, conversa_id, telefone, ...resto } = body; return { ...resto, conversa_id: dono.conversa_id };
}
function crm(body) {
  if (ehNumeroCloser(body) && !body.__closer && !body.__interno) { log({ ev: 'envio_bloqueado_numero_closer', conversa: body.conversa_id || null }); return Promise.resolve({ bloqueado_closer: true }); } // número do closer: só o fluxo do closer fala por ele
  const pularDono = !!(body.__closer || body.__interno), ehResposta = !!body.__resposta;
  { const { __closer, __interno, __resposta, ...limpo } = body; body = limpo; }
  if (ehCliente(body)) { log({ ev: 'envio_bloqueado_cliente', conversa: body.conversa_id || null, contato: body.contact_id || null }); return Promise.resolve({ bloqueado_cliente: true }); } // cliente ativo: nada sai
  const p = filaCRM.then(async () => {
    if (!pularDono) body = await aplicarDono(body, { resposta: ehResposta }).catch(e => { log({ ev: e.bloqueado ? 'envio_bloqueado_outro_numero' : 'envio_adiado_numero_dono', erro: String(e.message || e).slice(0, 150) }); throw e; });
    const espera = (estado.proximo_envio_em || 0) - Date.now();
    if (espera > 600_000) { const e = new Error("ritmo: fila de envio longa"); e.ritmo = true; throw e; }
    if (espera > 0 && !AUTOTESTE) await new Promise(r => setTimeout(r, espera + Math.random() * 3000)); // o autoteste não espera o intervalo entre mensagens
    estado.proximo_envio_em = Date.now() + (CFG.gapMinS + Math.random() * (CFG.gapMaxS - CFG.gapMinS)) * (reduzido() ? 2 : 1) * 1000; // reserva o intervalo antes de enviar
    if (body.numero_id) ((estado.envios_num ||= {})[body.numero_id] ||= []).push(Date.now()); // conta por número (conversa nova)
    return FN("whatsapp-send", body);
  });
  filaCRM = p.catch(() => {});
  return p;
}
function podeEnviarNumero(id) { // teto por hora de cada número (o frio não disputa o teto do principal)
  const h = Date.now() - 3600_000, l = ((estado.envios_num ||= {})[id] || []).filter(t => t > h); estado.envios_num[id] = l;
  return l.length < Math.floor(CFG.maxHoraNumero * (reduzido() ? 0.5 : 1));
}
function marcarEnvio(conversaId, tipo = 'proativo') {
  const gap = (CFG.gapMinS + Math.random() * (CFG.gapMaxS - CFG.gapMinS)) * (reduzido() ? 2 : 1);
  estado.proximo_envio_em = Date.now() + gap * 1000; estado.envios.push({ t: Date.now(), conversa_id: conversaId, tipo }); salvar();
}
function esperaHumana(ult) { // segundos que uma pessoa levaria para ler e pensar antes de responder
  const base = ult.tipo === 'audio' || (ult.conteudo || '').length > 200 ? [CFG.esperaMinS * 2, CFG.esperaMaxS] : [CFG.esperaMinS, CFG.esperaMinS * 2];
  let h = 0; for (const ch of (ult.id || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0; // determinístico por mensagem
  return base[0] + (h % 1000) / 1000 * (base[1] - base[0]);
}

// ---------- nome do cliente: nunca errar ----------
// Prioridade: o nome com que a conversa/contato do WhatsApp já é tratado (quem o time falou) > nome do contato do CRM > nome do formulário. Nome de vendedor/closer nunca abre a mensagem do lead.
const nomeValido = n => !!n && /\p{L}{2}/u.test(n) && !/^\+?[\d\s()\-]+$/.test(n) && !/sem contato|desconhecid|vinculad/i.test(n);
const primeiroNomeDe = n => (String(n || '').trim().split(/\s+/)[0] || '');
function nomesDoTime() { return new Set([...Object.keys(CFG.closerFones || {}), ...Object.keys(CFG.closerFonesAlt || {}), ...(CFG.ordem || []).flat(), 'david', 'luis', 'amanda', 'ricardo', 'gabriela', 'rayssa', 'julia', 'camila'].map(n => norm(primeiroNomeDe(n)))); }
const souEu = nome => normNome(primeiroNomeDe(nome)) === normNome(primeiroNomeDe(CFG.remetente)); // a reunião é com quem está falando (David)
const comQuem = nome => souEu(nome) ? 'comigo' : `com o ${nome}, nosso especialista`;
const quemChamaLink = nome => souEu(nome) ? 'Eu te mando o link da reunião por aqui um pouco antes.' : 'Ele vai te chamar por outro número pra te mandar o link da reunião, pode salvar que é ele.';
function corrigirSaudacao(texto, nome, alternativos = []) { // se a mensagem abre com o nome de alguém do time (ou com o nome errado do formulário), troca pelo nome certo do cliente
  const certo = primeiroNomeDe(nome); if (!nomeValido(certo) || !texto) return texto;
  const m = String(texto).match(/^(\p{L}+)(\s*[,!:.])/u); if (!m) return texto;
  const w = norm(m[1]); if (w === norm(certo)) return texto;
  const errados = nomesDoTime(); for (const a of alternativos) if (nomeValido(a)) errados.add(norm(primeiroNomeDe(a)));
  if (!errados.has(w)) return texto;
  log({ ev: 'nome_corrigido', de: m[1], para: certo });
  return certo + String(texto).slice(m[1].length);
}

// ---------- enviar ----------

// ---------- participação do Oráculo em cada lead (o painel conta a venda de quem ele tocou, mesmo sem reunião marcada por ele) ----------
const PART_ARQ = path.join(HERE, 'participacao.json');
let participacao = (() => { try { return JSON.parse(fs.readFileSync(PART_ARQ, 'utf8')); } catch { return {}; } })(), partSuja = false;
const ROTULO_CHAMADOR = { tratar: 'resposta', followups: 'follow-up', boasVindas: 'boas-vindas', retomarFunil: 'retomada do funil', funilSemConversa: 'retomada do funil', reengajar: 'reengajamento', retomarPausadas: 'retomada combinada', confirmarReunioesDoDia: 'confirmação de reunião', lembretes: 'lembrete de reunião', reofertarNaoConfirmados: 'remarcação', posReuniao: 'pós-reunião', ensinoCadencia: 'conteúdo', disparoInscritos: 'abordagem', abordagem40k: 'abordagem', cobrancas: 'cobrança/pagamento', enviarLinkDaCall: 'link da reunião' };
function quemChamou() { for (const l of String(new Error().stack).split('\n').slice(2, 9)) { const m = l.trim().match(/^at (?:async )?(?:Object\.)?([\w$]+)/); if (m && !['enviar', 'quemChamou', 'participou', 'new', 'Promise', 'process'].includes(m[1])) return ROTULO_CHAMADOR[m[1]] || m[1]; } return 'mensagem'; }
/** Registra que o Oráculo tocou este lead. alvo: { contact_id?, telefone? }. quando: ISO (histórico) ou agora. */
function participou(alvo, tipo, quando = null) {
  if ((SIMULAR || TESTE || AUTOTESTE) && !globalThis.__backfillPart) return;
  const tel = alvo?.telefone ? normTel(alvo.telefone) : '', cid = alvo?.contact_id || null; if (!cid && !tel) return;
  const iso = quando || new Date().toISOString(), k = cid ? 'c:' + cid : 't:' + tel;
  if (cid && tel && participacao['t:' + tel] && !participacao[k]) { participacao[k] = participacao['t:' + tel]; delete participacao['t:' + tel]; } // achou o contato: junta o que estava só pelo telefone
  const p = (participacao[k] ||= { contact_id: cid, telefone: tel || null, primeiro: iso, ultimo: iso, tipos: {} });
  if (cid) p.contact_id = cid; if (tel) p.telefone ||= tel;
  if (iso < p.primeiro) p.primeiro = iso; if (iso > p.ultimo) p.ultimo = iso;
  p.tipos[tipo] = (p.tipos[tipo] || 0) + 1; partSuja = true;
}
function gravarParticipacao() { if (!partSuja) return; try { fs.writeFileSync(PART_ARQ + '.tmp', JSON.stringify(participacao)); fs.renameSync(PART_ARQ + '.tmp', PART_ARQ); partSuja = false; } catch (e) { log({ ev: 'erro_participacao', erro: String(e).slice(0, 120) }); } }
setInterval(gravarParticipacao, 60_000).unref?.(); process.on('exit', gravarParticipacao);
async function reconstruirParticipacao() { // histórico: o que o Oráculo (e o Radar, antes) já fez com cada lead
  globalThis.__backfillPart = true; const antes = Object.keys(participacao).length;
  const convInfo = {}; const infoDe = async ids => { const falta = [...new Set(ids)].filter(i => i && !convInfo[i]); for (const lote of chunks(falta, 80)) for (const c of await GET(`whatsapp_conversas?select=id,telefone,contact_id&id=in.(${lote.join(',')})`).catch(() => [])) convInfo[c.id] = c; };
  // 1) mensagens enviadas pelo Oráculo (wa_id registrado por ele)
  const was = Object.keys(estado.meus_wa || {}); let nMsg = 0;
  for (const lote of chunks(was, 60)) { const ms = await GET(`whatsapp_mensagens?select=conversa_id,enviada_em&wa_id=in.(${lote.map(w => `"${w}"`).join(',')})`).catch(() => []); await infoDe(ms.map(m => m.conversa_id)); for (const m of ms) { const c = convInfo[m.conversa_id]; if (c) { participou(c, 'mensagem do Oráculo', m.enviada_em); nMsg++; } } }
  // 2) conversas que o Oráculo tratou (estado)
  const convs = [...Object.keys(estado.respondidas || {}), ...Object.keys(estado.followups || {}), ...Object.keys(estado.reunioes || {}), ...Object.keys(estado.agendados || {}), ...Object.values(estado.funil || {}).map(f => f.conversa_id)].filter(Boolean);
  await infoDe(convs); let nConv = 0;
  for (const id of new Set(convs)) { const c = convInfo[id]; if (!c) continue; const t = estado.reunioes?.[id]?.marcada_em || estado.followups?.[id]?.t || estado.funil && Object.values(estado.funil).find(f => f.conversa_id === id)?.t; participou(c, estado.reunioes?.[id] || estado.agendados?.[id] ? 'agendamento' : estado.followups?.[id] ? 'follow-up' : 'resposta', t ? new Date(t).toISOString() : null); nConv++; }
  // 3) disparos/boas-vindas por telefone
  let nDisp = 0; for (const [tel, d] of Object.entries(estado.disparos || {})) if (d && !d.pulado) { participou({ telefone: tel, contact_id: null }, 'abordagem', d.t || null); nDisp++; }
  // 4) atividades criadas pelo Oráculo/Radar no CRM (reuniões "Agendado por … via WhatsApp", ligações pedidas)
  const acts = [...await GETTodos(`activities?select=contact_id,created_at,type,title&notes=ilike.*Agendado%20por*via%20WhatsApp*`).catch(() => []), ...await GETTodos(`activities?select=contact_id,created_at,type,title&title=ilike.*Or%C3%A1culo*`).catch(() => [])];
  for (const a of acts) if (a.contact_id) participou({ contact_id: a.contact_id }, a.type === 'meeting' ? 'agendamento' : 'ligação pedida à SDR', a.created_at);
  // 5) notas do Oráculo/Radar nos negócios (plano do mentor, retomadas, aprendizados)
  const notas = [...await GETTodos(`interactions?select=contact_id,deal_id,created_at,content&content=ilike.*Or%C3%A1culo*`).catch(() => []), ...await GETTodos(`interactions?select=contact_id,deal_id,created_at,content&content=ilike.*Radar*`).catch(() => [])];
  const semContato = [...new Set(notas.filter(n => !n.contact_id && n.deal_id).map(n => n.deal_id))], dc = {};
  for (const lote of chunks(semContato, 80)) for (const d of await GET(`deals?select=id,contact_id&id=in.(${lote.join(',')})`).catch(() => [])) dc[d.id] = d.contact_id;
  for (const n of notas) { const cid = n.contact_id || dc[n.deal_id]; if (cid) participou({ contact_id: cid }, /Mentor/i.test(n.content) ? 'plano do mentor ao closer' : 'nota do Oráculo', n.created_at); }
  partSuja = true; gravarParticipacao(); globalThis.__backfillPart = false;
  return { antes, depois: Object.keys(participacao).length, mensagens: nMsg, conversas: nConv, disparos: nDisp, atividades: acts.length, notas: notas.length };
}
async function enviar(conv, textos, tipo = 'resposta') {
  if (ignorado(conv?.telefone)) { log({ ev: 'envio_bloqueado_numero_david', conversa: conv?.id }); return; } // nunca manda mensagem de lead para os números do David
  if (await numeroNosso(conv?.telefone)) { log({ ev: 'envio_bloqueado_numero_nosso', conversa: conv?.id }); return; } // nem para qualquer número da Place2u (Conexões, oficial)
  if (nomeValido(conv?.nome_contato)) textos = textos.map(t => corrigirSaudacao(t, conv.nome_contato));
  if (!podeEnviarAgora(tipo, conv?.id)) { const e = new Error('ritmo: aguardando a vez'); e.ritmo = true; throw e; }
  if (!conv.contact_id) await garantirContato(conv).catch(e => log({ ev: 'erro_contato', conversa: conv.id, erro: String(e).slice(0, 150) }));
  participou(conv, quemChamou()); // toda conversa em que o Oráculo fala tem contato antes do envio; se o CRM falhar aqui, a mensagem sai assim mesmo
  if (conv.viaOutro) { // número da conversa fora do ar → vai pelo número ativo, como nova conversa no mesmo telefone
    const n = await numeroParaNova(); if (!n || n.id === conv.numero_id) { const e = new Error('número fora do ar'); e.ritmo = true; throw e; }
    estado.aviso_numero ||= {}; const chaveAviso = `${conv.telefone}|${n.id}`, avisar = !estado.aviso_numero[chaveAviso]; // 1ª mensagem por um número novo: avisa que é outro número da Place2u
    const comAviso = t => avisar ? `${nomeValido(conv?.nome_contato) ? primeiroNomeDe(conv.nome_contato) + ', ' : ''}aqui é o ${CFG.remetente.split(',')[0]}, da Place2u. Tô te chamando por outro número nosso pra facilitar o atendimento.\n\n${t}` : t;
    for (const t0 of textos.slice(0, 1)) { const t = comAviso(t0); let res; try { res = await crm({ numero_id: n.id, telefone: conv.telefone, contact_id: conv.contact_id || null, texto: t, ...(['resposta', 'confirmacao'].includes(tipo) ? { __resposta: true } : {}) }); if (avisar) { estado.aviso_numero[chaveAviso] = Date.now(); salvar(); } } catch (e) { contaErro(e, n.nome); throw e; } if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(res?.conversa_id || conv.id, tipo); }
    log({ ev: 'resposta_via_outro_numero', conversa: conv.id, numero: n.nome }); return;
  }
  let n = 0;
  for (const t of textos.slice(0, 2)) {
    if (n++ > 0) await new Promise(r => setTimeout(r, 60_000 + Math.random() * 30_000)); // 2ª mensagem (só confirmação) após 60–90 s
    if (!AUTOTESTE && !SIMULAR && CFG.digitaCps > 0) await new Promise(r => setTimeout(r, Math.min(CFG.digitaMaxS, 4 + String(t).length / CFG.digitaCps * (0.8 + Math.random() * 0.4)) * 1000)); // tempo de digitar como uma pessoa (DIGITA_CPS letras/s, teto DIGITA_MAX_S)
    let res; try { res = await crm({ conversa_id: conv.id, texto: t, ...(['resposta', 'confirmacao'].includes(tipo) ? { __resposta: true } : {}) }); } catch (e) { if (!conv.numero_id || numerosEstado[conv.numero_id] === 'open') contaErro(e); throw e; }
    if (res?.wa_id) estado.meus_wa[res.wa_id] = 1;
    marcarEnvio(conv.id, tipo);
  }
}
async function enviarMidia(conversaId, arquivo, legenda = '') {
  const b64 = fs.readFileSync(arquivo).toString('base64');
  const nome = path.basename(arquivo), mime = nome.endsWith('.png') ? 'image/png' : nome.endsWith('.jpg') || nome.endsWith('.jpeg') ? 'image/jpeg' : 'application/octet-stream';
  const variantes = [
    { conversa_id: conversaId, texto: legenda, midia: { base64: `data:${mime};base64,${b64}`, nome, tipo: 'imagem', mime } }, // o que o CRM aceita (vai primeiro)
    { conversa_id: conversaId, texto: legenda, midia: { base64: b64, nome, mime } },
    { conversa_id: conversaId, texto: legenda, midia: { dados: b64, nome, mime, tipo: 'imagem' } },
  ];
  let ultimoErro;
  for (const body of variantes) {
    try { const r = await crm(body); if (r?.wa_id) estado.meus_wa[r.wa_id] = 1; marcarEnvio(conversaId); log({ ev: 'midia_ok', conversa: conversaId, arquivo: nome, formato: Object.keys(body.midia).join(',') }); return r; }
    catch (e) { ultimoErro = e; log({ ev: 'midia_tentativa', formato: Object.keys(body.midia).join(','), erro: String(e).slice(0, 200) }); }
  }
  throw ultimoErro;
}
async function alertar(texto, telefones = [CFG.alerta]) {
  if (CFG.silenciarTime) { const doTime = new Set([...Object.values(CFG.closerFones || {}), ...Object.values(CFG.closerFonesAlt || {}), ...Object.values(CFG.timeFones || {})].filter(Boolean).flatMap(t => variantesTel(normTel(t)))); const antes = telefones.length; telefones = telefones.filter(t => t && !variantesTel(normTel(t)).some(v => doTime.has(v)) || variantesTel(normTel(t || '')).some(v => variantesTel(normTel(CFG.alerta || '')).includes(v))); if (antes && !telefones.length) { log({ ev: 'mensagem_time_silenciada', trecho: String(texto).slice(0, 80) }); return 0; } } // o Oráculo não manda WhatsApp para closers e SDRs // avisos internos (David, vendedores; pagamento também vai pro Ricardo). Devolve quantos saíram
  if (SIMULAR) return 0;
  let ok = 0;
  try {
    const ns = (await GET('whatsapp_numeros?select=id,nome,estado,telefone&ativo=eq.true')).filter(x => !/oficial/i.test(x.nome || '')); // número oficial (API da Meta) só inicia conversa com modelo aprovado: aviso interno nunca sai por ele
    const ns2 = ns.filter(x => !(/gabi/i.test(x.nome || '') && /closer/i.test(x.nome || ''))), n = ns2.find(x => x.estado === 'open' && norm(x.nome) !== norm(CFG.numeroNome)) || ns2.find(x => x.estado === 'open') || ns.find(x => x.estado === 'open') || ns[0]; const viaCloser = n && /gabi/i.test(n.nome || '') && /closer/i.test(n.nome || '');
    const partes = []; { let resto = String(texto); while (resto.length > 3800) { let k = resto.lastIndexOf('\n\n', 3800); if (k < 1500) k = resto.lastIndexOf('\n', 3800); if (k < 1500) k = 3800; partes.push(resto.slice(0, k).trim()); resto = resto.slice(k).trim(); } if (resto) partes.push(resto); } // WhatsApp: máx. 4000 caracteres por mensagem
    telefones = telefones.filter(Boolean).map(t => n?.telefone && env.ALERTA_TELEFONE_ALT && variantesTel(normTel(t)).some(v => variantesTel(normTel(n.telefone)).includes(v)) ? env.ALERTA_TELEFONE_ALT : t); // o único número no ar é o próprio destino (David Pessoal): o aviso vai para o outro número do David
    for (const tel of telefones.filter(Boolean)) { try { if (n) { for (const [i, pt] of partes.entries()) { await crm({ numero_id: n.id, telefone: tel, contact_id: null, texto: pt, ...(viaCloser && variantesTel(normTel(tel)).some(v => variantesTel(normTel(CFG.alerta || '')).includes(v)) ? { __interno: true } : {}) }); if (i < partes.length - 1) await new Promise(r => setTimeout(r, 1500)); } ok++; } } catch (e) { log({ ev: 'erro_alerta', telefone: tel, erro: String(e).slice(0, 150) }); } }
  } catch (e) { log({ ev: 'erro_alerta', erro: String(e) }); }
  return ok;
}

// ---------- negócio + campos no CRM ----------
let meuNome = null;
async function nomeDoUsuario() {
  if (meuNome) return meuNome;
  try { const u = await FN('list-users', {}); const arr = Array.isArray(u) ? u : (u.users || u.data || []); meuNome = arr.find(x => x.id === sessao.user_id)?.name || CFG.remetente.split(',')[0]; } catch { meuNome = CFG.remetente.split(',')[0]; }
  return meuNome;
}
async function POST(p, body, prefer = 'return=representation') {
  const r = await fetch(`${CFG.url}/rest/v1/${p}`, { method: 'POST', headers: { ...(await hdr()), Prefer: prefer }, body: JSON.stringify(body) });
  const t = await r.text(); if (!r.ok) throw new Error(`POST ${p.split('?')[0]} → ${r.status} ${t.slice(0, 200)}`);
  try { return JSON.parse(t); } catch { return t; }
}
async function PATCH(p, body) {
  const r = await fetch(`${CFG.url}/rest/v1/${p}`, { method: 'PATCH', headers: await hdr(), body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`PATCH ${p.split('?')[0]} → ${r.status} ${(await r.text()).slice(0, 200)}`);
}
// ---------- Consultoria direta (até 7 mil, sem outro negócio): ensina, vende e gera o link de pagamento no próprio CRM ----------
function avisoVenda(convId) {
  const v = estado.vendas?.[convId]; if (!v) return '';
  if (v.status === 'paid') return ` PAGAMENTO JÁ CONFIRMADO (${v.produto}, ${v.meses} mês(es)): não venda de novo; conduza o início (link da conta, produto que mais vende, agenda da 1ª chamada).`;
  if (v.enviado) return ` JÁ EXISTE LINK ENVIADO (${v.meses} mês(es), ${v.valor_mes}/mês, ${v.forma}, vale 7 dias): não gere outra venda; ajude a concluir o pagamento ou tire dúvidas.`;
  if (CFG.mpProducao) return ` VENDA JÁ REGISTRADA (${v.meses} mês(es), ${v.valor_mes}/mês, ${v.forma}); o LINK VAI ANEXADO AUTOMATICAMENTE ao fim desta resposta: não gere outra venda, não diga que vai mandar depois, apenas introduza ("segue o link").`;
  return ` VENDA JÁ REGISTRADA (${v.meses} mês(es), ${v.valor_mes}/mês, ${v.forma}); o David vai mandar o link pessoalmente: não gere outra venda, não prometa link de novo, só mantenha o lead aquecido.`;
}
function faixaDoLead(ctx) { // direta (ate 7 mil) | assessoria (7 a 40 mil) | consultoria40k (acima de 40 mil) | null
  const f = norm(ctx.campos?.['Faturamento mensal?'] || ctx.empresa?.estimated_revenue || '');
  if (!f) return null;
  if (f === norm('Até R$ 7.000') || /^ate r?\$? ?7 ?mil?$/.test(f)) return 'direta';
  if (/^r\$ ?7 mil/.test(f)) return 'assessoria';
  if (/40 mil|100 mil|300 mil|1 milh|acima/.test(f)) return 'consultoria40k';
  return null;
}
function vendaPermitida(ctx, r) { // oferta só na faixa dela (direta respeita o kill switch e as exclusões)
  const o = r.venda?.oferta; if (!o) return false;
  if (o === 'assessoria_pacote') return faixaDoLead(ctx) === 'assessoria';
  if (o === 'consultoria_40k_pacote') return faixaDoLead(ctx) === 'consultoria40k';
  return !!OFERTAS[o] && modoConsultoria(ctx);
}
// ---------- conhecimento por conversa: perfil do CRM + no máximo 1 resumo do digest por turno (quem testa é --autoteste-conhecimento) ----------
const TETO_RESUMO = 10_000;
const cacheArq = {}; // caminho -> { m: mtime, txt }: relê só quando o arquivo muda, então resumo novo vale sem reiniciar
function lerArq(arq) { // arquivo que não existe devolve '' sem erro
  try { const m = fs.statSync(arq).mtimeMs; if (cacheArq[arq]?.m !== m) cacheArq[arq] = { m, txt: fs.readFileSync(arq, 'utf8') }; return cacheArq[arq].txt; } catch { return ''; }
}
const cortarResumo = txt => txt.split(/^## (?:Divergências|Lacunas|O que ainda não está documentado)/m)[0].trim().slice(0, TETO_RESUMO); // divergências e lacunas são nota interna: nunca vão ao prompt
// ponytail: escolha por palavra, a primeira regra que bate ganha (assunto específico antes de canal). Se errar muito, trocar por pontuação.
const REGRAS_RESUMO = [
  ['cadencia-e-retomada.md', /\bsumi\b|sumido|desculpa a demora|demorei|faltei|perdi a reuniao|nao consegui (entrar|participar|comparecer)|esqueci da reuniao|remarcar/],
  ['tecnico-catalogo-erp-conta.md', /\berp\b|integra[cd]|\bbling\b|\btiny\b|cadastr|catalogo|conta (foi |esta |ta )?(bloquead|suspens|banid)|bloquearam/],
  ['processo-cs.md', /como funciona depois|depois (que|de) (eu )?(fech|contrat|assin|pag)|onboarding|quanto tempo|o que (eu )?(preciso|tenho que) (mandar|enviar)/],
  ['qualificacao-icp.md', /sou pequeno|(to|estou) comecando|serve (pra|para) (mim|quem)|funciona (pra|para) (mim|quem)|meu tamanho|faturo pouco|vendo pouco|\bsou mei\b/],
  // frameworks de ensino (micro-aula; 1 por turno)
  ['fw-ads-diagnostico.md', /\bads\b|\bacos\b|\broas\b|\bctr\b|impress(ao|oes)|cliques?\b|campanha|nao converte|queimando verba|trafego pago/],
  ['fw-precificacao.md', /precific|\bmargem\b|\bmarkup\b|quanto cobrar|nao sobra|dando prejuizo|concorrente mais barato/],
  ['fw-pesquisa-mercado.md', /pesquisa de mercado|vale a pena (entrar|lancar|vender)|o que vender|validar (produto|nicho)|sazonalidade/],
  ['fw-estrategia-crescimento.md', /\bansoff\b|\bbcg\b|curva abc|estagnad|vendas paradas|crescer mais|escalar|novo canal|diversific/],
  ['fw-ciclos-operacao.md', /giro de estoque|ruptura|reposicao|capital de giro|fluxo de caixa|caixa apertado|lote minimo|prazo (de )?(recebimento|pagamento)/],
  ['fw-metodo-place-aida.md', /metodo place|\bp\.?l\.?a\.?c\.?e\b|\baida\b|\bradar\b|como (voces|vcs) trabalham|qual (e )?o metodo/],
  ['tecnico-outros-canais.md', /shopee|shopi|amazon|tik ?tok|magalu|magazine luiza/],
  ['tecnico-mercado-livre.md', /mercado ?livre|\bml\b|\bmeli\b/],
];
function trilhaCombo(textoLead, convId) { // frameworks combinados: cada tema reúne 2 a 4 micro-aulas em ordem; o lead percorre uma por vez (avança quando ele manda uma fala nova)
  let combos = []; try { combos = JSON.parse(lerArq(path.join(CONH, 'frameworks-combos.json')) || '[]'); } catch { return ''; }
  const t = norm(textoLead); if (!t.trim()) return '';
  const casa = combos.find(c => { try { return new RegExp(c.regex).test(t); } catch { return false; } }), h = crypto.createHash('md5').update(t).digest('hex').slice(0, 10);
  if (!convId || typeof estado === 'undefined' || !estado) return casa?.trilha?.[0] || ''; // teste offline ou sem conversa: sempre o primeiro passo
  estado.fw_trilha ||= {}; const st = estado.fw_trilha[convId];
  const existe = a => !!lerArq(path.join(CONH, 'digest', a));
  if (st && (!casa || casa.nome === st.nome)) { // trilha em andamento (mesmo tema ou fala sem tema novo): avança um passo quando a fala mudou
    const c = combos.find(x => x.nome === st.nome); if (!c) { delete estado.fw_trilha[convId]; return ''; }
    if (st.ens) { delete st.ens; st.h = h; if (!AUTOTESTE) salvar(); return st.i < c.trilha.length && existe(c.trilha[st.i]) ? c.trilha[st.i] : ''; } // primeira resposta à aula proativa: mesma aula, sem avançar
    if (st.h !== h && Date.now() - st.t > 20 * 3600_000) { st.i = Math.min(st.i + 1, c.trilha.length); st.h = h; st.t = Date.now(); if (!AUTOTESTE) salvar(); } // um passo por dia no máximo: ensina pouco
    return st.i < c.trilha.length && existe(c.trilha[st.i]) ? c.trilha[st.i] : '';
  }
  if (casa && (!st || casa.nome !== st.nome)) { estado.fw_trilha[convId] = { nome: casa.nome, i: 0, h, t: Date.now() }; if (!AUTOTESTE) salvar(); return existe(casa.trilha[0]) ? casa.trilha[0] : ''; }
  return '';
}
function escolherResumo(textoLead, temReuniao, convId = null) { // devolve o nome de 1 arquivo do digest, ou ''
  const comb = trilhaCombo(textoLead, convId); if (comb) return comb; // trilha combinada tem prioridade; depois as regras fixas e as automáticas
  const t = norm(textoLead); let r = REGRAS_RESUMO.find(([, re]) => re.test(t));
  if (!r) { try { const auto = JSON.parse(lerArq(path.join(CONH, 'frameworks-auto.json')) || '[]'); const x = auto.find(f => { try { return new RegExp(f.regex).test(t) && lerArq(path.join(CONH, 'digest', f.arquivo)); } catch { return false; } }); if (x) r = [x.arquivo]; } catch {} } // frameworks criados pela análise das dores (conhecimento/frameworks-auto.json); só quando nenhuma regra fixa casa
  return r ? r[0] : (temReuniao ? 'processo-closer.md' : ''); // processo-closer só com reunião já marcada e sem outro assunto na fala
}
const chaveFaixa = s => (norm(s).replace(/\.000/g, '').match(/\d+/g) || []).join('-'); // 'R$ 7 Mil a R$ 40 Mil' e '7 a 40 mil' viram '7-40'
function secaoPerfil(md, canal, faturamento) { // só a seção "## <canal> · <faixa>" do lead, sem a linha de valores
  const c = norm(canal), varios = [/mercado ?livre|\bml\b/, /shopee/, /amazon/, /tik ?tok/, /magalu/].filter(re => re.test(c)).length > 1;
  const nomeCanal = varios || /multi/.test(c) ? 'multicanal' : /shopee/.test(c) ? 'shopee' : /mercado ?livre|\bml\b/.test(c) ? 'mercado livre' : '';
  const fx = chaveFaixa(faturamento); if (!nomeCanal || !fx) return '';
  const sec = md.split(/^## /m).slice(1).find(x => { const [cn, f] = x.split('\n')[0].split('·'); return norm(cn).trim() === nomeCanal && chaveFaixa(f || '') === fx && /^ate/.test(norm(f || '').trim()) === /^ate/.test(norm(faturamento).trim()); });
  return sec ? '## ' + sec.split('\n').filter(l => !/\*\*Comprou:\*\*|Valor mediano|ticket mensal/i.test(l)).join('\n').trim() : ''; // valores ficam de fora: preço só sai para lead quente, pela regra da faixa
}
const fwDoTurno = {}; // conversa -> framework (arquivo do digest) usado na resposta em curso: a imagem dele vai junto
// imagem do framework na conversa: cada desenho uma vez por lead, até FW_IMG_DIA por dia; não disputa a trava de 1 imagem a cada 20 h dos cards
function podeImagemFw(convId, fw) { const l = (estado.fw_img_lead ||= {})[convId] || []; if (CFG.modoCuidado && l.some(x => Date.now() - x.t < 48 * 3600_000)) return false; /* modo cuidado: no máximo 1 imagem a cada 2 dias por lead */ return !!IMG_FW?.[fw] && !l.some(x => x.fw === fw) && l.filter(x => Date.now() - x.t < 864e5).length < CFG.fwImgDia; }
// ordem padrão quando a fala não aponta um tema: começa pelo que mais destrava o perfil e não repete o que o lead já viu
const FW_ORDEM = { ate7: ['fw-precificacao.md', 'fwb-lucro-por-pedido.md', 'fwa-comecar-do-zero.md', 'fwa-anuncio-sem-conversao.md', 'fwc-roas-equilibrio.md', 'fwb-curva-abc-margem.md', 'fwb-foco-pouco-e-ordem.md', 'fw-metodo-place-aida.md', 'fwb-cobertura-reposicao.md', 'fw-pesquisa-mercado.md'],
  geral: ['fw-metodo-place-aida.md', 'fwb-foco-pouco-e-ordem.md', 'fwb-curva-abc-margem.md', 'fwc-roas-equilibrio.md', 'fwb-cobertura-reposicao.md', 'fwd-ciclo-de-caixa.md', 'fw-estrategia-crescimento.md', 'fwd-gargalo-ao-escalar.md', 'fwd-reinvestimento.md', 'fwb-medir-antes-depois.md', 'fw-precificacao.md', 'fwd-conversao-benchmark.md'] };
function frameworkPadrao(ctx, convId) {
  const fat = norm(ctx?.campos?.['Faturamento mensal?'] || ctx?.empresa?.estimated_revenue || ''), ate7 = /ate|7\.?000|7 mil/.test(fat) && !/40|100|300|milh/.test(fat);
  const vistos = new Set(estado.fw_usados?.[convId] || []), lista = FW_ORDEM[ate7 ? 'ate7' : 'geral'].filter(f => lerArq(path.join(CONH, 'digest', f)));
  return lista.find(f => !vistos.has(f)) || lista[(vistos.size) % Math.max(1, lista.length)] || '';
}
function blocoConhecimento(ctx, canal, textoLead, temReuniao = false, convId = null) {
  const perfil = secaoPerfil(lerArq(path.join(CONH, 'crm', 'ganhos-por-perfil.md')), canal, ctx.campos?.['Faturamento mensal?'] || ctx.empresa?.estimated_revenue || '');
  const tema = escolherResumo(textoLead, temReuniao, convId), sempre = CFG.frameworkSempre && convId && !AUTOTESTE && typeof estado !== 'undefined';
  const sentido = !(tema && /^fw/.test(tema)) && convId ? fwSemantico(convId) : null;
  const arq = tema && /^fw/.test(tema) ? tema : (sentido || (sempre ? frameworkPadrao(ctx, convId) : '')), apoio = tema && !/^fw/.test(tema) ? tema : ''; // framework da vez (do tema ou da ordem padrão) + referência de processo, se a fala pedir
  const resumo = arq ? cortarResumo(lerArq(path.join(CONH, 'digest', arq))) : '', resumoApoio = apoio ? cortarResumo(lerArq(path.join(CONH, 'digest', apoio))).slice(0, 1500) : '';
  if (convId) { fwDoTurno[convId] = arq || null; fwFonte[convId] = !arq ? null : tema === arq ? 'tema' : sentido === arq ? 'sentido' : 'ordem'; }
  const vaiCarrossel = !AUTOTESTE && convId && arq && typeof estado !== 'undefined' && temCarrossel(arq) && podeCarrossel(convId, arq);
  const vaiDesenho = !vaiCarrossel && !AUTOTESTE && convId && CFG.imagemIA && arq && typeof estado !== 'undefined' && podeImagemFw(convId, arq);
  return (perfil ? `## Quem já comprou com este perfil (INTERNO: use para entender dor e objetivo, nunca cite número nem diga que é estatística)\n${perfil}\n\n` : '')
    + (resumoApoio ? `## Referência de processo (${apoio}; use só o que responde à fala dele)\n${resumoApoio}\n\n` : '')
    + (resumo ? `## FRAMEWORK DESTA RESPOSTA (${arq})\n${resumo}\n${sempre ? `OBRIGATÓRIO nesta resposta (salvo se o lead pediu pausa, confirmou a reunião, pediu para parar ou pediu um humano): 1) identifique a dúvida real dele, mesmo implícita (se ele só cumprimentou ou perguntou preço, a dúvida é "como a Place2u resolve isso pra mim"); 2) responda essa dúvida ensinando ESTE framework por texto, de forma completa: o nome, pra que serve, os passos ou a fórmula (use a micro-aula acima) e como fica no caso DELE, com os números dele se houver; 3) feche com UMA pergunta que leve ao próximo passo. Parágrafos curtos de 1 a 2 linhas, até ~1.000 caracteres, linguagem simples, sem jargão sem explicar.\n` : ''}${vaiCarrossel ? `IMAGEM: logo depois desta resposta vai um CARROSSEL (sequência de imagens estilo post) ensinando este framework passo a passo. Explique por texto e diga algo natural como "te mandei aqui embaixo o passo a passo em imagens, salva aí". Não repita o carrossel inteiro no texto.\n` : ''}${vaiDesenho ? `IMAGEM: logo depois desta resposta vai um desenho do framework "${IMG_FW[arq][0]}". Se for explicar esse framework agora, explique em 1 mensagem e diga algo natural como "te mando o desenho aqui embaixo pra ficar mais fácil". Não descreva a imagem inteira.\n` : ''}\n` : '');
}
function autotesteConhecimento() { // node oraculo.mjs --autoteste-conhecimento (offline: sem rede, sem .env, sem estado.json; não grava nada)
  let n = 0; const ok = (c, m) => { if (!c) throw new Error('FALHOU: ' + m); n++; console.log('  ok  ' + m); };
  const frases = [['Eu vendo na Shopee e quero entrar no TikTok', 'tecnico-outros-canais.md'], ['tenho loja na Magalu', 'tecnico-outros-canais.md'], ['minha conta no Mercado Livre caiu de reputação', 'tecnico-mercado-livre.md'],
    ['uso o Bling, tem integração?', 'tecnico-catalogo-erp-conta.md'], ['minha conta foi bloqueada', 'tecnico-catalogo-erp-conta.md'], ['e como funciona depois que eu fechar?', 'processo-cs.md'], ['o que preciso mandar pra vocês?', 'processo-cs.md'],
    ['quanto tempo leva pra ver resultado', 'processo-cs.md'], ['desculpa a demora, acabei não respondendo', 'cadencia-e-retomada.md'], ['não consegui entrar na reunião ontem', 'cadencia-e-retomada.md'],
    ['sou pequeno ainda, será que serve pra mim?', 'qualificacao-icp.md'], ['bom dia', '']];
  for (const [f, esp] of frases) ok(escolherResumo(f, false) === esp, `1. "${f}" -> ${esp || 'nenhum resumo'}`);
  for (const [f, esp] of [['meu ads gasta muito e nao converte', 'fw-ads-diagnostico.md'], ['nao sei precificar, minha margem some', 'fw-precificacao.md'], ['vale a pena entrar nesse nicho? quero pesquisa de mercado', 'fw-pesquisa-mercado.md'], ['minhas vendas estao paradas, quero escalar', 'fw-estrategia-crescimento.md'], ['meu capital de giro esta apertado', 'fw-ciclos-operacao.md'], ['qual o metodo place de voces?', 'fw-metodo-place-aida.md']]) ok(escolherResumo(f, false) === esp, `1c. "${f}" -> ${esp}`);
  for (const f of ['ads','precificacao','pesquisa-mercado','estrategia-crescimento','ciclos-operacao','metodo-place-aida']) { const n2 = (lerArq(path.join(CONH, 'digest', (f==='ads'?'fw-ads-diagnostico':'fw-'+f)+'.md')) || '').length; ok(n2 > 500 && n2 <= 3800, `1d. fw-${f} existe e cabe no limite (${n2})`); }
  for (const [f, esp] of [['to vendendo zero a zero', 'fw-precificacao.md'], ['nunca vendi online, sou iniciante', 'fwa-comecar-do-zero.md'], ['ja contratei tres assessorias e nao tive retorno', 'fw-posicionamento-autoridade.md'], ['ola, tudo bem?', '']]) ok(escolherResumo(f, false) === esp, `1e. frameworks criados da análise: "${f}" -> ${esp || 'nenhum'}`);
  for (const [f, esp] of [['meu estoque acabou de novo', 'fwb-cobertura-reposicao.md'], ['qual produto campeao vale empurrar?', 'fwb-curva-abc-margem.md'], ['nao sei se funcionou a mudanca no titulo', 'fwb-medir-antes-depois.md']]) ok(escolherResumo(f, false) === esp, `1f. place sprints: "${f}" -> ${esp}`);
  { estado.fw_trilha = {}; const e1 = () => estado.fw_trilha.T1;
    ok(escolherResumo('minha margem some', false, 'T1') === 'fw-precificacao.md', '1g. trilha de margem começa pela precificação');
    ok(escolherResumo('entendi, continua', false, 'T1') === 'fw-precificacao.md', '1h. mesma conversa no mesmo dia: não avança (ensina pouco)');
    e1().t -= 21 * 3600_000; ok(escolherResumo('ok, e agora?', false, 'T1') === 'fwb-lucro-por-pedido.md', '1i. no dia seguinte, com fala nova: passo 2 (lucro por pedido)');
    for (const [fala, esp, rot] of [['mais uma coisa', 'fwd-ciclo-de-caixa.md', '1j. passo 3 alterna para o ciclo de caixa'], ['ah sim', 'fwc-roas-equilibrio.md', '1k. passo 4: ROAS de equilíbrio'], ['e agora', 'fwd-reinvestimento.md', '1k1. passo 5: reinvestimento'], ['certo', 'fwb-curva-abc-margem.md', '1k2. passo 6: curva ABC x margem'], ['entendi', 'fw-posicionamento-autoridade.md', '1k3. passo 7: por que a Place2u (fecho)']]) { e1().t -= 21 * 3600_000; ok(escolherResumo(fala, false, 'T1') === esp, rot); }
    e1().t -= 21 * 3600_000; ok(escolherResumo('obrigado', false, 'T1') === '', '1l. trilha terminou: volta ao normal');
    ok(escolherResumo('meu ads nao da retorno', false, 'T2') === 'fw-ads-diagnostico.md' && escolherResumo('qual roas devo usar? ads', false, null) === 'fw-ads-diagnostico.md', '1m. trilha de Ads começa pelo diagnóstico do funil'); estado.fw_trilha = {}; }
  ok(escolherResumo('ok, combinado', true) === 'processo-closer.md' && escolherResumo('ok, combinado', false) === '', '2. processo-closer só entra com reunião já marcada');
  ok(escolherResumo('vendo na shopee', true) === 'tecnico-outros-canais.md', '2b. com reunião marcada, o assunto da fala ainda ganha (1 resumo só)');
  ok(cortarResumo('x'.repeat(20_000)).length === TETO_RESUMO, '3. teto de 10.000 caracteres por resumo');
  const c = cortarResumo('# Título\ncorpo útil\n\n## Divergências das fontes (não usar na conversa)\nsegredo\n\n## Lacunas\nfalta');
  ok(c.includes('corpo útil') && !/Diverg|segredo|Lacunas/.test(c), '4. corta a partir de "Divergências das fontes"');
  ok(!cortarResumo('corpo\n\n## Lacunas (não documentado)\nfalta').includes('falta'), '4b. corta também a seção de lacunas quando ela vem sozinha');
  ok(lerArq(path.join(CONH, 'digest', 'nao-existe-xyz.md')) === '', '5. arquivo ausente devolve vazio, sem erro');
  const md = '# Ganhos\n\nintro\n\n## Shopee · 7 a 40 mil\n\n- **Base:** 18 ganhos.\n- **Comprou:** Consultoria 10. Valor mediano R$ 4.800, ticket mensal mediano R$ 1.780.\n- **Dores:** vendas paradas\n\n## Mercado Livre · Até 7 mil\n\n- **Base:** 9\n- **Comprou:** X. Valor mediano R$ 1.000.\n\n## Multicanal · 7 a 40 mil\n\n- **Base:** 13\n';
  const s = secaoPerfil(md, 'Shopee', 'R$ 7 Mil a R$ 40 Mil');
  ok(s.startsWith('## Shopee · 7 a 40 mil') && s.includes('vendas paradas') && !s.includes('Mercado Livre'), '6. cola só a seção do perfil do lead');
  ok(!/Comprou|Valor mediano|R\$/.test(s), '7. tira a linha de valores do perfil');
  ok(secaoPerfil(md, 'Mercado Livre', 'Até R$ 7.000').startsWith('## Mercado Livre · Até 7 mil') && secaoPerfil(md, 'Mercado Livre, Shopee', 'R$ 7 Mil a R$ 40 Mil').startsWith('## Multicanal'), '8. faixa "Até R$ 7.000" e lead em dois canais (Multicanal)');
  ok(secaoPerfil(md, 'Amazon', 'R$ 7 Mil a R$ 40 Mil') === '' && secaoPerfil(md, 'Shopee', '') === '' && secaoPerfil(md, 'Shopee', 'Acima de R$ 1 Milhão') === '', '9. perfil sem seção, sem faturamento ou sem canal: não cola nada');
  const b = blocoConhecimento({ campos: { 'Faturamento mensal?': 'R$ 7 Mil a R$ 40 Mil' } }, 'Shopee', 'uso o Tiny');
  ok(typeof b === 'string' && (b.match(/^## Referência para este assunto/gm) || []).length <= 1 && !/Divergências das fontes|Valor mediano/.test(b) && b.length <= TETO_RESUMO + 3000, `10. bloco real com os arquivos do disco: no máximo 1 resumo, sem divergências nem valores (${b.length} caracteres)`);
  ok(blocoConhecimento({}, '', 'oi') === '', '11. sem perfil e sem assunto: bloco vazio');
  if (cases.some(c => c.oficial)) { // cases oficiais (planilha): vêm na frente quando servem, com vídeo e sem nome inventado
    const [c1] = escolherCases('vendo camiseta estampada na shopee e as vendas estão paradas', 'moda camisetas', 'Shopee', 4);
    ok(c1.oficial && /^moda$/i.test(c1.nicho) && /shopee/i.test(c1.canal) && /estampad/i.test(c1.conquista) && /instagram\.com\/reel/.test(c1.link || ''), `camiseta estampada na Shopee recebe o case oficial das estampadas, com vídeo (${c1.resultado})`);
    const [c2] = escolherCases('vendo suplemento encapsulado no mercado livre', 'suplementos encapsulados', 'Mercado Livre', 4);
    ok(c2.oficial && c2.cliente === 'Nutriage', `suplemento no Mercado Livre recebe a Nutriage oficial (${c2.resultado})`);
    const l = linhaCase(c1); ok(/CASE OFICIAL/.test(l) && /NÃO cite nome/.test(l) && !/\(case \d+\)/.test(l), 'case oficial anônimo vai ao prompt sem o rótulo interno e com a regra de não inventar nome');
    const div = cases.find(c => c.oficial && c.alerta); ok(!div || !/800/.test(div.conquista), 'case com divergência não leva o número em dúvida');
  }
  console.log(`\nAUTOTESTE DO CONHECIMENTO: ${n} verificações passaram, nenhuma falhou.`);
}

function blocoFaixa(ctx, convId) {
  const fx = faixaDoLead(ctx); if (!fx || fx === 'direta') return '';
  const v = estado.vendas?.[convId]; if (v?.status === 'paid') return '';
  const brlI = n => Math.round(n).toLocaleString('pt-BR');
  const m1 = fx === 'assessoria' ? CFG.assMin1 : CFG.c40Min1, m2 = fx === 'assessoria' ? CFG.assMin2 : CFG.c40Min2;
  const regras = `## FAIXA ${fx === 'assessoria' ? 'ASSESSORIA (faturamento de R$ 7 a 40 mil)' : 'CONSULTORIA ACIMA DE R$ 40 MIL'}
REGRAS QUE VALEM PARA ESTA FAIXA:
- SÓ PACOTE DE 6 A 12 MESES, fechado pelo WhatsApp. Nunca ofereça mês avulso nem trimestre. Se ele quiser menos de 6 meses, ou o preço travar e ele não aceitar o pacote, mande pra reunião com o especialista (2 horários).
- PREÇO SÓ NO FIM: primeiro conscientize (diagnóstico, o que está deixando dinheiro na mesa, o processo, um passo por vez). Valor só quando ele estiver QUENTE e você sentir que ele vai fechar. Nunca antes.
- MÍNIMO MENSAL: 1 conta R$ ${brlI(m1)} por mês; 2 contas R$ ${brlI(m2)} por mês. Não existe valor abaixo disso.
- PARCELAMENTO: acima de 6 meses, ${CFG.parcelasAcima6}x sem juros. Até 6 meses: à vista (Pix ou cartão).
- Para preencher "venda" use a oferta ${fx === 'assessoria' ? 'assessoria_pacote' : 'consultoria_40k_pacote'}, com meses (6 a 12) e contas (1 ou 2).`;
  const anc = fx === 'consultoria40k' ? `
COMO APRESENTAR O PREÇO (acima de 40 mil): por último, depois de todos os cases. Antes do número, ancore: diga que o investimento já foi cerca de 40% maior antes, e que a condição de Black fecha em R$ ${brlI(m1)} por mês (1 conta) ou R$ ${brlI(m2)} (2 contas). Ancoragem de referência: de R$ ${brlI(m1 * CFG.anchorPct)} por R$ ${brlI(m1)} por mês (1 conta), ou de R$ ${brlI(m2 * CFG.anchorPct)} por R$ ${brlI(m2)} (2 contas). Diga que a gente aprende com quem gera mais de 300 a 500 mil por mês em resultado e com quem já passou de 2 milhões num mês, e que são no mínimo 2 reuniões por mês (analogia do personal).` : `
COMO APRESENTAR A ASSESSORIA: explique o processo em pedaços, antes de qualquer número: 1) diagnóstico da conta e dos anúncios; 2) plano de 90 dias por escrito; 3) execução semanal (títulos, fichas, fotos, preço, Ads e estoque, conforme a conta); 4) reunião com o especialista para revisar o que foi feito e ajustar a rota; 5) relatório de números a cada ciclo. Vá conscientizando, uma etapa por mensagem, sem prometer resultado.`;
  return regras + anc + avisoVenda(convId);
}
function blocoDireta(ctx, convId) {
  const v = estado.vendas?.[convId];
  if (v?.status === 'paid') return `\n\n## CLIENTE DA CONSULTORIA (já pagou: ${v.produto}, ${v.meses} mês(es))\nEle é cliente agora. NÃO venda, NÃO ofereça reunião com especialista, NÃO preencha agendamento nem venda. Onboarding (explique só se ele perguntar ou se ainda não foi dito): ${quandoCSChama()} o Sucesso do Cliente chama ele no WhatsApp, cria o grupo com o time, manda o formulário da loja e marca o kickoff; depois sessões práticas semanais e o pulso semanal com o próximo passo (veja onboarding.md na base). Enquanto isso, peça o link da conta/loja e o produto que mais vende e dê um primeiro direcionamento concreto. Tom de quem já está trabalhando junto.`;
  return modoConsultoria(ctx) ? `\n\n## MODO CONSULTORIA DIRETA (lead fatura até R$ 7 mil e não tem outro negócio conosco)
Aqui você NÃO leva pra reunião de cara: você ensina e conduz. Um passo por mensagem (o que fazer hoje no anúncio, foto, título, preço, frete, reputação), com o jeito de quem já fez isso muitas vezes. Instigue ("faz isso hoje e me conta o que mudou") e mostre case de vendedor pequeno que começou do zero.

PREÇO SÓ PARA QUENTE: só fale valor, parcela ou condição com número quando você classificar este lead como QUENTE nesta mesma resposta. Morno ou frio: nenhum número, só o formato.
As duas ofertas, exatamente com estes números (quando for quente e ele pedir valor ou quiser fechar):
- 1 mês de teste: 7x de R$ 171,42 no cartão.
- Pacote fechado de 4 meses: 7x de R$ 685,71 no cartão.
Não invente outro valor, não faça desconto além destes, não diga "Pix" nem "à vista" nessa modalidade.

COMO EXPLICAR A CONSULTORIA (analogia do acompanhamento estratégico): é como ter um personal. Treino pronto no papel não muda o corpo: alguém precisa olhar a tua execução toda semana e corrigir a carga. A consultoria é esse personal da tua conta: a gente monta o plano, tu executa e eu reviso o que tu fez. Por isso são no mínimo 2 reuniões por mês, com direcionamento estratégico e não só uma aula.

APRENDIZADO: diga que a gente aprende com quem gera mais de 300 a 500 mil por mês em resultado e com quem já passou de 2 milhões num mês, porque é deles que sai o que funciona na prática. Não prometa que ele vai chegar lá.

BLACK COMO PROPOSTA: quando ele estiver QUENTE, interessado e você achar que ele vai fechar (perguntou como começa, prazo, forma de pagamento, qual das duas), ofereça a condição de Black como proposta, pelo nome, com as duas opções. Se ele não sinalizou que vai fechar, não empurre: continue ensinando.
Quando ele escolher uma das duas (e você estiver em quente), preencha "venda" com a oferta escolhida e diga que o link chega em seguida. Nunca escreva que vai mandar o link sem preencher "venda". Não preencha agendamento. Se ele preferir falar com alguém antes, aí sim ofereça a reunião normal (2 horários).${avisoVenda(convId)}` : ''; }
function modoConsultoria(ctx) {
  if (!CFG.consultoriaDireta) return false;
  const fat = norm(ctx.campos?.['Faturamento mensal?'] || ctx.empresa?.estimated_revenue || '');
  return fat === norm('Até R$ 7.000') && !(ctx.outros_negocios > 0) && ctx.negocio?.status !== 'won';
}
async function produtoConsultoria(canal) {
  const ps = await GET('products?select=id,name,value&name=ilike.Consultoria*'); const n = norm(canal || '');
  const pick = k => ps.find(p => norm(p.name).includes(k));
  return (n.includes('mercado') && pick('mercado livre')) || (n.includes('shopee') && pick('shopee')) || (n.includes('amazon') && pick('amazon')) || (n.includes('tik') && pick('tik')) || pick('personalizada') || pick('mercado livre') || ps[0];
}
// Ofertas fixas da consultoria direta (valores fechados pelo David): nunca outro número
const OFERTAS = {
  teste_1_mes: { meses: 1, total: 1200, parcelas: 7, parcela: 171.42, nome: '1 mês de teste' },
  pacote_4_meses: { meses: 4, total: 4800, parcelas: 7, parcela: 685.71, nome: 'pacote fechado de 4 meses' },
};
const brl = n => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
async function produtoAssessoria(canal) {
  const ps = await GET('products?select=id,name,value&name=ilike.Assessoria*'); const n = norm(canal || '');
  const pick = k => ps.find(p => norm(p.name).includes(k));
  return (n.includes('mercado') && pick('mercado livre')) || (n.includes('shopee') && pick('shopee')) || (n.includes('amazon') && pick('amazon')) || (n.includes('tik') && pick('tiktok')) || pick('mercado livre') || ps[0];
}
async function venderPacote(conv, ctx, r) { // assessoria (7 a 40 mil) e consultoria acima de 40 mil: só pacote de 6 a 12 meses, mínimo mensal, parcelas sem juros acima de 6 meses
  const v = r.venda; const e40 = v.oferta === 'consultoria_40k_pacote'; const meses = Math.round(+v.meses);
  const fx = faixaDoLead(ctx); if (fx !== (e40 ? 'consultoria40k' : 'assessoria')) { log({ ev: 'venda_faixa_errada', conversa: conv.id, oferta: v.oferta, faixa: fx }); await alertar(`⚠️ Venda de ${conv.nome_contato} (${conv.telefone}) recusada: oferta ${v.oferta} não bate com a faixa dele. Confira: ${CFG.url}/deal/${ctx.negocio_id || '?'}`); anotar(conv, `Venda recusada: a oferta ${v.oferta} não bate com a faixa de faturamento do lead. Nenhum link gerado.`, { chave: 'venda_recusada|' + diaSP() }); return ''; }
  if (!(meses >= 6 && meses <= 12)) { log({ ev: 'venda_prazo_fora', conversa: conv.id, meses }); await alertar(`⚠️ ${conv.nome_contato} (${conv.telefone}) pediu ${meses || '?'} meses. Pacote só de 6 a 12 meses: não gerei link. Confira: ${CFG.url}/deal/${ctx.negocio_id || '?'}`); anotar(conv, `Venda recusada: pediu ${meses || '?'} meses e o pacote é só de 6 a 12. Nenhum link gerado.`, { chave: 'venda_prazo|' + diaSP() }); return ''; }
  const contas = +v.contas; if (contas !== 1 && contas !== 2) { log({ ev: 'venda_contas_faltando', conversa: conv.id }); await alertar(`⚠️ ${conv.nome_contato} (${conv.telefone}) quer pacote mas não ficou claro se é 1 ou 2 contas. Não gerei link. Confira: ${CFG.url}/deal/${ctx.negocio_id || '?'}`); anotar(conv, 'Venda não gerada: faltou definir se o pacote é para 1 ou 2 contas.', { chave: 'venda_contas|' + diaSP() }); return ''; }
  const mensal = e40 ? (contas === 2 ? CFG.c40Min2 : CFG.c40Min1) : (contas === 2 ? CFG.assMin2 : CFG.assMin1);
  const total = mensal * meses; const parcelas = meses > 6 ? CFG.parcelasAcima6 : 1; const parcela = total / parcelas; const forma = parcelas > 1 ? 'Cartão de crédito' : 'Pix ou cartão à vista';
  const dealId = await garantirNegocio(conv, ctx);
  const canal = r.crm?.marketplace_escolhido || ctx.campos?.['Marketplace escolhido'] || '';
  const prod = e40 ? await produtoConsultoria(canal) : await produtoAssessoria(canal); if (!prod) throw new Error('produto não encontrado');
  const existentes = await GET(`deal_products?select=id,product_id&deal_id=eq.${dealId}`);
  if (existentes.some(x => x.product_id !== prod.id)) throw new Error('negócio já tem outros produtos (proposta do closer?): venda manual');
  for (const dp of existentes) { const d = await fetch(`${CFG.url}/rest/v1/deal_products?id=eq.${dp.id}`, { method: 'DELETE', headers: await hdr() }); if (!d.ok) throw new Error('não consegui limpar deal_products: ' + d.status); }
  await POST('deal_products', { deal_id: dealId, product_id: prod.id, quantity: 1, unit_value: total, final_value: total, position: 0 });
  if (ctx.negocio?.status === 'open') await PATCH(`deals?id=eq.${dealId}`, { value: total }); // negócio perdido continua perdido
  const campos = [['produto_ideal', 'Consultoria'], ['justificativa_produto', `${prod.name.trim()}, ${meses} meses, ${contas} conta(s), R$ ${brl(mensal)} por mês, total R$ ${brl(total)}${parcelas > 1 ? ` em ${parcelas}x sem juros` : ''}. Fechado por ${CFG.assinatura}.`], ['proximos_passos', 'Aguardando pagamento do link; ao pagar, iniciar o onboarding (CS chama).'], ['forma_pagamento', forma]];
  await POST('custom_field_values?on_conflict=entity_id,field_id', campos.filter(([k]) => CRM.campos[k]).map(([k, val]) => ({ user_id: sessao.user_id, entity: 'deal', entity_id: dealId, field_id: CRM.campos[k], value: val })), 'resolution=merge-duplicates,return=minimal').catch(e => log({ ev: 'erro_venda_campos', erro: String(e).slice(0, 150) }));
  const res = await FN('mp-payment-link', { action: 'create', dealId, maxInstallments: parcelas, expiresInDays: 7 });
  const link = res?.link?.init_point || res?.init_point; if (!link) throw new Error('mp-payment-link sem init_point: ' + JSON.stringify(res).slice(0, 200));
  (estado.vendas ||= {})[conv.id] = { deal: dealId, link_id: res?.link?.id || null, link, oferta: v.oferta, meses, valor_mes: mensal, total, parcelas, parcela, forma, contas, produto: prod.name.trim(), status: 'pending', t: Date.now(), enviado: false }; salvar();
  log({ ev: 'venda_link_gerado', conversa: conv.id, deal: dealId, total, oferta: v.oferta, meses, parcelas, producao: CFG.mpProducao });
  if (!CFG.mpProducao) await alertar(`💰 VENDA (link NÃO enviado: MP do CRM em teste) — ${conv.nome_contato} (${conv.telefone}): ${prod.name.trim()}, ${meses} meses, ${contas} conta(s), total R$ ${brl(total)} em ${parcelas}x. Negócio: ${CFG.url}/deal/${dealId}`);
  await planilha({ tipo: 'venda', telefone: conv.telefone, nome: ctx.nome || conv.nome_contato, deal: dealId, produto: prod.name.trim(), oferta: v.oferta, meses, total, parcelas, parcela, enviado: CFG.mpProducao });
  return '';
}
async function venderConsultoria(conv, ctx, r) { // devolve o texto do link para ir NA MESMA mensagem da resposta (1 envio, sem bater no ritmo)
  if (MODO_MANUAL) { log({ ev: 'venda_ignorada_modo_manual', conversa: conv.id }); return ''; }
  const v = r.venda; if (v.oferta === 'assessoria_pacote' || v.oferta === 'consultoria_40k_pacote') return venderPacote(conv, ctx, r); const o = OFERTAS[v.oferta]; if (!o) throw new Error('oferta inválida: ' + v.oferta); const total = o.total; const valorMes = total / o.meses; const forma = 'Cartão de crédito';
  const dealId = await garantirNegocio(conv, ctx);
  const canal = r.crm?.marketplace_escolhido || ctx.campos?.['Marketplace escolhido'] || (r.crm?.ja_vende || [])[0] || '';
  const prod = await produtoConsultoria(canal); if (!prod) throw new Error('produto de consultoria não encontrado');
  const vars = await GET(`product_variations?select=id,name,value&product_id=eq.${prod.id}&order=position`);
  const vari = o.meses === 4 ? vars.find(x => /^4 /i.test(x.name)) : vars.find(x => /recorr|1 m/i.test(x.name)) || vars[0];
  const tabela = vari?.value || prod.value * o.meses;
  const existentes = await GET(`deal_products?select=id,product_id,unit_value&deal_id=eq.${dealId}`); // o link usa o total dos produtos do negócio
  if (existentes.some(x => x.product_id !== prod.id)) throw new Error('negócio já tem outros produtos (proposta do closer?): venda manual');
  for (const dp of existentes) { const d = await fetch(`${CFG.url}/rest/v1/deal_products?id=eq.${dp.id}`, { method: 'DELETE', headers: await hdr() }); if (!d.ok) throw new Error('não consegui limpar deal_products: ' + d.status); }
  await POST('deal_products', { deal_id: dealId, product_id: prod.id, variation_id: vari?.id || null, quantity: 1, unit_value: tabela, final_value: total, position: 0 });
  if (ctx.negocio?.status === 'open') await PATCH(`deals?id=eq.${dealId}`, { value: total }); // negócio perdido continua perdido
  const campos = [['produto_ideal', 'Consultoria'], ['justificativa_produto', `Consultoria direta (Black): ${o.nome}, ${prod.name.trim()}, total R$ ${brl(total)} em 7x de R$ ${brl(o.parcela)} no cartão. Fechado por ${CFG.assinatura}.`], ['proximos_passos', 'Aguardando pagamento do link; ao pagar, iniciar o onboarding (CS chama).']];
  campos.push(['forma_pagamento', forma]);
  await POST('custom_field_values?on_conflict=entity_id,field_id', campos.filter(([k]) => CRM.campos[k]).map(([k, val]) => ({ user_id: sessao.user_id, entity: 'deal', entity_id: dealId, field_id: CRM.campos[k], value: val })), 'resolution=merge-duplicates,return=minimal').catch(e => log({ ev: 'erro_venda_campos', erro: String(e).slice(0, 150) }));
  const res = await FN('mp-payment-link', { action: 'create', dealId, maxInstallments: o.parcelas, expiresInDays: 7 });
  const link = res?.link?.init_point || res?.init_point; if (!link) throw new Error('mp-payment-link sem init_point: ' + JSON.stringify(res).slice(0, 200));
  (estado.vendas ||= {})[conv.id] = { deal: dealId, link_id: res?.link?.id || null, link, oferta: v.oferta, meses: o.meses, valor_mes: valorMes, total, parcelas: o.parcelas, parcela: o.parcela, forma, produto: prod.name.trim(), status: 'pending', t: Date.now(), enviado: false }; salvar();
  log({ ev: 'venda_link_gerado', conversa: conv.id, deal: dealId, total, oferta: v.oferta, parcelas: o.parcelas, producao: CFG.mpProducao });
  await planilha({ tipo: 'venda', telefone: conv.telefone, nome: ctx.nome || conv.nome_contato, deal: dealId, produto: prod.name.trim(), oferta: v.oferta, meses: o.meses, total, parcelas: o.parcelas, parcela: o.parcela, enviado: CFG.mpProducao });
  if (CFG.mpProducao) return textoLink(estado.vendas[conv.id]);
  await alertar(`💰 VENDA DIRETA (link NÃO enviado: Mercado Pago do CRM em modo teste) — ${conv.nome_contato} (${conv.telefone}): ${prod.name.trim()} ${v.meses} mês(es), ${valorMes}/mês ${v.forma}. Link no deal: ${CFG.url}/deal/${dealId}. Ponha MP_PRODUCAO=sim no .env depois de ativar as credenciais de produção.`);
  return '';
}
const textoLink = v => v.parcela
  ? `\n\nAqui tá o teu link: ${v.link}\n${v.produto}${v.meses ? ', ' + (v.meses === 1 ? '1 mês' : v.meses + ' meses') : ''}: ${v.parcelas > 1 ? `${v.parcelas}x de R$ ${brl(v.parcela)} no cartão${v.meses > 6 ? ' sem juros' : ''} (total R$ ${brl(v.total)})` : `R$ ${brl(v.total)} à vista, no Pix ou cartão`}. Vale 7 dias.`
  : `\n\nAqui tá o teu link: ${v.link}\n${v.produto} por ${v.meses} ${v.meses > 1 ? 'meses' : 'mês'}, ${v.valor_mes.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })} por mês${v.forma === 'Pix' ? ' no Pix' : ', no cartão em até 12x'}. Vale 7 dias.`;
async function alertasExternos() { // avisos de outros serviços da casa (Place Parcela): pedidos/alerta-*.json → WhatsApp do David
  if (MODO_MANUAL || SIMULAR) return; const dir = path.join(HERE, 'pedidos'); if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir).filter(x => /^alerta-.*\.json$/.test(x)).sort().slice(0, 5)) {
    const arq = path.join(dir, f); let a; try { a = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch { continue; }
    try { fs.unlinkSync(arq); } catch { continue; } if (a?.texto) { await alertar(String(a.texto).slice(0, 1500)).catch(e => log({ ev: 'erro_alerta_externo', erro: String(e).slice(0, 150) })); log({ ev: 'alerta_externo', trecho: String(a.texto).slice(0, 80) }); }
  }
}
async function pedidosManuais() { // pedidos do David (pedidos/vender-<conversa>.json): gera a venda pelo serviço, com o mesmo código e o mesmo estado
  if (MODO_MANUAL || SIMULAR) return; const dir = path.join(HERE, 'pedidos'); if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir).filter(x => /^vender-/.test(x) && x.endsWith('.json') && !x.includes('.feito'))) {
    const arq = path.join(dir, f); let p; try { p = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch { continue; }
    const fim = (res) => { fs.writeFileSync(arq.replace(/\.json$/, '.feito.json'), JSON.stringify({ ...p, ...res, t: new Date().toISOString() }, null, 1)); fs.unlinkSync(arq); log({ ev: 'pedido_venda', conversa: p.conversa, ...res }); };
    try {
      const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status&id=eq.${p.conversa}`); if (!conv) { fim({ erro: 'conversa não encontrada' }); continue; }
      if (estado.vendas?.[conv.id]) { const v = estado.vendas[conv.id]; // venda já existe: só manda o link se ainda não foi
        if (p.enviar && !v.enviado && v.status === 'pending' && CFG.mpProducao) { const primeiro = (conv.nome_contato || '').split(' ')[0]; await enviar(conv, [`${primeiro ? primeiro + ', ' : ''}segue o combinado.${textoLink(v)}`], 'proativo'); v.enviado = true; salvar(); fim({ ok: true, link: v.link, enviado: true }); }
        else fim({ erro: 'já existe venda registrada', venda: v }); continue; }
      const ctx = await contextoLead(conv);
      const r = { classificacao: 'quente', venda: { oferta: p.oferta || (+p.meses === 1 ? 'teste_1_mes' : +p.meses === 4 ? 'pacote_4_meses' : null), meses: p.meses ?? null, contas: p.contas ?? null }, crm: { marketplace_escolhido: p.canal || null } };
      const txt = await venderConsultoria(conv, ctx, r); const v = estado.vendas[conv.id];
      if (txt && p.enviar) { const primeiro = (ctx.nome || conv.nome_contato || '').split(' ')[0]; await enviar(conv, [`${primeiro ? primeiro + ', ' : ''}segue o combinado.${txt}`], 'proativo'); v.enviado = true; salvar(); }
      fim({ ok: true, link: v.link, deal: v.deal, total: v.total, enviado: !!v.enviado });
    } catch (e) { if (e.ritmo) continue; fim({ erro: String(e).slice(0, 300) }); }
  }
  for (const f of fs.readdirSync(dir).filter(x => /^agendar-/.test(x) && x.endsWith('.json') && !x.includes('.feito'))) { // pedidos/agendar-<conversa>.json (criado por --agendar): quem marca é o serviço, para a reunião entrar no estado e ter lembretes
    const arq = path.join(dir, f); let p; try { p = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch { continue; }
    let res;
    try {
      const [conv] = await GET(`whatsapp_conversas?select=id,telefone,nome_contato,contact_id&id=eq.${p.conversa}`); if (!conv) throw new Error('conversa não encontrada');
      const a = await agendarNoCRM(conv, await contextoLead(conv), { data: p.data, hora: p.hora, texto: p.texto || `${p.data} ${p.hora}` }, p.resumo || '');
      estado.agendados[conv.id] = p.data + ' ' + p.hora; salvar();
      res = { ok: true, atividade: a.atividade?.id, closer: a.closer.name, quando: a.quando.toISOString() };
    } catch (e) { res = { erro: String(e).slice(0, 300) }; }
    fs.writeFileSync(arq.replace(/\.json$/, '.feito.json'), JSON.stringify({ ...p, ...res, t: new Date().toISOString() }, null, 1)); fs.unlinkSync(arq); log({ ev: 'pedido_agendar', conversa: p.conversa, ...res });
    if (res.erro) await alertar(`⚠️ O agendamento manual de ${p.data} ${p.hora} não foi feito: ${res.erro.slice(0, 160)}. Nada foi marcado.`);
  }
}
function quandoCSChama() { const d = agoraSP(); const dow = d.getDay(), h = d.getHours(); return (dow >= 1 && dow <= 4 && h < 18) ? 'amanhã' : 'segunda-feira'; }
function msgBoasVindasPago(conv, v) {
  const primeiro = (conv.nome_contato || '').split(' ')[0] || 'cara';
  return `Pagamento confirmado, ${primeiro}. Bem-vinda à Place2u. Como funciona daqui pra frente: ${quandoCSChama()} uma pessoa do nosso Sucesso do Cliente te chama aqui no WhatsApp, te coloca num grupo com o time, te manda um formulário rápido sobre tua loja e marca o kickoff (a conversa de alinhamento, onde a gente define o plano ${v.meses > 1 ? 'dos ' + v.meses + ' meses' : 'do mês'} e o ritmo). Depois disso vêm as sessões práticas, uma por semana, cada uma destravando um processo da tua conta na prática, e toda semana tu recebe o pulso: o que avançou e o próximo passo. Pra ganhar tempo, já me manda o link da tua loja (ou da conta) e o produto que mais vende.`;
}
async function cobrancas() { // acompanha os links gerados: pago → negócio ganho + aviso ao lead; expirado/cancelado → libera nova venda
  if (MODO_MANUAL || SIMULAR) return;
  for (const [cid, v] of Object.entries(estado.vendas || {})) {
    if (!v.registrado && v.status === 'pending' && (v.enviado || !CFG.mpProducao || Date.now() - v.t > 10 * 60_000)) { // link gerado: vai para o contato e o negócio aqui, depois da resposta que leva o link (uma vez por venda; espera até 10 min o envio para a nota dizer se o lead recebeu)
      v.registrado = true; salvar();
      const [cv] = await GET(`whatsapp_conversas?select=id,telefone,contact_id&id=eq.${cid}`).catch(() => []);
      if (cv) anotar(cv, `Link de pagamento gerado em ${new Date(v.t).toLocaleDateString('pt-BR', { timeZone: TZ })}: ${v.produto}, ${v.meses} mês(es), total R$ ${brl(v.total)}${v.parcelas > 1 ? ` em ${v.parcelas}x` : ''}. ${v.enviado ? 'Enviado ao lead, vale 7 dias.' : 'Ainda não enviado ao lead.'}`, { deal: v.deal });
    }
    if (v.avisar) { // pagamento já registrado, aviso ao lead ainda não saiu (ritmo): tenta de novo
      const [conv] = await GET(`whatsapp_conversas?select=id,telefone,numero_id,contact_id,nome_contato&id=eq.${cid}`).catch(() => []);
      if (!conv) { v.avisar = false; salvar(); continue; }
      try { await enviar(conv, [msgBoasVindasPago(conv, v)], 'proativo'); v.avisar = false; salvar(); } catch (e) { if (!e.ritmo) log({ ev: 'erro_venda_msg', erro: String(e).slice(0, 150) }); }
      continue;
    }
    if (v.status !== 'pending') continue;
    let l; try { [l] = await GET(`deal_payment_links?select=id,status,paid_amount,paid_at,payment_method,installments,expires_at&deal_id=eq.${v.deal}&order=created_at.desc&limit=1`); } catch { continue; } // CRM fora do ar: tenta na próxima
    const vencido = Date.now() - v.t > 8 * 86400e3 || (l?.expires_at && new Date(l.expires_at) < new Date());
    const st = !l ? (vencido ? 'expired' : 'pending') : l.status === 'paid' ? 'paid' : ['cancelled', 'canceled', 'expired', 'refunded'].includes(l.status) ? l.status : vencido ? 'expired' : 'pending'; // status desconhecido = ainda aguardando
    if (st === 'pending') continue;
    const [cv] = await GET(`whatsapp_conversas?select=id,telefone,nome_contato,contact_id&id=eq.${cid}`).catch(() => []);
    if (st === 'paid') {
      v.status = 'paid'; v.avisar = true; salvar();
      await PATCH(`deals?id=eq.${v.deal}`, { status: 'won', won_at: new Date().toISOString() }).catch(e => log({ ev: 'erro_venda_ganho', erro: String(e).slice(0, 150) }));
      await alertar(`✅ PAGO: ${cv?.nome_contato || cid} (${cv?.telefone || ''}) — ${v.produto} ${v.meses} mês(es), R$ ${l.paid_amount} (${l.payment_method}${l.installments > 1 ? ' ' + l.installments + 'x' : ''}), fechado por ${CFG.assinatura}. Negócio: ${CFG.url}/deal/${v.deal}. CS: chamar o cliente ${quandoCSChama()}.`, CFG.alertaPago);
      await planilha({ tipo: 'venda_paga', telefone: cv?.telefone, nome: cv?.nome_contato, deal: v.deal, valor: l.paid_amount, forma: l.payment_method });
      log({ ev: 'venda_paga', conversa: cid, deal: v.deal, valor: l.paid_amount });
      if (cv) anotar(cv, `✅ Pagamento confirmado: R$ ${l.paid_amount} (${l.payment_method}${l.installments > 1 ? ' ' + l.installments + 'x' : ''}), ${v.produto}. Negócio marcado como ganho; o Sucesso do Cliente chama o cliente ${quandoCSChama()}.`, { deal: v.deal }); // um registro só, mesmo com o alerta indo para mais de um telefone
    } else { log({ ev: 'venda_encerrada', conversa: cid, status: st }); if (cv) anotar(cv, `Link de pagamento ${st === 'expired' ? 'expirou' : 'encerrado (' + st + ')'} sem pagamento: ${v.produto}. Liberado para nova oferta.`, { deal: v.deal }); delete estado.vendas[cid]; salvar(); } // expirado/cancelado: pode vender de novo
  }
}
// ---------- linha do tempo do CRM: o que o Oráculo gera fica no contato e no negócio do cliente ----------
// WhatsApp: o próprio CRM grava a transcrição (interação 'whatsapp') quando a conversa é encerrada; por isso aqui não há nota por mensagem, só a garantia do contato.
const escHtml = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/\n/g, '<br>'); // o CRM mostra a nota como HTML cru: nada do lead entra sem escapar
const hashTxt = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
const PERFIL = { quente: 'quente', morno: 'morno', frio: 'frio', desqualificado: 'sem fit' };
const telInterno = tel => [CFG.alerta, ...CFG.alertaPago].some(t => t && variantesTel(normTel(t)).some(v => variantesTel(normTel(tel)).includes(v))); // David e Ricardo: conversa de alerta nunca vira contato
async function contatoPorTelefone(tel) { // contacts.phone não tem formato fixo (com/sem 55, com máscara): busca pelos 4 últimos dígitos e confere o número inteiro
  const alvo = new Set(variantesTel(normTel(tel))), fim = digitos(tel).slice(-4); if (fim.length < 4) return null;
  const cs = await GET(`contacts?select=id,phone,phone_secondary&or=(phone.ilike.*${fim}*,phone_secondary.ilike.*${fim}*)&order=updated_at.desc&limit=200`);
  const iguais = cs.filter(c => [c.phone, c.phone_secondary].some(p => p && variantesTel(normTel(p)).some(v => alvo.has(v))));
  if (iguais.length < 2) return iguais[0] || null;
  const ds = await GET(`deals?select=contact_id&contact_id=in.(${iguais.map(c => c.id).join(',')})&status=in.(open,won)`); // duplicados: o contato com negócio aberto/ganho é o que o time trabalha; sem negócio, o mais recente
  return iguais.find(c => ds.some(d => d.contact_id === c.id)) || iguais[0];
}
async function garantirContato(conv, nome, criar = true) { // acha o contato pelo telefone ou cria, e vincula a conversa; devolve o id (null para telefone interno). criar=false só procura
  if (conv.contact_id || !conv.telefone || telInterno(conv.telefone)) return conv.contact_id || null;
  let c = await contatoPorTelefone(conv.telefone);
  if (!c && !criar) return null;
  if (SIMULAR) { log({ ev: c ? 'crm_vincularia_contato' : 'crm_criaria_contato', conversa: conv.id }); conv.contact_id = c?.id || null; return conv.contact_id; }
  const achado = !!c;
  if (!c) [c] = await POST('contacts', { user_id: sessao.user_id, name: nome || conv.nome_contato || conv.telefone, phone: conv.telefone });
  conv.contact_id = c.id; if (conv.id) await PATCH(`whatsapp_conversas?id=eq.${conv.id}`, { contact_id: c.id });
  log({ ev: achado ? 'contato_vinculado' : 'contato_criado', conversa: conv.id, contact_id: c.id });
  return c.id;
}
const vincularConversa = async (conversaId, contactId) => { if (conversaId && contactId && !SIMULAR) await PATCH(`whatsapp_conversas?id=eq.${conversaId}&contact_id=is.null`, { contact_id: contactId }).catch(e => log({ ev: 'erro_contato', conversa: conversaId, erro: String(e).slice(0, 150) })); }; // conversa que já existia sem contato: liga antes do envio proativo (não mexe em quem já tem vínculo)
async function negocioAtivo(contactId) { // negócio aberto ou ganho mais recente do contato
  const [d] = await GET(`deals?select=id,responsible&contact_id=eq.${contactId}&status=in.(open,won)&order=updated_at.desc&limit=1`); return d || null;
}
async function registrarNoCRM(conv, texto, { chave = null, deal } = {}) { // nota no contato e, se houver, no negócio aberto/ganho. Nunca derruba nem segura envio: erro vira log. Em --simular só mostra o que gravaria
  try {
    const k = chave && `${conv.id || conv.telefone}|${chave}`;
    if (k && estado.crm_reg[k]) return false; // já gravado (rodada repetida, retentativa, alerta para mais de um telefone)
    if (!conv.contact_id && !SIMULAR) { log({ ev: 'crm_registro_sem_contato', conversa: conv.id, nota: texto.slice(0, 80) }); return false; }
    if (deal === undefined) deal = conv.contact_id ? (await negocioAtivo(conv.contact_id))?.id || null : null;
    if (SIMULAR) { log({ ev: 'crm_registraria', tipo: 'nota', conversa: conv.id, contato: conv.contact_id || '(seria criado)', negocio: deal, nota: '🤖 Oráculo SDR · ' + texto }); return true; }
    await POST('interactions', { user_id: sessao.user_id, contact_id: conv.contact_id, deal_id: deal, type: 'note', content: '🤖 Oráculo SDR · ' + escHtml(texto) }, 'return=minimal');
    if (k) { estado.crm_reg[k] = { t: Date.now() }; salvar(); }
    log({ ev: 'crm_registrado', conversa: conv.id, negocio: !!deal, nota: texto.slice(0, 120) });
    return true;
  } catch (e) { log({ ev: 'erro_crm_registro', conversa: conv.id, erro: String(e).slice(0, 200) }); return false; }
}
const depoisDosEnvios = []; // registros no CRM esperando os envios da vez: nada da linha do tempo passa na frente de uma mensagem
const anotar = (conv, texto, opts) => { depoisDosEnvios.push(() => registrarNoCRM(conv, texto, opts)); };
async function gravarNotas() { while (depoisDosEnvios.length) await depoisDosEnvios.shift()(); } // registrarNoCRM e registrarConversa nunca lançam
async function registrarConversa(conv, ctx, r) { // roda depois dos envios da conversa: pedido de humano (nota + tarefa para alguém) ou briefing com a classificação (1 nota por conversa por dia, só se o texto mudou)
  try {
    const humano = r.acao === 'humano', resumo = (r.resumo || '').trim().slice(0, 900);
    if (r.acao !== 'aguardar' && !conv.contact_id) await garantirContato(conv, ctx.nome); // pedido de humano sem resposta enviada também precisa de contato
    const reu = estado.reunioes[conv.id], temReuniao = !!r.agendamento?.data || (reu && new Date(reu.quando) > new Date()); // com reunião por vir o briefing já está na atividade
    const hoje = diaSP(), kb = conv.id + '|briefing', h = hashTxt(resumo), reg = estado.crm_reg[kb];
    if (!humano && (!resumo || temReuniao || (reg && (reg.dia === hoje || reg.h === h)))) return;
    const corpo = `Lead ${PERFIL[r.classificacao] || r.classificacao}${r.crm?.objecao ? ', objeção: ' + r.crm.objecao : ''}. ${resumo}`;
    const neg = conv.contact_id ? await negocioAtivo(conv.contact_id) : null;
    const notaOk = await registrarNoCRM(conv, humano ? `🙋 Pediu atendimento humano: ${r.motivo}\n${corpo}` : `Briefing da conversa\n${corpo}`, { chave: humano ? 'humano|' + hoje : null, deal: neg?.id || null });
    if (!notaOk && !humano) return;
    if (notaOk && !SIMULAR) { estado.crm_reg[kb] = { t: Date.now(), dia: hoje, h }; salvar(); }
    if (!humano) return;
    const kt = `${conv.id || conv.telefone}|tarefa-humano|${hoje}`; if (!SIMULAR && estado.crm_reg[kt]) return; // tarefa de hoje já criada: não duplica
    const resp = neg?.responsible || (await closersDisponiveis(ajustarGrade(new Date())).catch(() => []))[0]?.name || (await carregarClosers()).comercial[0] || await nomeDoUsuario(); // responsável do negócio; sem ele, o closer da vez
    const tarefa = { user_id: sessao.user_id, type: 'task', title: `Lead pediu atendimento humano: ${ctx.nome || conv.nome_contato || conv.telefone}`, date_time: new Date().toISOString(), responsible: resp, status: 'pending', deal_id: neg?.id || null, contact_id: conv.contact_id || null, organization_id: ctx.organization_id || null, notes: `🤖 Oráculo SDR (${CFG.assinatura}) · ${r.motivo}\n\n${corpo}\n\nConversa: ${CFG.url}/inbox` };
    if (SIMULAR) { log({ ev: 'crm_registraria', tipo: 'tarefa', conversa: conv.id, responsavel: resp, negocio: tarefa.deal_id, titulo: tarefa.title, notas: tarefa.notes }); return; }
    await POST('activities', tarefa, 'return=minimal'); estado.crm_reg[kt] = { t: Date.now() }; salvar(); log({ ev: 'crm_tarefa_humano', conversa: conv.id, responsavel: resp, negocio: !!tarefa.deal_id });
  } catch (e) { log({ ev: 'erro_crm_registro', conversa: conv.id, erro: String(e).slice(0, 200) }); }
}
async function garantirNegocio(conv, ctx) {
  if (ctx.negocio_id) return ctx.negocio_id;
  if (!conv.contact_id) { // conversa "sem contato vinculado": acha pelo telefone ou cria
    if (!(await garantirContato(conv, ctx.nome))) throw new Error('conversa sem contato (telefone interno): negócio não criado');
    Object.assign(ctx, await contextoLead(conv)); if (ctx.negocio_id) return ctx.negocio_id; // o contato já existia e pode ter negócio: não abre outro
  }
  if (conv.contact_id) { // lead da Caixa ainda não convertido? converte pelo próprio CRM (mantém origem e campos)
    const [li] = await GET(`lead_inbox?select=id&contact_id=eq.${conv.contact_id}&status=eq.new&order=created_at.desc&limit=1`).catch(() => []);
    if (li) { for (const body of [{ leadId: li.id, stageId: CRM.etapaContato, title: ctx.empresa?.name || ctx.nome || conv.nome_contato || conv.telefone, contactId: conv.contact_id, organizationId: ctx.organization_id || null, value: 0, responsible: null, probability: 0 }, { leadId: li.id, stageId: CRM.etapaContato, title: ctx.nome || conv.nome_contato || conv.telefone, contactId: conv.contact_id }]) { try { const r = await FN('convert-lead-to-deal', body); const id = r?.deal_id || r?.dealId || r?.deal?.id || r?.id || r?.data?.id; if (id) { ctx.negocio_id = id; ctx.negocio = { etapa: 'Contato Estabelecido', status: 'open' }; log({ ev: 'lead_convertido', lead: li.id, deal: id }); return id; } log({ ev: 'conversao_sem_id', resposta: JSON.stringify(r).slice(0, 200) }); } catch (e) { log({ ev: 'erro_conversao', erro: String(e).slice(0, 150) }); } } }
  }
  const [d] = await POST('deals', { user_id: sessao.user_id, title: ctx.empresa?.name || ctx.nome || conv.nome_contato || conv.telefone, contact_id: conv.contact_id, organization_id: ctx.organization_id || null, stage_id: CRM.etapaContato, status: 'open', responsible: await nomeDoUsuario() });
  ctx.negocio_id = d.id; ctx.negocio = { titulo: d.title, etapa: 'Contato Estabelecido', status: 'open' };
  log({ ev: 'negocio_criado', conversa: conv.id, deal: d.id, titulo: d.title });
  return d.id;
}
const normOpc = (v, lista) => { if (!v) return null; const n = norm(v); return lista.find(o => norm(o) === n) || lista.find(o => norm(o).includes(n) || n.includes(norm(o))) || null; };
async function atualizarCRM(conv, ctx, r) {
  const c = r.crm || {}; const valores = [];
  const add = (k, v) => { if (v !== null && v !== undefined && String(v).trim() !== '' && CRM.campos[k]) valores.push({ user_id: sessao.user_id, entity: 'deal', field_id: CRM.campos[k], value: String(v).trim() }); };
  add('dor', c.dor); add('objetivos', c.objetivos); add('produto_ideal', normOpc(c.produto_ideal, OPC.produto_ideal) || c.produto_ideal); add('justificativa_produto', c.justificativa_produto);
  add('nicho', c.nicho); add('faturamento', normOpc(c.faturamento, OPC.faturamento)); add('marketplace_escolhido', c.marketplace_escolhido);
  if (Array.isArray(c.ja_vende) && c.ja_vende.length) add('ja_vende', JSON.stringify(c.ja_vende)); add('link_loja', c.link_loja);
  add('funcionarios', normOpc(c.funcionarios, OPC.funcionarios)); add('objecao', normOpc(c.objecao, OPC.objecao)); add('proximos_passos', c.proximos_passos);
  if (r.agendamento?.data) add('status_reuniao', 'Aguardando confirmação');
  if (!valores.length && !r.agendamento?.data) return;
  const dealId = await garantirNegocio(conv, ctx);
  // não apaga o que já está preenchido com algo mais completo
  const atuais = {}; for (const v of (ctx.campos_raw || [])) atuais[v.field_id] = v.value;
  const igual = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
  let upsert = valores.filter(v => !igual(atuais[v.field_id], v.value) && !(atuais[v.field_id] && String(atuais[v.field_id]).length > v.value.length && !['status_reuniao'].includes(v.field_id))).map(v => ({ ...v, entity_id: dealId })); // só o que mudou: regravar igual dispara a regra do CRM que troca o SDR
  estado.crm_ultima_escrita ||= {}; if (!r.agendamento?.data && Date.now() - (estado.crm_ultima_escrita[dealId] || 0) < 30 * 60_000) upsert = []; // no máximo 1 atualização do mesmo negócio a cada 30 min
  if (upsert.length) { estado.crm_ultima_escrita[dealId] = Date.now(); salvar(); }
  if (upsert.length) await POST('custom_field_values?on_conflict=entity_id,field_id', upsert, 'resolution=merge-duplicates,return=minimal');
  const temObrig = ['dor', 'objetivos', 'produto_ideal'].every(k => (c[k] && String(c[k]).trim()) || atuais[CRM.campos[k]]);
  let etapa = null;
  if (r.agendamento?.data) etapa = CRM.etapaReuniao; else if (temObrig && ctx.negocio?.etapa === 'Contato Estabelecido') etapa = CRM.etapaQualificacao;
  const ordemSdr = e => [CRM.etapaContato, CRM.etapaQualificacao, CRM.etapaReuniao].indexOf(e), etapaAtualId = ctx.negocio?.stage_id || null;
  if (etapa && (ctx.negocio?.status !== 'open' || /closer/i.test(ctx.negocio?.funil || '') || (etapaAtualId && ordemSdr(etapaAtualId) >= ordemSdr(etapa)) || (etapaAtualId && ordemSdr(etapaAtualId) < 0))) etapa = null; // só avança no funil SDR; negócio do closer, perdido ou ganho: não mexe
  if (etapa) await PATCH(`deals?id=eq.${dealId}`, { stage_id: etapa });
  log({ ev: 'crm_atualizado', conversa: conv.id, deal: dealId, campos: upsert.map(v => Object.entries(CRM.campos).find(([, id]) => id === v.field_id)?.[0]), etapa: etapa ? (etapa === CRM.etapaReuniao ? 'Reunião Confirmada' : 'Qualificação') : null });
}

// ---------- reunião que o David (ou alguém do time) combinou na conversa, por texto, áudio ou vídeo bolinha: o Oráculo marca no CRM sem falar nada ----------
const SCHEMA_AGENDA_HUMANO = JSON.stringify({ type: 'object', additionalProperties: false, properties: {
  agendou: { type: 'boolean', description: 'true SÓ se a pessoa do time propôs um dia/horário de reunião e o lead aceitou (ok, pode ser, fechado, confirmo, 👍) ou o próprio lead escolheu o horário e o time concordou' },
  data: { type: ['string', 'null'], description: 'AAAA-MM-DD da reunião (calcule "hoje"/"amanhã"/dia da semana a partir da data de agora)' },
  hora: { type: ['string', 'null'], description: 'HH:MM (24 h) da reunião' },
  quem: { type: ['string', 'null'], description: 'quem faz a reunião, se foi dito (ex.: "eu mesmo" = quem falou)' },
  motivo: { type: 'string' } }, required: ['agendou', 'data', 'hora', 'quem', 'motivo'] });
// ---------- Alguém do time falou na conversa (pedido do David, 10/12): o Oráculo não para ----------
// Espera HUMANO_MIN (2 min), lê o texto ou a transcrição do áudio/vídeo do time e segue qualificando de onde a pessoa do time parou.
// Considera a última fala humana DEPOIS da última mensagem do Oráculo, nas últimas 24 h. AUDIO_DAVID_QUALIFICA=nao volta ao comportamento antigo (pausa longa).
async function falaDoTime(conv, msgs) {
  if (env.AUDIO_DAVID_QUALIFICA === 'nao') return null;
  const iMinha = msgs.map(m => ehMinha(m)).lastIndexOf(true);
  const hum = msgs.slice(iMinha + 1).filter(m => m.direcao === 'saida' && !ehMinha(m) && Date.now() - Date.parse(m.enviada_em) < 24 * 3600_000); if (!hum.length) return null;
  const cl = await carregarClosers().catch(() => null), numDavid = (await numerosDavid()).some(n => n.id === conv.numero_id);
  const partes = hum.map(m => { const t = ['audio', 'video'].includes(m.tipo) ? (estado.transcricoes?.[m.id] || '') : (m.conteudo || ''); return t.trim() ? `${['audio', 'video'].includes(m.tipo) ? '[áudio] ' : ''}${t.trim()}` : ''; }).filter(Boolean);
  if (!partes.length) return null;
  const ult = hum[hum.length - 1], autor = ult.enviado_por ? cl?.todos.find(u => u.id === ult.enviado_por)?.name : (numDavid ? 'David' : null);
  return { quem: autor ? primeiroNomeDe(autor) : 'alguém do time', quando: ult.enviada_em, texto: partes.join('\n'), david: /^david/i.test(autor || '') };
}
const NOTA_AUDIO_DAVID = a => `\n## ${a.david ? 'O DAVID' : a.quem.toUpperCase() + ' (DO TIME)'} ACABOU DE FALAR COM ESSA PESSOA NESTA CONVERSA (prioridade sobre o roteiro comum)
O que ${a.david ? 'ele' : a.quem} disse (texto ou transcrição do áudio): "${a.texto.slice(0, 1500)}"
Você continua DE ONDE ${a.david ? 'ELE' : 'ESSA PESSOA'} PAROU, no mesmo número${a.david ? ' e na mesma voz (é o David falando)' : ''}. Não repita o que já foi dito, não contradiga, não se apresente de novo. Se foi feita uma pergunta e a pessoa respondeu, reaja à resposta e siga.
OBJETIVO: deixar a pessoa qualificada e comprometida a PARTICIPAR da call. Descubra, uma pergunta por mensagem e só o que ainda falta: a dor (o que mais trava hoje, nas palavras dela), onde vende e o faturamento aproximado, quem decide (e se essa pessoa vai estar na call), quando quer começar se fizer sentido, e o compromisso ("se o plano fizer sentido, tu começa?"). Preencha a qualificação com o que já souber.
Se já ficou combinado dia e hora, não ofereça outro horário: confirme o combinado e reforce a presença (deixar o horário reservado, trazer quem decide e, se puder, os números de venda dos últimos meses). Se ainda não tem horário e a pessoa está pronta, pergunte qual dia e horário ficam bons; só agende quando ela disser dia e hora.`;
async function agendaCombinadaPeloHumano(conv, msgs, previa = false) {
  if (!previa && (estado.agendados?.[conv.id] || env.AGENDA_DO_HUMANO === 'nao')) return;
  const ult = msgs[msgs.length - 1]; if (!ult || ult.direcao !== 'entrada') return; // só quando o lead respondeu por último
  const chave = ult.id; if (!previa) { if ((estado.agenda_humano ||= {})[conv.id] === chave) return; estado.agenda_humano[conv.id] = chave; salvar(); } // uma análise por resposta do lead
  const fala = m => m.conteudo || estado.transcricoes[m.id] || '';
  const recentes = msgs.filter(m => Date.now() - Date.parse(m.enviada_em) < 24 * 3600_000).slice(-14);
  const humano = recentes.filter(m => m.direcao === 'saida' && !ehMinha(m)).map(fala).join(' ');
  if (!/\b\d{1,2}\s*(h\b|hs\b|hrs?\b|horas?\b|:\d{2})|meio[- ]dia|agend|reuni/i.test(humano)) return; // pré-filtro barato: o time não falou de horário
  const linhas = recentes.map(m => `${new Date(m.enviada_em).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} ${m.direcao === 'entrada' ? 'LEAD' : (ehMinha(m) ? 'ORÁCULO' : 'TIME (humano)')}: ${(m.tipo !== 'texto' ? '[' + m.tipo + '] ' : '') + fala(m)}`.slice(0, 500)).join('\n');
  const dias = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'], cal = [0, 1, 2, 3, 4, 5, 6, 7].map(k => { const d = new Date(Date.now() + k * 864e5); return `${diaSP(d)} = ${dias[new Date(d.toLocaleString('en-US', { timeZone: TZ })).getDay()]}${k === 0 ? ' (HOJE)' : k === 1 ? ' (amanhã)' : ''}`; }).join('; ');
  const r = await gerarA(`Leia a conversa de WhatsApp abaixo e diga se ficou COMBINADA uma reunião (dia e horário) entre a pessoa do time e o lead. Agora são ${agoraSP().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} de ${diaSP()}.\nCalendário: ${cal}.\nREGRAS DE DATA: "amanhã"/"hoje"/dia da semana valem a partir do DIA EM QUE A FRASE FOI DITA (veja a data na frente de cada mensagem). Se o dia foi combinado numa mensagem e o horário em outra (ex.: "amanhã à tarde" e depois "16 horas"), junte os dois. Uma reunião nunca fica no passado: se o horário já passou hoje, o dia certo é o combinado (normalmente amanhã).\n\n${linhas}\n\nResponda só o JSON.`, { schema: SCHEMA_AGENDA_HUMANO });
  log({ ev: 'agenda_humano_lida', conversa: conv.id, agendou: !!r?.agendou, data: r?.data, hora: r?.hora, motivo: String(r?.motivo || '').slice(0, 120) });
  if (previa) { console.log(JSON.stringify(r)); return; }
  if (!r?.agendou || !/^\d{4}-\d{2}-\d{2}$/.test(r.data || '') || !/^\d{1,2}:\d{2}$/.test(r.hora || '')) return;
  const hora = r.hora.padStart(5, '0'), quando = new Date(`${r.data}T${hora}:00-03:00`); if (isNaN(quando) || quando < Date.now()) return;
  const ultHumano = [...recentes].reverse().find(m => m.direcao === 'saida' && !ehMinha(m)), cl = await carregarClosers();
  const autor = ultHumano?.enviado_por ? cl.todos.find(u => u.id === ultHumano.enviado_por)?.name : null; // mensagem pelo celular (sem usuário do CRM) = dono do número
  const dono = autor || ((await GET(`whatsapp_numeros?select=nome&id=eq.${conv.numero_id}`).catch(() => []))[0]?.nome?.match(/david/i) ? cl.todos.find(u => /^david/i.test(u.name))?.name : null);
  const ctx = await contextoLead(conv);
  try {
    const a = await agendarNoCRM(conv, ctx, { data: r.data, hora, texto: `${r.data} ${hora}` }, `Combinado pelo ${dono || 'time'} na conversa (texto/áudio). ${String(r.motivo || '').slice(0, 200)}`, dono ? { closerFixo: dono } : {});
    estado.agendados[conv.id] = r.data + ' ' + hora; salvar();
    log({ ev: 'agendado_pelo_humano', conversa: conv.id, closer: a.closer.name, quando: a.quando.toISOString() });
    await alertar(`📅 Marquei no CRM a reunião que você combinou com ${conv.nome_contato || conv.telefone}: ${quandoTxt(a.quando)}, com ${a.closer.name}. Não mandei mensagem pra ele (você já tinha combinado).`);
  } catch (e) { log({ ev: 'erro_agendado_pelo_humano', conversa: conv.id, erro: String(e).slice(0, 200) }); await alertar(`⚠️ Você combinou reunião com ${conv.nome_contato || conv.telefone} (${r.data} ${hora}), mas não consegui marcar: ${String(e).slice(0, 140)}. Marque manualmente.`); }
}

// ---------- agendamento no CRM ----------
async function closersDisponiveis(quandoUTC, { excluir = [], oc = null, dono = null } = {}) { // em ordem de preferência; lança CONFLITO se ninguém está livre
  const cl = await carregarClosers(); oc ||= await agendaOcupada(true);
  let niv = niveisDoHorario(quandoUTC, cl); if (dono) { const d = cl.todos.find(x => normNome(x.name) === normNome(dono))?.name; if (d) niv = [[d], ...niv.map(l => l.filter(n => n !== d))]; } // quente: o dono (QUENTES_PARA) vem antes de todos
  const nomes = escolherVendedores(quandoUTC, oc, niv, { ...regraAgenda(), excluir }).filter(n => CFG.ordem.flat().includes(normNome(n))); // só quem está na ordem (quem saiu da empresa nunca volta por remarcação)
  if (!nomes.length) { const e = new Error('CONFLITO: nenhum closer livre em ' + chaveSlot(quandoUTC)); e.conflito = true; throw e; } // REGRA: nunca agendar em cima de outra reunião nem mudar sozinho o horário do lead
  log({ ev: 'closer_pool', comercial: poolDoHorario(quandoUTC).comercial, livres: nomes });
  return nomes.map(n => cl.todos.find(x => x.name === n));
}
function elegivelForaHorario(ctx, r, msgs) { // troca: só lead que já se abriu (SPIN + BANT) e está quente
  const c = r.crm || {}, cf = ctx.campos || {};
  const tem = (k, nome) => (c[k] && String(c[k]).trim()) || (cf[nome] && String(cf[nome]).trim());
  const criterios = {
    quente: r.classificacao === 'quente',
    dor: !!tem('dor', 'DOR'), objetivo: !!tem('objetivos', 'Objetivos'), faturamento: !!tem('faturamento', 'Faturamento mensal?'),
    vende_onde: !!(tem('ja_vende', 'Já vende nos marketplaces? Se sim, quais?') || tem('marketplace_escolhido', 'Marketplace escolhido') || tem('nicho', 'Nicho em que atua')),
    produto: !!tem('produto_ideal', 'Produto Ideal'),
    engajamento: msgs.filter(m => m.direcao === 'entrada').length >= 5,
  };
  const faltam = Object.entries(criterios).filter(([, v]) => !v).map(([k]) => k);
  return { ok: faltam.length === 0, faltam };
}
const ctxLocalR = r => r; // ponytail: o gate usa a própria decisão do modelo

async function antigaDoCRM(conv) { // reunião futura pendente deste lead no CRM (marcada pelo Oráculo ou por outra SDR): vira a "antiga" de uma remarcação
  if (!conv.contact_id) return null;
  try {
    const [a] = await GET(`activities?select=id,date_time,responsible,google_event_id&contact_id=eq.${conv.contact_id}&type=eq.meeting&status=eq.pending&date_time=gte.${new Date().toISOString()}&order=date_time.asc&limit=1`); if (!a) return null;
    const cl = await carregarClosers(), u = cl.todos.find(x => x.name === a.responsible);
    return { quando: new Date(a.date_time).toISOString(), closer: a.responsible, closerEmail: u?.email || null, atividade: a.id, google: a.google_event_id || null, nome: '', enviados: {}, doCRM: true };
  } catch { return null; }
}
// Conflito de agenda (pedido do David, 10/12): se no horário pedido todos os especialistas já têm reunião, explica isso e oferece os 3 próximos horários livres
// (a partir do horário que a pessoa pediu, no mesmo dia quando houver); agenda quando ela escolher um.
async function mensagemConflito(conv, ctx, q) {
  const cand = await proximosSlotsLivres(10, q, false).catch(() => []), alt = [];
  for (const c of cand) { if (alt.length >= 3) break; if (Math.abs(+new Date(c.quando) - +new Date(q)) < 30 * 60_000) continue; if (!(await slotSemCloser(conv, new Date(c.quando), false))) alt.push(c); } // só horários que a regra de quem atende aceita
  const pn = primeiroNomeDe(ctx?.nome || conv.nome_contato || ''), p = /^[A-Za-zÀ-ú]{2,15}$/.test(pn) ? pn[0].toUpperCase() + pn.slice(1).toLowerCase() + ', ' : '';
  const qTxt = new Date(q).toLocaleString('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  (estado.conflitos_ofertados ||= {})[conv.id] = { t: Date.now(), pedido: new Date(q).toISOString(), alt: alt.map(a => new Date(a.quando).toISOString()) }; salvar();
  log({ ev: 'agenda_conflito_alternativas', conversa: conv.id, pedido: new Date(q).toISOString(), alternativas: alt.map(a => a.texto) });
  if (!alt.length) return `${p}nesse horário (${qTxt}) todos os nossos especialistas já estão com agenda marcada. Me fala outro dia e horário que fica bom pra ti que eu encaixo?`;
  const lista = alt.length === 1 ? alt[0].texto : alt.slice(0, -1).map(a => a.texto).join(', ') + ' ou ' + alt[alt.length - 1].texto;
  return `${p}nesse horário (${qTxt}) todos os nossos especialistas já estão com agenda marcada. Olhei a agenda aqui e consigo pra ti ${lista}. Qual fica melhor?`;
}
async function slotSemCloser(conv, q, remarcacao) { // true se ninguém pode atender (mesma regra do agendarNoCRM: não quente não vai pro QUENTES_PARA)
  if (env.AGENDA_CONFLITO_ALTERNATIVAS === 'nao') return false;
  const donoQ = env.QUENTES_PARA ? normNome(env.QUENTES_PARA) : null, quente = !!donoQ && estado.temp?.[conv.id]?.c === 'quente';
  try { await closersDisponiveis(q, { excluir: donoQ && !quente && !remarcacao ? [env.QUENTES_PARA.trim()] : [], dono: quente ? env.QUENTES_PARA : null }); return false; }
  catch (e) { return !!e.conflito; }
}
async function agendarNoCRM(conv, ctx, ag, resumo, opts = {}) {
  let quando = new Date(`${ag.data}T${ag.hora}:00-03:00`);
  if (isNaN(quando)) throw new Error('data/hora inválida: ' + JSON.stringify(ag));
  quando = ajustarGrade(quando); // grade de horas inteiras (09–19, sem 12h)
  let antiga = estado.reunioes[conv.id]; if (!antiga?.atividade) antiga = (await antigaDoCRM(conv)) || antiga; // reunião marcada por outra SDR também é remarcada, nunca duplicada
  // escolhe o vendedor ANTES de mexer na reunião antiga: sem vaga lança CONFLITO e a antiga continua de pé. A própria antiga sai da conta, para o lead poder ir a um horário vizinho com o mesmo vendedor
  const oc = await agendaOcupada(true);
  const donoQ = env.QUENTES_PARA && !opts.closerFixo ? normNome(env.QUENTES_PARA) : null, quenteQ = !!donoQ && (estado.temp?.[conv.id]?.c === 'quente' || normNome(antiga?.closer || '') === donoQ);
  let livresC; try { livresC = await closersDisponiveis(quando, { oc: antiga?.atividade ? semReuniao(oc, antiga.closer, antiga.quando) : oc, dono: quenteQ ? env.QUENTES_PARA : null, excluir: donoQ && !quenteQ ? [env.QUENTES_PARA.trim()] : [] }); }
  catch (e) { if (e.conflito && !antiga && !opts.closerFixo && env.ABRIR_VAGA === 'sim' && await abrirVagaPorPrioridade(conv, ctx, ag, resumo, quando).catch(() => false)) { const e2 = new Error('PRIORIDADE: abrindo vaga em ' + chaveSlot(quando)); e2.conflito = true; e2.prioridade = true; throw e2; } throw e; }
  let candidatos = opts.closerFixo ? livresC.filter(c => c.name === opts.closerFixo) : livresC; // com OK de um closer, a reunião é dele e de mais ninguém
  if (!opts.closerFixo && env.QUENTES_PARA) { // pedido do David (08/12): só os quentes vão para ele; os demais para o time (CLOSERS_ORDEM). Remarcação de reunião que já era dele continua com ele
    const dono = donoQ, ehDono = c => normNome(c.name) === dono, quente = quenteQ;
    candidatos = quente ? [...candidatos.filter(ehDono), ...candidatos.filter(c => !ehDono(c))] : candidatos.filter(c => !ehDono(c));
    log({ ev: 'closer_por_temperatura', conversa: conv.id, quente, opcoes: candidatos.map(c => c.name) }); }
  const nome = ctx.nome || conv.nome_contato || conv.telefone;
  const motivoReag = opts.motivo || ag.motivo_remarcacao || (antiga ? 'o lead pediu para mudar o horário' : ''), reag = !!antiga;
  const title = `Reunião Place2u & ${nome}${reag ? ' (RE-AGENDAMENTO)' : ''}`;
  const notes = `${reag ? `🔁 RE-AGENDAMENTO. Motivo: ${motivoReag}. Horário anterior: ${quandoTxt(antiga.quando)} com ${antiga.closer}.\n\n` : ''}Agendado por ${CFG.assinatura} (${conv.telefone}).\n\n${resumo || ''}${(() => { const l = CICLOS.linhas(CICLOS.calcular(estado.numeros?.[conv.id])); return l.length ? '\n\n📊 Contas do lead (números que ele passou):\n' + l.map(x => '• ' + x).join('\n') : ''; })()}\n\nCombinado com o lead: ${ag.texto}.`;
  // REGRA: só agenda para closer com a agenda conectada no CRM = o evento do Google precisa ser criado. Quem falhar é pulado (por 6 h) e o próximo da ordem tenta
  estado.agenda_conectada ||= {}; let closer = null, googleEventId = null, linkDaCall = null;
  for (const c of candidatos) {
    const cx = estado.agenda_conectada[c.name]; if (cx && cx.ok === false && Date.now() - cx.t < 6 * 3600_000 && !AUTOTESTE) continue;
    try {
      const g = await FN('google-calendar-sync', { action: 'create', responsibleEmail: c.email, activity: { title, type: 'meeting', dateTime: quando.toISOString(), notes, attendeeEmail: ctx.email || null } });
      const id = g?.eventId || g?.id || g?.event?.id || null; if (!id) throw new Error('a função não devolveu o id do evento');
      linkDaCall = acharLink(g); if (!estado.google_forma_logada) { estado.google_forma_logada = true; log({ ev: 'google_resposta_forma', chaves: Object.keys(g || {}), tem_link: !!linkDaCall }); }
      closer = c; googleEventId = id; estado.agenda_conectada[c.name] = { ok: true, t: Date.now() }; break;
    } catch (e) { estado.agenda_conectada[c.name] = { ok: false, t: Date.now(), erro: String(e).slice(0, 120) }; log({ ev: 'agenda_nao_conectada', closer: c.name, erro: String(e).slice(0, 160) }); }
  }
  if (!closer) { const e = new Error(`CONFLITO: nenhum closer com agenda conectada livre em ${chaveSlot(quando)}`); e.conflito = true; throw e; }
  const deal = ctx.negocio_id || null;
  const r = await fetch(`${CFG.url}/rest/v1/activities`, { method: 'POST', headers: { ...(await hdr()), Prefer: 'return=representation' }, body: JSON.stringify({
    user_id: sessao.user_id, type: 'meeting', title, date_time: quando.toISOString(), responsible: closer.name, status: 'pending',
    deal_id: deal, contact_id: conv.contact_id || null, organization_id: ctx.organization_id || null, notes, google_event_id: googleEventId, google_synced: !!googleEventId,
  }) });
  if (!r.ok) throw new Error('insert activities → ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const [atv] = await r.json();
  log({ ev: 'agendado_crm', conversa: conv.id, nome, closer: closer.name, quando: quando.toISOString(), atividade: atv?.id, google: !!googleEventId });
  estado.reunioes[conv.id] = { quando: quando.toISOString(), closer: closer.name, closerEmail: closer.email, atividade: atv?.id, google: googleEventId, nome, nicho: ctx.campos?.['Nicho em que atua'] || ctx.empresa?.segment || '', canal: ctx.campos?.['Marketplace escolhido'] || '', telefone: conv.telefone, marcada_em: new Date().toISOString(), enviados: {} }; estado.agenda_planilha_em = 0; if (linkDaCall && atv?.id) estado.links[atv.id] = linkDaCall; salvar(); // 0 = a planilha é atualizada na próxima rodada
  if (antiga?.atividade) { // reagendamento: a nova já existe, agora cancela a anterior no Google e no CRM
    try { if (antiga.google && antiga.closerEmail) await FN('google-calendar-sync', { action: 'delete', responsibleEmail: antiga.closerEmail, externalEventId: antiga.google }); } catch (e) { log({ ev: 'erro_google', erro: String(e).slice(0, 120) }); }
    try { await PATCH(`activities?id=eq.${antiga.atividade}`, { status: 'done', result: 'Cancelada', notes: `CANCELADA (RE-AGENDAMENTO por ${CFG.assinatura} para ${ag.texto}). Motivo: ${motivoReag}.` }); } catch (e) { log({ ev: 'erro_cancelar_atividade', erro: String(e).slice(0, 120) }); }
    log({ ev: 'reagendado', conversa: conv.id, de: antiga.quando, para: quando.toISOString() });
  }
  const ref = { atividade: atv?.id, quando: quando.toISOString(), nome, telefone: conv.telefone };
  if (antiga?.atividade && Date.parse(antiga.quando) > Date.now()) { // a antiga ainda ia acontecer: o vendedor dela precisa saber
    if (antiga.closer === closer.name) await avisarVendedor(closer.name, 'remarcada', ref, { antes: antiga.quando, motivo: motivoReag });
    else { await avisarVendedor(antiga.closer, 'perdeu', { ...ref, atividade: antiga.atividade, quando: antiga.quando }, { motivo: `RE-AGENDAMENTO (${motivoReag}); o novo horário ficou com ${closer.name}` }); await avisarVendedor(closer.name, 'recebeu', ref, { reag: true, motivo: motivoReag, antes: antiga.quando }); }
  } else await avisarVendedor(closer.name, 'recebeu', ref);
  return { closer, atividade: atv, quando, antigaQuando: antiga?.atividade ? antiga.quando : null };
}

// ---------- reunião fora do expediente: só lead acima de 7 mil e com o OK do closer no WhatsApp ----------
// fora do expediente = fim de semana inteiro e segunda a sexta a partir das 19h. Quem pede o OK: Luis e Amanda (CLOSERS_FORA), em ordem; se um não responde (ou diz não), vai para o seguinte
const AP_ALT_MIN = 10, AP_TIMEOUT_MIN = 25; // minutos até tentar o segundo número do closer / passar para o próximo closer
const precisaAprovacao = quando => !poolDoHorario(new Date(quando)).comercial && !prioridadeEm(quando).length; // na janela de CLOSERS_PRIORIDADE quem pediu já deu o OK
function interpretarRespostaCloser(texto) { // 'sim' | 'nao' | null (não entendi: espera outra mensagem)
  const t = norm(texto || '').trim();
  if (!t) return null;
  if (/\bnao\b|\bnegativo\b|impossivel|\bn\b/.test(t)) return 'nao';
  if (/^(sim|s|ok|pode|posso|consigo|fechado|confirmo|confirmado|beleza|blz|combinado|claro|bora|tranquilo)\b/.test(t) || /👍|✅/.test(texto)) return 'sim';
  return null;
}
const ehFoneCloser = tel => { const v = new Set([...Object.values(CFG.closerFones), ...Object.values(CFG.closerFonesAlt)].flatMap(variantesTel)); return v.has(String(tel || '').replace(/\D/g, '')); };
async function gateAprovacao(conv, ctx, r, q) { // devolve { mensagem } (a resposta ao lead no lugar da do modelo) ou null se o horário não precisa de OK
  if (!precisaAprovacao(q)) return null;
  const primeiro = (ctx.nome || conv.nome_contato || '').split(' ')[0], p = primeiro ? primeiro + ', ' : '';
  const alt = await proximosSlotsLivres(2).catch(() => []), altTxt = alt.map(a => a.texto).join(' ou ');
  const fx = faixaDoLead(ctx);
  if (fx !== 'assessoria' && fx !== 'consultoria40k') {
    log({ ev: 'fora_horario_negado', conversa: conv.id, motivo: fx ? 'faturamento_ate_7mil' : 'faturamento_desconhecido' });
    return { mensagem: fx
      ? `${p}fora do expediente a agenda do especialista fica reservada para casos específicos. Em horário comercial eu confirmo agora: ${altTxt}. Qual fica melhor pra você?`
      : `${p}pra eu pedir essa exceção de horário preciso entender em que faixa de faturamento mensal você está. Me conta? Se preferir, em horário comercial eu confirmo agora: ${altTxt}.` };
  }
  try { const livres = await closersDisponiveis(q); if (!livres.length) throw new Error('sem closer'); }
  catch (e) { log({ ev: 'fora_horario_sem_closer', conversa: conv.id, quando: q.toISOString() }); return { mensagem: `${p}esse horário não está livre na agenda do especialista. Em horário comercial eu confirmo agora: ${altTxt}. Qual fica melhor pra você?` }; }
  const ja = estado.aprovacoes[conv.id];
  if (ja && ['fila', 'pendente'].includes(ja.status) && ja.quando === q.toISOString()) return { mensagem: `${p}ainda estou aguardando o OK do especialista para esse horário. Assim que ele responder eu te aviso.` };
  estado.aprovacoes[conv.id] = { conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato, contact_id: conv.contact_id || null },
    ctx: { nome: ctx.nome, email: ctx.email || null, negocio_id: ctx.negocio_id || null, organization_id: ctx.organization_id || null, campos: ctx.campos || {}, empresa: ctx.empresa ? { segment: ctx.empresa.segment, estimated_revenue: ctx.empresa.estimated_revenue } : null },
    ag: r.agendamento, resumo: r.resumo || '', quando: q.toISOString(), faixa: fx, status: 'fila', tentados: [], criada_em: Date.now() };
  salvar(); log({ ev: 'aprovacao_criada', conversa: conv.id, quando: q.toISOString(), faixa: fx });
  return { mensagem: `${p}esse horário é fora do expediente, então preciso do OK do especialista para segurar pra você. Já pedi aqui e te confirmo em instantes.` };
}
async function respostaDoCloser(ap) { // lê o que o closer respondeu no WhatsApp depois do pedido (número principal ou alternativo)
  const k = normNome(ap.closer), tels = [CFG.closerFones[k], CFG.closerFonesAlt[k]].filter(Boolean).flatMap(variantesTel);
  if (!tels.length) return null;
  const cs = await GET(`whatsapp_conversas?select=id&telefone=in.(${tels.join(',')})`); if (!cs.length) return null;
  const ms = await GET(`whatsapp_mensagens?select=id,conteudo,enviada_em&direcao=eq.entrada&conversa_id=in.(${cs.map(c => c.id).join(',')})&enviada_em=gt.${new Date(ap.pedida_em).toISOString()}&order=enviada_em.asc&limit=10`);
  for (const m of ms) { const v = interpretarRespostaCloser(m.conteudo); if (v) return v; }
  return null;
}
async function encerrarAprovacao(cid, ap, motivo, textoLead) { // sem OK: avisa o lead e oferece horário comercial
  const alt = await proximosSlotsLivres(2).catch(() => []), primeiro = (ap.ctx.nome || ap.conv.nome_contato || '').split(' ')[0], p = primeiro ? primeiro + ', ' : '';
  const texto = textoLead || `${p}o especialista não conseguiu esse horário. Em horário comercial eu confirmo agora: ${alt.map(a => a.texto).join(' ou ')}. Qual fica melhor pra você?`;
  try { await enviar(ap.conv, [texto]); }
  catch (e) { if (e.ritmo) return; log({ ev: 'erro_aprovacao_aviso_lead', conversa: cid, erro: String(e).slice(0, 150) }); }
  ap.status = 'negada'; ap.motivo = motivo; salvar(); log({ ev: 'aprovacao_negada', conversa: cid, motivo });
  await alertar(`📅 Reunião fora do expediente de ${ap.conv.nome_contato || ap.conv.telefone} (${quandoTxt(ap.quando)}) NÃO foi marcada: ${motivo}. Avisei o lead e ofereci horário comercial.`).catch(() => {});
}
async function processarAprovacoes() {
  if (MODO_MANUAL) return;
  for (const [cid, ap] of Object.entries(estado.aprovacoes)) {
    try {
      if (!['fila', 'pendente'].includes(ap.status)) continue;
      const q = new Date(ap.quando);
      if (q.getTime() < Date.now() + 30 * 60_000) { await encerrarAprovacao(cid, ap, 'o horário pedido já passou ou está muito perto'); continue; }
      if (ap.status === 'fila') { // próximo closer da ordem que esteja livre, ainda não tentado e sem outro pedido em aberto
        const livres = (await closersDisponiveis(q).catch(() => [])).filter(c => !ap.tentados.includes(c.name));
        if (!livres.length) { await encerrarAprovacao(cid, ap, 'nenhum closer deu o OK'); continue; }
        const prox = livres.find(c => !Object.values(estado.aprovacoes).some(x => x.status === 'pendente' && x.closer === c.name));
        if (!prox) continue; // fila: espera o pedido anterior desse closer terminar
        const tel = CFG.closerFones[normNome(prox.name)]; if (!tel) { ap.tentados.push(prox.name); salvar(); continue; }
        const faixa = ap.faixa === 'consultoria40k' ? 'acima de 40 mil' : 'de 7 a 40 mil';
        ap.texto = `🗓️ Preciso do seu OK\n\n*${ap.ctx.nome || ap.conv.nome_contato || 'Lead'}* · ${fmtFone(ap.conv.telefone)}\nFaturamento ${faixa}${ap.ctx.campos?.['Nicho em que atua'] ? ' · ' + ap.ctx.campos['Nicho em que atua'] : ''}\nQuer marcar: ${quandoTxt(ap.quando)} (fora do expediente)\n\nVocê consegue fazer? Responde *SIM* ou *NÃO* por aqui.`;
        const ok = await alertar(ap.texto, [tel]);
        if (!ok) { ap.tentados.push(prox.name); salvar(); log({ ev: 'aprovacao_pedido_falhou', conversa: cid, closer: prox.name }); continue; }
        Object.assign(ap, { status: 'pendente', closer: prox.name, pedida_em: Date.now(), alt_enviado: false }); ap.tentados.push(prox.name); salvar();
        log({ ev: 'aprovacao_pedida', conversa: cid, closer: prox.name, quando: ap.quando }); continue;
      }
      const resp = await respostaDoCloser(ap);
      if (resp === 'nao') { log({ ev: 'aprovacao_recusada', conversa: cid, closer: ap.closer }); ap.status = 'fila'; ap.closer = null; salvar(); continue; }
      if (resp === 'sim') {
        const closer = ap.closer; let a;
        try { a = await agendarNoCRM(ap.conv, ap.ctx, ap.ag, ap.resumo, { closerFixo: closer }); }
        catch (e) { log({ ev: 'erro_agendar_aprovado', conversa: cid, erro: String(e).slice(0, 200) }); if (e.conflito) { ap.status = 'fila'; ap.closer = null; salvar(); } continue; }
        estado.agendados[cid] = ap.ag.data + ' ' + ap.ag.hora; ap.status = 'aprovada'; salvar();
        const primeiro = (ap.ctx.nome || ap.conv.nome_contato || '').split(' ')[0];
        const confirmacao = await confirmarReuniao(ap.conv, a.atividade?.id, `${primeiro ? primeiro + ', r' : 'R'}eservei teu horário: ${quandoTxt(a.quando)}, ${comQuem(a.closer.name)}. ${quemChamaLink(a.closer.name)} Se surgir qualquer imprevisto, me avisa por aqui que a gente reorganiza.`, ap.ctx.negocio_id);
        if (confirmacao === 'enviada') await marcarConfirmada(ap.ctx.negocio_id);
        log({ ev: 'aprovacao_ok', conversa: cid, closer, quando: ap.quando, confirmacao });
        await alertar(`✅ ${closer} deu o OK: reunião fora do expediente com ${ap.conv.nome_contato || ap.conv.telefone} marcada para ${quandoTxt(a.quando)}. Confirmação ao lead: ${confirmacao}.`).catch(() => {});
        continue;
      }
      const min = (Date.now() - ap.pedida_em) / 60_000, alt = CFG.closerFonesAlt[normNome(ap.closer)];
      if (alt && !ap.alt_enviado && min >= AP_ALT_MIN) { ap.alt_enviado = true; salvar(); await alertar(`(sem resposta no outro número) ${ap.texto}`, [alt]); log({ ev: 'aprovacao_numero_alternativo', conversa: cid, closer: ap.closer }); }
      if (min >= AP_TIMEOUT_MIN) { log({ ev: 'aprovacao_sem_resposta', conversa: cid, closer: ap.closer }); ap.status = 'fila'; ap.closer = null; salvar(); }
    } catch (e) { log({ ev: 'erro_aprovacao', conversa: cid, erro: String(e).slice(0, 200) }); }
  }
}

// ---------- aviso ao vendedor: uma mensagem por evento (recebeu, perdeu, remarcada), mesmo com a pausa de risco (é mensagem interna) ----------
const AVISOS = path.join(HERE, 'avisos-vendedor.json'); // chaves já avisadas. Arquivo próprio: comando manual não grava estado.json e, sem isto, o serviço avisaria de novo a mesma troca
let livroTeste = {};
const lerAvisos = () => { if (AUTOTESTE) return livroTeste; try { return JSON.parse(fs.readFileSync(AVISOS, 'utf8')); } catch { return {}; } };
const gravarAvisos = l => { if (AUTOTESTE || SIMULAR) return; for (const [k, t] of Object.entries(l)) if (Date.now() - t > 90 * 864e5) delete l[k]; fs.writeFileSync(AVISOS, JSON.stringify(l, null, 1)); };
const quandoTxt = q => new Date(q).toLocaleString('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const avisoFalhas = {}; // chave do aviso -> tentativas que falharam
const avisosPendentes = []; // avisos que falharam, para tentar de novo (em memória)
async function avisarVendedor(nome, tipo, r, { mudo = false, motivo = '', antes = null, reag = false } = {}) { // r: {atividade, quando, nome, telefone} · mudo: só registra a chave (primeira sincronização). Nunca lança
  try {
    if (!nome || !r?.atividade) return false;
    const tel = CFG.closerFones[normNome(nome)]; if (!tel) { log({ ev: 'aviso_vendedor_sem_telefone', vendedor: nome, tipo }); return false; }
    const livro = lerAvisos(); if (!marcarAviso(livro, chaveAviso(r.atividade, tipo, nome, r.quando))) return false; // já avisado: nunca duplica
    gravarAvisos(livro); // a chave é gravada ANTES do envio
    if (mudo) return false;
    const lead = `*${r.nome || 'Lead'}*${r.telefone ? ' · ' + fmtFone(r.telefone) : ''}`, perguntar = tipo === 'recebeu' && CFG.aceiteCloser && !AUTOTESTE && !closerOcupadoEmPergunta(nome);
    const texto = {
      recebeu: `${reag ? '🔁 RE-AGENDAMENTO para você' : '🗓️ Nova reunião para você'}\n\n${lead}\nQuando: ${quandoTxt(r.quando)}${reag ? `${antes ? '\nAntes era: ' + quandoTxt(antes) : ''}${motivo ? '\nMotivo: ' + motivo : ''}` : ''}\n\nJá está na sua agenda do CRM: ${CFG.url}/inbox${perguntar ? '\n\nVocê consegue fazer? Responde *SIM* ou *NÃO*.' : ''}`,
      perdeu: `Reunião saiu da sua agenda\n\n${lead}\nEra: ${quandoTxt(r.quando)}${motivo ? '\nMotivo: ' + motivo : ''}\n\nVocê não precisa fazer nada.`,
      remarcada: `🔁 RE-AGENDAMENTO\n\n${lead}\nNovo horário: ${quandoTxt(r.quando)}${antes ? '\nAntes era: ' + quandoTxt(antes) : ''}${motivo ? '\nMotivo: ' + motivo : ''}\n\n${CFG.url}/inbox`,
    }[tipo];
    if (SIMULAR) { console.log(`(simulado) aviso a ${nome}:\n${texto}\n`); return false; }
    const ok = await alertar(texto, [tel]);
    if (ok && perguntar) { estado.aceite[r.atividade] = { closer: nome, status: 'pendente', pedida_em: Date.now(), tentados: [nome], quando: r.quando, criada: Date.now() }; salvar(); }
    if (!ok) { const k = chaveAviso(r.atividade, tipo, nome, r.quando); avisoFalhas[k] = (avisoFalhas[k] || 0) + 1; if (avisoFalhas[k] < 3) { const l2 = lerAvisos(); delete l2[k]; gravarAvisos(l2); } } // ponytail: contador em memória, zera no reinício
    log({ ev: ok ? 'aviso_vendedor' : 'aviso_vendedor_falhou', vendedor: nome, tipo, atividade: r.atividade, quando: r.quando });
    if (!ok && (avisoFalhas[chaveAviso(r.atividade, tipo, nome, r.quando)] || 0) < 3) avisosPendentes.push({ nome, tipo, r, op: { motivo, antes } });
    else if (!ok) alertar(`⚠️ Não consegui avisar ${nome} no WhatsApp (${tipo}): ${r.nome || 'lead'}, ${quandoTxt(r.quando)}. Avise por fora.`).catch?.(() => {});
    return !!ok;
  } catch (e) { log({ ev: 'aviso_vendedor_falhou', vendedor: nome, tipo, erro: String(e).slice(0, 150) }); return false; }
}
async function refDaAtividade(atv) { // dados do lead para o aviso, a partir da atividade do CRM
  const r = Object.values(estado.reunioes).find(x => x.atividade === atv.id); let telefone = r?.telefone || '';
  if (!telefone && atv.contact_id) { try { telefone = ((await GET(`contacts?select=phone&id=eq.${atv.contact_id}`))[0]?.phone || '').replace(/\D/g, ''); } catch {} }
  return { atividade: atv.id, quando: atv.date_time, nome: r?.nome || (atv.title || '').replace(/^Reunião Place2u & /, ''), telefone };
}
async function reatribuirAtividade(atv, para, { forcar = false, motivo = '' } = {}) { // troca o vendedor de uma reunião; recusa se o novo tem reunião dentro do bloqueio ou está indisponível
  const cl = await carregarClosers(), oc = await agendaOcupada(true), de = cl.todos.find(x => x.name === atv.responsible);
  if (para.name === atv.responsible) throw new Error(`a reunião já é de ${para.name}`);
  if (!forcar && ocupado(para.name, atv.date_time, oc, regraAgenda())) { const e = new Error(`CONFLITO: ${para.name} está ocupado ou indisponível em ${chaveSlot(new Date(atv.date_time))} (bloqueio de ${CFG.bloqueioMin} min). Para trocar assim mesmo, use --forcar.`); e.conflito = true; throw e; }
  let gid = null;
  try { if (atv.google_event_id && de?.email) await FN('google-calendar-sync', { action: 'delete', responsibleEmail: de.email, externalEventId: atv.google_event_id }); } catch (e) { log({ ev: 'erro_google', erro: String(e) }); }
  try { const g = await FN('google-calendar-sync', { action: 'create', responsibleEmail: para.email, activity: { title: motivo ? `${atv.title} (RE-AGENDAMENTO)` : atv.title, type: atv.type, dateTime: atv.date_time, notes: motivo ? `🔁 RE-AGENDAMENTO (troca de closer). Motivo: ${motivo}. De ${atv.responsible} para ${para.name}.\n\n${atv.notes || ''}` : atv.notes, attendeeEmail: null } }); gid = g?.eventId || g?.id || null; } catch (e) { log({ ev: 'erro_google', erro: String(e) }); }
  await PATCH(`activities?id=eq.${atv.id}`, { responsible: para.name, google_event_id: gid, google_synced: !!gid, ...(motivo ? { notes: `🔁 RE-AGENDAMENTO (troca de closer). Motivo: ${motivo}. De ${atv.responsible} para ${para.name}.\n\n${atv.notes || ''}`, title: `${String(atv.title || '').replace(/ \(RE-AGENDAMENTO\)$/, '')} (RE-AGENDAMENTO)` } : {}) });
  estado.agenda_planilha_em = 0; // troca de closer: a planilha é atualizada na próxima rodada
  log({ ev: 'reatribuida', atividade: atv.id, de: atv.responsible, para: para.name, quando: atv.date_time });
  const ref = await refDaAtividade(atv);
  await avisarVendedor(atv.responsible, 'perdeu', ref, { motivo: (motivo ? motivo + '; ' : '') + 'passou para ' + para.name }); await avisarVendedor(para.name, 'recebeu', ref, motivo ? { reag: true, motivo } : {});
  return `✓ ${atv.title} → ${para.name}${gid ? ' (Google ok)' : ' (sem Google)'}`; // o estado do serviço se acerta sozinho na rodada seguinte (reconciliarReunioes)
}
async function reconciliarReunioes() { // o CRM é a fonte da verdade: reunião cancelada, trocada de vendedor ou de horário lá, vale o que está lá
  if (MODO_MANUAL) return;
  for (const a of avisosPendentes.splice(0, 2)) await avisarVendedor(a.nome, a.tipo, a.r, a.op); // no máximo 2 por rodada
  const mudo = !estado.reconciliado_em; // primeira vez: só sincroniza e marca os avisos como já dados (sem aviso retroativo de troca antiga)
  const futuras = Object.entries(estado.reunioes).filter(([, r]) => r.atividade && Date.parse(r.quando) > Date.now());
  let acts = [], cl;
  if (futuras.length) { try { acts = await GET(`activities?select=id,status,result,responsible,date_time&id=in.(${futuras.map(([, r]) => r.atividade).join(',')})`); cl = await carregarClosers(); } catch (e) { log({ ev: 'erro_reconciliar', erro: String(e).slice(0, 150) }); return; } } // leitura falhou: não mexe em nada
  if (futuras.length > 1 && !acts.length) { log({ ev: 'erro_reconciliar', erro: 'o CRM não devolveu nenhuma das reuniões; nada foi alterado' }); return; }
  const porId = Object.fromEntries(acts.map(a => [a.id, a])); let mudou = 0;
  for (const [cid, r] of futuras) {
    const a = porId[r.atividade], ref = { atividade: r.atividade, quando: a?.date_time || r.quando, nome: r.nome, telefone: r.telefone };
    if (!a) { try { if ((await GET(`activities?select=id&id=eq.${r.atividade}`)).length) continue; } catch { continue; } } // leitura parcial não apaga reunião válida
    if (!a || a.status !== 'pending') { // cancelada, apagada ou concluída no CRM: sai do estado e os lembretes param
      if (!a || /cancel/i.test(a.result || '')) await avisarVendedor(a?.responsible || r.closer, 'perdeu', ref, { mudo, motivo: 'cancelada no CRM' });
      delete estado.reunioes[cid]; delete estado.agendados[cid]; mudou++; log({ ev: 'reconciliada', conversa: cid, atividade: r.atividade, mudanca: a ? 'status ' + a.status : 'apagada no CRM' }); continue;
    }
    const novoQuando = Date.parse(a.date_time) !== Date.parse(r.quando);
    if (a.responsible && a.responsible !== r.closer) { // trocaram o vendedor
      await avisarVendedor(r.closer, 'perdeu', ref, { mudo, motivo: 'passou para ' + a.responsible }); await avisarVendedor(a.responsible, 'recebeu', ref, { mudo });
      log({ ev: 'reconciliada', conversa: cid, atividade: r.atividade, mudanca: `vendedor ${r.closer} → ${a.responsible}` });
      r.closer = a.responsible; r.closerEmail = cl.todos.find(x => x.name === a.responsible)?.email || null; mudou++;
    } else if (novoQuando) await avisarVendedor(r.closer, 'remarcada', ref, { mudo, antes: r.quando });
    if (novoQuando) { log({ ev: 'reconciliada', conversa: cid, atividade: r.atividade, mudanca: `horário ${r.quando} → ${a.date_time}` }); r.quando = new Date(a.date_time).toISOString(); r.enviados = {}; mudou++; } // horário novo: os lembretes recomeçam
  }
  if (mudou || mudo) { estado.reconciliado_em = new Date().toISOString(); salvar(); }
}

// ---------- confirmação da reunião ao lead: tenta na hora; se o ritmo segurar, entra na fila e sai nas rodadas seguintes ----------
const marcarConfirmada = dealId => dealId && POST('custom_field_values?on_conflict=entity_id,field_id', [{ user_id: sessao.user_id, entity: 'deal', entity_id: dealId, field_id: CRM.campos.status_reuniao, value: 'Confirmada' }], 'resolution=merge-duplicates,return=minimal').catch(() => {}); // status 'Confirmada' só quando a confirmação saiu para o lead
async function confirmarReuniao(conv, atividade, texto, deal) { // devolve o que de fato aconteceu, para o alerta ao David dizer a verdade
  try { await enviar(conv, [texto]); return 'enviada'; }
  catch (e) {
    if (e.ritmo && !MODO_MANUAL) { // a resposta ao lead acabou de sair, então o ritmo quase sempre segura esta 2ª mensagem (rodada manual não grava estado: a fila se perderia)
      estado.fila_confirmacao = estado.fila_confirmacao.filter(x => x.conv.id !== conv.id); // remarcou: fica só a confirmação mais nova
      estado.fila_confirmacao.push({ conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato, contact_id: conv.contact_id }, atividade, texto, t: Date.now(), deal }); salvar();
      log({ ev: 'confirmacao_na_fila', conversa: conv.id }); return 'na fila, sai nos próximos minutos';
    }
    log({ ev: 'erro_confirmacao', conversa: conv.id, erro: String(e).slice(0, 150) }); return 'NÃO enviada (' + String(e).slice(0, 80) + ')';
  }
}
async function drenarConfirmacoes() { // uma por rodada e só quando o ritmo libera (sem rajada); vale 30 min
  if (MODO_MANUAL || !estado.fila_confirmacao.length) return; // rodada manual não mexe na fila do serviço
  if (!janelaEm(agoraSP())) { for (const i of estado.fila_confirmacao) if (i.t) i.t = Math.max(i.t, Date.now() - 60_000); return; } // fora da janela: espera, sem contar os 30 min
  const item = estado.fila_confirmacao[0];
  const vale = estado.reunioes[item.conv.id]?.atividade === item.atividade; // reunião cancelada ou remarcada depois: a confirmação antiga não sai
  const perdeu = async motivo => {
    log({ ev: 'confirmacao_descartada', conversa: item.conv.id, motivo });
    if (!vale) return;
    await alertar(`⚠️ A confirmação da reunião de ${item.conv.nome_contato || item.conv.telefone} não chegou ao lead (${motivo}). A reunião está criada no CRM; confirme com ele pelo Inbox: ${CFG.url}/inbox`);
    anotar(item.conv, `Confirmação da reunião não foi enviada ao lead (${motivo}). A reunião segue criada.`, { chave: 'confirmacao_perdida|' + item.atividade });
  };
  if (!vale || Date.now() - item.t > 30 * 60_000) { estado.fila_confirmacao.shift(); salvar(); await perdeu(vale ? 'ritmo de envio ocupado por 30 min' : 'reunião mudou'); return; }
  if (!podeEnviarAgora('resposta')) return;
  let atv; try { [atv] = await GET(`activities?select=status&id=eq.${item.atividade}`); } catch { return; } // CRM fora do ar: espera a próxima rodada
  if (!atv || atv.status !== 'pending') { estado.fila_confirmacao.shift(); salvar(); await perdeu('reunião cancelada no CRM'); return; } // cancelada direto no CRM: não confirma reunião que não existe mais
  estado.fila_confirmacao.shift(); salvar(); // sai da fila antes do envio: se o processo cair aqui, nunca manda duas vezes
  item.conv.viaOutro = !!(item.conv.numero_id && numerosEstado[item.conv.numero_id] && numerosEstado[item.conv.numero_id] !== 'open'); // número da conversa caiu: vai pelo ativo, como no tratar()
  try { await enviar(item.conv, [item.texto]); log({ ev: 'confirmacao_enviada', conversa: item.conv.id, espera_s: Math.round((Date.now() - item.t) / 1000) }); await marcarConfirmada(item.deal); }
  catch (e) { if (e.ritmo) { estado.fila_confirmacao.unshift(item); salvar(); } else await perdeu('erro no envio: ' + String(e).slice(0, 80)); }
}

const fmtFone = t => (t || '').replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');
function alertaAgendamento(conv, ctx, r, closerInfo) {
  const nome = ctx.nome || conv.nome_contato || conv.telefone;
  const empresa = ctx.empresa?.name ? ` — ${ctx.empresa.name}` : '';
  const perfil = PERFIL[r.classificacao] || r.classificacao;
  let resumo = (r.resumo || '').trim();
  if (resumo.length > 900) { const c = resumo.slice(0, 900); resumo = c.slice(0, Math.max(c.lastIndexOf('. '), 600) + 1); }
  return `🗓️ Reunião marcada — ${CFG.assinatura}\n\n*${nome}*${empresa} · ${fmtFone(conv.telefone)}\nQuando: ${r.agendamento.texto}\nCloser: ${closerInfo}\nPerfil: ${perfil}\n\n${resumo}\n\n${CFG.url}/inbox`;
}

// ---------- sorteio Oráculo × SDR humana (experimento): metade dos leads novos fica só com o Oráculo ----------
// Grupo fixo por lead (hash do id), só para leads criados depois de estado.sorteio_desde. Grupo "oraculo": boas-vindas na hora e etiqueta "Oráculo" no CRM.
// Grupo "humano": o Oráculo não toca; se ninguém do time responder em SORTEIO_RESGATE_H horas, ele socorre e marca o resgate (medido à parte).
estado.grupos ||= {}; if (CFG.sorteioPct > 0 && !MODO_MANUAL) estado.sorteio_desde ||= new Date().toISOString();
function grupoDoLead(lead) {
  if (!(CFG.sorteioPct > 0) || !estado.sorteio_desde || !lead?.id || Date.parse(lead.created_at) < Date.parse(estado.sorteio_desde)) return null;
  const h = [...('grupo|' + lead.id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return h % 100 < CFG.sorteioPct ? 'oraculo' : 'humano';
}
function grupoDaConversa(conv) {
  const vs = new Set(variantesTel(normTel(conv?.telefone || '')));
  for (const [id, g] of Object.entries(estado.grupos)) if ((conv?.contact_id && g.contact_id === conv.contact_id) || (g.tel && vs.has(g.tel))) return { id, ...g };
  return null;
}
let tagOraculoId = null;
async function etiquetarOraculo(lead) { // etiqueta "Oráculo" no lead e no contato: o time sabe que esse lead é só do Oráculo
  try {
    if (!tagOraculoId) { const [t] = await GET(`tags?select=id&name=eq.${encodeURIComponent('Oráculo')}`); tagOraculoId = t?.id || (await POST('tags', { user_id: sessao.user_id, name: 'Oráculo', color: '#FF6A1A' }))?.[0]?.id; }
    if (!tagOraculoId) return;
    const [l] = await GET(`lead_inbox?select=tags&id=eq.${lead.id}`); const tags = Array.isArray(l?.tags) ? l.tags : [];
    if (!tags.includes(tagOraculoId)) await PATCH(`lead_inbox?id=eq.${lead.id}`, { tags: [...tags, tagOraculoId] });
    if (lead.contact_id) { const [c] = await GET(`contacts?select=tags&id=eq.${lead.contact_id}`); const ct = Array.isArray(c?.tags) ? c.tags : []; if (!ct.includes(tagOraculoId)) await PATCH(`contacts?id=eq.${lead.contact_id}`, { tags: [...ct, tagOraculoId] }); }
  } catch (e) { log({ ev: 'erro_etiqueta_oraculo', lead: lead.id, erro: String(e).slice(0, 150) }); }
}

// ---------- passar para ligação: o Oráculo conduz o WhatsApp e chama a SDR humana quando a voz converte mais ----------
estado.ligacoes ||= {};
async function criarLigacao(conv, ctx, r) {
  if (!r.ligacao?.motivo || MODO_MANUAL || SIMULAR) return;
  const ant = estado.ligacoes[conv.id]; if (ant && Date.now() - ant.t < 20 * 3600_000) return; // uma por lead por dia
  const cl = await carregarClosers(); const ativos = CFG.sdrsLigacao.map(n => cl.todos.find(x => x.active && normNome(x.name) === normNome(n))).filter(Boolean);
  if (!ativos.length) { log({ ev: 'ligacao_sem_sdr' }); return; }
  const hoje = diaSP(Date.now()), carga = n => Object.values(estado.ligacoes).filter(l => l.sdr === n && diaSP(l.t) === hoje).length;
  const sdr = ativos.sort((a, b) => carga(a.name) - carga(b.name))[0];
  const nome = ctx.nome || conv.nome_contato || conv.telefone, contas = CICLOS.linhas(CICLOS.calcular(estado.numeros?.[conv.id])), fws = (estado.fw_usados?.[conv.id] || []).map(f => f.replace(/\.md$/, ''));
  const notes = `📞 Ligação pedida pelo ${CFG.assinatura} (Oráculo).\nMotivo: ${r.ligacao.motivo}${r.ligacao.melhor_horario ? `\nMelhor horário: ${r.ligacao.melhor_horario}` : ''}\nTelefone: ${fmtFone(conv.telefone)}\n\nRoteiro:\n${String(r.ligacao.roteiro || '').split('|').map(x => '• ' + x.trim()).filter(x => x.length > 2).join('\n')}\n\nQuem é: ${r.resumo || ''}${contas.length ? '\n\n📊 Contas do lead:\n' + contas.map(x => '• ' + x).join('\n') : ''}${fws.length ? '\n\nFrameworks que ele já viu: ' + fws.join(', ') : ''}\n\nDepois da ligação: registre o resultado nesta atividade. O Oráculo continua o WhatsApp a partir dela.`;
  const quando = new Date(Date.now() + 20 * 60_000).toISOString();
  const res = await fetch(`${CFG.url}/rest/v1/activities`, { method: 'POST', headers: { ...(await hdr()), Prefer: 'return=representation' }, body: JSON.stringify({ user_id: sessao.user_id, type: 'call', title: `Ligar para ${nome} (pedido do Oráculo)`, date_time: quando, responsible: sdr.name, status: 'pending', deal_id: ctx.negocio_id || null, contact_id: conv.contact_id || null, organization_id: ctx.organization_id || null, notes }) });
  if (!res.ok) { log({ ev: 'erro_ligacao', conversa: conv.id, erro: (await res.text()).slice(0, 200) }); return; }
  const [atv] = await res.json(); estado.ligacoes[conv.id] = { t: Date.now(), sdr: sdr.name, atividade: atv?.id, motivo: r.ligacao.motivo, nome, telefone: conv.telefone }; salvar();
  log({ ev: 'ligacao_criada', conversa: conv.id, nome, sdr: sdr.name, motivo: r.ligacao.motivo, atividade: atv?.id }); participou(conv, 'ligação pedida à SDR');
  if (/^LEAD QUENTE/.test(r.ligacao.motivo) && CFG.discordAquisicao && !SIMULAR) fetch(CFG.discordAquisicao, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'Oráculo · Place2u', allowed_mentions: { parse: [] }, content: `🔥 **Lead quente para agendar** · ${nome} · ${fmtFone(conv.telefone)}\nSDR da vez: **${sdr.name}** · ${String(r.ligacao.motivo).slice(0, 300)}\nLiga, confirma a dor e quem decide, pede o compromisso e marca com ${CFG.ordem[0]?.map(primeiroNomeDe).join('/') || 'o especialista'}. Atividade no CRM.`.slice(0, 1990) }) }).catch(() => {});
  const tel = foneDoTime(sdr.name);
  await alertar(`📞 ${primeiroNomeDe(sdr.name)}, o Oráculo pediu uma ligação: *${nome}* · ${fmtFone(conv.telefone)}\nMotivo: ${r.ligacao.motivo}${r.ligacao.melhor_horario ? '\nMelhor horário: ' + r.ligacao.melhor_horario : ''}\nRoteiro e briefing na atividade: ${CFG.url}/deal/${ctx.negocio_id || ''}`, tel ? [tel] : [CFG.alerta]).catch(() => {});
}

// ---------- dúvidas sem resposta na base e retorno do time (respostas e correções vindas do painel) ----------
const PENDENTES = path.join(HERE, 'conhecimento-pendente.jsonl');
function registrarDuvida(conv, r) {
  const q = String(r.duvida_sem_base || '').trim(); if (!q || SIMULAR || MODO_MANUAL) return;
  let ja = ''; try { ja = fs.readFileSync(PENDENTES, 'utf8'); } catch { }
  if (ja.includes(JSON.stringify(q.slice(0, 300)))) return;
  fs.appendFileSync(PENDENTES, JSON.stringify({ t: new Date().toISOString(), conversa: conv.id, nome: conv.nome_contato || '', pergunta: q.slice(0, 300) }) + '\n'); log({ ev: 'duvida_sem_base', conversa: conv.id, pergunta: q.slice(0, 200) });
}
let timeCache = { t: 0, txt: '' };
function blocoDoTime() { // respostas do time às dúvidas pendentes e correções da auditoria (painel/dados): voltam para todo prompt
  if (Date.now() - timeCache.t < 300_000) return timeCache.txt;
  const ler = n => { try { return fs.readFileSync(path.join(HERE, '..', 'painel', 'dados', n), 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
  const resp = ler('respostas-conhecimento.jsonl').filter(x => x.pergunta && x.resposta).slice(-40), corr = ler('auditoria.jsonl').filter(x => x.nota === 'ruim' && x.comentario).slice(-15);
  let campo = []; try { campo = fs.readFileSync(CAMPO_TIME, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(x => ['objecao', 'argumento', 'ideia', 'caso'].includes(x.tipo)).slice(-20); } catch { }
  timeCache = { t: Date.now(), txt: (campo.length ? `## Do campo (o que os vendedores contaram: objeções reais, argumentos e casos que funcionaram; use como referência, sem citar o vendedor)\n${campo.map(x => `- [${x.tipo}] ${x.resumo}`).join('\n')}\n\n` : '') + (resp.length ? `## Respostas do time (fonte da verdade para estas dúvidas)\n${resp.map(x => `- P: ${x.pergunta}\n  R: ${x.resposta}`).join('\n')}\n\n` : '') + (corr.length ? `## Correções do time (respostas suas que o time marcou como ruins: não repita)\n${corr.map(x => `- Você disse: "${String(x.mensagem || '').slice(0, 160)}" → problema: ${x.comentario}`).join('\n')}\n\n` : '') };
  return timeCache.txt;
}

// ---------- vendedor: ritmo (ciclo, reuniões por venda, projeção) e resumo do dia às 8h, 11h, 14h e 16h no WhatsApp dele ----------
const ritmoCache = {}; let etapasNome = null;
async function ritmoDoVendedor(nome) {
  const c = ritmoCache[nome]; if (c && Date.now() - c.t < 600_000) return c.r;
  const d180 = new Date(Date.now() - 180 * 864e5).toISOString(), q = encodeURIComponent(nome);
  const [ganhos, reunioes] = await Promise.all([GETTodos(`deals?select=value,created_at,won_at&status=eq.won&responsible=eq.${q}&won_at=gte.${d180}`), GETTodos(`activities?select=date_time,status,result&type=eq.meeting&responsible=eq.${q}&date_time=gte.${d180}&date_time=lte.${new Date().toISOString()}`)]);
  const r = VEND.ritmo({ ganhos, reunioes }); Object.defineProperty(r, 'ganhos', { value: ganhos, enumerable: false }); ritmoCache[nome] = { t: Date.now(), r }; return r;
}
let metasCache = { t: 0, mes: '', lista: [] };
async function metaDoCRM(nome) { // meta do mês cadastrada no CRM (monthly_goals) e o progresso calculado pelo próprio CRM (get_monthly_goal_progress)
  const mes = diaSP(Date.now()).slice(0, 7) + '-01';
  if (metasCache.mes !== mes || Date.now() - metasCache.t > 600_000) { const r = await fetch(`${CFG.url}/rest/v1/rpc/get_monthly_goal_progress`, { method: 'POST', headers: await hdr(), body: JSON.stringify({ p_month: mes }) }); metasCache = { t: Date.now(), mes, lista: r.ok ? await r.json() : [] }; }
  const cl = await carregarClosers(), u = cl.todos.find(x => normNome(x.name) === normNome(nome)); if (!u) return null;
  const gs = metasCache.lista.filter(g => g.user_id === u.id); if (!gs.length) return null;
  const g = gs.find(x => x.role === 'closer') || gs.find(x => x.role === 'sdr') || gs[0];
  return { vendas: g.target_count, valor: null, sugerida: false, feito: g.achieved_count, papel: g.role };
}
async function fraseDoVendedor(nome) { try { return VEND.fraseRitmo(await ritmoDoVendedor(nome), nome); } catch (e) { log({ ev: 'erro_ritmo_vendedor', vendedor: nome, erro: String(e).slice(0, 120) }); return ''; } }
async function dadosDoVendedor(nome) {
  etapasNome ||= Object.fromEntries((await GET('funnel_stages?select=id,name')).map(x => [x.id, x.name]));
  const q = encodeURIComponent(nome), hoje = diaSP(Date.now()), ini = new Date(hoje + 'T00:00:00-03:00').toISOString(), fim = new Date(hoje + 'T23:59:59-03:00').toISOString();
  const metaCRM = await metaDoCRM(nome).catch(() => null);
  const [rit, reunHoje, abertos, pend, feitas, ganhosHoje, futuras7, noShows] = await Promise.all([
    ritmoDoVendedor(nome),
    GET(`activities?select=id,title,date_time,status,result,contacts(name)&type=eq.meeting&responsible=eq.${q}&date_time=gte.${ini}&date_time=lte.${fim}&order=date_time.asc`),
    GETTodos(`deals?select=id,title,value,stage_id,updated_at,probability&status=eq.open&responsible=eq.${q}`),
    GET(`activities?select=id,title,type,date_time,contacts(name),deals(title)&status=eq.pending&responsible=eq.${q}&type=neq.meeting&date_time=lte.${fim}&order=date_time.asc&limit=60`),
    GET(`activities?select=id&status=eq.done&responsible=eq.${q}&completed_at=gte.${ini}&limit=200`).catch(() => []),
    GET(`deals?select=title,value&status=eq.won&responsible=eq.${q}&won_at=gte.${ini}`),
    GET(`activities?select=id&type=eq.meeting&status=eq.pending&responsible=eq.${q}&date_time=gte.${new Date().toISOString()}&date_time=lte.${new Date(Date.now() + 7 * 864e5).toISOString()}`).catch(() => []),
    GET(`activities?select=id,result&type=eq.meeting&responsible=eq.${q}&date_time=gte.${new Date(Date.now() - 30 * 864e5).toISOString()}&date_time=lte.${new Date().toISOString()}`).catch(() => []),
  ]);
  const hm = t => new Date(t).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }), dias = t => Math.floor((Date.now() - Date.parse(t)) / 864e5);
  const TESTE_RE = /\bteste\b|^[a-z]{1,7}$/i; // negócio e atividade de teste ou digitado à toa não entram no resumo
  const ab = abertos.filter(d => !TESTE_RE.test(String(d.title || '').trim())).map(d => ({ id: d.id, titulo: String(d.title || '').split('|')[0].trim().slice(0, 40), valor: Number(d.value || 0), prob: Number(d.probability || 0), etapa: String(etapasNome[d.stage_id] || 'sem etapa').trim(), dias: dias(d.updated_at) }));
  const porEtapa = Object.values(ab.reduce((o, d) => { const x = (o[d.etapa] ||= { etapa: d.etapa, n: 0, valor: 0, parados: 0 }); x.n++; x.valor += d.valor; if (d.dias >= 3) x.parados++; return o; }, {})), previsto = ab.reduce((s, d) => s + d.valor * d.prob / 100, 0);
  const NEGOC = /negocia|aceite|pagamento|proposta|apresenta/i;
  const parados = ab.filter(d => d.dias >= 5).sort((a, b) => b.valor - a.valor || b.dias - a.dias), naoAvancou = ab.filter(d => NEGOC.test(d.etapa) && d.dias >= 3).sort((a, b) => b.dias - a.dias);
  const paradosSo = parados.filter(p => !naoAvancou.includes(p));
  return { nome, porEtapa, previsto, abertos: ab, futuras7: futuras7.length, noShows30: noShows.filter(a => /no.?show|n[aã]o compareceu/i.test(a.result || '')).length, meta: metaCRM || VEND.metaDoMes(rit.ganhos || [], new Date(), CFG.metas[normNome(nome)]), ritmo: metaCRM?.papel === 'closer' ? { ...rit, vendasMes: metaCRM.feito, projecao: Math.max(rit.projecao, metaCRM.feito) } : rit, reunioesHoje: reunHoje.map(r => ({ status: r.status, date_time: r.date_time, hora: hm(r.date_time), lead: r.contacts?.name || String(r.title || '').replace(/^Reunião Place2u & /, '') })),
    avancou: ab.filter(d => d.dias === 0 && NEGOC.test(d.etapa)), naoAvancou, parados: paradosSo, valorParado: paradosSo.reduce((s, d) => s + d.valor, 0),
    atividades: pend.filter(a => !TESTE_RE.test(String(a.title || '').trim()) && !/\bteste\b/i.test(a.contacts?.name || '') && !/\bteste\b/i.test(a.deals?.title || '')).map(a => ({ titulo: (String(a.title || a.type).slice(0, 50) + ((a.contacts?.name || a.deals?.title) && !String(a.title || '').includes(a.contacts?.name || '§') ? ' · ' + String(a.contacts?.name || a.deals?.title).split('|')[0].trim().slice(0, 30) : '')), hora: Date.parse(a.date_time) >= Date.parse(ini) ? hm(a.date_time) : '', vencida: Date.parse(a.date_time) < Date.parse(ini) })),
    feitoHoje: feitas, ganhosHoje: ganhosHoje.map(g => ({ titulo: String(g.title || '').split('|')[0].trim(), valor: Number(g.value || 0) })) };
}
estado.resumos_vendedor ||= {};
const OFERTAS_ARQ = path.join(HERE, 'conhecimento', 'ofertas-valor.json');
const catalogoOfertas = () => { try { return OFV.catalogo(JSON.parse(fs.readFileSync(OFERTAS_ARQ, 'utf8'))); } catch { return OFV.catalogo(null); } };
function ocupadosDoCloser(dv) { // reuniões do CRM (1 h) + compromissos da Google Agenda dele (agenda-google.json, gravado pelo serviço)
  const l = (dv.reunioesHoje || []).filter(r => r.status === 'pending').map(r => [Date.parse(r.date_time), null]);
  try { const g = JSON.parse(fs.readFileSync(path.join(HERE, 'agenda-google.json'), 'utf8')); const k = Object.keys(g.ocupado || {}).find(n => normNome(n) === normNome(dv.nome)); for (const [a, b] of (g.ocupado?.[k] || [])) l.push([Date.parse(a), Date.parse(b)]); } catch { }
  return l;
}
const buracosDoCloser = (dv, agora = Date.now()) => OFV.buracos(ocupadosDoCloser(dv), agora);
function aprendizadoOfertas() { const av = OFV.avaliarOfertas(estado.ofertas_sugeridas || []); return av; }
const SCHEMA_JOGADAS = () => JSON.stringify({ type: 'object', additionalProperties: false, properties: {
  jogadas: { type: 'array', maxItems: 3, items: { type: 'object', additionalProperties: false, properties: {
    negocio: { type: 'string', description: 'nome do negócio como está no dossiê' },
    objecao: { type: 'string', description: 'a objeção real provável e a evidência do CRM em 1 frase curta (até 170 caracteres); sem evidência, a pergunta que descobre' },
    objecao_tipo: { type: 'string', enum: Object.keys(OFV.OBJECOES), description: 'categoria da objeção: ' + Object.entries(OFV.OBJECOES).map(([k, v]) => k + ' = ' + v).join('; ') },
    oferta: { type: 'string', enum: [...catalogoOfertas().map(o => o.id), 'nenhuma'], description: 'a oferta de valor do catálogo que mais faz ESTE cliente avançar (reciprocidade: entregar valor antes de pedir a decisão)' },
    jogada: { type: 'string', description: 'a ideia em tom de parceiro ("e se a gente oferecer…?", "já pensou em…?", "tenta…"), dizendo por que essa oferta destrava ESTE cliente e como ela leva à decisão, até 280 caracteres. Táticas diferentes em cada negócio' },
    quando: { type: 'string', description: 'em qual buraco da agenda do closer fazer (ex.: "no teu livre das 11h às 14h"); vazio se não houver buraco hoje' },
    frase: { type: 'string', description: 'a frase curta pronta para o vendedor mandar ao cliente oferecendo isso (até 240 caracteres), terminando em escolha entre dois horários ou duas opções' } }, required: ['negocio', 'objecao', 'objecao_tipo', 'oferta', 'jogada', 'quando', 'frase'] } },
  ideia: { type: ['string', 'null'], description: 'uma ideia extra que ninguém está olhando para gerar reunião ou acelerar o mês (indicação, reativação, no-show, upsell), em tom de sugestão, até 280 caracteres; null se não houver' },
}, required: ['jogadas', 'ideia'] });
async function jogadasDoDia(dv, { registrar = false, origem = 'resumo' } = {}) { // pipeline review: 2 a 3 jogadas (objeção real → oferta de valor → frase) encaixadas nos buracos da agenda; cache de 3 h
  if (!dv?.abertos?.length) return '';
  const dossie = await dossieDoTime(dv, ''); if (!dossie) return '';
  const livres = buracosDoCloser(dv), cat = catalogoOfertas(), apr = aprendizadoOfertas();
  const chave = normNome(dv.nome), ass = 'v4|' + OFV.textoBuracos(livres) + '|' + dossie.length + '|' + dossie.slice(0, 200), c = (estado.jogadas ||= {})[chave];
  let r = c && c.ass === ass && Date.now() - c.t < 3 * 3600_000 ? c.r : null;
  if (!r) {
    const prompt = `## MODO MENTOR COMERCIAL (você NÃO fala com cliente; escreve para o vendedor ${dv.nome} da Place2u)
Você é o mentor que os vendedores AMAM: estrategista sênior, parceiro, com ideias. Escolha os 2 ou 3 negócios do dossiê com mais chance de avançar agora. Para cada um: a objeção real (com a evidência do CRM) e UMA oferta de valor do catálogo que faça o cliente AVANÇAR e querer muito fechar. A lógica é reciprocidade e prova: a gente entrega uma amostra real do trabalho (especialista, diagnóstico, cadastro junto, planilha com os números dele, plano de 30 dias) e, no fim dessa entrega, o próximo passo natural é a decisão. Diga como a oferta termina na decisão (ex.: "no fim do cadastro, já combina a data de início").
Encaixe as jogadas nos BURACOS da agenda do closer hoje: ${livres.length ? OFV.textoBuracos(livres) : 'nenhum buraco hoje (sugira para amanhã)'}.
Concessão (marcada no catálogo) só como "se o David aprovar". Nunca prometa o que não está no catálogo, nunca invente desconto, case, número ou escassez. Prazo real: condição de Black Friday até 27/11. Tom de sugestão, nunca ordem seca nem mensagem de rompimento. Ofertas diferentes em cada negócio. Português simples, "tu".
Ritmo: ${VEND.fraseRitmo(dv.ritmo, dv.nome) || 'sem histórico'} · Meta: ${dv.meta?.vendas ? `${dv.meta.feito ?? dv.ritmo?.vendasMes ?? 0} de ${dv.meta.vendas}` : '—'} · No-shows 30 dias: ${dv.noShows30 || 0}

## Catálogo de ofertas de valor (com o que o Merovíngio já mediu: avanço de etapa em 7 dias)
${OFV.blocoCatalogo(cat, apr.porOferta)}
${(() => { const pp = OFV.padroes(estado.ofertas_sugeridas || [], cat).prompt; return pp ? `\n## Padrões que funcionam (tipo de objeção → oferta, medido no nosso funil; prefira o que está acima da média, sem ignorar o caso concreto)\n${pp}` : ''; })()}

## Dossiê
${dossie}

Agora: ${agoraSP().toLocaleString('pt-BR')}. Responda só o JSON.`;
    try { r = await gerarA(prompt, { schema: SCHEMA_JOGADAS() }); } catch (e) { log({ ev: 'erro_jogadas', vendedor: dv.nome, erro: String(e).slice(0, 150) }); return ''; }
    estado.jogadas[chave] = { t: Date.now(), ass, r }; salvar();
  }
  const nomeOf = id => cat.find(o => o.id === id);
  const L = (r.jogadas || []).map(j => { const o = nomeOf(j.oferta); return `*${j.negocio}*\n🔎 ${semTravessao(j.objecao)}${o ? `\n🎁 *${o.nome}*${o.aprovacao ? ' _(se o David aprovar)_' : ''}${j.quando ? ` · ${semTravessao(j.quando)}` : ''}` : ''}\n💡 ${semTravessao(j.jogada)}\n💬 _"${semTravessao(j.frase).replace(/^"|"$/g, '')}"_`; });
  if (!L.length) return '';
  if (registrar) { const hoje = diaSP(Date.now()); estado.ofertas_sugeridas ||= [];
    for (const j of r.jogadas || []) { if (!j.oferta || j.oferta === 'nenhuma') continue; const d = dv.abertos.find(x => normNome(x.titulo) === normNome(j.negocio)) || dv.abertos.find(x => normNome(j.negocio).includes(normNome(x.titulo).split(' ')[0] || '#'));
      if (d?.id && !estado.ofertas_sugeridas.some(s => s.deal === d.id && s.oferta === j.oferta && s.dia === hoje)) estado.ofertas_sugeridas.push({ deal: d.id, titulo: d.titulo, vendedor: dv.nome, oferta: j.oferta, objecao_tipo: j.objecao_tipo || 'outro', objecao: String(j.objecao || '').slice(0, 300), frase: String(j.frase || '').slice(0, 300), origem, etapa: d.etapa, t: Date.now(), dia: hoje, avancou: null }); }
    salvar(); estado.ofertas_planilha_suja = true; }
  const cab = livres.length ? `🎯 *Jogadas do dia* · teus horários livres: ${OFV.textoBuracos(livres)}` : '🎯 *Jogadas do dia*';
  return `${cab}\n\n${L.join('\n\n')}${r.ideia ? `\n\n✨ *E se…* ${semTravessao(r.ideia)}` : ''}`;
}
// Merovíngio das ofertas: 7 dias depois, o negócio avançou de etapa (ou foi ganho)?
const ORDEM_ETAPA = e => /pagamento/i.test(e) ? 5 : /aceite/i.test(e) ? 4 : /negocia/i.test(e) ? 3 : /proposta/i.test(e) ? 2 : /apresenta/i.test(e) ? 1 : 0;
async function medirOfertas() {
  const pend = (estado.ofertas_sugeridas || []).filter(s => s.avancou === null && Date.now() - s.t > 7 * 864e5); if (!pend.length) return;
  etapasNome ||= Object.fromEntries((await GET('funnel_stages?select=id,name')).map(x => [x.id, x.name]));
  for (const s of pend.slice(0, 40)) { try { const [d] = await GET(`deals?select=status,stage_id&id=eq.${s.deal}`); if (!d) { s.avancou = false; continue; }
    s.avancou = d.status === 'won' || ORDEM_ETAPA(String(etapasNome[d.stage_id] || '')) > ORDEM_ETAPA(s.etapa); s.etapa_depois = d.status === 'won' ? 'ganho' : String(etapasNome[d.stage_id] || ''); } catch { } }
  estado.ofertas_sugeridas = estado.ofertas_sugeridas.filter(s => Date.now() - s.t < 180 * 864e5); estado.ofertas_planilha_suja = true; salvar();
  log({ ev: 'ofertas_medidas', medidas: pend.length, geral: aprendizadoOfertas().geral });
}
// Planilha: abas OFERTAS DE VALOR (cada sugestão, uso e resultado) e PADRÕES QUE FUNCIONAM (o que destrava o quê). Reescritas quando algo muda (no máx. a cada 20 min).
async function planilhaOfertas(forcar = false) {
  if (!CFG.webhookBF || SIMULAR || (!forcar && (!estado.ofertas_planilha_suja || Date.now() - (estado.ofertas_planilha_t || 0) < 20 * 60_000))) return;
  const sug = estado.ofertas_sugeridas || [], cat = catalogoOfertas();
  const vo = OFV.linhasPlanilha(sug, cat, CFG.url), cor = r => r === 'fechou' || r === 'avançou' ? '#D9F2E3' : r === 'não avançou' ? '#F9DEDC' : '#FFF6D6';
  const fo = vo.map((r, i) => r.map((_, j) => i === 0 ? '#123B46' : j === 12 ? cor(r[12]) : '#FFFFFF'));
  await postarAba({ nome: 'OFERTAS DE VALOR', valores: vo, fundos: fo, larguras: [95, 120, 170, 160, 120, 150, 280, 200, 280, 110, 80, 240, 120, 120], congelarLinhas: 1, negritoLinhas: [1] });
  const pd = OFV.padroes(sug, cat), lp = OFV.linhasPadroes(pd), negrito = lp.map((r, i) => /^POR /.test(r[0]) ? i + 1 : 0).filter(Boolean);
  await postarAba({ nome: 'PADRÕES QUE FUNCIONAM', valores: lp, fundos: lp.map((r, i) => r.map(() => /^POR /.test(r[0]) ? '#FEEFE7' : i === 0 ? '#E6ECEE' : '#FFFFFF')), larguras: [330, 80, 90, 70, 150, 200, 60], negritoLinhas: [1, ...negrito] });
  estado.ofertas_planilha_suja = false; estado.ofertas_planilha_t = Date.now(); salvar(); log({ ev: 'planilha_ofertas', linhas: sug.length, medidas: pd.geral.n });
}
// Relato do closer ("fiz o cadastro com a Lucilia, ela fechou"): marca a sugestão como usada e guarda o relato.
function registrarUsoOferta(pessoa, u) {
  if (!u?.negocio) return; const l = (estado.ofertas_sugeridas || []).filter(s => normNome(s.vendedor) === normNome(pessoa.nome)), alvo = normNome(u.negocio);
  const s = [...l].reverse().find(x => (normNome(x.titulo).includes(alvo) || alvo.includes(normNome(x.titulo).split(' ')[0] || '#')) && (!u.oferta || u.oferta === 'outra' || x.oferta === u.oferta)) || [...l].reverse().find(x => normNome(x.titulo).includes(alvo) || alvo.includes(normNome(x.titulo).split(' ')[0] || '#'));
  if (!s) { log({ ev: 'uso_oferta_sem_sugestao', pessoa: pessoa.nome, negocio: u.negocio }); return; }
  s.usada = u.usou !== false; s.relato = String(u.relato || '').slice(0, 400) + (u.resultado ? ` [${u.resultado}]` : ''); estado.ofertas_planilha_suja = true; salvar();
  log({ ev: 'uso_oferta', pessoa: pessoa.nome, deal: s.deal, oferta: s.oferta, usada: s.usada, resultado: u.resultado });
}
// ---------- Cadência D0–D12: em que dia/toque os leads respondem e agendam (CRM) → relatório + aba da planilha ----------
async function analisarCadencia(dias = 60) {
  const desde = Date.now() - dias * 864e5, desdeIso = new Date(desde - 2 * 864e5).toISOString();
  const internos = new Set([...CFG.numerosIgnorar, ...Object.values(CFG.closerFones || {}), ...Object.values(CFG.timeFones || {}), ...(await GET('whatsapp_numeros?select=telefone').catch(() => [])).map(n => n.telefone)].flatMap(t => variantesTel(normTel(t || ''))));
  const convs = (await GETTodos(`whatsapp_conversas?select=id,telefone,contact_id,created_at&created_at=gte.${desdeIso}`)).filter(c => c.telefone && !String(c.telefone).includes('@g.us') && !variantesTel(normTel(c.telefone)).some(v => internos.has(v)));
  const u = await FN('list-users', {}).catch(() => []), usuarios = Object.fromEntries((Array.isArray(u) ? u : (u.users || u.data || [])).map(x => [x.id, x.name]));
  const porConv = {};
  for (const lote of chunks(convs.map(c => c.id), 60)) for (const m of await GETTodos(`whatsapp_mensagens?select=conversa_id,direcao,tipo,conteudo,enviado_por,enviada_em,wa_id&conversa_id=in.(${lote.join(',')})&order=enviada_em.asc`))
    (porConv[m.conversa_id] ||= []).push({ t: Date.parse(m.enviada_em), entrada: m.direcao === 'entrada', tipo: m.tipo || 'texto', texto: String(m.conteudo || '').slice(0, 1200), autor: m.direcao === 'entrada' ? '' : estado.meus_wa?.[m.wa_id] ? 'Oráculo' : usuarios[m.enviado_por] || (m.enviado_por ? 'usuário do CRM' : 'celular (fora do CRM)') });
  const reun = {}; for (const a of await GETTodos(`activities?select=contact_id,created_at&type=eq.meeting&created_at=gte.${desdeIso}&order=created_at.asc`)) if (a.contact_id) (reun[a.contact_id] ||= []).push(Date.parse(a.created_at));
  const lista = [];
  for (const c of convs) { const ms = porConv[c.id]; if (!ms?.length || ms[0].t < desde) continue; // coorte: primeiro contato dentro da janela
    const r = (reun[c.contact_id] || []).find(t => t >= ms[0].t) || null; lista.push({ msgs: ms, reuniaoEm: r }); }
  const A = CADENCIA.analisar(lista);
  return { A, texto: CADENCIA.relatorio(A, { dias }) };
}
async function planilhaCadencia(A) {
  if (!CFG.webhookBF) return; const v = CADENCIA.linhasPlanilha(A), neg = v.map((r, i) => /^(POR |O QUE|HORÁRIO|QUEM)/.test(r[0]) ? i + 1 : 0).filter(Boolean);
  await postarAba({ nome: 'CADÊNCIA D0–D12', valores: v, fundos: v.map((r, i) => r.map(() => neg.includes(i + 1) ? '#FEEFE7' : i === 0 ? '#E6ECEE' : '#FFFFFF')), larguras: [260, 90, 110, 120, 120], negritoLinhas: [1, ...neg] });
}
async function cadenciaRodada() { // todo dia às 7h: atualiza a aba; segunda às 8h: relatório no WhatsApp do David
  if (MODO_MANUAL || SIMULAR) return; const sp = agoraSP(), hoje = diaSP(Date.now());
  if (sp.getHours() < 7 || estado.cadencia_dia === hoje) return;
  estado.cadencia_dia = hoje; salvar();
  const { A, texto } = await analisarCadencia(60); estado.cadencia_resumo = { t: Date.now(), porDia: A.porDia, porToque: A.porToque }; salvar();
  await planilhaCadencia(A).catch(e => log({ ev: 'erro_planilha_cadencia', erro: String(e).slice(0, 150) }));
  if (sp.getDay() === 1) await alertar(texto + `\n\nDetalhe na planilha, aba CADÊNCIA D0–D12.`).catch(() => {});
  log({ ev: 'cadencia_analisada', leads: A.leads, agendaram: A.agendaram });
}
// Mutirão de agendamento (MUTIRAO_DIA=AAAA-MM-DD, a partir de MUTIRAO_HORA): leads mornos/quentes das últimas 2 semanas, acima de 7 mil e sem reunião,
// recebem UM convite personalizado (dor dele → 1 dica → case → 2 horários livres reais). Teto MUTIRAO_MAX. Uma vez por lead.
async function mutiraoAgenda(previa = 0) {
  const dia = env.MUTIRAO_DIA || diaSP(Date.now()), h0 = +(env.MUTIRAO_HORA || 13.5); let mostrados = 0;
  if (!previa) { if (!env.MUTIRAO_DIA || dia !== diaSP(Date.now()) || MODO_MANUAL || estado.risco?.nivel) return; const sp = agoraSP(), hora = sp.getHours() + sp.getMinutes() / 60; if (hora < h0 || hora >= 18) return; }
  estado.mutirao ||= {}; const feitos = Object.values(estado.mutirao).filter(x => x.dia === dia).length; if (!previa && feitos >= +(env.MUTIRAO_MAX || 25)) return;
  if (!previa && Date.now() - (estado.mutirao_ultimo || 0) < 3 * 60_000) return; // um convite a cada ~3 min
  if (!previa && !podeEnviarAgora('proativo')) return;
  const desde = new Date(Date.now() - 14 * 864e5).toISOString();
  const convs = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,ultima_mensagem_em&status=in.(aberta,aguardando)&aguardando_resposta_desde=is.null&ultima_mensagem_em=gte.${desde}&order=ultima_mensagem_em.desc&limit=200`);
  for (const conv of convs) {
    if (estado.mutirao[conv.id] || estado.agendados?.[conv.id] || estado.arquivados?.[conv.id] || estado.vendas?.[conv.id] || optOutado(conv.telefone) || estado.pausas?.[conv.id]) continue;
    const tmp = estado.temp?.[conv.id]?.c; if (tmp && !['quente', 'morno'].includes(tmp)) continue;
    if (pessoaDoTime(conv.telefone) || podeEnviar(conv.id)) continue;
    const msgs = (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=40`)).reverse();
    const ult = msgs[msgs.length - 1]; if (!ult || ult.direcao !== 'saida' || Date.now() - Date.parse(ult.enviada_em) < 6 * 3600_000) continue; // conversa parada há pelo menos 6 h, última fala nossa
    if (!msgs.some(m => m.direcao === 'entrada')) continue;
    const ctx = await contextoLead(conv); if (faixaDoLead(ctx) === 'direta' || categoriaLead(ctx) !== 'sdr') continue; // abaixo de 7 mil: venda direta; lead do closer/cliente: não é convite de agenda
    const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
    if (!previa) { estado.mutirao[conv.id] = { dia, t: Date.now(), status: 'gerando' }; estado.mutirao_ultimo = Date.now(); salvar(); }
    const extra = 'MUTIRÃO DE AGENDA (UM convite, curto): retome a dor que ELE contou, dê UMA dica prática do primeiro passo, cite UM case real do mesmo nicho/canal com número concreto e convide para 15 min com o especialista em UM dos 2 horários livres mais próximos (hoje à tarde ou amanhã), dizendo que a agenda dele está concorrida. Se ele nunca deu sinal de interesse, acao = aguardar.';
    let r; try { r = await gerarA(montarPrompt(conv, ctxPrompt, msgs, extra)); } catch (e) { if (!previa) { estado.mutirao[conv.id].status = 'erro'; salvar(); } log({ ev: 'erro_mutirao', conversa: conv.id, erro: String(e).slice(0, 120) }); return; }
    const SEM = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
    const txt = (r.mensagens || [])[0]?.trim().replace(/\b(?:(?:domingo|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado)(?:-feira)?,?\s*)?(\d{4})-(\d{2})-(\d{2})\b/gi, (_, a, m, d) => `${SEM[new Date(`${a}-${m}-${d}T12:00:00Z`).getUTCDay()]}, ${d}/${m}`); // data humana (sem repetir o dia da semana)
    const convite = txt && /\?/.test(txt) && /\b\d{1,2}(:\d{2}|h)\b/.test(txt) && !/err(ei|ou) o n[uú]mero|n[uú]mero errado|desculp\w* pelo inc[oô]modo/i.test(txt); // só sai convite de verdade (com horário e pergunta)
    if (r.acao !== 'responder' || !convite) { if (previa) console.log(`— ${conv.nome_contato}: sem sinal de interesse, não convida`); else { estado.mutirao[conv.id].status = 'sem_sinal'; salvar(); } continue; }
    if (previa) { console.log(`\n=== MUTIRÃO · ${conv.nome_contato} (${faixaDoLead(ctx) || 'faixa ?'})\n  » ${txt}`); if (++mostrados >= previa) return; continue; }
    try { await enviar(conv, [txt], 'proativo'); estado.mutirao[conv.id].status = 'enviado'; salvar(); log({ ev: 'mutirao_convite', conversa: conv.id, nome: conv.nome_contato, texto: txt.slice(0, 300) }); }
    catch (e) { estado.mutirao[conv.id].status = e.ritmo ? 'ritmo' : 'erro'; salvar(); }
    return; // um por rodada
  }
}
// Pesos da agenda (1x por dia): conversão (1 ÷ reuniões por venda) e distância proporcional da meta do CRM. Média 1; limites 0,5 a 2.
async function calcularPesosClosers(forcar = false) {
  if (!forcar && estado.pesos_closers?.dia === diaSP(Date.now())) return estado.pesos_closers;
  const cl = await carregarClosers(), nomes = [...new Set(CFG.ordem.flat())], det = {};
  for (const n of nomes) { const u = cl.todos.find(x => normNome(x.name) === n); if (!u) continue;
    let rit = null, meta = null; try { rit = await ritmoDoVendedor(u.name); } catch { } try { meta = await metaDoCRM(u.name); } catch { }
    det[n] = { nome: u.name, porVenda: rit?.porVenda || null, conv: rit?.porVenda ? 1 / rit.porVenda : null, meta: meta?.vendas || null, feito: meta?.feito ?? null }; }
  const convs = Object.values(det).map(d => d.conv).filter(Boolean), mediaConv = convs.length ? convs.reduce((a, b) => a + b, 0) / convs.length : 1;
  const p = {}; for (const [n, d] of Object.entries(det)) { const c = (d.conv || mediaConv) / mediaConv, falta = d.meta ? Math.max(0, d.meta - (d.feito || 0)) / d.meta : 0.5;
    p[n] = Math.round(Math.max(0.5, Math.min(2, Math.pow(c, 0.7) * (0.75 + 0.5 * falta))) * 100) / 100; d.peso = p[n]; }
  estado.pesos_closers = { dia: diaSP(Date.now()), t: Date.now(), p, det }; salvar(); log({ ev: 'pesos_closers', pesos: Object.fromEntries(Object.values(det).map(d => [d.nome, d.peso])) });
  return estado.pesos_closers;
}
// Remarcação das reuniões que não aconteceram (fila em pedidos/remarcar-perdidas.json): modelo fixo, sem IA, com 2 horários livres reais.
// Sai uma mensagem a cada ~2,5 min, seg–sex no horário de envio, só com número aberto. Quem respondeu com horário segue no fluxo normal de agenda.
const REMARCAR_ARQ = path.join(HERE, 'pedidos', 'remarcar-perdidas.json');
async function remarcarPerdidas(previa = false) {
  let fila; try { fila = JSON.parse(fs.readFileSync(REMARCAR_ARQ, 'utf8')); } catch { return; }
  const item = fila.find(x => x.estado === 'pendente'); if (!item) return;
  if (!previa) { if (MODO_MANUAL || estado.risco?.nivel || !janelaFunil(agoraSP()) || Date.now() - (estado.remarcar_ultimo || 0) < 150_000 || !podeEnviarAgora('proativo')) return; }
  const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status&contact_id=eq.${item.contact_id}&order=ultima_mensagem_em.desc&limit=1`);
  const marcar = (e, extra = {}) => { const f = JSON.parse(fs.readFileSync(REMARCAR_ARQ, 'utf8')); const it = f.find(x => x.id === item.id); Object.assign(it, { estado: e, t: new Date().toISOString(), ...extra }); fs.writeFileSync(REMARCAR_ARQ, JSON.stringify(f, null, 1)); };
  if (!conv) { if (!previa) marcar('sem_conversa'); return; }
  const [fut] = await GET(`activities?select=id&contact_id=eq.${item.contact_id}&type=eq.meeting&status=eq.pending&date_time=gte.${new Date().toISOString()}&limit=1`); if (fut) { if (!previa) marcar('ja_reagendado'); return; }
  const slots = await proximosSlotsLivres(2); if (slots.length < 2) return;
  const dia = new Date(item.quando).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' });
  const nm = primeiroNomeDe(item.nome), nome = /^[A-Za-zÀ-ú]{2,15}$/.test(nm) ? nm : '';
  const txt = `Oi${nome ? ', ' + nome : ''}! Aqui é o ${CFG.remetente.split(',')[0]}, da Place2u. Nosso sistema de agenda travou nesses últimos dias e só agora apareceu que a nossa conversa de ${dia} acabou não acontecendo. Peço desculpas! Conseguimos reagendar? Tenho ${slots[0].texto} ou ${slots[1].texto} com o nosso especialista. Qual fica melhor pra você?`;
  if (previa) { console.log(`— ${item.nome} (${item.closer}):\n  ${txt}`); return txt; }
  estado.remarcar_ultimo = Date.now(); salvar();
  try { await enviar({ ...conv, nome_contato: conv.nome_contato || item.nome }, [txt], 'proativo'); marcar('enviado', { texto: txt }); anotar(conv, `Remarcação pedida pelo Oráculo (reunião de ${dia} não aconteceu): "${txt}"`, { chave: `remarcar|${item.id}`, deal: item.deal_id }); log({ ev: 'remarcacao_enviada', nome: item.nome, closer: item.closer, atividade: item.id }); }
  catch (e) { if (!e.ritmo) { marcar('erro', { erro: String(e).slice(0, 150) }); log({ ev: 'erro_remarcacao', nome: item.nome, erro: String(e).slice(0, 150) }); } }
}
// ---------- Giovanna (número próprio): a especialista de Mercado Livre reabre perdidos, quase-fechamentos e ex-clientes inativos ----------
// Nunca cliente ativo (HAD), nunca número da Place2u, nunca conversa ativa com closer. Abertura personalizada (dor do CRM) e SPIN até a decisão;
// quando o cliente quer fechar ou pede proposta/valor, vira tarefa no CRM para a Giovanna humana (sem preço inventado, sem reunião com closer).
const PERSONA_GIO = () => { try { return fs.readFileSync(path.join(CONH, 'giovanna', 'PERSONA.md'), 'utf8'); } catch { return ''; } };
let gioCache = { t: 0, n: null };
async function numeroGiovanna() { if (Date.now() - gioCache.t < 10 * 60_000) return gioCache.n; try { const ns = await GET('whatsapp_numeros?select=id,nome,telefone,estado&ativo=eq.true'); gioCache = { t: Date.now(), n: ns.find(n => /giovan/i.test(n.nome || '')) || null }; } catch { } return gioCache.n; }
const NOTA_GIO = (contatoId = null) => { const c = contatoId && estado.giovanna?.[contatoId]; return `${c ? `\n## CONTEXTO DA ABERTURA\nVocê abriu a conversa só com um "Oi" (ele é: ${c.tipo}). Na sua primeira resposta, apresente-se em uma frase ("aqui é a Giovanna, a especialista de Mercado Livre da Place2u"), diga por que chamou com base na dor dele (dados do CRM abaixo, com as palavras dele) e faça UMA pergunta. Curto.` : ''}` + `\n## IDENTIDADE NESTA CONVERSA (prioridade sobre qualquer outra instrução de identidade e de objetivo)\nVocê NÃO é o David nem SDR: é a Giovanna. Siga esta persona e estas regras:\n${PERSONA_GIO()}\nREGRAS DE ESCRITA: sempre português do Brasil; trate por "tu"; nunca cite termos internos (CRM, etapa, funil, negociação em aberto, proposta pendente, nomes internos de produto como "Shopee Performance" ou "Assessoria Performance", SPIN, Situação, Problema, Implicação) nem diga que viu algo "no sistema"; fale da dor com as palavras do cliente, como quem lembra da conversa; não repita faixa de faturamento nem de número de funcionários ao pé da letra. VOCÊ É A ESPECIALISTA: fale sempre em primeira pessoa ("eu monto a tua proposta", "se eu te mostrar um caminho que faça sentido…"); nunca diga "o especialista", "nosso time vai fechar" nem "passo pro time". Nesta conversa não existe reunião com closer (agendamento = null). Quando ele quiser fechar, pedir proposta ou valor: diga que monta a proposta dele agora e acao = humano.`; };
const MOTIVO_NAO = /fechou com outr|n[aã]o (quer|tem interesse|deseja)|pediu (pra|para) n[aã]o|n[aã]o (entrar|chamar) mais|desist|faleceu|encerrou a (empresa|loja)|golpe|spam/i;
async function alvosGiovanna(opts = {}) { // em ordem: quase fecharam (parados 7+ dias em negociação/aceite/pagamento) → ex-clientes inativos → perdidos mais recentes
  const est = Object.fromEntries((await GET('funnel_stages?select=id,name,funnels(name)')).map(s => [s.id, { n: s.name, f: s.funnels?.name || '' }]));
  const desde = new Date(Date.now() - 150 * 864e5).toISOString();
  const ds = await GETTodos(`deals?select=id,title,status,stage_id,responsible,contact_id,loss_notes,loss_reason_id,updated_at,won_at,notes&contact_id=not.is.null&updated_at=gte.${desde}`);
  const motivoOrcamento = new Set((await GET('loss_reasons?select=id,name').catch(() => [])).filter(r => /or[cç]amento|pre[cç]o|financ|dinheiro|caixa/i.test(r.name || '')).map(r => r.id));
  const ganhosAntigos = await GETTodos('deals?select=id,title,contact_id,won_at,notes,responsible&status=eq.won&contact_id=not.is.null');
  const abertoPorContato = new Set(ds.filter(d => d.status === 'open').map(d => d.contact_id)), ganhoPorContato = new Set(ganhosAntigos.map(d => d.contact_id));
  const quase = ds.filter(d => d.status === 'open' && !ganhoPorContato.has(d.contact_id) && /closer/i.test(est[d.stage_id]?.f || '') && /aceite|pagamento|negocia/i.test(est[d.stage_id]?.n || '') && Date.now() - Date.parse(d.updated_at) > 7 * 864e5).map(d => ({ ...d, tipo: 'quase fechou', etapa: est[d.stage_id]?.n }));
  const exClientes = ganhosAntigos.filter(d => !abertoPorContato.has(d.contact_id)).map(d => ({ ...d, tipo: 'ex-cliente' }));
  // perdidos SEM GRANA dos últimos 2 meses (motivo Orçamento, objeção Preço/Dinheiro-caixa ou nota falando de dinheiro); ninguém mais
  const perdidos60 = opts.todos ? ds.filter(d => d.status === 'lost') : ds.filter(d => d.status === 'lost' && Date.now() - Date.parse(d.updated_at) > 7 * 864e5 && Date.now() - Date.parse(d.updated_at) <= (+env.PERDIDOS_DIAS || 60) * 864e5);
  const objecaoDinheiro = new Set(); for (const lote of chunks(perdidos60.map(d => d.id), 80)) for (const v of await GET(`custom_field_values?select=entity_id,value&field_id=eq.${CRM.campos.objecao}&entity_id=in.(${lote.join(',')})`).catch(() => [])) if (/pre[cç]o|dinheiro|caixa/i.test(String(v.value))) objecaoDinheiro.add(v.entity_id);
  const semGrana = d => motivoOrcamento.has(d.loss_reason_id) || objecaoDinheiro.has(d.id) || /dinheiro|caixa|pre[cç]o|caro|or[cç]amento|investiment|sem grana|n[aã]o tem (verba|condi)|pagar o sal/i.test(d.loss_notes || '');
  if (opts.todos) { const vistos = new Set(); return perdidos60.filter(d => !ganhoPorContato.has(d.contact_id) && !abertoPorContato.has(d.contact_id) && !MOTIVO_NAO.test(d.loss_notes || '')).map(d => ({ ...d, tipo: 'perdido', sg: semGrana(d) })).sort((a, b) => (b.sg - a.sg) || (Date.parse(b.updated_at) - Date.parse(a.updated_at))).filter(d => !vistos.has(d.contact_id) && vistos.add(d.contact_id)); } // disparo da Black Christmas: todos os perdidos (sem grana primeiro)
  const perdidos = perdidos60.filter(d => semGrana(d) && !ganhoPorContato.has(d.contact_id) && !abertoPorContato.has(d.contact_id) && !MOTIVO_NAO.test(d.loss_notes || '')).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)).map(d => ({ ...d, tipo: 'perdido' }));
  const vistos = new Set(), out = []; for (const d of [...quase, ...exClientes, ...perdidos]) { if (vistos.has(d.contact_id)) continue; vistos.add(d.contact_id); out.push(d); }
  return out;
}
const SCHEMA_GIO = JSON.stringify({ type: 'object', additionalProperties: false, properties: { mensagem: { type: 'string', description: 'a primeira mensagem da Giovanna: até 350 caracteres, se apresentando como a especialista de Mercado Livre da Place2u, retomando a dor real dele (do CRM) e terminando com UMA pergunta de Situação ou Problema (SPIN). Sem preço, sem link, sem reunião' }, pular: { type: 'boolean', description: 'true se pelos dados ele não deve ser abordado (pediu para não ser chamado, fechou com outro, sem perfil)' }, motivo: { type: 'string' } }, required: ['mensagem', 'pular', 'motivo'] });
async function campanhaGiovanna(previa = 0) {
  if (!previa && (env.GIOVANNA_CAMPANHA !== 'sim' || MODO_MANUAL || !janelaFunil(agoraSP()))) return;
  const gio = await numeroGiovanna(); if (!gio || (!previa && gio.estado !== 'open')) return;
  estado.giovanna ||= {}; const hoje = diaSP(Date.now()), feitosHoje = Object.values(estado.giovanna).filter(x => x.dia === hoje && x.status === 'enviado').length;
  if (!previa && (feitosHoje >= (+env.GIOVANNA_MAX_DIA || 15) || Date.now() - (estado.giovanna_ultimo || 0) < (+env.GIOVANNA_GAP_MIN || 8) * 60_000)) return; // número novo: devagar
  if (!previa) { estado.giovanna_ultimo = Date.now(); salvar(); }
  let mostrados = 0;
  const tiposGio = (env.GIOVANNA_TIPOS || 'quase fechou,ex-cliente').split(',').map(x => x.trim());
  for (const d of (await alvosGiovanna()).filter(x => tiposGio.includes(x.tipo))) {
    if (estado.giovanna[d.contact_id] || estado.perdidos_david?.[d.contact_id]) continue;
    const [ct] = await GET(`contacts?select=id,name,phone,email&id=eq.${d.contact_id}`).catch(() => []); if (!ct?.phone) continue;
    const tel = normTel(ct.phone); if (!TEL_BR.test(tel) || ignorado(tel) || await numeroNosso(tel) || optOutado(tel) || ehCliente({ contact_id: ct.id, telefone: tel, email: ct.email })) continue; // cliente ativo (HAD) e números nossos: nunca
    const convs = await GET(`whatsapp_conversas?select=id,ultima_mensagem_em&contact_id=eq.${ct.id}&order=ultima_mensagem_em.desc&limit=3`).catch(() => []);
    if (convs.some(c => c.ultima_mensagem_em && Date.now() - Date.parse(c.ultima_mensagem_em) < 7 * 864e5)) continue; // conversa ativa (closer/SDR): não atravessa
    const [cf, notas] = await Promise.all([GET(`custom_field_values?select=value,custom_fields(name)&entity_id=eq.${d.id}`).catch(() => []), GET(`interactions?select=type,content,created_at&deal_id=eq.${d.id}&type=eq.note&order=created_at.desc&limit=4`).catch(() => [])]);
    const campos = Object.fromEntries(cf.filter(v => v.value && v.custom_fields?.name).map(v => [v.custom_fields.name, String(v.value).slice(0, 200)]));
    const [c1] = escolherCases(`${campos['Nicho em que atua'] || ''} ${campos.DOR || ''} ${d.title}`, campos['Nicho em que atua'] || '', 'Mercado Livre', 1);
    const prompt = `${NOTA_GIO()}\n\n## Para quem é\nNome: ${ct.name} · Negócio: ${d.title} · Situação: ${d.tipo}${d.etapa ? ' (parou em ' + d.etapa + ')' : ''} · Especialista que atendeu: ${d.responsible || '—'}\nCampos do CRM: ${JSON.stringify(campos)}\nMotivo da perda: ${d.loss_notes || '—'}\nNotas: ${String(d.notes || '').slice(0, 400)} ${notas.map(n => semTags(n.content)).join(' / ').slice(0, 600)}\nCase real que pode citar (meia frase, só se encaixar): ${c1 ? `${c1.anonimo ? 'um cliente nosso de ' + c1.nicho : c1.cliente} no ${c1.canal}: ${c1.resultado || c1.conquista}` : 'nenhum'}\n\nEscreva a PRIMEIRA mensagem da Giovanna para ele. Responda só o JSON.`;
    let r; if (env.GIOVANNA_ABERTURA === 'ia') { try { r = await gerarA(prompt, { schema: SCHEMA_GIO }); } catch (e) { log({ ev: 'erro_giovanna', contato: ct.id, erro: String(e).slice(0, 150) }); return; } }
    else { const pn = primeiroNomeDe(ct.name || ''), ok = /^[A-Za-zÀ-ú]{2,15}$/.test(pn); r = { mensagem: ok ? `Oi, ${pn[0].toUpperCase() + pn.slice(1).toLowerCase()}?` : 'Oi, tudo bem?', pular: false, motivo: '' }; } // abertura leve: só o chamado; a apresentação vem quando ele responder
    const txt = semTravessao(String(r.mensagem || '').trim());
    if (previa) { console.log(`\n=== ${d.tipo.toUpperCase()} · ${ct.name} (${d.title})${r.pular ? ' · PULARIA: ' + r.motivo : ''}\n  » ${txt}`); if (++mostrados >= previa) return; continue; }
    estado.giovanna[d.contact_id] = { dia: hoje, t: Date.now(), deal: d.id, tipo: d.tipo, status: r.pular || !txt ? 'pulado' : 'enviando' }; salvar();
    if (r.pular || !txt) { log({ ev: 'giovanna_pulou', contato: ct.id, motivo: r.motivo }); continue; }
    try { const res = await crm({ numero_id: gio.id, telefone: tel, contact_id: ct.id, texto: txt }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; estado.giovanna[d.contact_id].status = 'enviado'; salvar();
      participou({ contact_id: ct.id, telefone: tel }, 'Giovanna (reativação)');
      POST('interactions', { user_id: sessao.user_id, contact_id: ct.id, deal_id: d.id, type: 'note', content: escHtml(`🔁 Giovanna (Oráculo) retomou o contato (${d.tipo}): "${txt}"`) }).catch(() => {});
      log({ ev: 'giovanna_abertura', contato: ct.id, tipo: d.tipo, texto: txt.slice(0, 300) }); }
    catch (e) { estado.giovanna[d.contact_id].status = 'erro'; salvar(); log({ ev: 'erro_giovanna_envio', contato: ct.id, erro: String(e).slice(0, 150) }); }
    return; // um por rodada
  }
}
// ---------- Perdidos pelo número pessoal do David: abertura leve ("Oi, nome?"), depois o SDR conduz (qualifica e agenda) ----------
// Só perdidos SEM GRANA dos últimos 2 meses (PERDIDOS_DIAS, padrão 60; sem ganho, sem negócio aberto, sem motivo do tipo "fechou com outro/não quer"); nunca cliente ativo (HAD), número nosso, conversa ativa,
// nem quem a Giovanna já chamou. No máximo PERDIDOS_DAVID_MAX_DIA por dia, 1 a cada PERDIDOS_DAVID_GAP_MIN minutos, seg–sex no horário.
async function campanhaPerdidosDavid(previa = 0) {
  if (!previa && (env.PERDIDOS_DAVID !== 'sim' || MODO_MANUAL || estado.risco?.nivel || !janelaFunil(agoraSP()))) return;
  const ns = await GET('whatsapp_numeros?select=id,nome,estado&ativo=eq.true').catch(() => []), dav = ns.find(n => /david/i.test(n.nome || '')); if (!dav || (!previa && dav.estado !== 'open')) return;
  estado.perdidos_david ||= {}; const hoje = diaSP(Date.now()), feitos = Object.values(estado.perdidos_david).filter(x => x.dia === hoje && x.status === 'enviado').length;
  if (!previa && (feitos >= (+env.PERDIDOS_DAVID_MAX_DIA || 15) || Date.now() - (estado.perdidos_david_ultimo || 0) < (+env.PERDIDOS_DAVID_GAP_MIN || 8) * 60_000)) return;
  if (!previa) { estado.perdidos_david_ultimo = Date.now(); salvar(); }
  let mostrados = 0;
  for (const d of (await alvosGiovanna()).filter(x => x.tipo === 'perdido')) {
    if (estado.perdidos_david[d.contact_id] || estado.giovanna?.[d.contact_id]) continue;
    const [ct] = await GET(`contacts?select=id,name,phone,email&id=eq.${d.contact_id}`).catch(() => []); if (!ct?.phone) continue;
    const tel = normTel(ct.phone); if (!TEL_BR.test(tel) || ignorado(tel) || await numeroNosso(tel) || optOutado(tel) || ehCliente({ contact_id: ct.id, telefone: tel, email: ct.email })) continue;
    const convs = await GET(`whatsapp_conversas?select=id,ultima_mensagem_em&contact_id=eq.${ct.id}&order=ultima_mensagem_em.desc&limit=3`).catch(() => []);
    if (convs.some(c => c.ultima_mensagem_em && Date.now() - Date.parse(c.ultima_mensagem_em) < 7 * 864e5)) continue;
    const pn = primeiroNomeDe(ct.name || ''), txt = /^[A-Za-zÀ-ú]{2,15}$/.test(pn) ? `Oi, ${pn[0].toUpperCase() + pn.slice(1).toLowerCase()}?` : 'Oi, tudo bem?';
    if (previa) { console.log(`— ${ct.name} (${d.title}) · perdido em ${d.updated_at.slice(0, 10)}${d.loss_notes ? ' · ' + String(d.loss_notes).slice(0, 80) : ''}\n  » ${txt}`); if (++mostrados >= previa) return; continue; }
    estado.perdidos_david[d.contact_id] = { dia: hoje, t: Date.now(), deal: d.id, status: 'enviando' }; salvar();
    try { const res = await crm({ numero_id: dav.id, telefone: tel, contact_id: ct.id, texto: txt }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; estado.perdidos_david[d.contact_id].status = 'enviado'; salvar();
      participou({ contact_id: ct.id, telefone: tel }, 'retomada de perdido (David)'); log({ ev: 'perdido_david_abertura', contato: ct.id, deal: d.id }); }
    catch (e) { estado.perdidos_david[d.contact_id].status = 'erro'; salvar(); log({ ev: 'erro_perdido_david', contato: ct.id, erro: String(e).slice(0, 150) }); }
    return;
  }
}
// ---------- Toque "Ficou sabendo disso?" (CIDE-Digital, pedido do David, 10/12) ----------
// O David mandou o print da notícia e as pessoas responderam. Para quem recebeu o café de Natal ou o Natal da carteira e não respondeu em CIDE_TOQUE_H horas:
// imagem + "Ficou sabendo disso?" pelo número dono da conversa. Uma vez por pessoa, 08–20h seg–sáb, teto CIDE_MAX_DIA, divide o ritmo com o café.
// Na resposta, NOTA_CIDE dá ao Oráculo só os fatos verificados (sem exagero) e a reflexão sobre margem, que puxa pro café.
const CIDE_IMG = path.join(CONH, 'imagens', 'noticias', 'cide-digital-2026-12-10.jpeg');
function telsCide() { const out = new Set(); for (const [t, x] of Object.entries(estado.natal_cafe || {})) if (x.status === 'enviado') out.add(t); try { for (const t of JSON.parse(fs.readFileSync(path.join(HERE, 'pedidos', 'natal-carteira-david.json'), 'utf8'))) out.add(normTel(t)); } catch { } return [...out]; }
function recebeuCide(tel) { return variantesTel(normTel(tel || '')).some(v => estado.cide?.[v]?.status === 'enviado'); }
const NOTA_CIDE = `\n## VOCÊ MANDOU A NOTÍCIA DA CIDE-DIGITAL ("Ficou sabendo disso?" + print do Mobile Time de 10/12/2026: "CIDE-Digital é aprovada na Câmara dos Deputados; texto segue para o Senado")
FATOS (use SÓ estes, sem aumentar): a Câmara aprovou em 9/12/2026, por 361 a 122, o PL 6155/2026, que cria uma contribuição de 5% sobre a receita das grandes plataformas digitais (grupos com faturamento global a partir de 750 milhões de euros ou R$ 100 milhões no Brasil), e os marketplaces ficaram no texto. Nos marketplaces a cobrança recai sobre a comissão da plataforma, não sobre o valor da venda. Ainda precisa passar no Senado. O Mercado Livre estima custo de R$ 1,5 bi e pediu a exclusão do e-commerce; analistas avaliam que parte pode ser repassada às comissões dos vendedores, mas as plataformas também podem absorver.
NUNCA diga que a comissão VAI subir, nem quanto; diga que pode e que a tendência é pressionar a margem de quem vende. Nada de alarmismo, "última chance" ou prazo inventado.
REFLEXÃO (é isso que faz sentido pra pessoa): quem já vende com margem apertada é quem sente primeiro qualquer custo novo; o momento de revisar precificação, margem por canal e dependência de um canal só é antes, não depois. Pergunta que puxa: "tu sabe hoje quanto sobra de verdade em cada venda, depois de comissão, frete e Ads?". Depois conduza pro café com o David pra olhar isso junto (pergunte dia e horário; só agende quando ela disser).`;
async function toqueCide(previa = 0) {
  const sp = agoraSP(), h = sp.getHours();
  if (!fs.existsSync(CIDE_IMG)) return;
  if (!previa && (env.CIDE_TOQUE !== 'sim' || MODO_MANUAL || SIMULAR || TESTE || estado.risco?.nivel || sp.getDay() === 0 || h < 8 || h >= 20)) return;
  estado.cide ||= {}; estado.natal_ult ||= {}; const hoje = diaSP(Date.now());
  if (!previa && Object.values(estado.cide).filter(x => x.dia === hoje && x.status === 'enviado').length >= (+env.CIDE_MAX_DIA || 40)) return;
  const gap = (+env.NATAL_CAFE_GAP_MIN || 10) * 60_000, espera = (+env.CIDE_TOQUE_H || 20) * 3600_000; let mostrados = 0, olhados = 0;
  for (const tel of telsCide()) {
    if (recebeuCide(tel) || estado.cide[tel]) continue;
    if (++olhados > 30 && !previa) return;
    if (!TEL_BR.test(tel) || ignorado(tel) || optOutado(tel) || ehCliente({ telefone: tel })) { if (!previa) { estado.cide[tel] = { dia: hoje, status: 'pulado' }; salvar(); } continue; }
    const dono = await numeroDono(tel).catch(() => null); if (!dono || !/david/i.test(dono.nome)) continue; // só nas conversas dos números do David
    const ms = await GET(`whatsapp_mensagens?select=direcao,enviada_em&conversa_id=eq.${dono.conversa_id}&order=enviada_em.desc&limit=30`).catch(() => []); if (!ms.length) continue;
    if (ms[0].direcao !== 'saida' || Date.now() - Date.parse(ms[0].enviada_em) < espera || Date.now() - Date.parse(ms[0].enviada_em) > 5 * 864e5) continue; // vem logo depois de uma abertura recente nossa (20 h a 5 dias) // ainda pode responder, ou a última fala é dela
    if (ms.some(m => m.direcao === 'entrada' && Date.now() - Date.parse(m.enviada_em) < 7 * 864e5)) continue; // conversou nos últimos 7 dias: não é hora de provocar
    if (previa) { console.log(`— ${tel.slice(0, 6)}••• via ${dono.nome} (${dono.estado}) · última msg nossa ${ms[0].enviada_em.slice(0, 16)}`); if (++mostrados >= previa) return; continue; }
    if (dono.estado !== 'open' || Date.now() - (estado.natal_ult[dono.numero_id] || 0) < gap) continue;
    estado.cide[tel] = { dia: hoje, t: Date.now(), status: 'enviando', conversa: dono.conversa_id }; estado.natal_ult[dono.numero_id] = Date.now(); salvar();
    try { await enviarMidia(dono.conversa_id, CIDE_IMG, 'Ficou sabendo disso?'); estado.cide[tel].status = 'enviado'; salvar(); log({ ev: 'cide_toque', tel: tel.slice(0, 6), numero: dono.nome }); }
    catch (e) { estado.cide[tel].status = e.adiado ? undefined : 'erro'; if (e.adiado) delete estado.cide[tel]; salvar(); log({ ev: 'erro_cide_toque', erro: String(e).slice(0, 150) }); }
    return; // um por rodada
  }
}
// ---------- Natal café (pedido do David, 10/12): perdidos da planilha "Campanha Natal" pelos 2 números do David ----------
// Tom da planilha: "Lembrei de ti... Conseguiu resolver? Pergunto de verdade" + convite pra um café (online, 20 min) + presente de Natal.
// Fila em pedidos/natal-cafe.json (Top 50 → CRM Closer → Reativação → Pipedrive). Pula cliente ativo, número nosso, opt-out, quem tem negócio
// aberto/ganho, conversa nos últimos 7 dias e quem já está na fila de Natal da carteira do David. Cada número 1 a cada NATAL_CAFE_GAP_MIN (+0-60 s),
// seg–sáb NATAL_CAFE_DE_H–NATAL_CAFE_ATE_H, teto NATAL_CAFE_MAX_DIA. Depois o Oráculo conversa com NOTA_NATAL_CAFE (café = reunião com o David).
const NATAL_ARQ = path.join(HERE, 'pedidos', 'natal-cafe.json');
let natalCache = { t: 0, l: [] };
function filaNatal() { if (Date.now() - natalCache.t > 5 * 60_000) { try { natalCache = { t: Date.now(), l: JSON.parse(fs.readFileSync(NATAL_ARQ, 'utf8')) }; } catch { natalCache = { t: Date.now(), l: [] }; } } return natalCache.l; }
async function numerosDavid() { const ns = await GET('whatsapp_numeros?select=id,nome,estado&ativo=eq.true').catch(() => []); return ns.filter(n => /david/i.test(n.nome || '')); }
const nomeBonito = n => { const p = primeiroNomeDe(n); return /^[A-Za-zÀ-ú]{2,15}$/.test(p) ? p[0].toUpperCase() + p.slice(1).toLowerCase() : ''; };
function aberturaNatal(x) {
  const n = nomeBonito(x.nome), prob = (x.problema || '').trim() || 'vender mais nos marketplaces';
  return `${n ? `Oi ${n}, tudo bem?` : 'Oi, tudo bem?'} Aqui é o David, da Place2u.\nLembrei de ti porque a gente conversou sobre ${prob}. Conseguiu resolver? Pergunto de verdade.\nNatal chegando, tô separando uns cafés rápidos (online, uns 20 minutos) pra ouvir como tá a operação de quem conversou com a gente esse ano. Topa um comigo? Separei também um presente de Natal pra te contar ☕🎄`;
}
function itemNatal(tel) { const vs = new Set(variantesTel(normTel(tel || ''))); for (const v of vs) { const e = estado.natal_cafe?.[v]; if (e?.status === 'enviado') return filaNatal()[e.i] || null; } return null; }
const brlN = v => v == null ? '?' : 'R$ ' + Number(v).toLocaleString('pt-BR');
const NOTA_NATAL_CAFE = x => `\n## CONVERSA "CAFÉ DE NATAL" (você, David, chamou essa pessoa: ela não fechou com a gente este ano)
Você abriu com: "Lembrei de ti porque a gente conversou sobre ${x.problema || 'vender mais nos marketplaces'}. Conseguiu resolver? Pergunto de verdade." e convidou pra um café online de 20 minutos, dizendo que separou um presente de Natal.
O que sabemos dela (não leia isso pra ela, use com tato): ${x.titulo}${x.empresa ? ' · ' + x.empresa : ''}. Parou na etapa ${x.etapa || '?'}. ${x.historico || ''}
OBJETIVO: marcar o café (é uma conversa com você, David, pra entender a operação e mostrar o caminho). Primeiro escuta de verdade a resposta do "conseguiu resolver?": se resolveu, comemora e pergunta como; se não, entende o que travou (uma pergunta por mensagem, SPIN curto). Quando ela topar o café, pergunte qual dia e horário ficam bons; só agende quando ela disser dia e hora.
JEITO (o mesmo das mensagens da campanha): sincero, sem pressa, "pergunto de verdade", "não te prometo número, te prometo método e acompanhamento até dar certo". Use os 3 pilares como conversa quando ajudar: Produto (o que o consumidor deseja: demanda, concorrência, margem, abastecimento, diferenciação), Oferta (por que compraria de ti: preço, imagens, prova social, entrega) e Distribuição (como chega nele: SEO, Ads, campanhas, dados). Ideias que podem virar pergunta: faturamento alto pode esconder margem baixa; o produto mais vendido pode ser o menos lucrativo; Ads numa oferta ruim só acelera o desperdício; a ordem é produto, depois oferta, depois distribuição.
O PRESENTE DE NATAL (só conte se ela perguntar ou depois que ela abrir a situação; valores exatos, nada além disso): ${x.produto || 'Consultoria Place2u (3 meses)'} de ${brlN(x.preco_cheio)} por ${brlN(x.preco_natal)}, entrando com ${brlN(x.entrada)} e o resto em ${brlN(x.semanal)} por semana no Pix${x.semanas ? ` (${x.semanas} semanas)` : ''}. Dezembro é o mês que mais vende nos marketplaces, então os pedidos do mês ajudam a pagar a parcela. Vale até 31/12. Não invente outro desconto nem outra condição.
${x.case ? `CASE QUE PODE CONTAR (só este, sem inventar detalhe): ${x.case}${x.case_link ? ` · vídeo: ${x.case_link}` : ''}.` : 'Não cite case.'}
Se ela quiser fechar ou pedir o link de pagamento: diga que você mesmo manda o link e marque acao "humano". Se disser que não é o momento: agradeça, deseje um bom Natal e não insista.`;
function notaNatalCafe(conv) { const x = itemNatal(conv.telefone); return x ? NOTA_NATAL_CAFE(x) : ''; }
async function campanhaNatalCafe(previa = 0) {
  const sp = agoraSP(), h = sp.getHours();
  if (!previa && (env.NATAL_CAFE !== 'sim' || MODO_MANUAL || SIMULAR || TESTE || estado.risco?.nivel || sp.getDay() === 0 || h < (+env.NATAL_CAFE_DE_H || 8) || h >= (+env.NATAL_CAFE_ATE_H || 20) || Date.now() > Date.parse((env.NATAL_CAFE_ATE || '2026-12-31') + 'T23:59:59-03:00'))) return;
  estado.natal_cafe ||= {}; estado.natal_ult ||= {}; const hoje = diaSP(Date.now());
  if (!previa && Object.values(estado.natal_cafe).filter(x => x.dia === hoje && x.status === 'enviado').length >= (+env.NATAL_CAFE_MAX_DIA || 80)) return;
  const gap = (+env.NATAL_CAFE_GAP_MIN || 5) * 60_000;
  const nums = (await numerosDavid()).filter(n => n.estado === 'open' && (previa || Date.now() - (estado.natal_ult[n.id] || 0) > gap + (estado.natal_jit?.[n.id] || 0)));
  if (!nums.length && !previa) return;
  const num = nums.sort((a, b) => (estado.natal_ult[a.id] || 0) - (estado.natal_ult[b.id] || 0))[0];
  let jaNaCarteira = new Set(); try { jaNaCarteira = new Set(JSON.parse(fs.readFileSync(path.join(HERE, 'pedidos', 'natal-carteira-david.json'), 'utf8')).flatMap(t => variantesTel(normTel(t)))); } catch { }
  const fila = filaNatal(); let mostrados = 0, olhados = 0;
  for (const [i, x] of fila.entries()) {
    const tel = normTel(x.telefone || ''); if (!tel || estado.natal_cafe[tel]) continue;
    if (++olhados > 25 && !previa) return; // no máximo 25 checagens por rodada
    const pular = motivo => { if (previa) console.log(`  (pula ${x.titulo}: ${motivo})`); else { estado.natal_cafe[tel] = { dia: hoje, t: Date.now(), i, status: 'pulado', motivo }; salvar(); } };
    if (!TEL_BR.test(tel) || ignorado(tel) || await numeroNosso(tel) || optOutado(tel) || variantesTel(tel).some(v => jaNaCarteira.has(v))) { pular('bloqueio/telefone'); continue; }
    const cts = (await GET(`contacts?select=id,name,email,phone&phone=ilike.*${tel.slice(-4)}*&limit=300`).catch(() => [])).filter(c => variantesTel(normTel(c.phone || '')).some(v => variantesTel(tel).includes(v)));
    if (cts.some(c => ehCliente({ contact_id: c.id, telefone: tel, email: c.email })) || ehCliente({ telefone: tel, email: x.email })) { pular('cliente ativo'); continue; }
    if (cts.length) { const ds = await GET(`deals?select=id,status&contact_id=in.(${cts.map(c => c.id).join(',')})&status=in.(open,won)&limit=1`).catch(() => []); if (ds.length) { pular('tem negócio aberto ou ganho'); continue; } }
    const convs = await GET(`whatsapp_conversas?select=id,ultima_mensagem_em&or=(${variantesTel(tel).map(v => `telefone.eq.${v}`).join(',')})&order=ultima_mensagem_em.desc&limit=3`).catch(() => []);
    if (convs.some(c => c.ultima_mensagem_em && Date.now() - Date.parse(c.ultima_mensagem_em) < 7 * 864e5)) { pular('conversa nos últimos 7 dias'); continue; }
    const txt = semTravessao(aberturaNatal(x)), ct = cts[0] || null;
    if (previa) { console.log(`— [${x.base}] ${x.titulo} (${tel.slice(0, 6)}•••) via ${num?.nome || '?'}${ct ? '' : ' · sem contato no CRM'}\n${txt}\n`); if (++mostrados >= previa) return; continue; }
    estado.natal_cafe[tel] = { dia: hoje, t: Date.now(), i, status: 'enviando', numero: num.id, contact_id: ct?.id || null }; estado.natal_ult[num.id] = Date.now(); (estado.natal_jit ||= {})[num.id] = Math.random() * 60_000; salvar();
    try { const res = await crm({ numero_id: num.id, telefone: tel, contact_id: ct?.id || null, texto: txt }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; estado.natal_cafe[tel].status = 'enviado'; salvar();
      if (ct) { POST('interactions', { user_id: sessao.user_id, contact_id: ct.id, type: 'note', content: escHtml(`☕ Café de Natal (Oráculo, número ${num.nome}): "${txt}"`) }).catch(() => {}); participou({ contact_id: ct.id, telefone: tel }, 'café de Natal (David)'); }
      log({ ev: 'natal_cafe_abertura', tel: tel.slice(0, 6), base: x.base, numero: num.nome }); }
    catch (e) { if (e.adiado && !e.bloqueado) delete estado.natal_cafe[tel]; else estado.natal_cafe[tel].status = e.bloqueado ? 'pulado' : 'erro'; salvar(); log({ ev: 'erro_natal_cafe', erro: String(e).slice(0, 150) }); }
    return; // um por rodada
  }
}
// ---------- Agenda do David (pedido do David, 06/12): no-show, cancelados, quase-fechamentos da Amanda, interessados sem agenda e perdidos ----------
// Fila em pedidos/agenda-david.json (ordem de prioridade). Abertura personalizada como David, diretor: ele abriu horários na agenda dele e quer ouvir a pessoa.
// Depois o SDR conduz (SPIN curto) e oferece os horários (o David tem prioridade na agenda). 1 a cada AGENDA_DAVID_GAP_MIN (+ aleatório), teto AGENDA_DAVID_MAX_DIA, seg–sex.
const AGENDA_DAVID_ARQ = path.join(HERE, 'pedidos', 'agenda-david.json');
const SCHEMA_AGENDA_DAVID = JSON.stringify({ type: 'object', additionalProperties: false, properties: { mensagem: { type: 'string', description: 'a primeira mensagem do David: até 380 caracteres, português do Brasil, tratando por tu' }, motivo: { type: 'string' } }, required: ['mensagem', 'motivo'] });
const VOZ_DAVID_REAL = `JEITO DO DAVID (das mensagens e áudios reais dele): abre curto e caloroso ("Fala, Nome, tudo bem?" ou "Opa, tudo bem?"), trata por tu, usa "meu querido/minha querida" às vezes, reage com "Legal, legal", "Top", "Bora", fecha com "tá bom?", "pode ser?", "entendeu?". Humaniza com algo verdadeiro e simples. Perguntas dele: "como tá a operação hoje?", "tá vendendo em qual canal?", "preciso entender o que te preocupa", "tu tá interessado de fato em resolver a loja e vender muito?", "vale a pena se a gente te tirar de onde tu tá e levar pro outro lado da ponte, com mais resultado e caixa?". Afirmações dele: "é normal, isso acontece quando o anúncio/precificação não foi estruturado", "nosso trabalho é personalizado, não é produto de prateleira", "faz assim: vamos bater um papo e eu te explico o que dá pra fazer, pode ser?". Frases curtas, linguagem falada, sem lista, sem jargão, sem travessão, nunca chame a pessoa de "lead".`;
const GANCHO_AGENDA = {
  'quente-sem-agenda': () => `Nos últimos dias ela conversou com a gente, mostrou que queria avançar, e a gente ficou de marcar uma conversa, mas acabou não marcando (falha nossa, não dela; NÃO diga que houve reunião). Diga que você mesmo quer resolver isso e conversar com ela.`,
  'no-show': q => `A reunião que ela tinha marcada com a gente${q ? ' em ' + q : ''} acabou não acontecendo. Sem cobrar e sem culpa: diga que viu que a conversa não rolou e que você mesmo quer ouvir como está a operação dela.`,
  'sem-registro': q => `Ela tinha uma reunião marcada com a gente${q ? ' em ' + q : ''} e não temos registro de que aconteceu. NÃO afirme que ela faltou: diga que quer garantir que ela foi bem atendida e, se a conversa não rolou, você mesmo quer ouvir ela.`,
  'cancelou': q => `A reunião${q ? ' de ' + q : ''} foi cancelada e não remarcou. Sem cobrar: diga que você quer retomar pessoalmente.`,
  'amanda-quase': () => `Ela estava em negociação com a Amanda, que saiu do time; você assumiu pessoalmente os atendimentos dela e viu que estavam perto de começar.`,
  'interessado-sem-agenda': () => `Ela conversou com a gente nos últimos dias, mostrou interesse, mas não chegou a marcar conversa.`,
  'perdido': () => `Não fechou com a gente na época (motivo no CRM). Sem cobrar a decisão antiga: você quer ouvir como está a operação hoje e o que mudou.`,
};
async function campanhaAgendaDavid(previa = 0, soCat = null) {
  if (!previa && (env.AGENDA_DAVID !== 'sim' || MODO_MANUAL || estado.risco?.nivel === 'total')) return;
  const sp = agoraSP(), hm = sp.getHours() * 60 + sp.getMinutes();
  const extra = agendaExtra();
  if (!previa && !extra && (sp.getDay() === 0 || sp.getDay() === 6 || hm < (+env.AGENDA_DAVID_DE_H || 8) * 60 || hm >= (+env.AGENDA_DAVID_ATE_H || 18) * 60)) return;
  let fila; try { fila = JSON.parse(fs.readFileSync(AGENDA_DAVID_ARQ, 'utf8')); } catch { return; }
  const dav = (await GET('whatsapp_numeros?select=id,nome,estado&ativo=eq.true').catch(() => [])).find(n => /david/i.test(n.nome || ''));
  const viaTime = env.AGENDA_COM_TIME === 'sim' || !dav || dav.estado !== 'open'; // número do David fora (ou pedido do David): sai pelo número frio e a reunião vai para o time
  const numEnvio = dav && dav.estado === 'open' ? dav : await numeroFrio(); if (!previa && !numEnvio) return;
  estado.agenda_david ||= {}; const hoje = diaSP(Date.now()), feitos = Object.values(estado.agenda_david).filter(x => x.dia === hoje && x.status === 'enviado').length;
  if (!previa && (feitos >= (+env.AGENDA_DAVID_MAX_DIA || 30) || Date.now() < (estado.agenda_david_proximo || 0) || !podeEnviarAgora(extra ? 'agenda_extra' : 'agenda'))) { if (Date.now() - (estado._agd_dbg || 0) > 300_000) { estado._agd_dbg = Date.now(); log({ ev: 'agenda_david_espera', feitos, prox_agenda: estado.agenda_david_proximo || 0, prox_envio: estado.proximo_envio_em || 0, pode: podeEnviarAgora('agenda'), num: numEnvio?.nome || null }); } return; }
  const marcar = (cid, st, extra = {}) => { const f = JSON.parse(fs.readFileSync(AGENDA_DAVID_ARQ, 'utf8')); const it = f.find(x => x.contact_id === cid); if (it) Object.assign(it, { estado: st, t: new Date().toISOString(), ...extra }); fs.writeFileSync(AGENDA_DAVID_ARQ, JSON.stringify(f, null, 1)); };
  let mostrados = 0;
  for (const item of fila.filter(x => !x.estado && (!soCat || x.cat === soCat))) {
    if (estado.agenda_david[item.contact_id]) { if (!previa) marcar(item.contact_id, 'ja_feito'); continue; }
    const [ct] = await GET(`contacts?select=id,name,phone,email&id=eq.${item.contact_id}`).catch(() => []); const tel = normTel(ct?.phone || '');
    if (!ct || !TEL_BR.test(tel) || ignorado(tel) || await numeroNosso(tel) || optOutado(tel) || ehCliente({ contact_id: ct.id, telefone: tel, email: ct.email })) { if (!previa) marcar(item.contact_id, 'pulado', { motivo: 'cliente/optout/número' }); continue; }
    const [fut] = await GET(`activities?select=id&contact_id=eq.${ct.id}&type=eq.meeting&status=eq.pending&date_time=gte.${new Date().toISOString()}&limit=1`).catch(() => []); if (fut) { if (!previa) marcar(item.contact_id, 'pulado', { motivo: 'já tem reunião' }); continue; }
    const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,ultima_mensagem_em&contact_id=eq.${ct.id}&order=ultima_mensagem_em.desc&limit=1`).catch(() => []);
    if (conv) { const ult = (await GET(`whatsapp_mensagens?select=direcao,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=1`).catch(() => []))[0];
      if (ult && Date.now() - Date.parse(ult.enviada_em) < 48 * 3600_000) { if (!previa) marcar(item.contact_id, 'pulado', { motivo: 'conversa nas últimas 48 h' }); continue; } } // conversa viva: o fluxo normal cuida
    const ctx = conv ? await contextoLead(conv).catch(() => ({})) : {}; const cf = ctx.campos || {};
    const q = item.quando ? new Date(item.quando).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' }) : '';
    const nome = primeiroNomeDe(ct.name || ''), nomeOk = /^[A-Za-zÀ-ú]{2,15}$/.test(nome) ? nome[0].toUpperCase() + nome.slice(1).toLowerCase() : '';
    const dados = { nome: nomeOk || null, empresa: ctx.empresa || null, nicho: cf['Nicho em que atua'] || null, dor: cf['DOR'] || null, objetivo: cf['Objetivos'] || null, faturamento: cf['Faturamento mensal?'] || null, vende_em: cf['Já vende nos marketplaces? Se sim, quais?'] || null, motivo_no_crm: item.nota || null };
    let r; try { r = await gerarA(`Escreva a PRIMEIRA mensagem de WhatsApp do David, diretor da Place2u (assessoria e consultoria de marketplaces: Mercado Livre, Shopee, Amazon), para uma pessoa que já passou pela gente.\nSITUAÇÃO: ${GANCHO_AGENDA[item.cat]?.(q) || GANCHO_AGENDA.perdido()}\nDADOS DO CRM (use só o que existir; nunca invente): ${JSON.stringify(dados)}\nCOMO ESCREVER:\n${VOZ_DAVID_REAL}
- Comece no jeito dele: "Fala${nomeOk ? ', ' + nomeOk : ''}, tudo bem? Aqui é o David, diretor da Place2u." (ou "Opa${nomeOk ? ', ' + nomeOk : ''}, tudo bem?…"). Pode quebrar em 2 ou 3 linhas curtas.\n${viaTime ? '- Faça a pessoa se sentir especial e escolhida: você separou horários do seu time de especialistas esta semana para atender algumas pessoas de perto e quis ouvir ela primeiro (é verdade). Não diga que a reunião é com você.' : '- Faça a pessoa se sentir especial e escolhida: você abriu uns horários na sua agenda esta semana para conversar PESSOALMENTE com algumas pessoas e quis ouvir ela (é verdade: o David liberou a agenda dele).'}\n- Use a situação acima em meia frase, com tato.\n- GANCHO DA ABERTURA: as vendas de fim de ano (Black Friday que passou, Natal chegando, virada de ano), no jeito dele ("Natal é Natal 🌲", "como foram as vendas na Black Friday?", "já tá vendendo bem nesse Natal?").
- Termine com UMA pergunta SPIN de situação/problema sobre isso, fácil de responder (ex.: "como foram as vendas na Black Friday?", "tá conseguindo aproveitar o Natal nos marketplaces ou ficou travado?"). Se ela ainda não vende online, pergunte se pensou em aproveitar esse fim de ano. Nunca chame a pessoa (nem outras) de "lead", "contato" ou "cliente pendente": diga "algumas pessoas". Não ofereça horário ainda, não fale preço, não mande link, não prometa resultado, sem travessão, no máximo 1 emoji.\nResponda só o JSON.`, { schema: SCHEMA_AGENDA_DAVID }); } catch (e) { log({ ev: 'erro_agenda_david_texto', contato: ct.id, erro: String(e).slice(0, 150) }); return; }
    const txt = polir(String(r?.mensagem || '').trim()); if (!txt) return;
    if (previa) { console.log(`— [${item.cat}] ${ct.name} · ${item.nota || ''}\n  » ${txt}\n`); if (++mostrados >= previa) return; continue; }
    estado.agenda_david[item.contact_id] = { dia: hoje, t: Date.now(), cat: item.cat, deal: item.deal_id || null, status: 'enviando' };
    estado.agenda_david_proximo = Date.now() + ((extra ? (+env.AGENDA_DAVID_EXTRA_GAP_MIN || 4) : (+env.AGENDA_DAVID_GAP_MIN || 8)) + Math.random() * (+env.AGENDA_DAVID_GAP_VAR || 6)) * 60_000; salvar();
    try {
      const convOk = conv && conv.numero_id === numEnvio.id;
      if (convOk) await enviar({ ...conv, nome_contato: conv.nome_contato || ct.name }, [txt], extra ? 'agenda_extra' : 'agenda');
      else { const res = await crm({ numero_id: numEnvio.id, telefone: tel, contact_id: ct.id, texto: txt }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(res?.conversa_id || null, 'agenda'); }
      estado.agenda_david[item.contact_id].status = 'enviado'; salvar(); marcar(item.contact_id, 'enviado', { texto: txt });
      participou({ contact_id: ct.id, telefone: tel }, 'agenda do David'); log({ ev: 'agenda_david_abertura', cat: item.cat, contato: ct.id, nome: ct.name });
    } catch (e) { if (e.ritmo) { delete estado.agenda_david[item.contact_id]; salvar(); return; } estado.agenda_david[item.contact_id].status = 'erro'; salvar(); marcar(item.contact_id, 'erro', { erro: String(e).slice(0, 150) }); log({ ev: 'erro_agenda_david', contato: ct.id, erro: String(e).slice(0, 150) }); }
    return; // um por rodada
  }
}
const NOTA_AGENDA_DAVID = c => `\n## CONVERSA DA AGENDA DO DAVID (${c.cat})\nVocê (David, diretor da Place2u) chamou esta pessoa porque ${env.AGENDA_COM_TIME === 'sim' ? 'separou horários do seu time de especialistas (Gabi e Ricardo, e o David pessoalmente quando a pessoa está pronta) para atender algumas pessoas de perto' : 'abriu horários na SUA agenda para conversar pessoalmente com algumas pessoas'}. Conduza por SPIN curto: reconheça o que ela disse, 1 ou 2 perguntas de problema/implicação no máximo, confirme que ela decide (ou quem mais precisa estar) e, quando ela mostrar que QUER conversar, pergunte qual dia e horário fica bom pra ela (ou dê 2 horários da lista para escolher); só marque quando ela disser o dia e a hora ${env.AGENDA_COM_TIME === 'sim' ? '(a reunião é com quem estiver no horário, pelo nome que vem na lista: "com a Gabi", "com o Ricardo"; se for do David, "comigo")' : '(fale "comigo" quando o horário for seu; se for de outro, diga com quem)'}. Faça ela se sentir escolhida, sem pressão. Se ela não puder agora, combine quando volta.
${VOZ_DAVID_REAL}
Quando ela mostrar a dor, normalize e convide como ele: "é normal, isso acontece quando… faz assim: vamos bater um papo comigo e eu te mostro o que dá pra fazer, pode ser? tenho X ou Y". Se perguntar preço: trabalho personalizado, é na conversa que se vê o que faz sentido.`;
const NOTA_BX_DISPARO = `\n## CONVERSA DE VENDA (Black Christmas, aberta com "como foi a tua Black Friday?")\nObjetivo desta conversa: VENDER a Consultoria PlacePrime pela condição Black Christmas, conduzindo por SPIN. NÃO ofereça reunião nem horário com especialista (só se ELE pedir para falar com alguém antes de fechar). Respostas curtas, uma pergunta por mensagem, tom de quem quer ajudar de verdade. Quando ele aceitar, mande o link do carnê (Place Parcela).`;
const NOTA_PERDIDO = c => `\n## RETOMADA DE LEAD PERDIDO\nVocê (David) chamou este lead, que foi perdido antes, só com um "Oi". Ao responder, diga em uma frase quem é e por que voltou a chamar (o Natal é a segunda chance do ano e dá para entrar estruturado), puxando a dor que ele tinha (CRM abaixo), e faça UMA pergunta: como está a operação hoje / como foi a Black Friday. Sem cobrar a decisão antiga.`;
// Black Christmas: oferta de fim de novembro para estruturar o Natal (só com BLACK_XMAS_ATE no futuro; a condição vem de BLACK_XMAS_OFERTA)
let davCache = { t: 0, id: null };
async function numeroDavidId() { if (Date.now() - davCache.t > 10 * 60_000) { try { const ns = await GET('whatsapp_numeros?select=id,nome'); davCache = { t: Date.now(), id: ns.find(n => /david/i.test(n.nome || ''))?.id || null }; } catch { } } return davCache.id; }
/** Black Christmas: só nas conversas da Giovanna e do número pessoal do David, e só com BLACK_XMAS_ATE no futuro. */
function blocoBlackXmas() {
  const ate = env.BLACK_XMAS_ATE, atende = env.BLACK_XMAS_ATENDE_ATE || ate; if (!ate || Date.now() > Date.parse(atende + 'T23:59:59-03:00')) return '';
  const passou = Date.now() > Date.parse(ate + 'T23:59:59-03:00') ? `\nA condição era até ${BX.br(ate)}; quem recebeu e está respondendo agora ainda pode fechar até ${BX.br(atende)} (o David segurou pra quem já estava na conversa). Diga isso com naturalidade.` : '';
  const total = +env.BLACK_XMAS_TOTAL || null, ent = env.BLACK_XMAS_ENTRADA ? +env.BLACK_XMAS_ENTRADA : null;
  return `\n## BLACK CHRISTMAS (válida até ${BX.br(ate)}): a oferta de fim de novembro para estruturar o Natal
A condição (cite com estas palavras e estes números, sem inventar outros): ${BX.textoCondicao({ total, entrada: ent, ate })}
Por que é diferente: quase ninguém no mercado faz assim, porque parcelar no Pix sem cartão, com o último pagamento antes de terminar o serviço, é a gente assumindo o risco junto com ele; e o bônus de Liderança e Gestão Empresarial cuida de quem toca o negócio, não só da conta.
O que ele leva (explique ANTES de qualquer número, ligado à dor dele): ${PLACEPRIME}\nOrdem obrigatória: 1º o valor e a entrega da PlacePrime (o que muda na conta dele), 2º os valores da condição. Nunca abra com preço. SPIN ANTES DA OFERTA (regra do David): primeiro Situação (como foi a Black), Problema (o que travou), Implicação (quanto fica na mesa se o Natal repetir, com os números DELE) e Necessidade (ele mesmo diz o que precisa). Só depois que ele admitir a dor e a necessidade, apresente a PlacePrime e a condição. Uma pergunta por mensagem, curta; se ele já trouxe a dor espontaneamente, pule etapas. Se ele perguntar o preço antes, responda que já mostra e faça 1 pergunta de implicação antes. Muitos aqui foram perdidos por falta de dinheiro: a condição foi feita para isso. As duas artes (entrega e valores) vão automaticamente quando tu falar da condição, não descreva imagem. Como usar: depois de entender a dor (SPIN), apresente como a forma de entrar no Natal estruturado sem apertar o caixa. Urgência real: o prazo de ${BX.br(ate)} e o tempo que anúncio e estoque levam até o Natal. MODO FECHAMENTO DE FIM DE MÊS (o David pediu: ousado, estratégico, fazer pagar hoje):
- Perguntas estratégicas audaciosas, uma por mensagem, com respeito (nunca ofender nem diminuir a pessoa): "Se o teu Natal for igual à tua Black, tu fecha o ano no azul?"; "Chuta um número: quanto ficou na mesa na Black por anúncio fraco ou falta de estoque?"; "Tirando o dinheiro, o que te impede de começar hoje?"; "Se a entrada se pagar com poucas vendas a mais no Natal, tu começa hoje?" (só faça a conta com números que ELE deu: entrada ÷ lucro por pedido = pedidos pra pagar).
- Fechamento assumido, sem pedir licença: depois do valor e dos números, pergunte a escolha, não o sim: "Tu prefere as parcelas a cada 7, 10 ou 15 dias?" ou "Te mando o Pix da entrada agora pra gente já marcar teu diagnóstico essa semana?".
- Objeção de dinheiro: a condição foi feita para isso (20% de entrada, parcela abaixo de R$ 600, sem cartão); se ainda não cabe, pergunte quanto cabe por quinzena e passe para humano, sem inventar outra condição.
${env.BLACK_XMAS_LINK ? `- Quando ele aceitar: mande o link do carnê na mesma resposta: "Fechado! Gera teu Pix da entrada aqui (${BX.reaisCurto(bxCalendario().datas[0].valor)}), leva 1 minuto: ${env.BLACK_XMAS_LINK} . Lá tu escolhe se as parcelas vêm a cada 7, 10 ou 15 dias e já paga no QR." Se ele preferir pagar direto, passe a chave Pix CNPJ ${env.BLACK_XMAS_PIX_CHAVE || ''} e peça o comprovante. acao = humano (o time acompanha o pagamento).` : env.BLACK_XMAS_PIX_CHAVE ? `- Quando ele aceitar: mande o Pix da entrada na mesma resposta: "Fechado! Pix da entrada (${BX.reaisCurto(bxCalendario().datas[0].valor)}): chave ${env.BLACK_XMAS_PIX_CHAVE}${env.BLACK_XMAS_PIX_NOME ? ' (' + env.BLACK_XMAS_PIX_NOME + ')' : ''}. Me manda o comprovante aqui que eu já organizo as próximas parcelas e teu primeiro encontro." e acao = humano (o time confere o pagamento e agenda os próximos Pix no VallePay).` : `- Quando ele aceitar: "Fechado! Já te mando aqui o Pix da entrada (${BX.reaisCurto(bxCalendario().datas[0].valor)}). Assim que pagar, me manda o comprovante." e acao = humano (o time envia o Pix pelo VallePay em minutos).`}
- Nunca invente data de corte do Mercado Livre, promessa de resultado, outro preço ou outro desconto.${passou}`;
}
// ---------- Black Christmas: arte e envio aos perdidos sem grana (só Giovanna e número pessoal do David) ----------
function bxAtiva() { const ate = env.BLACK_XMAS_ATENDE_ATE || env.BLACK_XMAS_ATE; return !!ate && Date.now() <= Date.parse(ate + 'T23:59:59-03:00') && +env.BLACK_XMAS_TOTAL > 0 && +env.BLACK_XMAS_ENTRADA > 0; }
function bxCalendario() { return BX.calendarioPix({ total: +env.BLACK_XMAS_TOTAL, entrada: +env.BLACK_XMAS_ENTRADA, pix: +env.BLACK_XMAS_PIX || 8 }); }
function arteBlackXmas() {
  const total = +env.BLACK_XMAS_TOTAL, ent = +env.BLACK_XMAS_ENTRADA, c = bxCalendario(), sem00 = v => BX.reaisCurto(v).replace(/,00$/, '');
  const dados = { entrada: sem00(c.datas[0].valor), entrada_pct: ent < 1 ? Math.round(ent * 100) : null, parcelas: c.datas.length - 1, parcela: BX.reaisCurto(c.datas[1].valor), intervalo: c.passo, ate: env.BLACK_XMAS_ATE === diaSP(Date.now()) ? 'hoje, ' + BX.br(env.BLACK_XMAS_ATE) : BX.br(env.BLACK_XMAS_ATE), total: sem00(total), abaixo600: c.datas.slice(1).every(d => d.valor < 600) };
  const dir = path.join(HERE, 'imagens-ia'); fs.mkdirSync(dir, { recursive: true });
  const arq = path.join(dir, `black-christmas-${[total, ent, c.datas.length, c.passo, env.BLACK_XMAS_ATE].join('-').replace(/[^0-9a-z-]/gi, '_')}.png`);
  if (fs.existsSync(arq)) return arq;
  const tmp = arq + '.json'; fs.writeFileSync(tmp, JSON.stringify(dados));
  const r = spawnSync(PY, ['-I', path.join(HERE, 'black-christmas-arte.py'), arq, tmp], { encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0 || !fs.existsSync(arq)) { log({ ev: 'erro_arte_bx', erro: (r.stderr || '').slice(-200) }); return null; }
  return arq;
}
function arteValorBX() {
  const arq = path.join(HERE, 'imagens-ia', 'black-christmas-valor-v1.png'); if (fs.existsSync(arq)) return arq;
  const r = spawnSync(PY, ['-I', path.join(HERE, 'black-christmas-valor.py'), arq], { encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0 || !fs.existsSync(arq)) { log({ ev: 'erro_arte_bx_valor', erro: (r.stderr || '').slice(-200) }); return null; }
  return arq;
}
const PLACEPRIME = 'Consultoria PlacePrime (4 meses), o personal da conta dele no Mercado Livre: a gente monta o plano, ele executa e a gente corrige junto, toda quinzena. Entrega: diagnóstico da conta (o que segura a venda hoje: anúncio, preço e margem, estoque ou Ads); plano de Natal (3 a 5 produtos pra puxar, preço com piso de margem, estoque e Ads sem queimar caixa); no mínimo 2 encontros por mês com especialista, com direção estratégica e plano de ação; janeiro a março planejados; bônus: aula de Liderança e Gestão Empresarial.';
/** Envia as duas artes: 1) o que a PlacePrime entrega, 2) a condição (valores). */
async function enviarArtesBX(convId, legValor = '', legPreco = '') {
  const v = arteValorBX(), p = arteBlackXmas(); if (!v || !p) throw new Error('arte da Black Christmas indisponível');
  await enviarMidia(convId, v, legValor); await new Promise(r => setTimeout(r, 25_000 + Math.random() * 15_000)); await enviarMidia(convId, p, legPreco);
}
function legendaValorBX(nome, quem) {
  const pn = primeiroNomeDe(nome || ''), ok = /^[A-Za-zÀ-ú]{2,15}$/.test(pn), n = ok ? pn[0].toUpperCase() + pn.slice(1).toLowerCase() + ', ' : '';
  const eu = quem === 'gio' ? 'aqui é a Giovanna, especialista de Mercado Livre da Place2u' : 'aqui é o David, da Place2u';
  return `${n}${eu}. Sei que na época o investimento pesou, então montei uma condição de Natal pensando nisso. Primeiro o que tu leva: a Consultoria PlacePrime, 4 meses com a gente olhando tua conta junto contigo, do diagnóstico ao plano de Natal.`;
}
function legendaBX(nome, quem) {
  const c = bxCalendario(), ent = +env.BLACK_XMAS_ENTRADA, pn = primeiroNomeDe(nome || ''), ok = /^[A-Za-zÀ-ú]{2,15}$/.test(pn), n = ok ? pn[0].toUpperCase() + pn.slice(1).toLowerCase() + ', ' : '';
  const eu = quem === 'gio' ? 'aqui é a Giovanna, especialista de Mercado Livre da Place2u' : 'aqui é o David, da Place2u';
  return `E pra caber no caixa: ${ent < 1 ? Math.round(ent * 100) + '%' : 'R$ ' + BX.reaisCurto(ent)} de entrada e o resto em ${c.datas.length - 1}x no Pix de R$ ${BX.reaisCurto(c.datas[1].valor)}, sem cartão e sem juros. Vale até ${BX.br(env.BLACK_XMAS_ATE)}. Faz sentido pra ti entrar no Natal estruturado?`;
}
let bxAlvosCache = { t: 0, set: null };
/** Quem recebeu o "Oi, nome?" (Giovanna ou David) e não respondeu em BLACK_XMAS_APOS_H horas recebe uma vez a arte com a condição. Só perdidos sem grana (2 meses). */
async function bxSemResposta(previa = false) {
  if (!bxAtiva() || (!previa && (env.BLACK_XMAS_ENVIO !== 'sim' || MODO_MANUAL || estado.risco?.nivel || !janelaFunil(agoraSP())))) return;
  if (!previa && Date.now() - (estado.bx_ultimo || 0) < (+env.BLACK_XMAS_GAP_MIN || 8) * 60_000) return;
  if (!bxAlvosCache.set || Date.now() - bxAlvosCache.t > 30 * 60_000) bxAlvosCache = { t: Date.now(), set: new Set((await alvosGiovanna()).filter(x => x.tipo === 'perdido').map(x => x.contact_id)) };
  estado.bx_arte ||= {}; const gio = await numeroGiovanna(), davId = await numeroDavidId();
  const fila = [...Object.entries(estado.giovanna || {}).map(([c, x]) => ({ c, x, num: gio?.id, quem: 'gio' })), ...Object.entries(estado.perdidos_david || {}).map(([c, x]) => ({ c, x, num: davId, quem: 'dav' }))]
    .filter(o => o.num && o.x.status === 'enviado' && !o.x.bx && bxAlvosCache.set.has(o.c) && Date.now() - o.x.t > (+env.BLACK_XMAS_APOS_H || 20) * 3600_000).sort((a, b) => a.x.t - b.x.t);
  if (previa) { console.log(`Black Christmas: ${fila.length} sem resposta aptos à arte agora (a checagem de resposta é feita na hora)`); return fila; }
  for (const o of fila) {
    const [conv] = await GET(`whatsapp_conversas?select=id,telefone,numero_id,nome_contato,contact_id&contact_id=eq.${o.c}&numero_id=eq.${o.num}&order=ultima_mensagem_em.desc&limit=1`).catch(() => []);
    if (!conv) { o.x.bx = 'sem_conversa'; salvar(); continue; }
    if (estado.bx_arte[conv.id]) { o.x.bx = 'ja'; salvar(); continue; }
    const resp = await GET(`whatsapp_mensagens?select=id&direcao=eq.entrada&conversa_id=eq.${conv.id}&enviada_em=gt.${new Date(o.x.t).toISOString()}&limit=1`).catch(() => null);
    if (resp === null) continue; if (resp.length) { o.x.bx = 'respondeu'; salvar(); continue; } // respondeu: a IA conduz e a arte vai na conversa
    const tel = normTel(conv.telefone || ''); if (!tel || ignorado(tel) || optOutado(tel) || await numeroNosso(tel) || ehCliente({ contact_id: o.c, telefone: tel })) { o.x.bx = 'bloqueado'; salvar(); continue; }
    const arq = arteBlackXmas(); if (!arq) return;
    estado.bx_ultimo = Date.now(); o.x.bx = 'enviando'; estado.bx_arte[conv.id] = Date.now(); salvar();
    try { await enviarArtesBX(conv.id, legendaValorBX(conv.nome_contato, o.quem), legendaBX(conv.nome_contato, o.quem)); o.x.bx = 'enviado'; participou({ contact_id: o.c, telefone: tel }, 'Black Christmas (' + (o.quem === 'gio' ? 'Giovanna' : 'David') + ')'); log({ ev: 'bx_arte_enviada', contato: o.c, quem: o.quem }); }
    catch (e) { o.x.bx = 'erro'; log({ ev: 'erro_bx_arte', contato: o.c, erro: String(e).slice(0, 150) }); }
    salvar(); return; // um por rodada
  }
}
// ---------- Disparo da Black Christmas (30/11, pedido do David): a oferta para os perdidos, dividida por todos os números (menos o oficial) ----------
// Uma mensagem por pessoa: a arte dos valores com a legenda (valor da PlacePrime + condição). Sem grana primeiro, depois os mais recentes.
// Nunca: cliente ativo (HAD), número nosso, opt-out, negócio aberto/ganho, motivo "não quer/fechou com outro", conversa nos últimos 3 dias, quem já recebeu.
// Só no dia BX_DISPARO_DIA, até BX_DISPARO_ATE_H; no máximo BX_DISPARO_MAX. Cada número no máximo 1 a cada BX_DISPARO_GAP_NUM_S segundos.
let bxDisparoRodando = false;
function legendaDisparoBX(nome, quem, sg) { // SPIN primeiro (pedido do David): abre com Situação/Problema; a oferta só vem depois que ele responder
  const pn = primeiroNomeDe(nome || ''), ok = /^[A-Za-zÀ-ú]{2,15}$/.test(pn), n = ok ? pn[0].toUpperCase() + pn.slice(1).toLowerCase() + ', ' : '';
  const eu = quem === 'gio' ? 'aqui é a Giovanna, especialista de Mercado Livre da Place2u' : 'aqui é o David, da Place2u';
  return `${n}${eu}. Rapidinho: ${ABERTURAS_BX[varianteBX()]}`;
}
const ABERTURAS_BX = ['como foi a tua Black Friday? Vendeu o que tu esperava ou ficou abaixo?', 'como ficou tua Black Friday no Mercado Livre? O que mais travou: anúncio, estoque, preço ou Ads?', 'a Black Friday passou: como foi pra ti? Bateu a meta ou ficou dinheiro na mesa?'];
let ultimaVarianteBX = 0;
/** Abertura: enquanto alguma variante tem menos de 12 envios, rodízio; depois, 75% na que mais gera resposta (o resto segue testando). */
function varianteBX() {
  const st = estado.bx_variantes || {}, usos = i => st[i]?.usos || 0, taxa = i => (st[i]?.respostas || 0) / Math.max(usos(i), 1);
  const idx = ABERTURAS_BX.map((_, i) => i);
  if (idx.some(i => usos(i) < 12)) return (ultimaVarianteBX = idx.sort((a, b) => usos(a) - usos(b))[0]);
  const melhor = idx.sort((a, b) => taxa(b) - taxa(a))[0];
  return (ultimaVarianteBX = Math.random() < 0.75 ? melhor : idx[Math.floor(Math.random() * idx.length)]);
}
async function bxDisparo(previa = 0) {
  if (!previa && (env.BX_DISPARO !== 'sim' || MODO_MANUAL || SIMULAR || bxDisparoRodando || !bxAtiva() || !String(env.BX_DISPARO_DIAS || env.BX_DISPARO_DIA || '').split(',').map(x => x.trim()).includes(diaSP(Date.now())) || agoraSP().getHours() < (+env.BX_DISPARO_DE_H || 8) || agoraSP().getHours() >= (+env.BX_DISPARO_ATE_H || 22) || estado.risco?.nivel)) return;
  bxDisparoRodando = true;
  try {
    estado.bx_disparo ||= {};
    const ns = (await GET('whatsapp_numeros?select=id,nome,estado&ativo=eq.true').catch(() => [])).filter(n => n.estado === 'open' && !/oficial|reserva/i.test(n.nome || '') && !(/gabi/i.test(n.nome || '') && /closer/i.test(n.nome || ''))); // o número do closer não entra no disparo
    if (!ns.length) return; const quemDe = n => /giovan/i.test(n.nome || '') ? 'gio' : 'dav';
    let prio = new Set(); try { prio = new Set(JSON.parse(fs.readFileSync(path.join(HERE, 'pedidos', 'retomada-carteira.json'), 'utf8')).map(x => x.contact_id)); } catch { }
    const alvos = (await alvosGiovanna({ todos: true })).sort((a, b) => prio.has(b.contact_id) - prio.has(a.contact_id)); let feitos = Object.values(estado.bx_disparo).filter(x => x.status === 'enviado').length, mostrados = 0, rr = 0;
    const ultimoNum = {}; const gapNum = (+env.BX_DISPARO_GAP_NUM_S || 150) * 1000, max = +env.BX_DISPARO_MAX || 200;
    if (previa) console.log(`alvos (antes das checagens): ${alvos.length} · sem grana: ${alvos.filter(a => a.sg).length} · números: ${ns.map(n => n.nome).join(' | ')}`);
    for (const d of alvos) {
      if (!previa && (feitos >= max || agoraSP().getHours() >= (+env.BX_DISPARO_ATE_H || 22) || env.BX_DISPARO !== 'sim')) break;
      if (Date.now() - Date.parse(d.updated_at) < 3 * 864e5) continue; // perdido há menos de 3 dias: o closer ainda está nisso
      if (estado.bx_disparo[d.contact_id] || estado.giovanna?.[d.contact_id]?.bx || estado.perdidos_david?.[d.contact_id]?.bx) continue;
      const [ct] = await GET(`contacts?select=id,name,phone,email&id=eq.${d.contact_id}`).catch(() => []); if (!ct?.phone) continue;
      const tel = normTel(ct.phone); if (!TEL_BR.test(tel) || ignorado(tel) || await numeroNosso(tel) || optOutado(tel) || ehCliente({ contact_id: ct.id, telefone: tel, email: ct.email })) continue;
      const convs = await GET(`whatsapp_conversas?select=id,numero_id,ultima_mensagem_em&contact_id=eq.${ct.id}&order=ultima_mensagem_em.desc&limit=5`).catch(() => null); if (convs === null) continue;
      if (convs.some(c => c.ultima_mensagem_em && Date.now() - Date.parse(c.ultima_mensagem_em) < 3 * 864e5)) continue; // conversa recente: não atravessa
      const n = ns[rr++ % ns.length], daCasa = convs.find(c => c.numero_id === n.id); // rodízio entre os números (pedido do David: dividir por todos); reaproveita a conversa se já existir
      const leg = legendaDisparoBX(ct.name, quemDe(n), d.sg);
      if (previa) { console.log(`— ${ct.name} (${d.title}) · ${d.sg ? 'SEM GRANA' : 'perdido'} em ${d.updated_at.slice(0, 10)} · por ${n.nome}${daCasa ? ' (já conversou)' : ''}\n  » ${leg}`); if (++mostrados >= previa) return; continue; }
      const esperar = (ultimoNum[n.id] || 0) + gapNum - Date.now(); if (esperar > 0) await new Promise(r => setTimeout(r, esperar));
      estado.bx_disparo[d.contact_id] = { t: Date.now(), deal: d.id, numero: n.id, sg: d.sg, v: ultimaVarianteBX, status: 'enviando' }; salvar();
      try {
        let convId = daCasa?.id;
        if (!convId) { const res = await crm({ numero_id: n.id, telefone: tel, contact_id: ct.id, texto: leg }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; convId = res?.conversa_id; }
        else { const res = await crm({ conversa_id: convId, texto: leg }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; }
        ultimoNum[n.id] = Date.now(); feitos++;
        Object.assign(estado.bx_disparo[d.contact_id], { status: 'enviado', conversa: convId || null, spin: true }); salvar();
        participou({ contact_id: ct.id, telefone: tel }, 'Black Christmas (disparo)');
        POST('interactions', { user_id: sessao.user_id, contact_id: ct.id, deal_id: d.id, type: 'note', content: escHtml(`🎄 Black Christmas (abertura SPIN) pelo número ${n.nome}: "${leg}"`) }).catch(() => {});
        log({ ev: 'bx_disparo', contato: ct.id, numero: n.nome, sg: d.sg, feitos });
      } catch (e) { estado.bx_disparo[d.contact_id].status = 'erro'; salvar(); log({ ev: 'erro_bx_disparo', contato: ct.id, numero: n.nome, erro: String(e).slice(0, 200) }); if (/ritmo/.test(String(e))) await new Promise(r => setTimeout(r, 60_000)); }
    }
    if (!previa) log({ ev: 'bx_disparo_fim', feitos });
  } finally { bxDisparoRodando = false; }
}
// ---------- Número do closer ("Whatsapp Gabi (Ex closer)", ex-número da Amanda): oportunidades reais, conversa de closer, sem bloqueio ----------
// Quem: negócios da Amanda transferidos com proposta (pedidos/propostas-amanda.json) + perdidos da Amanda por preço/orçamento.
// Como: 1ª mensagem curta e de curiosidade, cada uma diferente (IA), sem link nem imagem; seg–sex 9h–18h, 1 a cada 7–13 min, no máximo CLOSER_MAX_DIA por dia.
// Resposta: SPIN curto → proposta/oferta. Quem quer seguir → passa pro Luis (CRM + WhatsApp dele) e o lead ouve que um especialista do próximo passo dá andamento.
const FECHADOR = { nome: env.CLOSER_FECHADOR || 'Luis Fernando', tel: env.CLOSER_FECHADOR_TEL || '5513991500449' };
const SCHEMA_CLOSER = JSON.stringify({ type: 'object', additionalProperties: false, properties: {
  mensagem: { type: 'string', description: 'a mensagem de WhatsApp, curta (até 300 caracteres na abertura, até 450 nas respostas), português do Brasil, tratando por tu' },
  continuar: { type: 'boolean', description: 'true SÓ se o lead disse claramente que quer seguir, fechar, contratar, dar continuidade ou negociar a condição pra fechar' },
  parar: { type: 'boolean', description: 'true se o lead pediu pra não ser mais contatado ou disse que não tem interesse' },
  motivo: { type: 'string' } }, required: ['mensagem', 'continuar', 'parar', 'motivo'] });
async function ctxOportunidade(dealId) {
  const [d] = await GET(`deals?select=id,title,status,value,stage_id,contact_id,loss_reason_id,loss_notes,updated_at&id=eq.${dealId}`).catch(() => []); if (!d) return null;
  const [etp] = d.stage_id ? await GET(`funnel_stages?select=name&id=eq.${d.stage_id}`).catch(() => []) : [];
  const [cf, notas, prods, lr] = await Promise.all([GET(`custom_field_values?select=value,custom_fields(name)&entity_id=eq.${dealId}`).catch(() => []), GET(`interactions?select=content,created_at&deal_id=eq.${dealId}&type=eq.note&order=created_at.desc&limit=5`).catch(() => []), GET(`deal_products?select=final_value,products(name)&deal_id=eq.${dealId}`).catch(() => []), d.loss_reason_id ? GET(`loss_reasons?select=name&id=eq.${d.loss_reason_id}`).catch(() => []) : []]);
  const campos = Object.fromEntries(cf.filter(v => v.value && v.custom_fields?.name).map(v => [v.custom_fields.name, String(v.value).slice(0, 200)]));
  return { negocio: d.title, situacao: d.status === 'lost' ? 'perdido' : 'em aberto', etapa: etp?.name?.trim() || null, valor_proposta: +d.value || null, produtos: prods.map(p => `${p.products?.name || ''} R$ ${p.final_value}`), motivo_perda: lr[0]?.name?.replace(/^❌\s*PERDA:\s*/, '') || null, nota_perda: d.loss_notes || null, campos, notas: notas.map(n => String(n.content || '').replace(/<[^>]+>/g, ' ').slice(0, 300)) };
}
const PARCELA = '548,57';
const PERSONA_CLOSER = `Você escreve no WhatsApp como a Gabi, especialista da Place2u, neste número que era da Amanda (closer que não está mais na empresa; diga isso só se fizer sentido, sem drama). Você é closer: cria rapport de verdade (usa o nome, o negócio, o que ele contou), mas NÃO perde o foco de vender e vai pra cima com elegância. Nada de textão, nada de robô, nunca diga que é IA.
FERRAMENTAS DE VENDA (use uma por mensagem, a que encaixar):
- Case real da base (abaixo): nome só se vier com nome; número só o que está escrito.
- História ilustrativa: pode contar, mas como exemplo ("imagina um lojista que...", "é como aquele vendedor que..."), NUNCA como cliente real nem com número inventado.
- Analogias do dia a dia (personal trainer, GPS, plantar antes de colher) e analogias bíblicas com respeito, sem pregar: parábola dos talentos (quem enterrou o talento por medo perdeu; quem colocou pra render multiplicou), o semeador (semente em terra preparada), a casa construída na rocha (estrutura antes da tempestade/do pico de vendas).
- Retorno do investimento: a parcela é R$ ${PARCELA} a cada 15 dias. Pedidos pra se pagar = parcela ÷ lucro por pedido. Se ele não deu o lucro, pergunte o ticket médio e a margem; ex. ilustrativo: ticket R$ 80 com 25% de margem = R$ 20 por pedido → 28 pedidos a mais em 15 dias, uns 2 por dia, pra a consultoria se pagar. Use os números DELE quando tiver.
Nunca invente preço, desconto, prazo, resultado ou cliente. NUNCA diga que olhou, viu ou analisou a conta, a loja, o anúncio ou o Instagram dele (você não olhou): fale só do que está nos dados ou do que ele contou. Você não enxerga imagens: se ele mandou imagem/print, agradeça uma vez e peça o número principal em uma frase, sem repetir a mesma pergunta. Não fale de outro número.`;
const comoGabi = t => String(t || '').replace(/\baqui é o David\b/gi, 'aqui é a Gabi').replace(/\bo David\b/g, 'a Gabi').replace(/\bDavid( do valle)?\b/gi, 'Gabi');
const ESTILOS_ABERTURA = ['curiosidade: "tenho uma coisa que separei pensando em ti, quer ver?"', 'pergunta "e se": "e se desse pra começar pagando só uma parte agora?"', 'retomada leve: "lembrei da tua proposta, posso te mostrar uma novidade?"', 'pergunta de situação: "como ficou a loja depois da Black?"', 'quer saber: "quer saber o que mudou por aqui desde a nossa conversa?"', 'oferta em aberto: "tenho uma condição de Black Christmas que não fiz pra todo mundo, te interessa?"'];
const minutosHM = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
function janelaCloser(d = agoraSP()) { const m = d.getHours() * 60 + d.getMinutes(); return d.getDay() >= 1 && d.getDay() <= 5 && m >= minutosHM(env.CLOSER_INICIO || '07:30') && m < minutosHM(env.CLOSER_FIM || '21:00'); } // seg–sex, 7h30 às 21h (David, 01/12)
async function followupCloser() { // um retorno só, 20 h depois da nossa última mensagem sem resposta (pedido do David: não deixar o lead esfriar, sem insistir)
  if (Date.now() - (estado.closer_fup_em || 0) < 15 * 60_000 || !janelaCloser()) return; estado.closer_fup_em = Date.now();
  for (const [dealId, x] of Object.entries(estado.closer || {})) {
    if (x.status !== 'enviado' || !x.conversa || (x.fups || 0) >= 1) continue;
    const ms = (await GET(`whatsapp_mensagens?select=id,direcao,conteudo,enviada_em&conversa_id=eq.${x.conversa}&order=enviada_em.desc&limit=14`).catch(() => [])).reverse(); const ult = ms[ms.length - 1];
    if (!ult || ult.direcao === 'entrada' || Date.now() - Date.parse(ult.enviada_em) < (+env.CLOSER_FOLLOWUP_H || 20) * 3600_000) continue;
    const c = await ctxOportunidade(dealId), hist = ms.map(m => `${m.direcao === 'entrada' ? 'LEAD' : 'GABI'}: ${(m.conteudo || '[mídia]').slice(0, 300)}`).join('\n');
    let r; try { r = await gerarA(`${PERSONA_CLOSER}\n\n## Tarefa\nO lead não respondeu a última mensagem. Escreva UM retorno curto (até 200 caracteres), leve, sem cobrar e sem repetir o que já foi dito: traga um ângulo novo (uma pergunta "e se", uma curiosidade, um resultado de case sem inventar número) e termine com uma pergunta fácil de responder.${bxAtiva() ? ' Pode lembrar que a condição Black Christmas da consultoria vale até ' + BX.br(env.BLACK_XMAS_ATENDE_ATE || env.BLACK_XMAS_ATE) + '.' : ''}\n\n## Dados do CRM\n${JSON.stringify(c)}\n\n## Conversa\n${hist}`, { schema: SCHEMA_CLOSER }); } catch (e) { log({ ev: 'erro_closer_fup', erro: String(e).slice(0, 150) }); return; }
    const txt = comoGabi(semTravessao(String(r.mensagem || '').trim()).replace(/https?:\S+/g, '')); x.fups = (x.fups || 0) + 1; salvar(); if (!txt) continue;
    try { const res = await crm({ conversa_id: x.conversa, texto: txt, __closer: true }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; log({ ev: 'closer_followup', deal: dealId }); } catch (e) { log({ ev: 'erro_closer_envio', erro: String(e).slice(0, 150) }); }
    return; // um por vez
  }
}
async function campanhaCloser(previa = 0) {
  await atualizarGabi(); if (!gabiId) return;
  if (!previa && env.CLOSER_CAMPANHA === 'sim' && !MODO_MANUAL && !SIMULAR) { try { await followupCloser(); } catch (e) { log({ ev: 'erro_closer_fup', erro: String(e).slice(0, 150) }); } }
  const agora = agoraSP(), hojeD = diaSP(Date.now());
  if (!previa && (env.CLOSER_CAMPANHA !== 'sim' || MODO_MANUAL || SIMULAR || !janelaCloser(agora))) return;
  const [num] = await GET(`whatsapp_numeros?select=estado&id=eq.${gabiId}`).catch(() => []); if (!previa && num?.estado !== 'open') return;
  estado.closer ||= {}; const feitosHoje = Object.values(estado.closer).filter(x => x.dia === hojeD && x.status === 'enviado').length;
  if (!previa && (feitosHoje >= (+env.CLOSER_MAX_DIA || 18) || Date.now() < (estado.closer_proximo || 0))) return;
  let props = []; try { props = JSON.parse(fs.readFileSync(path.join(HERE, 'pedidos', 'propostas-amanda.json'), 'utf8')); } catch { }
  let abertosA = []; try { abertosA = JSON.parse(fs.readFileSync(path.join(HERE, 'pedidos', 'abertos-amanda.json'), 'utf8')); } catch { }
  const LRn = Object.fromEntries((await GET('loss_reasons?select=id,name').catch(() => [])).map(r => [r.id, r.name]));
  const pesoPerda = d => { const n = LRn[d.loss_reason_id] || ''; return /or[cç]amento/i.test(n) || /pre[cç]o|caro|dinheiro|caixa/i.test(d.loss_notes || '') ? 0 : /sumiu/i.test(n) ? 1 : /timing/i.test(n) ? 2 : /concorr/i.test(n) ? 5 : 3; };
  const comTarefaDoTime = new Set((await GETTodos(`activities?select=deal_id,responsible&status=eq.pending&type=eq.call&responsible=in.(${['Luis Fernando', 'Ricardo Gomes', 'Gabriela Rezende'].map(encodeURIComponent).join(',')})`).catch(() => [])).map(a => a.deal_id)); // retomada já com alguém do time: não atravessa
  const perdidosPreco = (await GETTodos(`deals?select=id,updated_at,loss_reason_id,loss_notes&status=eq.lost&responsible=eq.${encodeURIComponent(env.CLOSER_CARTEIRA_DE || 'Amanda Augusto')}`).catch(() => [])).filter(d => !comTarefaDoTime.has(d.id)).sort((a, b) => (pesoPerda(a) - pesoPerda(b)) || b.updated_at.localeCompare(a.updated_at)).map(d => d.id);
  const ganhos = new Set((await GETTodos('deals?select=contact_id&status=eq.won&contact_id=not.is.null').catch(() => [])).map(d => d.contact_id));
  const recentes = Object.values(estado.closer).filter(x => x.abertura).sort((a, b) => b.t - a.t).slice(0, 8).map(x => x.abertura);
  let mostrados = 0;
  for (const [tipo, id] of [...props.map(i => ['proposta', i]), ...abertosA.map(i => ['negociação em aberto', i]), ...perdidosPreco.map(i => ['perdido', i])]) {
    if (estado.closer[id]) continue;
    const c = await ctxOportunidade(id); if (!c) continue; const [d] = await GET(`deals?select=contact_id,status&id=eq.${id}`).catch(() => []); if (!d?.contact_id || d.status === 'won' || (tipo === 'perdido' && ganhos.has(d.contact_id))) continue;
    const [ct] = await GET(`contacts?select=id,name,phone,email&id=eq.${d.contact_id}`).catch(() => []); if (!ct?.phone) continue;
    const tel = normTel(ct.phone); if (!TEL_BR.test(tel) || ignorado(tel) || await numeroNosso(tel) || optOutado(tel) || ehCliente({ contact_id: ct.id, telefone: tel, email: ct.email }) || MOTIVO_NAO.test(c.nota_perda || '')) { estado.closer[id] = { status: 'pulado', t: Date.now() }; continue; }
    const convs = await GET(`whatsapp_conversas?select=id,ultima_mensagem_em&contact_id=eq.${ct.id}&order=ultima_mensagem_em.desc&limit=3`).catch(() => []);
    if (convs.some(x => x.ultima_mensagem_em && Date.now() - Date.parse(x.ultima_mensagem_em) < 24 * 3600_000)) continue; // falou com alguém nas últimas 24 h: espera
    const estilo = ESTILOS_ABERTURA[Math.floor(Math.random() * ESTILOS_ABERTURA.length)];
    const prompt = `${PERSONA_CLOSER}\n\n## Tarefa\nEscreva a PRIMEIRA mensagem para ${ct.name} (${tipo}). Só a abertura, curta (até 260 caracteres): nada de só "oi, tudo bem?". Vá pra cima com um gancho concreto: o que ele queria resolver (do CRM) + a novidade (condição Black Christmas da consultoria: só 20% de entrada e o resto no Pix, sem cartão, até ${BX.br(env.BLACK_XMAS_ATENDE_ATE || env.BLACK_XMAS_ATE || '')}) + uma pergunta de avanço. Para quem estava em negociação/pagamento: "tua proposta tá aqui comigo e consegui uma forma de pagamento mais leve", e pergunta se fecha., chama pelo primeiro nome, diz que é a Gabi da Place2u e termina com UMA pergunta de curiosidade que dá vontade de responder. Sem números de parcela na abertura (só "20% de entrada"). A condição Black Christmas é da CONSULTORIA PlacePrime (4 meses, R$ 4.800); se a proposta dele era outra (assessoria ou outro valor), diga "consegui uma condição de Black Christmas na consultoria" e não dê a entender que vale pra proposta antiga. Estilo desta vez: ${estilo}. Varie palavras e estrutura: nada parecido com estas aberturas recentes: ${JSON.stringify(recentes)}.${tipo === 'perdido' && c.motivo_perda ? ' Ele foi perdido por: ' + c.motivo_perda + '. Ataque esse motivo com a condição.' : ''}\n\n## Dados do CRM\n${JSON.stringify(c)}`;
    let r; try { r = await gerarA(prompt, { schema: SCHEMA_CLOSER }); } catch (e) { log({ ev: 'erro_closer_abertura', erro: String(e).slice(0, 150) }); return; }
    const txt = comoGabi(semTravessao(String(r.mensagem || '').trim()).replace(/https?:\S+/g, '')).slice(0, 300); if (!txt || !/gabi/i.test(txt)) continue;
    if (previa) { console.log(`\n— ${tipo.toUpperCase()} · ${ct.name} (${c.negocio})${c.valor_proposta ? ' · R$ ' + c.valor_proposta : ''}${c.motivo_perda ? ' · ' + c.motivo_perda : ''}\n  » ${txt}`); recentes.unshift(txt); if (++mostrados >= previa) return; continue; }
    estado.closer[id] = { dia: hojeD, t: Date.now(), contact_id: ct.id, tipo, status: 'enviando', abertura: txt }; estado.closer_proximo = Date.now() + ((+env.CLOSER_GAP_MIN || 7) + Math.random() * (+env.CLOSER_GAP_VAR || 6)) * 60_000; salvar();
    try { const res = await crm({ numero_id: gabiId, telefone: tel, contact_id: ct.id, texto: txt, __closer: true }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; if (res?.conversa_id) gabiConvs.add(res.conversa_id); estado.closer[id].status = 'enviado'; estado.closer[id].conversa = res?.conversa_id || null; salvar();
      participou({ contact_id: ct.id, telefone: tel }, 'closer (número da Gabi)'); POST('interactions', { user_id: sessao.user_id, contact_id: ct.id, deal_id: id, type: 'note', content: escHtml(`📲 Gabi (número do closer) chamou (${tipo}): "${txt}"`) }).catch(() => {}); log({ ev: 'closer_abertura', deal: id, tipo }); }
    catch (e) { estado.closer[id].status = 'erro'; salvar(); log({ ev: 'erro_closer_envio', deal: id, erro: String(e).slice(0, 150) }); }
    return; // um por vez
  }
}
/** Fluxo do número do closer independente do risco do número principal do SDR: respostas pendentes nesse número + próxima abertura. */
async function rodadaCloser() {
  await atualizarGabi(); if (!gabiId) return;
  const convs = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,aguardando_resposta_desde&numero_id=eq.${gabiId}&aguardando_resposta_desde=not.is.null&order=aguardando_resposta_desde.asc&limit=10`).catch(() => []);
  for (const conv of convs) { if ((Date.now() - Date.parse(conv.aguardando_resposta_desde)) / 1000 < CFG.esperaMinS) continue; try { await tratar(conv); } catch (e) { log({ ev: 'erro_closer_conversa', conversa: conv.id, erro: String(e).slice(0, 150) }); } }
  await campanhaCloser();
}
async function tratarCloser(conv, msgs, ult) {
  if (!janelaCloser()) return; // fora da janela (21h–7h30): a resposta espera a manhã
  const ent = Object.entries(estado.closer || {}).find(([, x]) => x.contact_id && x.contact_id === conv.contact_id);
  estado.respondidas[conv.id] = ult.id; salvar();
  if (!ent) { if (Date.now() - ((estado.closer_aviso ||= {})[conv.id] || 0) > 12 * 3600_000) { estado.closer_aviso[conv.id] = Date.now(); salvar(); alertar(`📲 Mensagem no número do closer (Gabi) de ${conv.nome_contato || conv.telefone} (${conv.telefone}), fora das oportunidades: "${String(ult.conteudo || '').slice(0, 160)}". Ninguém respondeu automático.`).catch(() => {}); } return; }
  const [dealId, x] = ent;
  if (x.status === 'luis') { alertarFechador(`📩 ${conv.nome_contato || conv.telefone} escreveu de novo no número da Gabi: "${String(ult.conteudo || '').slice(0, 200)}"`); return; }
  if (x.status === 'parou') return;
  if (PARAR.test(String(ult.conteudo || '')) && String(ult.conteudo || '').length < 120) { registrarOptOut(conv.telefone, ult.conteudo); x.status = 'parou'; salvar(); return; }
  { const novas = msgs.filter(m => m.direcao === 'entrada' && m.tipo && m.tipo !== 'texto' && !(estado.closer_midia_avisada ||= {})[m.id]); if (novas.length) { for (const m of novas) estado.closer_midia_avisada[m.id] = 1; salvar(); alertar(`🖼️ ${conv.nome_contato || conv.telefone} mandou ${novas.length} imagem/arquivo no número da Gabi (a IA não enxerga). Vale olhar: pode ser print de venda ou da conta. Telefone ${conv.telefone}.`).catch(() => {}); } }
  const c = await ctxOportunidade(dealId); if (c) c.cases_reais = escolherCases(`${c.campos?.DOR || ''} ${c.negocio}`, c.campos?.['Nicho em que atua'] || '', c.campos?.['Marketplace escolhido'] || '', 3).map(linhaCase);
  const hist = msgs.slice(-14).map(m => `${m.direcao === 'entrada' ? 'LEAD' : 'GABI'}: ${(m.conteudo || estado.transcricoes?.[m.id] || '[mídia]').slice(0, 400)}`).join('\n');
  const prompt = `${PERSONA_CLOSER}\n\n## Objetivo\nConduzir esta oportunidade (${x.tipo}) até o lead dizer que quer seguir. FOCO DE HOJE: vender a condição Black Christmas da Consultoria PlacePrime. SPIN curto (no máximo 2 perguntas antes de apresentar), uma pergunta por mensagem: entenda como está hoje e o que trava, mostre o custo de deixar como está e, quando ele demonstrar interesse ou perguntar, apresente ${x.tipo === 'proposta' ? 'a proposta que ele já tinha (produto e valor do CRM)' : 'a condição'}${bxAtiva() ? ` e/ou a condição Black Christmas (vale SÓ para a Consultoria PlacePrime; se a proposta dele era assessoria, apresente a consultoria como o jeito de começar com essa condição): ${BX.textoCondicao({ total: +env.BLACK_XMAS_TOTAL, entrada: +env.BLACK_XMAS_ENTRADA, ate: env.BLACK_XMAS_ATENDE_ATE || env.BLACK_XMAS_ATE, pix: +env.BLACK_XMAS_PIX || 8 })}` : ''}. Quando ele disser que quer seguir/fechar/contratar: FECHE VOCÊ MESMA. continuar = true e a mensagem: comemora curto, manda o link pra gerar o Pix da entrada (${env.BLACK_XMAS_LINK || ''}, lá ele escolhe parcelas a cada 7, 10 ou 15 dias) e, se preferir, a chave Pix CNPJ ${env.BLACK_XMAS_PIX_CHAVE || ''}; pede o comprovante aqui; e avisa que um especialista do próximo passo vai dar andamento à entrada dele no produto. Se ele quiser negociar algo fora da condição: continuar = true e diga que o especialista do próximo passo chama em seguida. Se pedir pra parar ou disser que não quer: parar = true, mensagem curta e educada. Responda só ao que ele falou, curto. Mensagem automática de empresa (\"agradecemos o contato\", \"retornaremos em breve\", horário de atendimento) NÃO é resposta: ignore e responda ao que a pessoa escreveu de verdade; se só houver mensagem automática, mensagem vazia. Nunca prometa voltar em data/hora: termine com uma pergunta.\n\n## Dados do CRM\n${JSON.stringify(c)}\n\n## Conversa\n${hist}`;
  let r; try { r = await gerarA(prompt, { schema: SCHEMA_CLOSER }); } catch (e) { log({ ev: 'erro_closer_resposta', erro: String(e).slice(0, 150) }); delete estado.respondidas[conv.id]; return; }
  const txt = comoGabi(semTravessao(String(r.mensagem || '').trim()).replace(/https?:\S+/g, u => r.continuar && env.BLACK_XMAS_LINK && u.startsWith(env.BLACK_XMAS_LINK) ? u : ''));
  if (txt) { try { const res = await crm({ conversa_id: conv.id, texto: txt, __closer: true }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; } catch (e) { log({ ev: 'erro_closer_envio', erro: String(e).slice(0, 150) }); delete estado.respondidas[conv.id]; return; } }
  log({ ev: 'closer_resposta', deal: dealId, continuar: !!r.continuar, parar: !!r.parar });
  if (r.parar) { x.status = 'parou'; salvar(); return; }
  if (r.continuar) await passarAoFechador(conv, dealId, x, c, String(ult.conteudo || ''));
}
function alertarFechador(texto) { return crm({ numero_id: gabiId, telefone: FECHADOR.tel, contact_id: null, texto, __interno: true }).catch(e => log({ ev: 'erro_aviso_fechador', erro: String(e).slice(0, 150) })); }
async function passarAoFechador(conv, dealId, x, c, fala) {
  x.status = 'luis'; x.luis_em = Date.now(); salvar();
  try { await PATCH(`deals?id=eq.${dealId}`, { responsible: FECHADOR.nome, responsavel_manual: true }); } catch (e) { log({ ev: 'erro_closer_patch', erro: String(e).slice(0, 150) }); }
  POST('interactions', { user_id: sessao.user_id, deal_id: dealId, contact_id: conv.contact_id, type: 'note', content: escHtml(`✅ Quer seguir (número da Gabi). Passado para ${FECHADOR.nome} fechar. Última fala: "${fala.slice(0, 300)}"`) }).catch(() => {});
  POST('activities', { user_id: sessao.user_id, type: 'task', title: `FECHAR: ${conv.nome_contato || c?.negocio} quer seguir`, date_time: new Date(Date.now() + 15 * 60_000).toISOString(), responsible: FECHADOR.nome, status: 'pending', contact_id: conv.contact_id || null, deal_id: dealId, notes: `Veio da carteira da Amanda (${x.tipo}), pelo número da Gabi. ${c?.valor_proposta ? 'Proposta: R$ ' + c.valor_proposta + '. ' : ''}O lead disse: "${fala.slice(0, 300)}". Ele já ouviu que um especialista do próximo passo vai dar andamento. Chame e feche/atualize o processo de fechamento.` }).catch(() => {});
  await alertarFechador(`🔥 ${primeiroNome(FECHADOR.nome)}, lead quente pra fechar: ${conv.nome_contato || ''} (${conv.telefone})${c?.negocio ? ' · ' + c.negocio : ''}${c?.valor_proposta ? ' · proposta R$ ' + c.valor_proposta : ''}. Disse: "${fala.slice(0, 200)}". Ele já sabe que um especialista vai dar andamento à entrada dele. A tarefa tá no CRM.`);
  alertar(`🔥 Número da Gabi: ${conv.nome_contato || conv.telefone} quer seguir. Passei pro ${FECHADOR.nome} (CRM + WhatsApp dele).`).catch(() => {});
  log({ ev: 'closer_passou_fechador', deal: dealId });
}
// Aviso no buraco: quando abre um horário livre de 1 h ou mais (seg–sex), o closer recebe as jogadas para usar AGORA. No máximo 2 por dia.
async function buracosRodada() {
  if (env.BURACOS_AVISO === 'nao') return; // menos mensagens para o time
  if (MODO_MANUAL || estado.risco?.nivel === 'total') return;
  const sp = agoraSP(); if (sp.getDay() === 0 || sp.getDay() === 6 || sp.getHours() < 9 || sp.getHours() >= 18) return;
  const hoje = diaSP(Date.now()); estado.buracos_avisados ||= {};
  for (const [k, v] of Object.entries(estado.buracos_avisados)) if (!k.startsWith(hoje)) delete estado.buracos_avisados[k];
  const cl = await carregarClosers();
  for (const n of [...new Set([...CFG.ordem.flat(), ...CFG.closersFora])]) {
    const u = cl.todos.find(x => normNome(x.name) === normNome(n)), tel = u?.active ? foneDoTime(u.name) : null; if (!tel) continue;
    const doDia = Object.keys(estado.buracos_avisados).filter(k => k.startsWith(`${hoje}|${normNome(u.name)}|`)); if (doDia.length >= 2) continue;
    if (Object.keys(estado.resumos_vendedor || {}).some(k => k.endsWith('|' + normNome(u.name)) && Date.now() - estado.resumos_vendedor[k] < 45 * 60_000)) continue; // acabou de receber o pipeline review
    const dv = await dadosDoVendedor(u.name), agora = Date.now(), inicioDia = Date.parse(diaSP(agora) + 'T00:00:00-03:00');
    const b = OFV.buracos(ocupadosDoCloser(dv), inicioDia).find(x => x.ini - agora <= 10 * 60_000 && agora - x.ini <= 20 * 60_000 && x.fim - Math.max(agora, x.ini) >= 60 * 60_000);
    if (!b) continue; // só no começo de um buraco de verdade (início natural, calculado pela agenda do dia inteiro), com 1 h ou mais pela frente
    const k = `${hoje}|${normNome(u.name)}|${OFV.hm(b.ini)}`; if (estado.buracos_avisados[k]) continue;
    estado.buracos_avisados[k] = Date.now(); salvar();
    const jog = await jogadasDoDia(dv); if (!jog) continue; // registra só depois de entregue (a 2ª chamada usa o cache)
    const txt = `🕳️ ${u.name.split(' ')[0]}, tu tem um tempo livre agora, das ${OFV.hm(b.ini)} às ${OFV.hm(b.fim)}. Que tal usar pra fazer um cliente avançar?\n\n${jog.replace(/^🎯 \*Jogadas do dia\*[^\n]*\n\n/, '')}\n\nQual tu topa puxar agora? Se quiser, eu monto contigo a mensagem ou o roteiro.\n\nAbrir no CRM: ${CFG.url}`;
    const ok = await alertar(txt, [tel]); if (ok) await jogadasDoDia(dv, { registrar: true, origem: 'aviso no buraco' }); log({ ev: 'buraco_aviso', vendedor: u.name, buraco: `${OFV.hm(b.ini)}-${OFV.hm(b.fim)}`, enviado: !!ok });
  }
}
async function resumosVendedores(forcar = null) { // 8h, 11h, 14h e 16h (RESUMO_HORAS), seg–sex (RESUMO_DIAS): um por vendedor por horário
  if (MODO_MANUAL && !forcar) return;
  const sp = agoraSP(), h = sp.getHours(), k0 = `${diaSP(Date.now())}|${h}`;
  if (!forcar && (!CFG.resumoDias.includes(sp.getDay()) || !CFG.resumoHoras.includes(h) || sp.getMinutes() > 40)) return;
  const nomes = forcar ? [forcar] : [...new Set(CFG.time.map(p => p.nome))];
  const cl = await carregarClosers(), nossos = new Set((await GET('whatsapp_numeros?select=telefone').catch(() => [])).flatMap(n => variantesTel(normTel(n.telefone || ''))));
  for (const n of nomes) {
    const u = cl.todos.find(x => normNome(x.name) === normNome(n)); if (!u?.active && !forcar) continue;
    const nome = u?.name || n, tel = foneDoTime(nome), k = `${k0}|${normNome(nome)}`;
    if (!tel || variantesTel(tel).some(v => nossos.has(v)) || (!forcar && estado.resumos_vendedor[k])) continue; // sem telefone, ou o telefone é um número nosso (não manda para si mesmo)
    try {
      const dv = await dadosDoVendedor(nome), jog = CFG.time.find(p => normNome(p.nome) === normNome(nome))?.papel === 'sdr' ? '' : await jogadasDoDia(dv).catch(() => ''), txt = VEND.resumo(dv, { hora: `${h}h`, link: `Abrir no CRM: ${CFG.url}`, pergunta: CFG.mentorTime ? VEND.perguntaDoDia(nome, k0) : '', jogadas: jog });
      const txtMeta = (forcar || CFG.metaHoras.includes(h)) ? VEND.mensagemMeta(dv, dv.meta) : ''; // meta do mês + caminhos: mensagem separada, às 8h e 14h
      if (!forcar) { estado.resumos_vendedor[k] = Date.now(); salvar(); }
      if (process.argv.includes('--so-mostrar')) { console.log(`\n=== para ${nome} (${tel})\n${txt}${txtMeta ? '\n\n--- mensagem separada ---\n' + txtMeta : ''}`); continue; }
      const enviado = process.argv.includes('--so-meta') ? 1 : await alertar(txt, [tel]); if (!process.argv.includes('--so-meta')) log({ ev: 'resumo_vendedor', vendedor: nome, hora: h, enviado: !!enviado }); if (enviado && jog && !process.argv.includes('--so-meta')) await jogadasDoDia(dv, { registrar: true, origem: 'pipeline review' }).catch(() => ''); // registra só o que foi entregue // --so-meta: manda só a mensagem da meta (correção)
      if (txtMeta && enviado) { const ok2 = await alertar(txtMeta, [tel]); log({ ev: 'meta_vendedor', vendedor: nome, meta: dv.meta, enviado: !!ok2 }); }
    } catch (e) { log({ ev: 'erro_resumo_vendedor', vendedor: nome, erro: String(e).slice(0, 160) }); }
  }
  for (const k of Object.keys(estado.resumos_vendedor)) if (Date.now() - estado.resumos_vendedor[k] > 3 * 864e5) delete estado.resumos_vendedor[k];
}

// ---------- mentor de negociação: o vendedor recebe o plano para fechar cada negócio (lido do CRM e do WhatsApp) ----------
estado.mentor ||= {};
const ETAPA_FECHAMENTO = /apresenta|proposta|negocia|aceite|pagamento/i, semTags = t => String(t || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+\n/g, '\n').trim();
async function dadosDoNegocio(dealId) {
  etapasNome ||= Object.fromEntries((await GET('funnel_stages?select=id,name')).map(x => [x.id, x.name]));
  const [d] = await GET(`deals?select=id,title,value,stage_id,status,responsible,contact_id,probability,notes,created_at,updated_at&id=eq.${dealId}`); if (!d) throw new Error('negócio não encontrado: ' + dealId);
  const fmt = t => new Date(t).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const [cfv, dps, inter, acts, conv] = await Promise.all([
    GET(`custom_field_values?select=value,custom_fields(name)&entity_id=eq.${d.id}`).catch(() => []),
    GET(`deal_products?select=product_id&deal_id=eq.${d.id}`).catch(() => []),
    GET(`interactions?select=type,content,created_at&deal_id=eq.${d.id}&order=created_at.desc&limit=12`).catch(() => []),
    GET(`activities?select=type,title,status,result,date_time&deal_id=eq.${d.id}&order=date_time.desc&limit=10`).catch(() => []),
    d.contact_id ? GET(`whatsapp_conversas?select=id,telefone,nome_contato&contact_id=eq.${d.contact_id}&order=ultima_mensagem_em.desc&limit=1`).then(x => x[0]).catch(() => null) : null,
  ]);
  const prods = dps.length ? (await GET(`products?select=name&id=in.(${dps.map(x => x.product_id).join(',')})`).catch(() => [])).map(x => String(x.name).trim()) : [];
  const msgs = conv ? (await GET(`whatsapp_mensagens?select=id,direcao,tipo,conteudo,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=30`)).reverse() : [];
  const ultMsg = msgs.length ? Date.parse(msgs[msgs.length - 1].enviada_em) : 0, ultMov = Math.max(Date.parse(d.updated_at), ultMsg);
  const campos = {}; for (const v of cfv) if (v.value && v.custom_fields?.name) campos[v.custom_fields.name] = Array.isArray(v.value) ? v.value.join(', ') : String(v.value);
  const nicho = campos['Nicho em que atua'] || '', canal = campos['Marketplace escolhido'] || '', txt = msgs.map(m => m.conteudo || '').join(' ') + ' ' + Object.values(campos).join(' ');
  return {
    deal: d, conv, vendedor: d.responsible || '',
    negocio: { titulo: String(d.title || '').split('|')[0].trim(), etapa: String(etapasNome[d.stage_id] || 'sem etapa').trim(), valor: Number(d.value || 0), prob: d.probability, diasParado: Math.max(0, Math.floor((Date.now() - ultMov) / 864e5)), criadoEm: fmt(d.created_at), notas: d.notes || '', produtos: prods },
    campos, linhaDoTempo: inter.map(i => ({ quando: fmt(i.created_at), tipo: i.type, texto: semTags(i.content) })).filter(i => !/Plano do Mentor/.test(i.texto)),
    atividades: acts.map(a => ({ quando: fmt(a.date_time), tipo: a.type, status: a.status, resultado: a.result || '', titulo: a.title || '' })),
    mensagens: msgs.map(m => ({ quando: fmt(m.enviada_em), quem: m.direcao === 'entrada' ? 'CLIENTE' : 'PLACE2U', texto: m.tipo === 'audio' ? `[áudio] ${estado.transcricoes[m.id] || ''}` : (m.conteudo || `[${m.tipo}]`) })),
    contas: conv ? CICLOS.linhas(CICLOS.calcular(estado.numeros?.[conv.id])) : [],
    cases: escolherCases(txt, nicho, canal, 3), assinatura: `${d.updated_at}|${ultMsg}`,
  };
}
async function mentorDoNegocio(dealId, { enviar = false, nota = CFG.mentorNota, forcar = false } = {}) {
  const dd = await dadosDoNegocio(dealId), ant = estado.mentor[dealId];
  if (!forcar && ant && ant.assinatura === dd.assinatura && Date.now() - ant.t < 48 * 3600_000) return { ...ant, reaproveitado: true };
  const prazoBF = Date.now() < Date.parse('2026-11-28T03:00:00Z') ? '27/11' : null; // Black Christmas é só da Giovanna e do número pessoal do David
  const prompt = MENTOR.pedido({ ...dd, agora: agoraSP().toLocaleString('pt-BR'), prazoBF }); participou({ contact_id: dd.deal.contact_id, telefone: dd.conv?.telefone }, 'plano do mentor ao closer');
  const p = await gerarA(prompt, { schema: MENTOR.SCHEMA });
  for (const k of ['mensagem_whatsapp', 'audio_roteiro']) if (p[k]) p[k] = semTravessao(p[k]);
  const reg = { t: Date.now(), assinatura: dd.assinatura, plano: p, vendedor: dd.vendedor, titulo: dd.negocio.titulo, etapa: dd.negocio.etapa, valor: dd.negocio.valor, diasParado: dd.negocio.diasParado, contato: dd.deal.contact_id, custo: p.custo };
  if (!MODO_MANUAL || process.argv.includes('--enviar')) { estado.mentor[dealId] = reg; salvar(); }
  log({ ev: 'mentor_plano', deal: dealId, vendedor: dd.vendedor, titulo: dd.negocio.titulo, etapa: dd.negocio.etapa, temperatura: p.temperatura, custo: p.custo });
  const txt = MENTOR.mensagemVendedor(dd.negocio, p, `Negócio: ${CFG.url}/deal/${dealId}`);
  if (process.argv.includes('--so-mostrar')) console.log('\n' + txt);
  if (nota && !process.argv.includes('--so-mostrar')) { try { await POST('interactions', { user_id: sessao.user_id, contact_id: dd.deal.contact_id || null, deal_id: dealId, type: 'note', content: escHtml(MENTOR.notaCRM(p)) }); } catch (e) { log({ ev: 'erro_mentor_nota', deal: dealId, erro: String(e).slice(0, 150) }); } }
  if (enviar) { const tel = CFG.closerFones[normNome(dd.vendedor)]; if (tel) { const ok = await alertar(txt, [tel]); log({ ev: 'mentor_enviado', deal: dealId, vendedor: dd.vendedor, enviado: !!ok }); } else log({ ev: 'mentor_sem_telefone', vendedor: dd.vendedor }); }
  return reg;
}
async function mentorRodada() { // seg–sex na MENTOR_HORA: os N negócios mais perto de fechar de cada vendedor; e os pedidos feitos pelo painel
  if (MODO_MANUAL) return;
  const pedidosArq = path.join(HERE, '..', 'painel', 'dados', 'mentor-pedidos.jsonl'); // pedidos do painel ("gerar plano agora")
  try { const ls = fs.readFileSync(pedidosArq, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); estado.mentor_pedidos_feitos ||= {};
    for (const q of ls.filter(q => q.deal && !estado.mentor_pedidos_feitos[q.t + q.deal]).slice(0, 3)) { estado.mentor_pedidos_feitos[q.t + q.deal] = Date.now(); salvar(); await mentorDoNegocio(q.deal, { enviar: !!q.enviar, forcar: true }).catch(e => log({ ev: 'erro_mentor', deal: q.deal, erro: String(e).slice(0, 150) })); } } catch { }
  const sp = agoraSP(), hoje = diaSP(Date.now()); if (sp.getDay() === 0 || sp.getDay() === 6 || sp.getHours() !== CFG.mentorHora || estado.mentor_dia === hoje) return;
  estado.mentor_dia = hoje; salvar(); let feitos = 0;
  const cl = await carregarClosers(); etapasNome ||= Object.fromEntries((await GET('funnel_stages?select=id,name')).map(x => [x.id, x.name]));
  for (const n of [...new Set([...CFG.ordem.flat(), ...CFG.closersFora])]) {
    const u = cl.todos.find(x => normNome(x.name) === normNome(n)); if (!u?.active || !CFG.closerFones[normNome(u.name)]) continue;
    const ds = (await GETTodos(`deals?select=id,title,value,stage_id,updated_at&status=eq.open&responsible=eq.${encodeURIComponent(u.name)}`)).map(d => ({ id: d.id, titulo: String(d.title || ''), etapa: String(etapasNome[d.stage_id] || ''), valor: Number(d.value || 0), diasParado: Math.floor((Date.now() - Date.parse(d.updated_at)) / 864e5) }))
      .filter(d => ETAPA_FECHAMENTO.test(d.etapa) && !/\bteste\b/i.test(d.titulo) && d.diasParado <= 60).sort((a, b) => MENTOR.prioridade(b) - MENTOR.prioridade(a)).slice(0, CFG.mentorPorVendedor);
    for (const d of ds) { if (feitos >= CFG.mentorMaxDia) return; try { await mentorDoNegocio(d.id, { enviar: true }); feitos++; } catch (e) { log({ ev: 'erro_mentor', deal: d.id, erro: String(e).slice(0, 150) }); } }
  }
}

// ---------- time: quem é quem, e o mentor que conversa com vendedores e SDRs (o que eles contam vira base) ----------
const foneDoTime = nome => CFG.closerFones[normNome(nome)] || CFG.timeFones[normNome(nome)] || null;
function pessoaDoTime(tel) { const vs = new Set(variantesTel(normTel(tel || ''))); const p = CFG.time.find(x => { const f = foneDoTime(x.nome); return f && variantesTel(normTel(f)).some(v => vs.has(v)); }); return p || null; }
const CAMPO_TIME = path.join(HERE, 'conhecimento-time.jsonl'); // o que o time contou ao mentor (objeções, ideias, casos, feedback): entra no prompt dos leads
const SCHEMA_TIME = JSON.stringify({ type: 'object', additionalProperties: false, properties: {
  mensagem: { type: 'string', description: 'a resposta ao vendedor no WhatsApp: até ~1400 caracteres, tom de mentor parceiro (sugestões: tenta isso, já pensou em, e se tu fizesse), um bloco curto por negócio (objeção real, jogada, acelerador), sem travessão' },
  aprendizado: { type: ['object', 'null'], additionalProperties: false, description: 'o que o vendedor ENSINOU nesta mensagem e serve para o Oráculo usar com os leads (objeção real do campo, argumento que funcionou, ideia de abordagem, caso de cliente, crítica ao processo). null se ele só perguntou ou cumprimentou', properties: { tipo: { type: 'string', enum: ['objecao', 'argumento', 'ideia', 'caso', 'feedback_processo', 'feedback_oraculo'] }, resumo: { type: 'string', description: '1 a 2 frases, generalizável, sem dado pessoal do cliente' } }, required: ['tipo', 'resumo'] },
  oferta_usada: { type: ['object', 'null'], additionalProperties: false, description: 'se ele contou que usou (ou não quis usar) uma oferta de valor/jogada sugerida pelo Oráculo com um cliente: qual negócio, qual oferta, o que aconteceu. null se não falou disso', properties: { negocio: { type: 'string' }, oferta: { type: 'string', enum: [...catalogoOfertas().map(o => o.id), 'outra'] }, usou: { type: 'boolean' }, resultado: { type: 'string', enum: ['fechou', 'avancou', 'agendou', 'sem_resposta', 'recusou', 'nao_usou', 'outro'] }, relato: { type: 'string', description: 'o que ele contou, em 1 a 2 frases' } }, required: ['negocio', 'oferta', 'usou', 'resultado', 'relato'] },
}, required: ['mensagem', 'aprendizado', 'oferta_usada'] });
async function dossieDoTime(dados, conversaTxt) { // negócios em jogo na conversa: os citados pelo vendedor + os travados mais perto do fechamento, com o que o CRM sabe de cada um
  if (!dados?.abertos?.length) return '';
  const sem = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''), c = sem(conversaTxt);
  const citados = dados.abertos.filter(d => { const ps = sem(d.titulo).split(/[^a-z0-9]+/).filter(w => w.length >= 4); return ps.slice(0, 2).some(w => new RegExp('\\b' + w + '\\b').test(c)); });
  const lista = [...new Map([...citados, ...dados.naoAvancou, ...dados.parados].filter(d => d.id).map(d => [d.id, d])).values()].slice(0, 5);
  const curto = (t, n) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const blocos = await Promise.all(lista.map(async d => { try { const dd = await dadosDoNegocio(d.id), n = dd.negocio, cs = dd.cases[0];
    const campos = Object.entries(dd.campos).filter(([, v]) => String(v).length > 2).slice(0, 8).map(([k, v]) => `${k}: ${curto(v, 160)}`).join(' | ');
    return `### ${n.titulo} · ${n.etapa} · ${n.valor ? 'R$ ' + Math.round(n.valor).toLocaleString('pt-BR') : 'sem valor'} · parado há ${n.diasParado} dia(s)${n.prob != null ? ` · prob. ${n.prob}%` : ''}${n.produtos.length ? ' · ' + n.produtos.join(', ') : ''}
Notas: ${curto(n.notas, 500) || '—'}
Campos: ${campos || '—'}
Histórico: ${dd.linhaDoTempo.slice(0, 4).map(x => `${x.quando} ${x.tipo}: ${curto(x.texto, 220)}`).join(' / ') || '—'}
Reuniões/atividades: ${dd.atividades.slice(0, 3).map(x => `${x.quando} ${x.tipo} ${x.status}${x.resultado ? ' (' + curto(x.resultado, 120) + ')' : ''}`).join(' / ') || '—'}
Últimas mensagens: ${dd.mensagens.slice(-5).map(m => `${m.quem}: ${curto(m.texto, 160)}`).join(' / ') || '(sem WhatsApp no CRM)'}
Case possível: ${cs ? `${cs.cliente} (${cs.nicho}, ${cs.canal}): ${curto(cs.conquista, 140)}` : 'nenhum do mesmo perfil'}`; } catch { return ''; } }));
  return blocos.filter(Boolean).join('\n\n');
}
async function tratarTime(conv, msgsPre, pessoa) {
  if (CFG.silenciarTime) return; // não conversa com o time pelo WhatsApp
  if (!CFG.mentorTime || !pessoa) return;
  const msgs = msgsPre || (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=24`)).reverse();
  if (SIMULAR && MSG_FAKE && conv.id === SO_UMA) msgs.push({ id: 'fake-' + Date.now(), direcao: 'entrada', tipo: 'texto', conteudo: MSG_FAKE, enviada_em: new Date(Date.now() - 600_000).toISOString() }); // simulação: mensagem fingida do vendedor
  const ult = msgs[msgs.length - 1]; if (!ult || ult.direcao !== 'entrada' || estado.respondidas[conv.id] === ult.id) return;
  if (!SIMULAR && (Date.now() - Date.parse(ult.enviada_em)) / 1000 < 25) return; // deixa terminar de digitar
  if (!TESTE) await transcrever(msgs);
  const txt = ult.tipo === 'audio' ? (estado.transcricoes[ult.id] || '') : (ult.conteudo || '');
  if (!txt.trim() || interpretarRespostaCloser(txt)) { estado.respondidas[conv.id] = ult.id; salvar(); return; } // SIM/NÃO da reunião: o fluxo de aceite cuida
  if (!SIMULAR && (Date.now() - Date.parse(ult.enviada_em) > 6 * 3600_000 || /^\W*(o+k+|blz|beleza|valeu|vlw|obrigad[oa]|brigad[oa]|show|top|certo|fechado|combinado|perfeito|👍|🙏|👊|✅)+[\s\W]*$/iu.test(txt.trim()))) { estado.respondidas[conv.id] = ult.id; salvar(); return; } // mensagem antiga ou só um "ok": o mentor fala quando tem conteúdo
  const h = agoraSP().getHours(); if (!SIMULAR && (h < 7 || h >= 22)) return; // fora disso responde de manhã
  if (!SIMULAR && !podeEnviarAgora('resposta', conv.id)) return;
  let dados = null; try { dados = await dadosDoVendedor(pessoa.nome); } catch { }
  const fmt = t => new Date(t).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const conversa = msgs.slice(-16).map(m => `${fmt(m.enviada_em)} ${m.direcao === 'entrada' ? pessoa.nome.split(' ')[0].toUpperCase() : 'VOCÊ (Oráculo)'}: ${(m.tipo === 'audio' ? '[áudio] ' + (estado.transcricoes[m.id] || '') : (m.conteudo || '[' + m.tipo + ']')).slice(0, 600)}`).join('\n');
  let dossie = ''; try { dossie = await dossieDoTime(dados, conversa); } catch (e) { log({ ev: 'erro_dossie_time', erro: String(e).slice(0, 150) }); }
  let campo = []; try { campo = fs.readFileSync(CAMPO_TIME, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).slice(-12); } catch { }
  const papelTxt = { closer: 'vendedor (closer): faz as reuniões e fecha', treinamento: 'em treinamento para closer', sdr: 'SDR: qualifica e agenda reuniões' }[pessoa.papel] || pessoa.papel;
  const prompt = `## MODO MENTOR DO TIME (você NÃO fala com lead; fala com alguém do time da Place2u, que sabe que você é o Oráculo, a IA de vendas da Place2u)
Você é o mentor comercial de ${pessoa.nome} (${papelTxt}): aquele mentor que os vendedores AMAM, um estrategista sênior que joga junto, não um chefe cobrando. Seu valor é ESTRATÉGIA para destravar e acelerar negócios, nunca conselho genérico.
TOM: sugestão de parceiro, com curiosidade e ideias. Use construções como "tenta isso:", "já pensou em…?", "e se tu fizesse…?", "uma jogada que costuma funcionar nesse caso é…", "o que tu acha de…?". Reconheça o que ele já fez de bom (com fato, sem bajular). Nada de ordem seca ("manda assim", "faz isso") nem de sermão. Ele tem que terminar a leitura com vontade de testar.
Em cada resposta:
1) Para cada cliente que ele citou (e, se ele falou do funil em geral, para os 2 ou 3 negócios com mais chance), use o dossiê abaixo e traga: a OBJEÇÃO REAL provável, com a evidência (o que na nota, no campo ou na mensagem mostra isso; sem evidência, sugira a pergunta que descobre); a JOGADA para quebrar, um movimento concreto e criativo com o porquê (ex.: 15 min com o sócio que decide, diagnóstico da conta dele ao vivo, a conta do custo de não agir com os números DELE, case do mesmo nicho em vídeo bolinha, entrada menor ou parcelamento se o problema é caixa, começar por um canal só, prazo REAL da Black Friday, trocar o "e aí, decidiu?" por uma escolha entre duas opções); e o ACELERADOR (o que encurta o ciclo: data marcada, decisor junto, próximo passo com compromisso). Dê a frase ou o roteiro de áudio pronto só da jogada principal, como sugestão ("se quiser, tenta algo assim: …").
2) Se ele disser que precisa de mais reuniões ou leads, traga ideias de onde tirar: reativar perdidos e no-shows dos últimos 60 dias, pedir indicação a quem fechou, retomar quem fez reunião e não avançou, e a conta de quantas reuniões faltam para a meta.
3) Não use mensagem de rompimento ("ainda tá na tua mesa ou encerro?") como solução padrão: no máximo como último recurso, depois de uma jogada de valor, explicando por quê. Não repita a mesma tática em negócios diferentes. Proibido inventar fato, case, número ou escassez.
4) Termine com UMA pergunta aberta e curiosa que puxe aprendizado dele (o que o cliente disse de verdade, a maior objeção, que ideia ele teria). Varie.
Com o time pode falar de preço, condições e números internos. Nunca invente case, número ou regra. Português simples, tratando por "tu".

## Pipeline dele agora
${dados ? `Ritmo: ${VEND.fraseRitmo(dados.ritmo, pessoa.nome) || 'sem vendas no histórico'}\nFunil: ${dados.porEtapa.map(x => `${x.etapa} ${x.n}`).join(' · ') || 'vazio'}\nTravados: ${dados.naoAvancou.slice(0, 5).map(g => `${g.titulo} (${g.etapa}, ${g.dias} dias${g.valor ? ', R$ ' + Math.round(g.valor).toLocaleString('pt-BR') : ''})`).join(' · ') || 'nenhum'}\nReuniões hoje: ${dados.reunioesHoje.map(r => r.hora + ' ' + r.lead).join(' · ') || 'nenhuma'}` : '(sem dados do CRM agora)'}

## Dossiê dos negócios em jogo (do CRM)
${dossie || '(sem negócios abertos com dados)'}

## O que o time já contou ao mentor (para conectar ideias)
${campo.map(c => `- [${c.tipo}] ${c.pessoa}: ${c.resumo}`).join('\n') || '- nada ainda'}

## Conversa com ${pessoa.nome.split(' ')[0]} (mais antiga → mais recente)
${conversa}

Agora: ${agoraSP().toLocaleString('pt-BR')}. Responda só o JSON.`;
  let r; try { r = await gerarA(prompt, { schema: SCHEMA_TIME }); } catch (e) { log({ ev: 'erro_mentor_time', conversa: conv.id, erro: String(e).slice(0, 150) }); return; }
  const msg = String(r.mensagem || '').trim().split('\n').map(semTravessao).join('\n').replace(/\n{3,}/g, '\n\n'); if (!msg) return;
  log({ ev: 'mentor_time', conversa: conv.id, pessoa: pessoa.nome, papel: pessoa.papel, aprendizado: r.aprendizado || undefined, mensagem: msg.slice(0, 400), simulado: SIMULAR });
  if (SIMULAR) { console.log(`\n=== MENTOR → ${pessoa.nome}\n  » ${msg}\n  aprendizado: ${JSON.stringify(r.aprendizado)}`); return r; }
  estado.respondidas[conv.id] = ult.id; salvar();
  if (r.oferta_usada) registrarUsoOferta(pessoa, r.oferta_usada);
  if (r.aprendizado?.resumo) fs.appendFileSync(CAMPO_TIME, JSON.stringify({ t: new Date().toISOString(), pessoa: pessoa.nome, papel: pessoa.papel, tipo: r.aprendizado.tipo, resumo: String(r.aprendizado.resumo).slice(0, 400), texto: txt.slice(0, 600) }) + '\n');
  try { const res = await crm({ numero_id: conv.numero_id, telefone: conv.telefone, contact_id: null, texto: msg }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(conv.id, 'resposta'); } catch (e) { if (!e.ritmo) log({ ev: 'erro_mentor_time_envio', conversa: conv.id, erro: String(e).slice(0, 150) }); }
}

// ---------- Discord #aquisição: SDRs ligam para confirmar as reuniões, uma mensagem por closer (8h e 13h, seg–sex) ----------
async function discordConfirmacoes(forcar = false) {
  const soMostrar = process.argv.includes('--so-mostrar');
  if (!CFG.discordAquisicao && !soMostrar) return;
  if (!forcar && (MODO_MANUAL || estado.risco.nivel === 'total')) return;
  const sp = agoraSP(), h = sp.getHours(), k = `${diaSP(Date.now())}|${h}`;
  if (!forcar && (sp.getDay() === 0 || sp.getDay() === 6 || !CFG.discordHoras.includes(h) || sp.getMinutes() > 40 || (estado.discord_conf ||= {})[k])) return;
  const fimDia = new Date(diaSP(Date.now()) + 'T23:59:59-03:00'), ate = h >= 13 ? new Date(new Date(diaSP(Date.now() + 864e5) + 'T12:00:00-03:00')) : fimDia; // à tarde já inclui a manhã de amanhã
  const acts = await GET(`activities?select=id,date_time,responsible,contact_id,deal_id,title,contacts(name,phone),deals(title,probability,organizations(name))&type=eq.meeting&status=eq.pending&date_time=gte.${new Date(Date.now() + 20 * 60_000).toISOString()}&date_time=lte.${ate.toISOString()}&order=date_time.asc&limit=80`);
  const porCloser = {}; for (const a of acts) (porCloser[a.responsible || 'Sem closer'] ||= []).push(a);
  const hm = t => new Date(t).toLocaleString('pt-BR', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit' }).replace('.', '');
  for (const [closer, l] of Object.entries(porCloser)) {
    const linhas = l.map(a => { const nome = a.contacts?.name || String(a.title || '').replace(/^Reunião Place2u & /, ''), emp = a.deals?.organizations?.name || String(a.deals?.title || '').split('|')[1]?.trim() || '', tel = fmtFone(normTel(a.contacts?.phone || '')) || '—', prob = a.deals?.probability ? ` · prob. ${a.deals.probability}%` : '', conf = estado.confirmou?.[a.id] ? '✅ já confirmou' : estado.confirmados_dia?.[a.id] ? '⏳ recebeu confirmação no WhatsApp, sem resposta' : '⏳ sem confirmação';
      return `• **${hm(a.date_time)}** · ${nome}${emp && emp !== nome ? ` · ${emp}` : ''} · ${tel}${prob} · ${conf}`; });
    const txt = `📞 **Confirmações · ${closer}** (${l.length} ${l.length > 1 ? 'reuniões' : 'reunião'})\n${linhas.join('\n')}\n\nSDRs: liguem e confirmem cada reunião (quem ainda não confirmou primeiro). Registrem o resultado na atividade do CRM: confirmado, remarcar ou não atende.`.slice(0, 1990);
    if (soMostrar) { console.log('\n' + txt); continue; }
    try { const r = await fetch(CFG.discordAquisicao, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: txt, username: 'Oráculo · Place2u', allowed_mentions: { parse: [] } }) }); if (!r.ok) throw new Error('discord ' + r.status + ' ' + (await r.text()).slice(0, 120)); log({ ev: 'discord_confirmacoes', closer, reunioes: l.length }); } catch (e) { log({ ev: 'erro_discord', erro: String(e).slice(0, 150) }); }
    await new Promise(r => setTimeout(r, 1200));
  }
  if (!forcar && !soMostrar) { estado.discord_conf[k] = Date.now(); salvar(); }
}

// ---------- uma conversa ----------
/** Com quem o Oráculo pode falar e como: cliente (já fechou) e fechamento (aceite/pagamento) = nunca; nutrir (apresentação/negociação do closer) = só valor, sem agendar; sdr = qualificar e agendar. */
function categoriaLead(ctx) {
  if (ctx?.ja_cliente) return 'cliente';
  const n = ctx?.negocio; if (!n || n.status !== 'open') return 'sdr';
  const closer = /closer/i.test(n.funil || '') || (!n.funil && /apresenta|negocia|aceite|pagamento|proposta/i.test(n.etapa || ''));
  if (closer && /aceite|pagamento/i.test(n.etapa || '')) return 'fechamento';
  if (closer && /apresenta|negocia|proposta/i.test(n.etapa || '')) return 'nutrir';
  return 'sdr';
}
const NOTA_NUTRIR = ctx => `\n## MODO NUTRIÇÃO (lead do especialista ${primeiroNome(ctx.negocio?.closer) || 'da Place2u'}, etapa ${ctx.negocio?.etapa})\nEle já está com o especialista. NÃO ofereça reunião nem horário, NÃO fale de preço, NÃO gere link, NÃO peça ligação. Responda curto e com valor (um case real do nicho, uma novidade útil ou a resposta à dúvida) e deixe a condução com o especialista. Nada de insistir.`;
async function tratar(conv, msgsPre) {
  if (await numeroNosso(conv.telefone)) { const mm = msgsPre || []; if (mm.length) { estado.respondidas[conv.id] = mm[mm.length - 1].id; salvar(); } if (Date.now() - ((estado.pulo_nosso ||= {})[conv.id] || 0) > 3600_000) { estado.pulo_nosso[conv.id] = Date.now(); log({ ev: 'pulo_numero_nosso', conversa: conv.id }); } return; } // conversa entre números da Place2u: nunca é lead
  if (ignorado(conv.telefone)) { const mm = msgsPre || []; if (mm.length) { estado.respondidas[conv.id] = mm[mm.length - 1].id; salvar(); } return; } // número do David: o SDR não fala
  if (env.COLETA_FECHAMENTO === 'sim' && conv.contact_id && estado.coleta?.pend?.[conv.contact_id]) { try { if (await coletaResposta(conv, msgsPre)) return; } catch (e) { log({ ev: 'erro_coleta', conversa: conv.id, erro: String(e).slice(0, 150) }); } } // coleta de fechamento esperando resposta: ela trata
  if (estado.arquivados?.[conv.id]) { delete estado.arquivados[conv.id]; delete estado.followups?.[conv.id]; salvar(); log({ ev: 'lead_desarquivado', conversa: conv.id }); } // escreveu de novo: volta ao atendimento
  { const pessoa = pessoaDoTime(conv.telefone); if (pessoa || ehFoneCloser(conv.telefone)) return tratarTime(conv, msgsPre, pessoa); } // conversa com alguém do time: nunca como SDR; o mentor responde (SIM/NÃO da reunião segue no fluxo de aceite)
  const idade = (Date.now() - new Date(conv.aguardando_resposta_desde)) / 1000;
  if (!TESTE && idade < CFG.esperaMinS) { if (process.env.DEBUG) console.log('dbg', conv.nome_contato || conv.id.slice(0,8), 'saiu:', '!TESTE && idade < CFG.esperaMinS'.slice(0,80)); return; } // lead ainda pode estar digitando
  const msgs = msgsPre || (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=60`)).reverse();
  if (SIMULAR && MSG_FAKE && conv.id === SO_UMA) msgs.push({ id: 'fake-' + Date.now(), direcao: 'entrada', tipo: 'texto', conteudo: MSG_FAKE, enviada_em: new Date(Date.now() - 600_000).toISOString() }); // harness: mensagem fingida do lead
  const ult = msgs[msgs.length - 1];
  if (!ult || ult.direcao !== 'entrada') { if (process.env.DEBUG) console.log('dbg', conv.nome_contato || conv.id.slice(0,8), 'saiu:', "!ult || ult.direcao !== 'entrada'".slice(0,80)); return; }
  await atualizarGabi(); if (gabiId && conv.numero_id === gabiId) { gabiConvs.add(conv.id); return tratarCloser(conv, msgs, ult); } // número do closer: nada de SDR, régua ou disparo
  { const tUlt = Date.parse(ult.enviada_em), nossa = msgs.some(m => m.direcao === 'saida' && Date.parse(m.enviada_em) <= tUlt && tUlt - Date.parse(m.enviada_em) < CFG.ativaJanelaH * 3600_000);
    if (nossa && Date.now() - tUlt < CFG.ativaMin * 60_000 && !MODO_MANUAL && (estado.conversa_ativa ||= {})[conv.id] !== tUlt) { estado.conversa_ativa[conv.id] = tUlt; for (const k of Object.keys(estado.conversa_ativa)) if (Date.now() - estado.conversa_ativa[k] > 864e5) delete estado.conversa_ativa[k]; salvar(); } } // lead respondendo a gente agora: conversa ativa
  if (estado.pausas?.[conv.id] && !MODO_MANUAL) { delete estado.pausas[conv.id]; salvar(); } // ele voltou a falar: a pausa acabou
  if (conv.contact_id && estado.email_ac?.[conv.contact_id] && !MODO_MANUAL) emailRespondeu(conv.contact_id).catch(() => {}); // respondeu no WhatsApp: sai da régua de e-mail
  if (ult.tipo === 'texto' && (ult.conteudo || '').length < 120 && PARAR.test(ult.conteudo || '') && registrarOptOut(conv.telefone, ult.conteudo)) { await alertar(`Parei de falar com ${conv.nome_contato || conv.telefone}: pediu para sair ("${String(ult.conteudo).slice(0, 80)}"). Se foi engano, dá para reativar tirando o telefone de optout no estado.json.`); anotar(conv, `Pediu para sair ("${String(ult.conteudo).slice(0, 80)}"): envios proativos parados.`, { chave: 'optout' }); } // pediu para parar: nenhum envio proativo daqui em diante
  if (optOutado(conv.telefone)) { estado.respondidas[conv.id] = ult.id; salvar(); log({ ev: 'optout_sem_resposta', conversa: conv.id }); return; }
  conv.viaOutro = !!(conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open'); // número da conversa caiu: responde pelo ativo
  if (estado.respondidas[conv.id] === ult.id) { if (process.env.DEBUG) console.log('dbg', conv.nome_contato || conv.id.slice(0,8), 'saiu:', 'estado.respondidas[conv.id] === ult.id'.slice(0,80)); return; } // esta mensagem do lead já foi tratada (responder OU aguardar)
  if (!TESTE && (Date.now() - new Date(ult.enviada_em)) / 1000 < esperaHumana(ult)) { if (process.env.DEBUG) console.log('dbg', conv.nome_contato || conv.id.slice(0,8), 'saiu:', '!TESTE && (Date.now() - new Date(ult.enviada_em)) / 1000 < esperaHumana(ult)'.slice(0,80)); return; } // tempo de uma pessoa ler e pensar
  if (!TESTE && !podeEnviarAgora('resposta', conv.id)) { if (process.env.DEBUG) console.log('dbg', conv.nome_contato || conv.id.slice(0,8), 'saiu: ritmo'); return; } // orçamento de respostas: espera a vez antes de gastar geração
  if (estado.retentar?.[conv.id] && Date.now() - estado.retentar[conv.id] < 10 * 60_000) { if (process.env.DEBUG) console.log('dbg', conv.nome_contato || conv.id.slice(0,8), 'saiu:', 'estado.retentar?.[conv.id] && Date.now() - estado.retentar[conv.id] < 10 * 60_000'.slice(0,80)); return; } // envio falhou há pouco: espera antes de tentar de novo
  // humano ativo nos últimos N minutos → não entra
  const humanoRecente = msgs.some(m => m.direcao === 'saida' && !ehMinha(m) && Date.now() - new Date(m.enviada_em) < CFG.humanoMin * 60_000);
  const grpConv = TESTE ? null : grupoDaConversa(conv);
  if (humanoRecente && !TESTE) { try { await transcrever(msgs); await agendaCombinadaPeloHumano(conv, msgs); } catch (e) { log({ ev: 'erro_agenda_humano', conversa: conv.id, erro: String(e).slice(0, 150) }); } }
  let audioDav = null; if (!TESTE) { try { audioDav = await falaDoTime(conv, msgs); if (audioDav && !humanoRecente) { await agendaCombinadaPeloHumano(conv, msgs); log({ ev: 'fala_do_time_segue', conversa: conv.id, quem: audioDav.quem }); } } catch (e) { log({ ev: 'erro_fala_time', erro: String(e).slice(0, 120) }); } }
  if (humanoRecente && !TESTE) { if (grpConv?.grupo === 'oraculo' && !grpConv.contaminado) { estado.grupos[grpConv.id].contaminado = new Date().toISOString(); salvar(); log({ ev: 'contaminacao', conversa: conv.id, lead: grpConv.id }); } log({ ev: 'pulo_humano_ativo', conversa: conv.id, nome: conv.nome_contato }); return; } // humano escreveu num lead do grupo Oráculo: o teste registra a contaminação
  if (grpConv?.grupo === 'humano' && !SIMULAR) { const esperaH = (Date.now() - new Date(conv.aguardando_resposta_desde || ult.enviada_em)) / 3600_000; if (esperaH < CFG.resgateH) return; if (!grpConv.resgate) { estado.grupos[grpConv.id].resgate = new Date().toISOString(); salvar(); log({ ev: 'resgate_grupo_humano', conversa: conv.id, lead: grpConv.id }); } } // grupo da SDR humana: o Oráculo só socorre depois de N h sem resposta
  if (ROBO.test(ult.conteudo || '')) { estado.respondidas[conv.id] = ult.id; salvar(); log({ ev: 'pulo_robo', conversa: conv.id, nome: conv.nome_contato }); return; }
  await avisarRespostaFunil(conv, ult); // respondeu a uma retomada do funil (resposta automática já ficou de fora): avisa o responsável, uma vez
  const h = agoraSP().getHours();
  if (!TESTE && !SIMULAR && !janelaResposta(agoraSP(), conv.id)) { if (process.env.DEBUG) console.log('dbg', conv.nome_contato || conv.id.slice(0,8), 'saiu:', '!TESTE && (h < CFG.hIni || h >= CFG.hFim)'.slice(0,80)); return; } // fora da janela: só observa, trata depois
  const lim = podeEnviar(conv.id, 'resposta'); if (lim) { log({ ev: 'pulo_' + lim, conversa: conv.id }); return; }

  if (!TESTE) await transcrever(msgs);
  if (!TESTE && !conv.contact_id) await garantirContato(conv, null, false).catch(e => log({ ev: 'erro_contato', conversa: conv.id, erro: String(e).slice(0, 150) })); // conversa sem vínculo: se o contato já existe (pelo telefone), entra no contexto; criar fica para a hora do envio
  const ctx = TESTE ? { nome: conv.nome_contato, telefone: conv.telefone } : await contextoLead(conv);
  let catLead = TESTE ? 'sdr' : categoriaLead(ctx);
  const bxConv = !TESTE && bxAtiva() && (catLead === 'giovanna' || conv.numero_id === await numeroDavidId() || estado.bx_disparo?.[conv.contact_id]?.status === 'enviado'); // conversa de venda da Black Christmas
  { const gio = TESTE ? null : await numeroGiovanna(); if (gio && conv.numero_id === gio.id) { if (ehCliente({ conversa_id: conv.id, contact_id: conv.contact_id, telefone: conv.telefone })) { const ultG = msgs[msgs.length - 1]; if (ultG) { estado.respondidas[conv.id] = ultG.id; salvar(); } log({ ev: 'giovanna_cliente_ativo', conversa: conv.id }); return; } catLead = 'giovanna'; } } // número da Giovanna: a especialista conduz (cliente ativo: nunca)
  if (catLead === 'nutrir') { try { if (JSON.parse(fs.readFileSync(REMARCAR_ARQ, 'utf8')).some(x => x.contact_id === conv.contact_id && x.estado === 'enviado')) catLead = 'sdr'; } catch { } } // recebeu o pedido de remarcação: pode reagendar
  if (catLead === 'cliente' || catLead === 'fechamento') { const ultL = msgs[msgs.length - 1]; if (ultL) { estado.respondidas[conv.id] = ultL.id; salvar(); } log({ ev: 'nao_fala_' + catLead, conversa: conv.id, nome: conv.nome_contato, etapa: ctx.negocio?.etapa, closer: ctx.negocio?.closer }); return; } // já fechou ou está fechando: quem fala é o closer
  if (sem.ativo && semIdx.pronto) { try { const txtL = msgs.filter(m => m.direcao === 'entrada').slice(-3).map(m => m.conteudo || estado.transcricoes[m.id] || '').join(' ').trim(); if (txtL) embTurno[conv.id] = await sem.vetor(txtL); } catch { } } // sentido das últimas falas do lead
  const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx; const fd = funilDaConversa(conv.id); const contas0 = CICLOS.calcular(estado.numeros?.[conv.id]); const blocoContas = t => t ? '\n\n' + t + '\n' : ''; const prompt = montarPrompt(conv, ctxPrompt, msgs) + (fd ? notaRespostaFunil(fd[1]) : '') + (catLead === 'nutrir' ? NOTA_NUTRIR(ctx) : '') + (catLead === 'giovanna' ? NOTA_GIO(conv.contact_id) : '') + (catLead !== 'giovanna' && estado.perdidos_david?.[conv.contact_id] && !estado.agenda_david?.[conv.contact_id] ? NOTA_PERDIDO() : '') + (estado.agenda_david?.[conv.contact_id] ? NOTA_AGENDA_DAVID(estado.agenda_david[conv.contact_id]) : '') + (audioDav ? NOTA_AUDIO_DAVID(audioDav) : '') + (recebeuCide(conv.telefone) ? NOTA_CIDE : '') + notaNatalCafe(conv) + (bxConv ? blocoBlackXmas() + (estado.bx_disparo?.[conv.contact_id] ? NOTA_BX_DISPARO : '') : ''); // Black Christmas só na Giovanna e no número pessoal do David // as contas já conhecidas entram pelo montarPrompt
  const daFila = leadDaFila(conv.telefone);
  if (daFila && !SIMULAR) await planilha({ tipo: 'resposta', telefone: conv.telefone, id_crm: daFila['ID CRM'], nome: daFila.Nome, empresa: daFila.Empresa, mensagem: (ult.conteudo || estado.transcricoes[ult.id] || '[' + ult.tipo + ']').slice(0, 500), quem: 'lead', status: 'recebido' });
  const textoConv = msgs.map(m => m.conteudo || '').join(' ') + ' ' + (ctx.campos?.['Link da loja'] || '');
  const temLoja = /(mercadolivre|mercadolibre|shopee|amazon|magazineluiza|lista\.mercadolivre|shp\.ee|produto\.mercadolivre)\.[a-z./]+/i.test(textoConv) || /https?:\/\/\S+/i.test(textoConv);
  let r;
  try { r = await gerarA(prompt + (temLoja ? ' VISTORIA PROATIVA: há link de loja/anúncio no contexto. Abra a página (WebFetch) e, se conseguir ler, cite UMA observação concreta e verdadeira do que viu (título, preço, foto, reputação, frete, avaliações) ligada ao problema dele. Se não abrir, não invente: diga que olha com ele na reunião.' : ''), { web: temLoja }); } catch (e) { log({ ev: 'erro_geracao', conversa: conv.id, erro: String(e) }); return; }
  let contas = contas0;
  if (r.numeros && Object.values(r.numeros).some(v => v !== null)) { // o lead deu números: o sistema faz as contas (o modelo nunca calcula)
    const juntos = CICLOS.juntar(estado.numeros?.[conv.id], r.numeros); contas = CICLOS.calcular(juntos);
    if (!SIMULAR) { (estado.numeros ||= {})[conv.id] = juntos; salvar(); }
    const novas = contas.chaves.filter(k => !contas0.chaves.includes(k));
    log({ ev: 'ciclos_calculo', conversa: conv.id, nome: conv.nome_contato, numeros: juntos, contas: contas.chaves, novas, faltam: contas.faltam.slice(0, 3) });
    if (novas.length && r.acao === 'responder') { try { const r2 = await gerarA(prompt + blocoContas(CICLOS.texto(contas)) + ' As contas acima acabaram de ser calculadas com os números que ele mandou AGORA: use UMA delas nesta resposta, com o número exato.'); if (r2?.mensagens?.length) { r2.numeros = r.numeros; r = r2; log({ ev: 'ciclos_resposta_com_conta', conversa: conv.id, novas }); } } catch (e) { log({ ev: 'erro_geracao_ciclos', conversa: conv.id, erro: String(e).slice(0, 150) }); } }
  }
  const contasCit = CICLOS.numerosCitaveis(contas), semContas = m => contasCit.reduce((t, n) => t.split(n).join(' '), String(m || '')); // número da conta do lead não é preço da Place2u
  if (fd) { r.agendamento = null; r.venda = null; } // retomada do funil: o código não cria reunião nem link, mesmo que o modelo peça
  { const PRECO_OFERTA = /171[,.]4|685[,.]7|\b1\.?200\b|\b4\.?800\b|\b7\s?x\b|\b10\s?x\b|\b3\.?000\b|\b3\.?300\b|\b4\.?200\b|\b4\.?500\b|\b4\.?620\b|\b6\.?300\b|\bparcel|investimento de|valor da (consultoria|condi)/i; const PRECO_AUDIO = /reais|\bmil\b|\d+\s?x\b/i; // preço só pra lead quente
    const PRECO_PROIBIDO = (modoConsultoria(ctx) || faixaDoLead(ctx)) && r.classificacao !== 'quente' && !/mentoria em grupo/i.test((r.mensagens || []).join(' ') + ' ' + (r.audio_texto || '')) && ((r.mensagens || []).some(m => PRECO_OFERTA.test(semContas(m))) || PRECO_OFERTA.test(semContas(r.audio_texto)) || PRECO_AUDIO.test(semContas(r.audio_texto)));
    if (PRECO_PROIBIDO) { log({ ev: 'preco_so_quente', conversa: conv.id, classificacao: r.classificacao }); try { r = await gerarA(prompt + ' REGRA ABSOLUTA: este lead NÃO é quente agora. Não diga valor, parcela, total nem condição com número. Fale da consultoria pelo formato (acompanhamento direto, no mínimo 2 reuniões por mês) e continue ensinando ou perguntando o que trava. Só fale de valor quando ele estiver quente.'); } catch (e) { log({ ev: 'erro_geracao', conversa: conv.id, erro: String(e).slice(0, 200) }); return; } if ((r.mensagens || []).some(m => PRECO_OFERTA.test(m))) r.mensagens = r.mensagens.map(m => PRECO_OFERTA.test(m) ? 'Me conta mais do teu cenário primeiro, que daí eu já te digo o caminho que faz mais sentido.' : m); if (PRECO_OFERTA.test(r.audio_texto || '') || PRECO_AUDIO.test(r.audio_texto || '')) r.audio_texto = null; }
    const PROIBIDO = /n[aã]o (consigo|consegui|estou conseguindo|tenho como|tenho) (acess|abrir|ver|carreg|entrar)|n[aã]o (abre|carrega|carregou) (pra|para) mim|n[aã]o me deixa (ver|abrir|entrar)|por fora da (loja|p[aá]gina|plataforma)|ver tudo da p[aá]gina|sem acesso|n[aã]o tenho acesso|como (ia|intelig[eê]ncia artificial|assistente virtual)|sou (uma? )?(ia|rob[oô]|assistente virtual)/i; // nunca soa como robô: não admite que não abriu um link nem que é IA (a honestidade vale só se perguntarem direto, e isso é "humano")
    if ((r.mensagens || []).some(m => PROIBIDO.test(m)) && r.acao === 'responder') { log({ ev: 'regenerar_frase_proibida', conversa: conv.id, trecho: (r.mensagens.join(' ').match(PROIBIDO) || [''])[0] });
      try { r = await gerarA(prompt + ' REGRA ABSOLUTA: a resposta anterior dizia que não conseguiu acessar/abrir algo ou se referia a si como IA. Reescreva SEM nenhuma menção a acesso, link que não abre, limitação sua ou ser IA. Se não leu a página, fale do que já sabe da conversa e peça o que falta (produto que mais vende, um print, o nome da loja) como quem vai olhar com calma.'); } catch (e) { log({ ev: 'erro_geracao', conversa: conv.id, erro: String(e).slice(0, 200) }); return; }
      if ((r.mensagens || []).some(m => PROIBIDO.test(m))) r.mensagens = r.mensagens.map(m => m.replace(PROIBIDO, 'vou olhar com calma')); } }
  if (r.agendamento && !estado.agendados?.[conv.id] && faixaDoLead(ctx) === 'direta' && env.AGENDA_ABAIXO_7K !== 'sim') { log({ ev: 'agendamento_abaixo_7k', conversa: conv.id }); try { const r2 = await gerarA(prompt + ' REGRA ABSOLUTA: este lead fatura até R$ 7 mil: NÃO marque reunião com especialista. Siga a venda direta da consultoria (mostre o valor e, se ele quiser, o link). agendamento = null.', { schema: SCHEMA }); r = r2?.mensagens?.[0] ? { ...r2, agendamento: null } : { ...r, agendamento: null }; } catch { r = { ...r, agendamento: null }; } }
  if (CFG.modoCuidado && r.agendamento && !estado.agendados?.[conv.id] && (!r.qualificacao || r.qualificacao.temperatura === 'baixa' || !String(r.qualificacao.decisor || '').trim())) { // agendamento correto: sem qualificação, não marca
    log({ ev: 'agendamento_segurado', conversa: conv.id, motivo: !r.qualificacao ? 'sem qualificação' : r.qualificacao.temperatura === 'baixa' ? 'temperatura baixa' : 'sem decisor' });
    try { const r2 = await gerarA(prompt + ' REGRA ABSOLUTA: NÃO confirme reunião ainda. Antes, faça UMA pergunta curta para qualificar o que falta (quem decide junto, quando quer começar se fizer sentido, ou o compromisso: "se o especialista te mostrar um caminho que faça sentido, tu tem condição de começar ainda este mês?"). agendamento = null.', { schema: SCHEMA }); if (r2?.mensagens?.[0]) r = { ...r2, agendamento: null }; else r = { ...r, agendamento: null }; } catch { r = { ...r, agendamento: null }; } }
  if (r.classificacao && r.classificacao !== 'indefinido') { (estado.temp ||= {})[conv.id] = { c: r.classificacao, q: r.qualificacao?.temperatura || null, t: Date.now() }; }
  if (r.agendamento && !estado.agendados?.[conv.id] && env.AGENDA_SO_PEDIDO !== 'nao') { // pedido do David (08/12): só marca reunião quando a pessoa pediu/escolheu dia e hora
    const falas = msgs.filter(m => m.direcao === 'entrada').slice(-2).map(m => (m.tipo === 'audio' ? estado.transcricoes?.[m.id] : m.conteudo) || '').join(' ');
    const pediu = /\b([01]?\d|2[0-3])\s?(h|hs|hrs|horas?|:\d{2})\b|\b(às|as|das)\s+([01]?\d|2[0-3])\b|\b(primeir[oa]|segund[oa]|esse|este|ess[ea] hor[aá]rio|pode ser (esse|o|a|às|as))\b.*\b(hor[aá]rio|op[çc][aã]o|h)\b|\bpode ser [àa]s?\b|\b(o|a|no|na) (primeir|segund)[oa]\b/i.test(falas);
    if (!pediu) { log({ ev: 'agendamento_sem_pedido', conversa: conv.id }); try { const r2 = await gerarA(prompt + ' REGRA ABSOLUTA: a pessoa ainda NÃO pediu nem escolheu dia e horário. NÃO marque reunião e não confirme nada. Continue no SPIN com UMA pergunta curta (implicação ou necessidade) que faça ela querer conversar com o especialista; se ela já mostrou que quer conversar, pergunte qual dia e horário fica bom pra ela. agendamento = null.', { schema: SCHEMA }); r = { ...(r2?.mensagens?.[0] ? r2 : r), agendamento: null }; } catch { r = { ...r, agendamento: null }; } } }
  if (catLead === 'nutrir') r = { ...r, agendamento: null, venda: null, ligacao: null }; // nutrição: o especialista conduz
  if (bxConv && catLead !== 'giovanna' && r.agendamento && !/reuni|call|liga[çcr]|conversar com|falar com (algu|um|o especialista)/i.test(String(ult?.conteudo || ''))) { log({ ev: 'bx_sem_reuniao', conversa: conv.id }); r = { ...r, agendamento: null }; } // venda Black Christmas: não empurra reunião
  if (catLead === 'giovanna') { r = { ...r, agendamento: null, venda: null, ligacao: null }; if ((r.acao === 'humano' || /proposta|quanto custa|valor|pre[cç]o|fechar|contratar|como pago/i.test(String(ult?.conteudo || ''))) && !SIMULAR && !TESTE && Date.now() - ((estado.gio_tarefa ||= {})[conv.id] || 0) > 24 * 3600_000) { estado.gio_tarefa[conv.id] = Date.now(); salvar(); try { const cl = await carregarClosers(), g = cl.todos.find(x => /giovan/i.test(x.name || '')); await POST('activities', { user_id: sessao.user_id, type: 'task', title: `Giovanna: ${ctx.nome || conv.nome_contato} quer proposta/fechar`, date_time: new Date(Date.now() + 15 * 60_000).toISOString(), responsible: g?.name || 'David do valle', status: 'pending', contact_id: conv.contact_id || null, deal_id: ctx.negocio_id || null, notes: `Conversa no número da Giovanna. Último pedido: "${String(ult?.conteudo || '').slice(0, 300)}"` }); log({ ev: 'giovanna_quer_fechar', conversa: conv.id }); } catch (e) { log({ ev: 'erro_giovanna_tarefa', erro: String(e).slice(0, 150) }); } } }
  if (r.pausa && r.acao === 'aguardar' && (r.mensagens || [])[0]?.trim()) r = { ...r, acao: 'responder' }; // pediu pausa e a frase de combinar a volta está pronta: envia
  { const fala = (ult?.tipo === 'audio' ? estado.transcricoes?.[ult.id] : ult?.conteudo) || '';
    if (!r.ligacao && r.acao !== 'humano' && /\b(me liga|me ligue|pode(m)? (me )?ligar|liga(r)? pra mim|prefiro (falar|conversar) por (liga[cç][aã]o|telefone)|por (liga[cç][aã]o|telefone)|por mensagem n[aã]o (consigo|d[aá])|n[aã]o consigo explicar por (mensagem|aqui)|uma liga[cç][aã]o)\b/i.test(fala))
      { r = { ...r, ligacao: { motivo: 'O lead pediu para falar por ligação', roteiro: 'Retomar o que ele escreveu | Entender a dor e quem decide | Pedir o compromisso | Marcar com o especialista', melhor_horario: (fala.match(/\b(manh[ãa]|tarde|noite|\d{1,2}\s?h(\d{2})?)\b/i) || [''])[0] } }; log({ ev: 'ligacao_pedida_regra', conversa: conv.id }); } }
  if (CFG.modoCuidado && r.pausa && r.acao === 'responder' && (r.mensagens || []).some(m => /\b\d{1,2}(:\d{2}|h)\b|qual fica melhor|prefere|\?/i.test(m))) { // pediu pausa (ocupado/dirigindo): só combina a volta
    log({ ev: 'regenerar_pausa', conversa: conv.id });
    try { const r2 = await gerarA(prompt + ' REGRA ABSOLUTA: ele está ocupado e pediu para falar depois. Responda com UMA frase curta e gentil combinando que você volta a falar (ex.: amanhã de manhã), SEM oferecer horário e SEM pergunta. Preencha pausa.', { schema: SCHEMA }); if (r2?.mensagens?.[0] && !/\?/.test(r2.mensagens[0])) r = { ...r, mensagens: r2.mensagens }; else r = { ...r, mensagens: [`Tranquilo, ${primeiroNomeDe(ctx.nome || conv.nome_contato) || 'combinado'}! Te chamo depois pra gente continuar.`] }; } catch { } }
  if (CFG.msgMax && r.acao === 'responder' && (r.mensagens || []).some(m => m.length > CFG.msgMax * 1.25)) { // modo cuidado: passou do tamanho → reescreve curto
    const antes = (r.mensagens || []).join(' ').length; log({ ev: 'regenerar_curta', conversa: conv.id, tamanho: antes });
    try { const r2 = await gerarA(prompt + ` REGRA ABSOLUTA: a resposta anterior tinha ${antes} caracteres. Reescreva com NO MÁXIMO ${CFG.msgMax} caracteres: uma ideia, foco na dor dele e no próximo passo, terminando em pergunta. Sem aula, sem lista.`, { schema: SCHEMA }); if (r2?.mensagens?.[0] && r2.mensagens[0].length < antes) r = { ...r, ...r2 }; } catch { } }
  log({ ev: 'decisao', faixa: faixaDoLead(ctx) || 'desconhecida', variante: estado.variantes_tel?.[conv.telefone], grupo: grpConv?.grupo, framework: fwDoTurno[conv.id] || undefined, framework_fonte: fwFonte[conv.id] || undefined, ligacao: r.ligacao || undefined, duvida: r.duvida_sem_base || undefined, conversa: conv.id, nome: conv.nome_contato, acao: r.acao, classificacao: r.classificacao, motivo: r.motivo, agendamento: r.agendamento, venda: r.venda || undefined, resumo: r.resumo, objecao: r.objecao, case: r.case_usado, custo: r.custo, ms: r.ms, mensagens: r.mensagens, simulado: SIMULAR });
  if (SIMULAR) { console.log(`\n=== ${conv.nome_contato} (${conv.telefone}) → ${r.acao} [${r.classificacao}] ${r.motivo}\n` + r.mensagens.map(m => '  » ' + m).join('\n') + '\n'); depoisDosEnvios.push(() => registrarConversa(conv, ctx, r)); return r; } // simulação: o log mostra o que iria para a linha do tempo do CRM
  if (r.acao === 'aguardar') { estado.respondidas[conv.id] = ult.id; salvar(); try { await atualizarCRM(conv, ctx, r); } catch (e) { log({ ev: 'erro_crm', conversa: conv.id, erro: String(e).slice(0, 200) }); } depoisDosEnvios.push(() => registrarConversa(conv, ctx, r)); return r; }
  let linkTxt = '', vendaAgora = false;
  if (r.venda?.oferta && !vendaPermitida(ctx, r) && !estado.vendas?.[conv.id]) { log({ ev: 'venda_nao_permitida', conversa: conv.id, oferta: r.venda.oferta, faixa: faixaDoLead(ctx) }); await alertar(`⚠️ ${conv.nome_contato} (${conv.telefone}) pediu a oferta ${r.venda.oferta} numa faixa que não é a dela (${faixaDoLead(ctx) || 'sem faturamento'}). Nada foi gerado. Confira: ${CFG.url}/deal/${ctx.negocio_id || '?'}`); anotar(conv, `Venda recusada: pediu a oferta ${r.venda.oferta}, que não é da faixa de faturamento dele (${faixaDoLead(ctx) || 'sem faturamento informado'}). Nenhum link gerado.`, { chave: 'venda_recusada|' + diaSP() }); }
  if (r.venda?.oferta && r.classificacao !== 'quente') { log({ ev: 'venda_so_quente', conversa: conv.id, classificacao: r.classificacao }); r.venda = null; }
  if (r.venda?.oferta && vendaPermitida(ctx, r) && !estado.vendas?.[conv.id] && MODO_MANUAL) { log({ ev: 'venda_so_pelo_servico', conversa: conv.id }); await alertar(`⚠️ ${conv.nome_contato} (${conv.telefone}) fechou consultoria direta, mas o Oráculo foi rodado à mão (--uma). Deixe o serviço responder ou gere o link no CRM: ${CFG.url}/deal/${ctx.negocio_id || '?'}`); anotar(conv, 'Lead quis fechar numa rodada manual do Oráculo: link de pagamento não gerado. Gerar pelo serviço ou no CRM.', { chave: 'venda_manual|' + diaSP() }); return r; }
  if (r.venda?.oferta && vendaPermitida(ctx, r) && !estado.vendas?.[conv.id]) { try { linkTxt = await venderConsultoria(conv, ctx, r); vendaAgora = !!estado.vendas?.[conv.id]; } catch (e) { log({ ev: 'erro_venda', conversa: conv.id, erro: String(e).slice(0, 300) }); await alertar(`⚠️ Venda direta de ${conv.nome_contato} (${conv.telefone}) falhou ao gerar o link: ${String(e).slice(0, 120)}. Deal: ${CFG.url}/deal/${ctx.negocio_id || '?'}`); anotar(conv, `Falha ao gerar o link de pagamento (${String(e).slice(0, 120)}). Gerar manualmente.`, { chave: 'venda_falha|' + diaSP() }); } }
  { const v = estado.vendas?.[conv.id]; if (!linkTxt && v && !v.enviado && v.status === 'pending' && CFG.mpProducao && !MODO_MANUAL && Date.now() - v.t < 8 * 86400e3) linkTxt = textoLink(v); } // link gerado numa rodada em que o envio falhou: vai na resposta seguinte
  let closerDaRemarcacao = null;
  if (r.agendamento?.data) { // já tem reunião marcada: confirmar não é remarcar; só remarca se ELE pediu para mudar, e com o mesmo closer
    const ex = estado.reunioes?.[conv.id], exT = ex?.quando ? Date.parse(ex.quando) : (ctx.reuniao_ja_marcada?.quando_iso ? Date.parse(ctx.reuniao_ja_marcada.quando_iso) : 0);
    if (exT > Date.now() - 3600_000) {
      const novoT = Date.parse(`${r.agendamento.data}T${String(r.agendamento.hora).slice(0, 5)}:00-03:00`), falaL = (ult?.tipo === 'audio' ? estado.transcricoes?.[ult.id] : ult?.conteudo) || '';
      const pediuMudar = /remarc|reagend|mudar|trocar|outro (hor[aá]rio|dia)|adiar|n[aã]o (vou|vai|consigo|posso|d[aá]) (conseguir|mais|participar|ir|nesse|hoje|amanh)|imprevisto|desmarc|cancel/i.test(falaL);
      if (!Number.isFinite(novoT) || Math.abs(novoT - exT) < 30 * 60_000) { log({ ev: 'agendamento_repetido_ignorado', conversa: conv.id }); estado.agendados[conv.id] = r.agendamento.data + ' ' + r.agendamento.hora; salvar(); r = { ...r, agendamento: null }; }
      else if (!pediuMudar) { log({ ev: 'remarcacao_sem_pedido_ignorada', conversa: conv.id, de: new Date(exT).toISOString(), para: new Date(novoT).toISOString() }); r = { ...r, agendamento: null }; }
      else closerDaRemarcacao = ex?.closer || ctx.reuniao_ja_marcada?.com || null;
    }
  }
  if (r.agendamento?.data && estado.agendados[conv.id] !== r.agendamento.data + ' ' + r.agendamento.hora) { // reunião fora do expediente: só com faturamento acima de 7 mil e OK do closer; a resposta ao lead é a do gate
    const q = ajustarGrade(new Date(`${r.agendamento.data}T${r.agendamento.hora}:00-03:00`));
    if (!isNaN(q) && precisaAprovacao(q)) { const g = await gateAprovacao(conv, ctx, r, q); if (g) { r.mensagens = [g.mensagem]; r.agendamento = null; r.acao = 'responder'; } }
    if (r.agendamento && !isNaN(q) && !precisaAprovacao(q) && await slotSemCloser(conv, q, !!closerDaRemarcacao)) { r.mensagens = [await mensagemConflito(conv, ctx, q)]; r.agendamento = null; r.acao = 'responder'; } // horário cheio: avisa e oferece 3 horários
  }
  if (r.mentoria_grupo && !MODO_MANUAL) { const k = 'mentoria|' + conv.id + '|' + r.mentoria_grupo; if (!estado.avisos_mentoria?.[k]) { (estado.avisos_mentoria ||= {})[k] = Date.now(); salvar(); log({ ev: 'mentoria_grupo', conversa: conv.id, nome: conv.nome_contato, situacao: r.mentoria_grupo }); anotar(conv, `🎓 Mentoria em Grupo (R$ 997): ${r.mentoria_grupo === 'quer' ? 'o lead QUER entrar' : 'ofertada ao lead'}.`, { chave: k }); if (r.mentoria_grupo === 'quer') alertar(`🎓 *${conv.nome_contato || conv.telefone}* quer a Mentoria em Grupo (R$ 997): mande o link de pagamento. Conversa: ${CFG.url}/inbox`, [CFG.alerta]).catch(() => {}); } }
  { const txtC = (ult.conteudo || '').trim(), ultSaida = [...msgs].reverse().find(m => m.direcao === 'saida')?.conteudo || '';
    const ultSaidaMsg = [...msgs].reverse().find(m => m.direcao === 'saida'), saiuAudio = ultSaidaMsg?.tipo === 'audio' && Date.now() - new Date(ultSaidaMsg.enviada_em) < 36 * 3600_000;
    const confirmou = ctx.reuniao_ja_marcada && !r.agendamento?.data && (r.reuniao_confirmada === true || (txtC.length < 60 && CONFIRMOU_RE.test(txtC) && (saiuAudio || /confirm|segue de p[eé]|lembr|reuni[aã]o/i.test(ultSaida))));
    if (confirmou && !MODO_MANUAL && await registrarConfirmacaoDoLead(conv, ctx)) { r.acao = 'responder'; if (!r.mensagens?.length || r.mensagens.join(' ').length > 220 || /\?/.test(r.mensagens.join(' '))) { const rm = ctx.reuniao_ja_marcada, pn = primeiroNomeDe(ctx.nome || conv.nome_contato); r.mensagens = [`${pn ? pn + ', ' : ''}show, tá confirmado: ${rm.quando}, com o ${rm.com || 'nosso especialista'}. Ele vai te chamar por outro número pra te mandar o link da reunião, pode salvar que é ele.`]; } r.mensagens = r.mensagens.slice(0, 1); r.audio_texto = null; r.card_numero = null; r.imagem_ia = null; } }
  { const txtLead = (ult.conteudo || estado.transcricoes?.[ult.id] || '').trim(); // lead ocupado: uma frase curta, pausa e volta no prazo
    const pz = r.pausa?.horas ? r.pausa : (txtLead.length < 220 && OCUPADO.test(txtLead) && !r.agendamento?.data ? { horas: 24, motivo: 'lead disse que está ocupado' } : null);
    if (pz && !MODO_MANUAL) { estado.pausas[conv.id] = { desde: Date.now(), ate: ateDaPausa(pz.horas), motivo: String(pz.motivo || '').slice(0, 120) }; salvar(); log({ ev: 'pausa_lead', conversa: conv.id, nome: conv.nome_contato, volta_em: new Date(estado.pausas[conv.id].ate).toISOString(), motivo: pz.motivo });
      r.acao = 'responder'; r.mensagens = (r.mensagens?.length ? r.mensagens : ['Sem problema, fica tranquilo. Te chamo mais tarde pra conversarmos com calma.']).slice(0, 1); r.agendamento = null; } }
  if (r.mensagens?.length) {
    const txts = r.mensagens.map(s => s.trim()).filter(Boolean);
    if (linkTxt) txts[0] = (txts[0] || '') + linkTxt;
    if (txts.some(t => /50 mil/i.test(t))) estado.ancora[conv.id] = true;
    try { await enviar(conv, txts); } catch (e) { (estado.retentar ||= {})[conv.id] = Date.now(); salvar(); throw e; }
    if (!MODO_MANUAL && !SIMULAR && bxConv && (r.acao === 'humano' || /\b(manda|passa|qual)\b.{0,25}\bpix\b|quero fechar|vamos fechar|fechado|bora|pode mandar|como (eu )?pago|comprovante/i.test(String(ult?.conteudo || ''))) && Date.now() - ((estado.bx_fechando ||= {})[conv.id] || 0) > 6 * 3600_000) {
      estado.bx_fechando[conv.id] = Date.now(); salvar(); log({ ev: 'bx_fechando', conversa: conv.id });
      alertar(`💰 BLACK CHRISTMAS fechando: ${conv.nome_contato || ''} (${conv.telefone}) quer pagar. Entrada ${BX.reaisCurto(bxCalendario().datas[0].valor)} + 7 Pix de ${BX.reaisCurto(bxCalendario().datas[1].valor)}.${env.BLACK_XMAS_PIX_CHAVE ? ' A IA já mandou a chave Pix: confira o comprovante.' : ' MANDE O PIX DA ENTRADA AGORA (VallePay) na conversa.'} Última mensagem: "${String(ult?.conteudo || '').slice(0, 160)}"`).catch(() => {}); }
    if (!MODO_MANUAL && bxAtiva() && !estado.bx_arte?.[conv.id] && /black christmas|vallepay|no pix|de entrada/i.test(txts.join(' ')) && bxConv) { (estado.bx_arte ||= {})[conv.id] = Date.now(); estado.fila_midia.unshift({ tipo: 'bx', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, t: Date.now() }); salvar(); } // a arte da condição acompanha a 1ª vez que a oferta aparece
    if (linkTxt && estado.vendas?.[conv.id]) { estado.vendas[conv.id].enviado = true; salvar(); log({ ev: 'venda_link_enviado', conversa: conv.id }); }
    if (estado.vendas?.[conv.id]?.avisar) { estado.vendas[conv.id].avisar = false; salvar(); } // a resposta já conduziu o início; não repete o pedido
    if (r.case_usado && r.card_numero && !estado.cards[conv.id]) { estado.fila_midia.push({ tipo: 'card', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, r: { case_usado: r.case_usado, card_numero: r.card_numero }, t: Date.now() }); salvar(); }
    if (r.imagem_ia?.pedido && CFG.imagemIA) { estado.fila_midia.push({ tipo: 'imagem_ia', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, ia: r.imagem_ia, t: Date.now() }); salvar(); }
    if (CFG.quenteParaSdr && !r.ligacao && r.classificacao === 'quente' && !r.agendamento && !estado.agendados?.[conv.id] && !(estado.ligacoes?.[conv.id] && Date.now() - estado.ligacoes[conv.id].t < 72 * 3600_000)) { r = { ...r, ligacao: { motivo: `LEAD QUENTE: ligar agora e agendar (prioridade: ${CFG.ordem[0]?.[0] ? CFG.ordem[0].map(primeiroNomeDe).join('/') : 'closer da vez'}). ${String(r.motivo || '').slice(0, 160)}`, roteiro: 'Abrir pelo que ele disse no WhatsApp | Confirmar dor, quem decide e momento | Pedir o compromisso: se o plano fizer sentido, ele começa ainda este mês? | Marcar o horário com o especialista e registrar no CRM', melhor_horario: 'agora' } }; log({ ev: 'quente_para_sdr', conversa: conv.id }); }
    try { await criarLigacao(conv, ctx, r); } catch (e) { log({ ev: 'erro_ligacao', conversa: conv.id, erro: String(e).slice(0, 150) }); } registrarDuvida(conv, r);
    { const fwU = fwDoTurno[conv.id]; if (fwU && !(estado.fw_usados ||= {})[conv.id]?.includes(fwU)) { (estado.fw_usados[conv.id] ||= []).push(fwU); salvar(); log({ ev: 'framework_ensinado', conversa: conv.id, fw: fwU, fonte: fwFonte[conv.id] }); } } // framework ensinado nesta resposta: entra no histórico do lead
    { const fw = fwDoTurno[conv.id]; if (fw && temCarrossel(fw) && podeCarrossel(conv.id, fw) && !estado.fila_midia.some(x => x.conv?.id === conv.id && x.fw === fw)) { estado.fila_midia.unshift({ tipo: 'carrossel', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, fw, t: Date.now() }); salvar(); } else if (fw && !temCarrossel(fw) && CFG.imagemIA && podeImagemFw(conv.id, fw) && !estado.fila_midia.some(x => x.conv?.id === conv.id && x.ia?.fw === fw)) { estado.fila_midia.unshift({ tipo: 'imagem_ia', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, ia: { tipo: 'framework', fw, legenda: IMG_FW[fw][0], naConversa: true }, t: Date.now() }); salvar(); } } // desenho do framework ensinado nesta resposta vai logo depois do texto
    if (r.audio_texto) estado.fila_midia.push({ tipo: 'audio', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, texto: r.audio_texto, t: Date.now() });
  }
  estado.respondidas[conv.id] = ult.id; salvar();
  if (vendaAgora && r.crm) { r.crm.justificativa_produto = null; r.crm.proximos_passos = null; r.crm.produto_ideal = null; } // o que a venda gravou no CRM prevalece
  try { await atualizarCRM(conv, ctx, r); } catch (e) { log({ ev: 'erro_crm', conversa: conv.id, erro: String(e).slice(0, 200) }); }
  depoisDosEnvios.push(() => registrarConversa(conv, ctx, r)); // linha do tempo do CRM (pedido de humano com tarefa, ou briefing do dia): grava quando os envios desta conversa terminarem
  if (r.acao === 'humano') { await alertar(`🙋 ${CFG.assinatura} pede humano — ${conv.nome_contato} (${conv.telefone}): ${r.motivo}`); if (daFila) await planilha({ tipo: 'humano', telefone: conv.telefone, id_crm: daFila['ID CRM'], mensagem: r.motivo, quem: CFG.assinatura, status: 'humano' }); }
  { const novas = msgs.filter(m => m.direcao === 'entrada' && new Date(m.enviada_em) > new Date(estado.conv_sync?.[conv.id] || 0));
    const linhas = novas.map(m => ({ quando: m.enviada_em, quem: 'lead', texto: m.conteudo || estado.transcricoes[m.id] || '[' + m.tipo + ']' }));
    if (r.acao === 'responder') for (const t of r.mensagens || []) linhas.push({ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto: t });
    if (linhas.length) { await planilha({ tipo: 'conversa', nome: ctx.nome || conv.nome_contato, telefone: conv.telefone, conversa_id: conv.id, classificacao: r.classificacao, acao: r.acao, case: r.case_usado, reuniao: r.agendamento?.texto || '', linhas }); (estado.conv_sync ||= {})[conv.id] = ult.enviada_em; salvar(); } }
  if (daFila && r.mensagens?.length) await planilha({ tipo: 'envio', telefone: conv.telefone, id_crm: daFila['ID CRM'], mensagem: r.mensagens.join('\n'), quem: CFG.remetente.split(',')[0] });
  if (r.agendamento?.data && estado.agendados[conv.id] !== r.agendamento.data + ' ' + r.agendamento.hora) {
    { const q = ajustarGrade(new Date(`${r.agendamento.data}T${r.agendamento.hora}:00-03:00`)); const { comercial } = poolDoHorario(q);
      if (!comercial) { const g = elegivelForaHorario(ctx, ctxLocalR(r), msgs); if (!g.ok) { // fora do horário sem a troca: não marca, cobra o que falta e oferece horário comercial
        log({ ev: 'fora_horario_negado', conversa: conv.id, faltam: g.faltam });
        const alt = await proximosSlotsLivres(2).catch(() => []); const primeiro = (ctx.nome || conv.nome_contato || '').split(' ')[0];
        const pedir = { dor: 'o que mais está travando sua operação hoje', objetivo: 'onde você quer chegar com isso nos próximos meses', faturamento: 'em que faixa de faturamento mensal você está', vende_onde: 'onde você vende hoje e qual canal quer destravar', produto: 'se você prefere a gente operando a conta ou treinando seu time', engajamento: 'um pouco mais do seu cenário', quente: 'o que faria isso ser prioridade agora' }[g.faltam[0]] || 'mais do seu cenário';
        await enviar(conv, [`${primeiro ? primeiro + ', ' : ''}fora do expediente o especialista abre agenda só pra quem já está decidido a avançar, então antes de eu pedir essa exceção preciso entender ${pedir}. Me conta?`, `Se preferir, em horário comercial eu confirmo agora: ${alt.map(a => a.texto).join(' ou ')}.`]);
        return r; } } }
    const agendadoAntes = estado.agendados[conv.id];
    estado.agendados[conv.id] = r.agendamento.data + ' ' + r.agendamento.hora; salvar();
    let info = '';
    participou(conv, 'agendamento');
    try { const q = r.qualificacao, resumoQ = (r.resumo || '') + (q ? `\n\n🎯 QUALIFICAÇÃO (para o especialista)\nDor: ${q.dor}\nQuem decide: ${q.decisor}\nMomento: ${q.momento}\nCompromisso: ${q.compromisso}\nTemperatura: ${q.temperatura}` : ''); let a; if (closerDaRemarcacao) { try { a = await agendarNoCRM(conv, ctx, r.agendamento, resumoQ, { closerFixo: closerDaRemarcacao }); } catch (e1) { if (!e1.conflito) throw e1; log({ ev: 'remarcacao_closer_ocupado', conversa: conv.id, closer: closerDaRemarcacao }); a = await agendarNoCRM(conv, ctx, r.agendamento, resumoQ); } } else a = await agendarNoCRM(conv, ctx, r.agendamento, resumoQ); // remarcação: o mesmo closer, se estiver livre info = `${a.closer.name}${a.atividade?.google_synced ? ', já na agenda do Google' : ' (sem Google Agenda — confira)'}`;
      // a reunião existe daqui em diante: os lembretes (estado.reunioes) não dependem da confirmação; o status 'Confirmada' sai só quando a confirmação sai
      const primeiro = (ctx.nome || conv.nome_contato || '').split(' ')[0];
      const quando = new Date(a.quando).toLocaleString('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      const confirmacao = await confirmarReuniao(conv, a.atividade?.id, `${primeiro ? primeiro + ', r' : 'R'}eservei teu horário: ${quando}, ${comQuem(a.closer.name)}. ${quemChamaLink(a.closer.name)} Se surgir qualquer imprevisto, me avisa por aqui que a gente reorganiza.`, ctx.negocio_id);
      info += ' · confirmação ao lead: ' + confirmacao; if (confirmacao === 'enviada') await marcarConfirmada(ctx.negocio_id);
      enfileirarCardAgenda(conv, { nome: ctx.nome || conv.nome_contato, quando: a.quando, closer: a.closer.name, canal: ctx.campos?.['Marketplace escolhido'] || '', antiga: a.antigaQuando }); // depois do texto de confirmação
      anotar(conv, `🗓️ Reunião marcada: ${quando}, com ${a.closer.name}. A atividade está na agenda do closer.`, { chave: 'reuniao|' + estado.agendados[conv.id] });
    }
    catch (e) { if (e.prioridade) { try { const pn = primeiroNomeDe(ctx.nome || conv.nome_contato); await enviar(conv, [`${pn ? pn + ', ' : ''}esse horário está sendo liberado com o especialista, já te confirmo em instantes.`], 'resposta'); } catch {} }
      if (e.conflito) { if (agendadoAntes) estado.agendados[conv.id] = agendadoAntes; else delete estado.agendados[conv.id]; salvar(); if (env.AGENDA_CONFLITO_ALTERNATIVAS !== 'nao') try { await enviar(conv, [await mensagemConflito(conv, ctx, new Date(`${r.agendamento.data}T${r.agendamento.hora}:00-03:00`))], 'resposta'); } catch (e2) { log({ ev: 'erro_conflito_msg', erro: String(e2).slice(0, 120) }); } } // sem vaga: a reunião antiga continua valendo; a pessoa recebe 3 horários livres
      log({ ev: 'erro_agendar_crm', conversa: conv.id, erro: String(e) }); info = '⚠️ não consegui criar a atividade no CRM: ' + String(e).slice(0, 120); if (!e.conflito) anotar(conv, `⚠️ Lead combinou reunião (${r.agendamento.texto}), mas a atividade não foi criada no CRM: ${String(e).slice(0, 120)}. Criar manualmente.`, { chave: 'reuniao_falha|' + estado.agendados[conv.id] }); }
    fs.appendFileSync(path.join(HERE, 'agendamentos.md'), `- ${new Date().toISOString().slice(0, 16)} · ${conv.nome_contato} (${conv.telefone}) · ${r.agendamento.texto} (${r.agendamento.data} ${r.agendamento.hora})${info} · ${r.classificacao}\n`);
    await alertar(alertaAgendamento(conv, ctx, r, info));
    if (daFila) await planilha({ tipo: 'reuniao', telefone: conv.telefone, id_crm: daFila['ID CRM'], mensagem: r.agendamento.texto + ' · ' + info, obs: 'reunião ' + r.agendamento.data + ' ' + r.agendamento.hora, quem: CFG.assinatura, status: 'reunião' });
  }
  return r;
}

// ---------- retroalimentação: o que está gerando resposta e reunião ----------
const APRENDIZADOS = path.join(HERE, 'aprendizados.md');
let aprendizadosTxt = fs.existsSync(APRENDIZADOS) ? fs.readFileSync(APRENDIZADOS, 'utf8') : '';
async function aprender() {
  const desde = Date.now() - 30 * 864e5; const dec = [], comConta = new Set();
  for (const f of fs.readdirSync(LOG).filter(f => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))) {
    for (const l of fs.readFileSync(path.join(LOG, f), 'utf8').split('\n')) { if (!l) continue; let d; try { d = JSON.parse(l); } catch { continue; }
      if ((d.ev === 'decisao' || d.ev === 'followup' || d.ev === 'abordagem') && d.acao === 'responder' && !d.simulado && new Date(d.t) > desde) dec.push(d);
      if (d.ev === 'ciclos_resposta_com_conta' && d.conversa) comConta.add(d.conversa); }
  }
  const porConv = {}; for (const d of dec) (porConv[d.conversa] ||= []).push(d);
  const stat = { cases: {}, classif: {}, horas: {}, objecoes: {}, faixas: {}, variantes: {}, contas: {} }, bump = (o, k, campo) => { if (!k) return; o[k] ||= { usos: 0, respostas: 0, reunioes: 0, vendas: 0, valor: 0 }; o[k][campo]++; };
  // venda: negócio GANHO do mesmo contato depois da primeira mensagem do Oráculo (fecha o ciclo: não basta marcar reunião)
  const vendas = {};
  try { const ids = Object.keys(porConv); const convs = []; for (let i = 0; i < ids.length; i += 80) convs.push(...await GET(`whatsapp_conversas?select=id,contact_id&id=in.(${ids.slice(i, i + 80).join(',')})`));
    const cts = [...new Set(convs.map(c => c.contact_id).filter(Boolean))], ganhos = []; for (let i = 0; i < cts.length; i += 80) ganhos.push(...await GET(`deals?select=contact_id,value,won_at&status=eq.won&contact_id=in.(${cts.slice(i, i + 80).join(',')})`));
    for (const c of convs) { const primeira = porConv[c.id].map(d => d.t).sort()[0]; const g = ganhos.filter(x => x.contact_id === c.contact_id && x.won_at && x.won_at > primeira); if (g.length) vendas[c.id] = g.reduce((t, x) => t + Number(x.value || 0), 0); }
  } catch (e) { log({ ev: 'erro_aprender_vendas', erro: String(e).slice(0, 120) }); }
  for (const [cid, ds] of Object.entries(porConv)) {
    const primeira = ds.map(d => d.t).sort()[0];
    let respondeu = false; try { const m = await GET(`whatsapp_mensagens?select=id&conversa_id=eq.${cid}&direcao=eq.entrada&enviada_em=gt.${primeira}&limit=1`); respondeu = m.length > 0; } catch {}
    const reuniao = !!estado.agendados[cid], venda = vendas[cid] != null;
    const vistos = new Set();
    for (const d of ds) {
      const h = new Date(d.t).toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }) + 'h';
      const caseNome = typeof d.case === 'string' ? d.case.split(' (')[0].trim() : d.case;
      for (const [ix, [o, k]] of [[stat.cases, caseNome], [stat.classif, d.classificacao], [stat.horas, h], [stat.objecoes, d.objecao], [stat.faixas, d.faixa], [stat.variantes, d.variante], [stat.contas, comConta.has(cid) ? 'com conta do lead (diagnóstico com números)' : 'sem conta']].entries()) {
        if (!k || vistos.has(ix + '|' + k)) continue; vistos.add(ix + '|' + k);
        bump(o, k, 'usos'); if (respondeu) bump(o, k, 'respostas'); if (reuniao) bump(o, k, 'reunioes'); if (venda) { bump(o, k, 'vendas'); o[k].valor += vendas[cid]; }
      }
    }
  }
  const nConv = Object.keys(porConv).length;
  const linha = ([k, v]) => `- ${k}: ${v.usos} conversa(s), ${v.reunioes} reunião(ões) (${Math.round(100 * v.reunioes / Math.max(v.usos, 1))}%)${v.vendas ? `, ${v.vendas} venda(s) (R$ ${Math.round(v.valor).toLocaleString('pt-BR')})` : ''}${v.usos < 20 ? ' · amostra pequena (menos de 20): só observar' : ''}`; // métrica principal = reunião; 'resposta' não discrimina (o lead já chega falando)
  const top = o => Object.entries(o).sort((a, b) => (b[1].vendas * 10 + b[1].reunioes * 3 + b[1].respostas) - (a[1].vendas * 10 + a[1].reunioes * 3 + a[1].respostas)); // venda pesa mais que reunião, que pesa mais que resposta
  const mortos = Object.entries(stat.cases).filter(([, v]) => v.usos >= 3 && v.respostas === 0).map(([k]) => k);
  let md = `## Aprendizados do Oráculo (últimos 30 dias, ${nConv} conversas conduzidas, atualizado ${agoraSP().toLocaleString('pt-BR')})
Use isto como viés, não como regra: prefira os cases que estão gerando venda e reunião; evite os que não geram.
### Cases que mais geram reunião/resposta
${top(stat.cases).slice(0, 8).map(linha).join('\n') || '- (ainda sem dados)'}
${mortos.length ? '### Cases que não geraram resposta (evite): ' + mortos.join(', ') : ''}
### Por perfil
${top(stat.classif).map(linha).join('\n') || '- (ainda sem dados)'}
### Por faixa de faturamento
${top(stat.faixas).map(linha).join('\n') || '- (ainda sem dados)'}
### Teste de abertura (A = convite com 2 horários, B = pergunta de diagnóstico). Só decidir com 40+ conversas por variante
${top(stat.variantes).map(linha).join('\n') || '- (ainda sem dados)'}
### Diagnóstico com números (contas do lead) × sem conta
${top(stat.contas).map(linha).join('\n') || '- (ainda sem dados)'}
### Objeções que apareceram
${top(stat.objecoes).slice(0, 6).map(linha).join('\n') || '- (nenhuma registrada)'}
`;
  const av = MEROV.avaliar(stat); merovAv = av; const mdMerov = MEROV.texto(av);
  if (!MODO_MANUAL) fs.writeFileSync(path.join(HERE, 'merovingio.json'), JSON.stringify(av, null, 1));
  md += '\n' + mdMerov + '\n';
  fs.writeFileSync(APRENDIZADOS, md); fs.writeFileSync(path.join(HERE, 'aprendizados.json'), JSON.stringify({ atualizado: new Date().toISOString(), conversas: nConv, ...stat }, null, 1));
  try { await falasQueFuncionam(MODO_MANUAL); md += falasTxt; } catch (e) { log({ ev: 'erro_falas', erro: String(e).slice(0, 150) }); }
  aprendizadosTxt = md; log({ ev: 'aprendizado', conversas: nConv, cases: Object.keys(stat.cases).length, vendas: Object.keys(vendas).length });
  const linhas = []; for (const [tipo, o] of [['case', stat.cases], ['perfil', stat.classif], ['objeção', stat.objecoes], ['hora', stat.horas], ['faixa', stat.faixas], ['abertura', stat.variantes], ['diagnóstico', stat.contas]]) for (const [item, v] of top(o)) linhas.push({ tipo, item, ...v });
  const exemplos = [];
  for (const [cid, ds] of Object.entries(porConv)) if (estado.agendados[cid]) for (const d of ds) if (d.mensagens?.length) exemplos.push({ lead: d.nome || cid, quando: d.t.slice(0, 16).replace('T', ' '), mensagem: d.mensagens.join('\n'), resultado: 'reunião ' + estado.agendados[cid] });
  await planilha({ tipo: 'aprendizado', linhas, exemplos: exemplos.slice(-40) });
}

// ---------- FALAS QUE FUNCIONAM: cada mensagem do Oráculo × o que aconteceu depois (resposta, avanço, fechamento) ----------
// Sem IA (custo zero). Atualiza a aba "FALAS QUE FUNCIONAM" da planilha do SDR e entra no prompt como viés (o que mais vende primeiro).
let falasTxt = '';
const normFala = t => String(t || '').replace(/^[A-ZÀ-Úa-zà-ú]{2,15},\s*/, '{nome}, ').replace(/R\$\s?[\d.,]+/g, 'R$ #').replace(/https?:\S+/g, '{link}').replace(/Place2u/gi, 'Place2U').replace(/(?<![A-Za-z])\d+/g, '#').replace(/\s+/g, ' ').trim();
function etapaFala(t, primeira) {
  if (primeira) return 'abertura';
  if (/R\$|de entrada|\bpix\b|placeprime|parcel|\{link\}|https?:/i.test(t)) return 'oferta';
  if (/quanto (fica|ficou|perde|custa)|na mesa|se o natal|repetir|deixa(r)? de (vender|ganhar)/i.test(t)) return 'implicação';
  if (/o que (mais )?(trav|te d|faltou|pega|segur)|dor de cabe|dificuldade|gargalo|problema/i.test(t)) return 'problema';
  if (/se tu tivesse|o que mudaria|faz sentido|tu prefere|bora|fechamos|te mando/i.test(t)) return 'necessidade/fechamento';
  if (/\?\s*$/.test(t)) return 'pergunta';
  return 'conteúdo';
}
async function falasQueFuncionam(manual = false) {
  const desde = Date.now() - 7 * 864e5, convs = new Set(Object.values(estado.bx_disparo || {}).map(x => x.conversa).filter(Boolean));
  for (const f of fs.readdirSync(LOG).filter(f => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-8)) for (const l of fs.readFileSync(path.join(LOG, f), 'utf8').split('\n')) { if (!l.includes('"conversa"')) continue; let d; try { d = JSON.parse(l); } catch { continue; } if (['decisao', 'followup', 'abordagem'].includes(d.ev) && d.conversa && Date.parse(d.t) > desde) convs.add(d.conversa); }
  const meus = estado.meus_wa || {}, agg = {}, porConvVar = {};
  for (const [, x] of Object.entries(estado.bx_disparo || {})) if (x.conversa && x.v != null) porConvVar[x.conversa] = x.v;
  const varSt = {};
  for (const lote of chunks([...convs], 50)) {
    const ms = await GETTodos(`whatsapp_mensagens?select=conversa_id,direcao,conteudo,enviada_em,wa_id&conversa_id=in.(${lote.join(',')})&enviada_em=gte.${new Date(desde).toISOString()}&order=enviada_em.asc`).catch(() => []);
    const porConv = {}; for (const m of ms) (porConv[m.conversa_id] ||= []).push(m);
    for (const [cid, l] of Object.entries(porConv)) {
      if (l.some(x => x.direcao === 'entrada' && /^\*[^*\n]{2,40}:\*/.test(String(x.conteudo || '')))) continue; // conversa interna (do outro lado é número nosso, com assinatura): não é lead
      const avancou = !!(estado.bx_arte?.[cid] || estado.agendados?.[cid] || estado.bx_fechando?.[cid]), fechou = !!(estado.bx_fechando?.[cid] || estado.vendas?.[cid]);
      let primeira = true;
      l.forEach((m, i) => {
        if (m.direcao === 'entrada' || !m.wa_id || !meus[m.wa_id] || !String(m.conteudo || '').trim()) return;
        const prox = l.slice(i + 1).find(x => x.direcao === 'entrada'), respondeu = !!prox && Date.parse(prox.enviada_em) - Date.parse(m.enviada_em) < 24 * 3600_000 && !l.slice(i + 1, l.indexOf(prox)).some(x => x.direcao !== 'entrada' && meus[x.wa_id]);
        const etapa = etapaFala(m.conteudo, primeira); primeira && porConvVar[cid] != null && ((varSt[porConvVar[cid]] ||= { usos: 0, respostas: 0 }).usos++, respondeu && varSt[porConvVar[cid]].respostas++); primeira = false;
        const k = etapa + '|' + normFala(m.conteudo).slice(0, 300), a = (agg[k] ||= { etapa, fala: normFala(m.conteudo).slice(0, 300), usos: 0, respostas: 0, avancou: 0, fechou: 0, exemplo: '' });
        a.usos++; if (respondeu) { a.respostas++; if (!a.exemplo) a.exemplo = String(prox.conteudo || '').replace(/\s+/g, ' ').slice(0, 160); } if (avancou) a.avancou++; if (fechou) a.fechou++;
      });
    }
  }
  estado.bx_variantes = varSt; salvar();
  const score = a => a.fechou * 10 + a.avancou * 3 + a.respostas + a.respostas / Math.max(a.usos, 1);
  const todas = Object.values(agg), boas = todas.filter(a => a.respostas > 0).sort((a, b) => score(b) - score(a)), mortas = todas.filter(a => a.usos >= 3 && !a.respostas).sort((a, b) => b.usos - a.usos);
  const pct = a => Math.round(100 * a.respostas / Math.max(a.usos, 1)) + '%';
  const porEtapa = {}; for (const a of boas) (porEtapa[a.etapa] ||= []).length < 2 && porEtapa[a.etapa].push(a);
  falasTxt = boas.length ? `\n### Falas que estão funcionando (7 dias, ${todas.reduce((s, a) => s + a.usos, 0)} mensagens medidas). Inspire-se no jeito, não copie palavra por palavra:\n${Object.entries(porEtapa).map(([e, l]) => l.map(a => `- [${e}] "${a.fala.slice(0, 220)}" → ${pct(a)} de resposta${a.avancou ? `, ${a.avancou} avançaram` : ''}${a.fechou ? `, ${a.fechou} fechando` : ''}${a.exemplo ? ` (ex.: "${a.exemplo.slice(0, 90)}")` : ''}`).join('\n')).join('\n')}${mortas.length ? `\n### Falas sem resposta (evite o jeito): ${mortas.slice(0, 3).map(a => `"${a.fala.slice(0, 120)}"`).join(' · ')}` : ''}\n` : '';
  const cab = ['#', 'Etapa (SPIN)', 'Fala (nome e números trocados por {nome} e #)', 'Usos', 'Respostas', '% resposta', 'Avançou (oferta/reunião)', 'Fechando/venda', 'Exemplo de resposta do lead'];
  const linhaA = (a, i) => [i + 1, a.etapa, a.fala, a.usos, a.respostas, pct(a), a.avancou, a.fechou, a.exemplo];
  const varLinhas = ABERTURAS_BX.map((t, i) => ['', 'abertura BX ' + 'ABC'[i], t, varSt[i]?.usos || 0, varSt[i]?.respostas || 0, Math.round(100 * (varSt[i]?.respostas || 0) / Math.max(varSt[i]?.usos || 0, 1)) + '%', '', '', '']);
  const valores = [[`FALAS QUE FUNCIONAM · atualizado ${agoraSP().toLocaleString('pt-BR')} · últimos 7 dias · ordem: fecha > avança > responde`, '', '', '', '', '', '', '', ''], cab, ...boas.slice(0, 60).map(linhaA), ['', '', '', '', '', '', '', '', ''], ['TESTE DE ABERTURA DA BLACK CHRISTMAS (a que mais responde passa a ir em 75% dos envios)', '', '', '', '', '', '', '', ''], ...varLinhas, ['', '', '', '', '', '', '', '', ''], ['FALAS SEM RESPOSTA (3+ usos)', '', '', '', '', '', '', '', ''], ...mortas.slice(0, 20).map(linhaA)];
  if (!manual) await planilha({ tipo: 'aba', nome: 'FALAS QUE FUNCIONAM', valores, larguras: [40, 150, 520, 60, 80, 90, 120, 120, 320], congelarLinhas: 2, negritoLinhas: [1, 2] });
  log({ ev: 'falas_que_funcionam', mensagens: todas.reduce((s, a) => s + a.usos, 0), boas: boas.length, mortas: mortas.length });
  return { boas, mortas, varSt };
}

// ---------- abordagem ativa: perdidos da planilha (fila.csv) ----------
const FILA = path.join(HERE, 'fila.csv');
function lerFila() {
  if (!fs.existsSync(FILA)) return [];
  const [h, ...ls] = fs.readFileSync(FILA, 'utf8').split('\n').filter(Boolean);
  const cols = h.split(',').map(x => x.replace(/^"|"$/g, ''));
  return ls.map(l => { const vals = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { vals.push(cur); cur = ''; } else cur += ch; } vals.push(cur); const o = {}; cols.forEach((c, i) => o[c] = (vals[i] || '').trim()); return o; });
}
const OFERTA_PROIBIDA = /vari[aá]vel sobre o crescimento|skin in the game/i; // a Place2u não trabalha com % sobre venda
function ofertaBF(lead) {
  if (!lead) return '';
  let o = (lead['Oferta BF'] || '').trim();
  if (!o || OFERTA_PROIBIDA.test(o)) o = 'Condição de Black Friday: 1º mês com 50% + auditoria do que a concorrência fez';
  return `## Oferta Black Friday para este lead (válida até 27/11)\n${o}${lead.Parcelas ? ` · parcelamento em até ${lead.Parcelas}×` : ''}\nRegra: pode oferecer a condição pelo NOME e pelo formato (o que inclui, parcelas, garantia, % que já está no texto), nunca em reais. O valor sai na conversa com o especialista.`;
}
const leadDaFila = tel => lerFila().find(l => l.Telefone.replace(/\D/g, '') === (tel || '').replace(/\D/g, ''));
const P_EMAIL_BF = path.join(HERE, '../email-bf/perdidos.json');
function leadDoEmailBF(tel) { // perdido que recebeu o e-mail de Black Friday (email-bf/enviar.mjs) e chamou no WhatsApp: mesma oferta do e-mail, pelo nome
  if (!fs.existsSync(P_EMAIL_BF)) return null; const t = (tel || '').replace(/\D/g, ''); if (!t) return null;
  const vs = new Set(variantesTel(t)); let lista = []; try { lista = JSON.parse(fs.readFileSync(P_EMAIL_BF, 'utf8')); } catch { return null; } const l = lista.find(x => vs.has(x.telefone));
  return l ? { 'ID CRM': l.deal_id, Nome: l.nome, Empresa: l.empresa, Telefone: l.telefone, 'Motivo da perda': l.motivo, 'Observação da perda': l.obs, Recorte: l.recorte, 'Oferta BF': l.oferta, Parcelas: l.parcelas, origem: 'email-bf' } : null;
}
function anotarFailover(papel, n) { // registra e avisa quando o número em uso muda (principal ↔ reserva)
  estado.numero_uso ||= {}; const antes = estado.numero_uso[papel], agora = n?.nome || '';
  if (antes === agora) return; estado.numero_uso[papel] = agora; salvar();
  if (antes && agora) { const principal = papel === 'resposta' ? CFG.numeroNome : CFG.numeroFrio; log({ ev: 'numero_trocado', papel, de: antes, para: agora }); alertar(`📱 Número de ${papel}: troquei ${antes} → ${agora}${norm(agora) === norm(principal) ? ' (o principal voltou)' : ' (reserva em uso)'}.`).catch(() => {}); }
}
async function numeroParaNova() { // conversa NOVA: alterna entre os números abertos (principal e reservas) para dividir o volume e proteger o principal
  const ns = await GET('whatsapp_numeros?select=id,nome,telefone,ativo,estado&ativo=eq.true');
  const abertos = [CFG.numeroNome, ...CFG.numeroReserva].map(o => ns.find(n => norm(n.nome) === norm(o) && n.estado === 'open')).filter(Boolean);
  if (CFG.numerosTimeAuto) for (const n of ns) if (n.estado === 'open' && !/oficial|giovan|closer|gabi|david/i.test(n.nome || '') && !abertos.some(a => a.id === n.id) && !/conexao 1/i.test(norm(n.nome))) abertos.push(n); // números do time (SDRs) que conectaram: dividem as conversas novas (a Conexão 1 é a do frio)
  if (!abertos.length) return numeroEnvio();
  estado.rr_numero = ((estado.rr_numero || 0) + 1) % abertos.length; return abertos[estado.rr_numero];
}
async function numeroEnvio() { // principal; se não está open, o primeiro reserva open; se nenhum, o principal (o envio espera)
  const ns = await GET('whatsapp_numeros?select=id,nome,telefone,ativo,estado&ativo=eq.true');
  const escolhido = [CFG.numeroNome, ...CFG.numeroReserva].map(o => ns.find(n => norm(n.nome) === norm(o) && n.estado === 'open')).find(Boolean) || ns.find(n => norm(n.nome) === norm(CFG.numeroNome)) || ns.find(n => n.estado === 'open') || ns[0];
  anotarFailover('resposta', escolhido); return escolhido;
}
async function numeroFrio() { // abordagem fria só pelo número frio (ou reserva dele) e só se estiver aberto; o pessoal nunca faz frio
  if (!CFG.numeroFrio) return null;
  const ns = await GET('whatsapp_numeros?select=id,nome,telefone,ativo,estado&ativo=eq.true');
  const n = [CFG.numeroFrio, ...CFG.numeroFrioReserva].map(o => ns.find(x => norm(x.nome) === norm(o) && x.estado === 'open')).find(Boolean) || null;
  anotarFailover('frio', n || ns.find(x => norm(x.nome) === norm(CFG.numeroFrio))); return n;
}
async function disparar(max) {
  const h = agoraSP().getHours(), dow = agoraSP().getDay();
  if (!TESTE && !flag('--disparar') && (dow === 0 || h < 6 || h >= 18)) return; // seg–sáb 9–18h
  const feitosHora = Object.values(estado.disparos).filter(d => Date.now() - new Date(d.t) < 3600_000).length;
  let cota = Math.min(max, frioRestante(), CFG.disparoHora - feitosHora); // teto frio compartilhado
  if (cota <= 0) return;
  const numero = await numeroFrio(); if (!numero) { if (!estado.avisou_frio || Date.now() - estado.avisou_frio > 3600_000) { log({ ev: 'frio_sem_numero', numero: CFG.numeroFrio }); estado.avisou_frio = Date.now(); salvar(); } return; }
  for (const lead of lerFila()) {
    if (cota <= 0) break;
    const tel = lead.Telefone.replace(/\D/g, ''); if (!tel || estado.disparos[tel] || optOutado(tel)) continue;
    if (!SIMULAR && !podeEnviarNumero(numero.id)) break; // espera a vez
    try {
      const existe = await GET(`whatsapp_conversas?select=id,status,ultima_mensagem_em&telefone=in.(${variantesTel(tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
      if (existe.length && existe[0].status !== 'encerrada') { estado.disparos[tel] = { t: new Date().toISOString(), conversa_id: existe[0].id, nome: lead.Nome, pulado: 'conversa aberta' }; salvar(); continue; }
      let contact_id = null, ctx = { nome: lead.Nome, telefone: tel };
      if (lead['ID CRM']) { const [d] = await GET(`deals?select=contact_id&id=eq.${lead['ID CRM']}`).catch(() => []); if (d) { contact_id = d.contact_id; ctx = await contextoLead({ nome_contato: lead.Nome, telefone: tel, contact_id }); } }
      const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
      const dados = `## Lead perdido (planilha)\n${JSON.stringify({ nome: lead.Nome, empresa: lead.Empresa, nicho: lead.Nicho, faturamento: lead.Faturamento, ja_vende_em: lead['Já vende em'], produto_proposto: lead['Produto proposto'], motivo_da_perda: lead['Motivo da perda'], observacao_do_closer: lead['Observação da perda'], objecao: lead['Objeção'], ultima_conversa: lead['Última atualização'], closer_na_epoca: lead.Closer }, null, 1)}\n\n## Dados do CRM\n${JSON.stringify(ctxPrompt, null, 1)}`;
      const cs = escolherCases(`${lead.Nicho} ${lead.Empresa} ${lead['Já vende em']} ${lead['Produto proposto']}`, lead.Nicho, (lead['Já vende em'].match(/shopee/i) ? 'Shopee' : lead['Já vende em'].match(/amazon/i) ? 'Amazon' : 'Mercado Livre'));
      const prompt = `${dados}\n\n## Cases disponíveis (use no máximo 1, situação → ação → número)\n${cs.map(c => `- ${c.cliente} (${c.categoria} / ${c.nicho}, ${c.canal}, ${c.produto || ''}${c.tempo ? ', ' + c.tempo : ''}): ${c.conquista}`).join('\n')}\n\n## Horários para oferecer\n${horariosSugeridos().join(' ou ')}\n\n${ofertaBF(lead)}\n\n## Situação\nAgora: ${agoraSP().toLocaleString('pt-BR')}. MODO ABORDAGEM: este lead conversou com a Place2u e NÃO fechou (motivo acima). Você está puxando o assunto de novo pelo WhatsApp, como ${CFG.remetente}, do zero — ele não escreveu nada agora. Escreva 1 ou 2 mensagens curtas: cumprimente pelo nome, mostre que lembra dele (empresa/nicho/canal, sem citar que foi "perdido" nem o motivo literal, nem preço), traga UMA prova (case do nicho dele com número) e a condição de Black Friday pelo nome/formato (nunca em reais, válida até 27/11) como motivo pra conversar agora, e feche com os dois horários pra uma conversa de 15 min com nosso especialista. Use acao "responder". Não preencha agendamento.`;
      let r; try { r = gerar(prompt); } catch (e) { log({ ev: 'erro_geracao', abordagem: tel, erro: String(e) }); continue; }
      log({ ev: 'abordagem', nome: lead.Nome, telefone: tel, acao: r.acao, case: r.case_usado, mensagens: r.mensagens, simulado: SIMULAR });
      if (SIMULAR) { console.log(`\n=== ABORDAGEM ${lead.Nome} (${lead.Empresa}, ${tel})\n` + r.mensagens.map(m => '  » ' + m).join('\n')); cota--; continue; }
      if (r.acao !== 'responder' || !r.mensagens?.length) continue;
      if (!contact_id) contact_id = await garantirContato({ telefone: tel, nome_contato: lead.Nome }).catch(() => null); // perdido sem contato no CRM: acha pelo telefone ou cria antes do primeiro envio
      await vincularConversa(existe[0]?.id, contact_id);
      let conversaId = null;
      for (const t of r.mensagens.slice(0, 1)) {
        let res; try { res = await crm(conversaId ? { conversa_id: conversaId, texto: t } : { numero_id: numero.id, telefone: tel, contact_id, texto: t }); } catch (e) { contaErro(e, numero.nome);  throw e; }
        conversaId = res?.conversa_id || conversaId; if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(conversaId);
      }
      estado.disparos[tel] = { t: new Date().toISOString(), conversa_id: conversaId, nome: lead.Nome }; estado.envios.push({ t: Date.now(), conversa_id: conversaId }); salvar();
      await planilha({ tipo: 'toque', toque: 1, telefone: tel, id_crm: lead['ID CRM'], nome: lead.Nome, empresa: lead.Empresa, mensagem: r.mensagens.slice(0, 2).join('\n'), quem: CFG.remetente.split(',')[0] });
      await planilha({ tipo: 'conversa', nome: lead.Nome, telefone: tel, conversa_id: conversaId, acao: 'abordagem', case: r.case_usado, linhas: r.mensagens.slice(0, 2).map(t => ({ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto: t })) });
      if (conversaId) estado.respondidas[conversaId] = null;
      cota--;
    } catch (e) { log({ ev: 'erro_abordagem', telefone: tel, erro: String(e).slice(0, 200) }); if (/→ 4\d\d/.test(String(e))) { estado.disparos[tel] = { t: new Date().toISOString(), nome: lead.Nome, pulado: String(e).slice(0, 120) }; salvar(); } else break; }
  }
}

// ---------- disparo diário de inscritos: Caixa de Leads (status new, últimos N dias) sem nenhum contato ----------
// Teto frio compartilhado: inscritos + fila de perdidos (disparar) + fila 40k somam no mesmo teto (menor entre DISPARO_INSCRITOS_MAX e DISPARO_MAX_DIA).
const PRECO_FRIO = /171[,.]4|685[,.]7|\b1\.?200\b|\b4\.?800\b|\b7\s?x\b|\b10\s?x\b|\b3\.?000\b|\b3\.?300\b|\b4\.?200\b|\b4\.?500\b|\b4\.?620\b|\b6\.?300\b|\bparcel|investimento de|valor da (consultoria|condi)/i;
const PROIBIDO_FRIO = /n[aã]o (consigo|consegui|estou conseguindo|tenho como|tenho) (acess|abrir|ver|carreg|entrar)|n[aã]o (abre|carrega|carregou) (pra|para) mim|n[aã]o me deixa (ver|abrir|entrar)|por fora da (loja|p[aá]gina|plataforma)|ver tudo da p[aá]gina|sem acesso|n[aã]o tenho acesso|como (ia|intelig[eê]ncia artificial|assistente virtual)|sou (uma? )?(ia|rob[oô]|assistente virtual)/i; // mesmo regex PROIBIDO do tratar()
const TEL_BR = /^55\d{2}9\d{8}$/; // só celular: fixo não recebe WhatsApp
const OPT_OUT = /parar|sair|descadastr|remov|n[aã]o quero|n[aã]o me (chame|mande|procure)|spam|opt.?out|bloquear/i; // heurística: o CRM não tem campo de opt-out
const diaSP = (quando = new Date()) => new Date(quando).toLocaleDateString('en-CA', { timeZone: TZ }); // AAAA-MM-DD em Brasília
const sorteio = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const digitos = s => String(s || '').replace(/\D/g, '');
const normTel = s => { const d = digitos(s); return d.length === 10 || d.length === 11 ? '55' + d : d; }; // CRM guarda DDD + número sem 55 (mesma regra do montarFila40k)
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const tetoFrioDia = () => Math.min(CFG.disparoDia, CFG.inscMax);
const enviosFrioHoje = () => Object.values(estado.disparos).filter(d => !d.pulado && d.t && diaSP(d.t) === diaSP()).length
  + Object.values(estado.boasvindas).filter(b => !b.pulado && b.t && diaSP(b.t) === diaSP()).length; // boas-vindas também é primeiro contato: entra no teto
const reservaInscritos = () => { const d = estado.disparo_inscritos[diaSP()]; return d && !d.pausado ? d.agenda.filter(s => s.status === 'pendente').length : 0; }; // horários futuros do dia ficam reservados
const frioRestante = () => tetoFrioDia() - enviosFrioHoje() - reservaInscritos();

const PARAR = /(^\W*(spam|pare|parar|stop|sair|descadastrar)\W*$)|\b(pare de (me )?(mandar|enviar|chamar|procurar|ligar)|para de (me )?(mandar|enviar|chamar|procurar|ligar)|parar de (me )?(mandar|enviar|chamar|procurar|receber)|descadastr\w*|sair (da|dessa|desta) lista|me (remova|remove|tira|tire|exclui|exclua) (da|dessa|desta|do|desse) (lista|grupo|cadastro|contato)|n[aã]o quero (mais )?(receber|mensagens?|contato)|n[aã]o me (mande|mandem|chame|chamem|procure|procurem|envie|enviem)|isso [eé] spam)/i; // pedido de saída explícito na mensagem do lead (ponytail: 'parar' solto dentro de frase não conta, para não calar lead que diz 'quero parar de perder venda')
let nossosCache = { t: 0, set: new Set() };
async function numeroNosso(tel) { if (Date.now() - nossosCache.t > 10 * 60_000) { try { const ns = await GET('whatsapp_numeros?select=telefone'); nossosCache = { t: Date.now(), set: new Set(ns.flatMap(n => variantesTel(normTel(n.telefone || '')))) }; } catch { } } return variantesTel(normTel(tel || '')).some(v => nossosCache.set.has(v)); }
const ignorado = tel => { const vs = variantesTel(normTel(tel || '')); return CFG.numerosIgnorar.some(n => variantesTel(n).some(v => vs.includes(v))); }; // números do David: fora de tudo
const optOutado = tel => ignorado(tel) || variantesTel(normTel(tel)).some(v => !!estado.optout[v]); // pediu para parar: nenhum envio proativo
const registrarOptOut = (tel, texto) => { const k = normTel(tel); if (estado.optout[k]) return false; estado.optout[k] = { t: new Date().toISOString(), texto: String(texto).slice(0, 120) }; salvar(); log({ ev: 'optout', telefone: k, texto: String(texto).slice(0, 120) }); return true; };
// checagem na hora do envio: o plano é da manhã e o lead pode ter respondido, virado negócio, pedido para sair ou perdido o status 'new'
async function reverificarInscrito(lead) {
  if (optOutado(lead.tel)) return 'opt_out';
  if ((await GET(`whatsapp_conversas?select=id&telefone=in.(${variantesTel(lead.tel).join(',')})&limit=1`)).length) return 'conversa';
  if (lead.contact_id) {
    if ((await GET(`whatsapp_conversas?select=id&contact_id=eq.${lead.contact_id}&limit=1`)).length) return 'conversa';
    if ((await GET(`deals?select=id&contact_id=eq.${lead.contact_id}&limit=1`)).length) return 'negocio';
    if ((await GET(`activities?select=id&contact_id=eq.${lead.contact_id}&status=eq.done&limit=1`)).length) return 'atividade_concluida'; // tarefa pendente (criada na entrada do lead) não é contato
  }
  const [li] = await GET(`lead_inbox?select=status,converted_deal_id&id=eq.${lead.lead_id}`);
  if (!li || li.status !== 'new' || li.converted_deal_id) return 'lead_mudou';
  if ((await GET(`activities?select=id&lead_inbox_id=eq.${lead.lead_id}&status=eq.done&limit=1`)).length) return 'atividade_concluida';
  return null;
}
async function inscritosElegiveis() {
  const desde = new Date(Date.now() - CFG.inscDias * 864e5).toISOString();
  const leads = await GET(`lead_inbox?select=id,title,status,created_at,contact_id,converted_deal_id,source,channel,tags,notes&status=eq.new&created_at=gte.${desde}&order=created_at.desc&limit=1000`);
  const st = { cadastrados_novos: leads.length, sem_contato_cadastrado: 0, telefone_invalido: 0, ja_convertido: 0, opt_out: 0, telefone_repetido: 0, com_conversa: 0, com_negocio: 0, com_atividade_concluida: 0, com_atividade_so_pendente: 0, ja_contatado_oraculo: 0 }; // só pendente não exclui: é só contagem
  const contatos = {};
  for (const ch of chunks([...new Set(leads.map(l => l.contact_id).filter(Boolean))], 80)) for (const c of await GET(`contacts?select=id,name,phone,tags,notes&id=in.(${ch.join(',')})`)) contatos[c.id] = c;
  // opt-out vale para o telefone inteiro: se qualquer cadastro dessa pessoa tiver a marca, nenhum dos cadastros entra
  const optCRM = new Set();
  for (const l of leads) { const c = contatos[l.contact_id]; if (c && OPT_OUT.test([c.tags, c.notes, l.tags, l.notes].join(' '))) for (const v of variantesTel(normTel(c.phone))) optCRM.add(v); }
  const vistos = new Set(), cand = [];
  for (const l of leads) {
    const c = contatos[l.contact_id]; if (!c) { st.sem_contato_cadastrado++; continue; }
    const tel = normTel(c.phone); if (!TEL_BR.test(tel)) { st.telefone_invalido++; continue; }
    if (l.converted_deal_id) { st.ja_convertido++; continue; }
    const vs = variantesTel(tel);
    if (vs.some(v => optCRM.has(v) || estado.optout[v])) { st.opt_out++; continue; }
    if (vs.some(v => vistos.has(v))) { st.telefone_repetido++; continue; }
    vs.forEach(v => vistos.add(v));
    cand.push({ lead_id: l.id, contact_id: l.contact_id, nome: c.name || l.title || '', tel, cadastro: l.created_at, origem: l.source || l.channel || '' });
  }
  // histórico no CRM separado por tipo: conversa (telefone ou contato), negócio, atividade concluída ou só pendente (do contato ou do lead)
  const telsConv = new Set(), conv = new Set(), negocio = new Set(), atv = new Set(), atvPend = new Set();
  for (const ch of chunks(cand.flatMap(x => variantesTel(x.tel)), 60)) for (const cv of await GET(`whatsapp_conversas?select=telefone,contact_id&telefone=in.(${ch.join(',')})`)) { telsConv.add(digitos(cv.telefone)); if (cv.contact_id) conv.add(cv.contact_id); }
  for (const ch of chunks([...new Set(cand.map(x => x.contact_id))], 80)) {
    for (const r of await GET(`whatsapp_conversas?select=contact_id&contact_id=in.(${ch.join(',')})`)) conv.add(r.contact_id);
    for (const r of await GET(`deals?select=contact_id&contact_id=in.(${ch.join(',')})`)) negocio.add(r.contact_id);
    for (const r of await GET(`activities?select=contact_id,status&contact_id=in.(${ch.join(',')})`)) (r.status === 'done' ? atv : atvPend).add(r.contact_id);
  }
  for (const ch of chunks(cand.map(x => x.lead_id), 80)) for (const r of await GET(`activities?select=lead_inbox_id,status&lead_inbox_id=in.(${ch.join(',')})`)) (r.status === 'done' ? atv : atvPend).add(r.lead_inbox_id);
  const elegiveis = [];
  for (const x of cand) {
    if (variantesTel(x.tel).some(v => telsConv.has(v)) || conv.has(x.contact_id)) { st.com_conversa++; continue; }
    if (negocio.has(x.contact_id)) { st.com_negocio++; continue; }
    if (atv.has(x.contact_id) || atv.has(x.lead_id)) { st.com_atividade_concluida++; continue; }
    const jaOraculo = variantesTel(x.tel).some(v => estado.disparos[v]) || !!estado.boasvindas[x.lead_id]
      || Object.values(estado.disparo_inscritos).some(d => d.agenda.some(s => s.lead.tel === x.tel && ['enviado', 'enviando', 'erro'].includes(s.status)));
    if (jaOraculo) { st.ja_contatado_oraculo++; continue; }
    if (atvPend.has(x.contact_id) || atvPend.has(x.lead_id)) st.com_atividade_so_pendente++; // tarefa pendente não é contato: segue elegível (contagem dentro dos elegíveis)
    elegiveis.push(x);
  }
  st.elegiveis = elegiveis.length;
  return { elegiveis, stats: st };
}

const horaDe = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
function horariosDoDia(n) { // minutos do dia (SP) entre 9h e 17h59: intervalo entre GAP_MIN e GAP_MAX, nunca dois no mesmo bloco de 30 min
  if (n <= 0) return [];
  const ini = 9 * 60, fim = 18 * 60 - 1;
  for (let tent = 0; tent < 5000; tent++) { // rejeição: com 10 envios a grade cabe com folga
    const gaps = Array.from({ length: n - 1 }, () => sorteio(CFG.inscGapMin, CFG.inscGapMax));
    const span = gaps.reduce((a, b) => a + b, 0);
    if (ini + span > fim) continue;
    const mins = [sorteio(ini, fim - span)];
    for (const g of gaps) mins.push(mins.at(-1) + g);
    if (mins.slice(1).every((m, i) => Math.floor(m / 30) !== Math.floor(mins[i] / 30))) return mins;
  }
  throw new Error('sem grade de horários: revise DISPARO_INSCRITOS_GAP_MIN/MAX');
}
function montarPlano(elegiveis, sn, dia) {
  const sorteado = sorteio(CFG.inscMin, CFG.inscMax);
  const aquecendo = sn ? !!sn.aquecendoFrio : true; // idade do NUMERO_FRIO; sem leitura do número (CRM fora): trata como aquecendo
  const alvo = aquecendo ? CFG.inscMin + Math.floor((sorteado - CFG.inscMin) / 2) : sorteado; // aquecimento tira só o excedente: nunca abaixo de DISPARO_INSCRITOS_MIN
  const escolhidos = elegiveis.slice(0, alvo); // mais recentes primeiro
  const reserva = elegiveis.slice(escolhidos.length, escolhidos.length + 40); // substitutos para horário perdido ou lead reprovado na checagem
  const mins = horariosDoDia(escolhidos.length), meiaNoite = new Date(`${dia}T00:00:00-03:00`).getTime();
  return { alvo, disponiveis: elegiveis.length, aquecendo, reserva, agenda: escolhidos.map((lead, i) => ({ min: mins[i], hora: horaDe(mins[i]), t: new Date(meiaNoite + mins[i] * 60000).toISOString(), status: 'pendente', lead })) };
}
function textoInscrito(lead) { // gerador existente (persona + schema) com a instrução de primeiro contato; os guardas do tratar() valem aqui também
  const dias = Math.max(0, Math.round((Date.parse(diaSP()) - Date.parse(diaSP(lead.cadastro))) / 864e5)); // dias corridos em Brasília, como uma pessoa contaria
  const r = gerar(`## Inscrito sem contato (Caixa de Leads)\n${JSON.stringify({ nome: lead.nome, cadastrou_ha_dias: dias, origem: lead.origem || null }, null, 1)}\n\n## Situação\nAgora: ${agoraSP().toLocaleString('pt-BR')}. MODO INSCRITO: esta pessoa se cadastrou na Place2u há ${dias} dia(s) e ainda não conversou com ninguém do time. Você faz o PRIMEIRO contato pelo WhatsApp, como ${CFG.remetente}, do zero: ela não escreveu nada. Escreva UMA mensagem curta e humana, na voz do David: cumprimente pelo nome, diga literalmente "há ${dias} dia(s)" com esse número exato ("hoje" se for 0), nunca "uns dias" nem arredonde e faça UMA pergunta sobre o negócio dela. Sem preço, sem valor, sem promessa de resultado, sem mídia, sem link, sem horário, sem case. Use acao "responder". Não preencha agendamento. Responda só o JSON.`);
  const texto = (r.mensagens || [])[0] || '';
  const motivo = r.acao !== 'responder' || !texto ? 'ia_' + r.acao : (PROIBIDO_FRIO.test(texto) || PRECO_FRIO.test(texto) || /reais|\bmil\b|\d+\s?x\b|R\$/i.test(texto) || /https?:\/\/|www\.|\.com\b|\.br\b/i.test(texto) || ROBO.test(texto)) ? 'guarda' : null; // a frio: sem preço (inclui reais, mil, Nx, R$) e sem link
  return { texto, motivo };
}
async function simularInscritos(dia) { // node oraculo.mjs --disparo-inscritos-simular [--dia AAAA-MM-DD]: lê o CRM, mostra o plano e os textos; não envia e não grava estado
  const { elegiveis, stats } = await inscritosElegiveis();
  const sn = await sinaisDeRisco().catch(() => null);
  const plano = montarPlano(elegiveis, sn, dia);
  const diaSem = new Date(`${dia}T12:00:00-03:00`).getDay();
  console.log(JSON.stringify({ dia, numero_frio: CFG.numeroFrio || '(vazio: frio desligado)', aquecimento_lido_de: sn?.numeroFrio || '(número frio não encontrado)', idade_numero_frio_dias: sn?.idadeDiasFrio ?? null, teto_frio_dia: tetoFrioDia(), ...stats }, null, 1));
  console.log(`alvo do dia: ${plano.alvo} · elegíveis: ${plano.disponiveis} · a enviar: ${plano.agenda.length} · aquecendo: ${plano.aquecendo}${diaSem === 0 || diaSem === 6 ? ' · fim de semana: a rotina real não envia' : ''}`);
  for (const s of plano.agenda) {
    const g = textoInscrito(s.lead);
    console.log(`\n${s.hora} · ${s.lead.nome} · cadastro ${s.lead.cadastro.slice(0, 10)} · ${s.lead.tel}${g.motivo ? ' · NÃO ENVIARIA (' + g.motivo + ')' : ''}\n  » ${g.texto}`);
  }
}
// horário perdido ou pulado: entra outro lead da reserva em horário livre, se ainda couber até 17h59
function reporSlot(d, dia) {
  if (!d.reserva?.length) return false;
  const meia = new Date(`${dia}T00:00:00-03:00`).getTime(), minDe = ms => Math.ceil((ms - meia) / 60_000);
  const enviados = d.agenda.filter(s => s.enviado_em).map(s => Date.parse(s.enviado_em));
  let min = Math.max(minDe(Date.now()), enviados.length ? minDe(Math.max(...enviados)) + CFG.inscGapMin : 0) + sorteio(0, 5);
  while (d.agenda.some(s => s.status === 'pendente' && Math.floor(s.min / 30) === Math.floor(min / 30))) min += 30; // nunca dois no mesmo bloco de 30 min
  if (min > 18 * 60 - 1) return false;
  d.agenda.push({ min, hora: horaDe(min), t: new Date(meia + min * 60_000).toISOString(), status: 'pendente', lead: d.reserva.shift(), reposicao: true });
  return true;
}
async function disparoInscritos(nivelRisco = null) {
  if (SIMULAR || MODO_MANUAL) return; // modos manuais (--simular, --uma, --teste...) nunca mandam mensagem fria nem gravam estado
  const ag = agoraSP(), dow = ag.getDay(), h = ag.getHours();
  if (dow === 0 || dow === 6 || h < 6 || h >= 18) return; // seg–sex 9–18h
  const dia = diaSP();
  let d = estado.disparo_inscritos[dia];
  if (!d) {
    if (Date.now() - (estado.disparo_inscritos_tent || 0) < 10 * 60_000) return; // falha no CRM: nova tentativa em 10 min, não a cada 30 s
    estado.disparo_inscritos_tent = Date.now();
    const { elegiveis, stats } = await inscritosElegiveis();
    const plano = montarPlano(elegiveis, await sinaisDeRisco().catch(() => null), dia);
    d = estado.disparo_inscritos[dia] = { alvo: plano.alvo, disponiveis: plano.disponiveis, aquecendo: plano.aquecendo, pausado: null, agenda: plano.agenda, reserva: plano.reserva };
    salvar();
    log({ ev: 'disparo_inscritos_plano', dia, alvo: plano.alvo, disponiveis: plano.disponiveis, horarios: plano.agenda.map(s => s.hora), stats });
    if (plano.agenda.length < plano.alvo) log({ ev: 'inscritos_abaixo_do_alvo', dia, alvo: plano.alvo, agendados: plano.agenda.length, disponiveis: plano.disponiveis }); // meta não cumprida: aviso no log
  }
  if (nivelRisco && !d.pausado) { d.pausado = 'risco ' + nivelRisco; salvar(); log({ ev: 'disparo_inscritos_pausado', dia, motivo: d.pausado }); }
  if (d.pausado) return; // pausa vale para o resto do dia
  const agora = Date.now(), tolerancia = 5 * 60_000;
  let mudou = false;
  for (const s of d.agenda.filter(s => s.status === 'pendente' && agora > new Date(s.t).getTime() + tolerancia)) { s.status = 'perdido'; mudou = true; reporSlot(d, dia); } // fora do ar na hora marcada: descarta sem rajada e põe outro lead da reserva
  if (mudou) salvar();
  const due = d.agenda.find(s => s.status === 'pendente' && agora >= new Date(s.t).getTime());
  if (!due) return;
  const numero = await numeroFrio();
  if (!numero) { d.pausado = 'número frio fora do ar'; salvar(); log({ ev: 'disparo_inscritos_pausado', dia, motivo: d.pausado }); return; }
  if (enviosFrioHoje() >= tetoFrioDia()) return;
  if (!numero || !podeEnviarNumero(numero.id)) return; // teto do número frio
  const ultEnvio = Math.max(0, ...d.agenda.filter(s => s.enviado_em).map(s => Date.parse(s.enviado_em)));
  if (ultEnvio && agora - ultEnvio < CFG.inscGapMin * 60_000) return; // o intervalo mínimo vale no envio, não só no plano
  const motivoCRM = await reverificarInscrito(due.lead);
  if (motivoCRM) { due.status = 'pulado'; due.motivo = 'reverificado: ' + motivoCRM; reporSlot(d, dia); salvar(); log({ ev: 'disparo_inscritos_pulado', dia, lead: due.lead.nome, horario: due.hora, motivo: due.motivo }); return; }
  let g; try { g = textoInscrito(due.lead); } catch (e) { due.status = 'pulado'; due.motivo = 'erro_geracao'; reporSlot(d, dia); salvar(); log({ ev: 'erro_geracao', inscrito: due.lead.tel, erro: String(e).slice(0, 150) }); return; }
  if (g.motivo) { due.status = 'pulado'; due.motivo = g.motivo; reporSlot(d, dia); salvar(); log({ ev: 'disparo_inscritos_pulado', dia, lead: due.lead.nome, horario: due.hora, motivo: g.motivo }); return; }
  due.status = 'enviando'; salvar(); // se o processo cair aqui, nunca reenvia
  let res;
  try { res = await crm({ numero_id: numero.id, telefone: due.lead.tel, contact_id: due.lead.contact_id || null, texto: g.texto }); }
  catch (e) {
    contaErro(e, numero.nome);
    if (/→ 4\d\d/.test(String(e))) { due.status = 'pulado'; due.motivo = 'erro_4xx'; reporSlot(d, dia); salvar(); log({ ev: 'disparo_inscritos_pulado', dia, lead: due.lead.nome, horario: due.hora, motivo: 'erro_4xx', erro: String(e).slice(0, 150) }); return; } // erro de 4xx é do destinatário (sem WhatsApp): só este slot passa
    due.status = 'erro'; d.pausado = 'erro de envio'; salvar(); log({ ev: 'disparo_inscritos_pausado', dia, motivo: d.pausado, erro: String(e).slice(0, 150) }); return;
  }
  due.status = 'enviado'; due.conversa_id = res?.conversa_id || null; due.texto = g.texto; due.enviado_em = new Date().toISOString();
  if (res?.wa_id) estado.meus_wa[res.wa_id] = 1;
  marcarEnvio(due.conversa_id, 'proativo'); // pacing do número
  estado.disparos[due.lead.tel] = { t: due.enviado_em, conversa_id: due.conversa_id, nome: due.lead.nome, fila: 'inscritos' };
  if (due.conversa_id) estado.respondidas[due.conversa_id] = null;
  salvar();
  log({ ev: 'disparo_inscritos', dia, lead: due.lead.nome, telefone: due.lead.tel, horario: due.hora, texto: due.texto, alvo: d.alvo, enviados_no_dia: d.agenda.filter(s => s.status === 'enviado').length, conversa: due.conversa_id });
  await planilha({ tipo: 'toque', toque: 1, telefone: due.lead.tel, nome: due.lead.nome, mensagem: due.texto, quem: CFG.remetente.split(',')[0], origem: 'inscritos' });
  await planilha({ tipo: 'conversa', nome: due.lead.nome, telefone: due.lead.tel, conversa_id: due.conversa_id, acao: 'inscrito-frio', linhas: [{ quando: due.enviado_em, quem: CFG.remetente.split(',')[0], texto: due.texto }] });
}

// ---------- diagnóstico de risco: rajadas × quedas do número ----------
async function diagnosticoRisco(aposQueda = false) {
  const desde = Date.now() - 48 * 3600_000;
  const envios = estado.envios.filter(e => e.t > desde);
  const porHora = {};
  for (const e of envios) { const k = new Date(e.t).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit' }).replace(',', '') + 'h'; const h = (porHora[k] ||= { msgs: 0, convs: new Set(), ts: [] }); h.msgs++; h.convs.add(e.conversa_id); h.ts.push(e.t); }
  const rajada = ts => { ts.sort(); let max = 0; for (let i = 0; i < ts.length; i++) { let j = i; while (j < ts.length && ts[j] - ts[i] <= 5 * 60_000) j++; max = Math.max(max, j - i); } return max; };
  const linhas = Object.entries(porHora).sort().map(([k, h]) => ({ hora: k, msgs: h.msgs, conversas: h.convs.size, maxPorConversa: Math.max(...[...h.convs].map(c => h.ts.filter((_, i) => envios.filter(e => e.t > desde)[i]?.conversa_id === c).length), 0), rajada5min: rajada(h.ts) }));
  const quedas = estado.quedas.filter(q => q.t > desde && q.de === 'open');
  const veredito = [];
  for (const q of quedas) { const antes = envios.filter(e => e.t > q.t - 60 * 60_000 && e.t <= q.t); const raj = rajada(antes.map(e => e.t)); veredito.push(`${new Date(q.t).toLocaleString('pt-BR', { timeZone: TZ })}: ${q.numero} caiu de open para ${q.para}. Na hora anterior saíram ${antes.length} mensagens para ${new Set(antes.map(e => e.conversa_id)).size} conversas (rajada máx. ${raj} em 5 min).`); }
  const limites = `Orçamento atual: 1 msg a cada ${CFG.gapMinS}–${CFG.gapMaxS}s, máx. ${CFG.maxHoraNumero}/h por número${reduzido() ? ' (REDUZIDO pela metade até ' + new Date(estado.risco.reduzido_ate).toLocaleString('pt-BR', { timeZone: TZ }) + ')' : ''}; 1 mensagem por resposta; abordagem fria 1 por lote de ${CFG.disparoIntervaloMin} min só pelo ${CFG.numeroFrio || 'número frio'}.`;
  const md = `## Diagnóstico de risco (${agoraSP().toLocaleString('pt-BR')})\n${limites}\n\n| hora | msgs | conversas | rajada máx (5 min) |\n|---|---|---|---|\n${linhas.map(l => `| ${l.hora} | ${l.msgs} | ${l.conversas} | ${l.rajada5min} |`).join('\n')}\n\n${veredito.length ? '**Quedas e o que veio antes:**\n- ' + veredito.join('\n- ') : 'Sem quedas nas últimas 48h.'}\n`;
  fs.appendFileSync(path.join(HERE, 'risco.md'), '\n' + md);
  log({ ev: 'diagnostico_risco', horas: linhas.length, quedas: quedas.length });
  if (aposQueda) await alertar(`📉 ${CFG.assinatura}: o número caiu. ${veredito.at(-1) || ''} Ritmo reduzido pela metade por 24h (1 msg a cada ${CFG.gapMinS * 2}–${CFG.gapMaxS * 2}s, máx. ${Math.floor(CFG.maxHoraNumero / 2)}/h). Reconecte o número no CRM quando puder.`);
  return md;
}

// ---------- fila de mídia (cards/áudio) consumida no ritmo do orçamento ----------
async function drenarFilaMidia() {
  if (MODO_MANUAL || !estado.fila_midia.length) return; // rodada manual (--simular, --uma) não envia o que está na fila do serviço
  const antes = estado.fila_midia.length; estado.fila_midia = estado.fila_midia.filter(x => Date.now() - (x.t || 0) < (x.tipo === 'audio' ? 3 : 12) * 3600_000); // áudio vencido (3 h) e imagem vencida (12 h) saem: mídia atrasada chega fora de contexto
  if (estado.fila_midia.length !== antes) { log({ ev: 'fila_midia_limpa', descartados: antes - estado.fila_midia.length }); salvar(); }
  if (!estado.fila_midia.length) return;
  const iImg = estado.fila_midia.findIndex(x => x.tipo !== 'audio' || !audioOcupado); if (iImg < 0) return; // imagem e card na frente quando a voz está ocupada
  const pri = estado.fila_midia.findIndex(x => x.tipo === 'imagem_ia' || x.tipo === 'carrossel' || x.tipo === 'card' || x.tipo === 'card_agenda'), idx = pri >= 0 ? pri : iImg;
  if (!podeEnviarAgora('midia', estado.fila_midia[idx]?.conv?.id || estado.fila_midia[idx]?.conversa_id)) return; // mídia tem vez própria; em conversa ativa sai a qualquer hora (framework, imagem, card)
  const item = estado.fila_midia.splice(idx, 1)[0]; salvar();
  try {
    if (item.tipo === 'card') { await enviarCard(item.conv, item.r); }
    else if (item.tipo === 'audio') { if (audioOcupado) { estado.fila_midia.unshift(item); salvar(); return; } audioOcupado = true; enviarAudio(item.conv, item.texto).catch(e => log({ ev: 'erro_fila_midia', conversa: item.conv.id, erro: String(e).slice(0, 200) })).finally(() => { audioOcupado = false; }); } // em segundo plano: a rodada não espera a voz
    else if (item.tipo === 'carrossel') { await enviarCarrossel(item.conv, item.fw); }
    else if (item.tipo === 'imagem_ia') { await enviarImagemIA(item.conv, item.ia); }
    else if (item.tipo === 'card_agenda') { await enviarCardAgenda(item); }
    else if (item.tipo === 'bx') { await enviarArtesBX(item.conv.id); }
  } catch (e) { log({ ev: 'erro_fila_midia', conversa: item.conv.id, erro: String(e).slice(0, 200) }); }
}

// ---------- gestão de risco de restrição (número, entrega, erros, aquecimento) ----------
let numerosEstado = {}; // id do número → estado (open/connecting/…), atualizado a cada rodada
const PAUSA_ABORD = path.join(HERE, 'PAUSADO-ABORDAGEM'); // arquivo com data ISO até quando a abordagem fica pausada (ou vazio = indefinido)
function abordagemPausada() {
  if (CFG.campanhaAtiva && estado.campanha?.fila?.length) return true; // campanha de reengajar tem prioridade: outros canais frios esperam
  if (!fs.existsSync(PAUSA_ABORD)) return false;
  const ate = fs.readFileSync(PAUSA_ABORD, 'utf8').trim();
  if (ate && new Date(ate) < new Date()) { fs.rmSync(PAUSA_ABORD); log({ ev: 'pausa_abordagem_fim' }); return false; }
  return true;
}
let internasCache = { t: 0, ids: new Set() };
async function conversasInternas() { // conversas com o próprio time: vendedores, alerta do David e aviso de pagamento
  if (Date.now() - internasCache.t < 10 * 60_000) return internasCache.ids;
  const fones = [...new Set([...Object.values(CFG.closerFones || {}), CFG.alerta, ...CFG.alertaPago].filter(Boolean))];
  try { const cs = fones.length ? await GET(`whatsapp_conversas?select=id&telefone=in.(${fones.flatMap(variantesTel).join(',')})`) : []; internasCache = { t: Date.now(), ids: new Set(cs.map(x => x.id)) }; } catch { internasCache.t = Date.now(); }
  return internasCache.ids;
}
async function sinaisDeRisco() {
  const ns = await GET('whatsapp_numeros?select=id,nome,estado,ativo,created_at,atualizado_em&ativo=eq.true');
  numerosEstado = Object.fromEntries(ns.map(x => [x.id, x.estado]));
  const num = [CFG.numeroNome, ...CFG.numeroReserva].map(o => ns.find(x => norm(x.nome) === norm(o) && x.estado === 'open')).find(Boolean) || ns.find(x => norm(x.nome) === norm(CFG.numeroNome)) || ns[0]; // o risco mede o número que está em uso (reserva incluída)
  const frio = ns.find(x => norm(x.nome) === norm(CFG.numeroFrio)); // o disparo frio aquece pelo número frio, não pelo número das respostas
  const idadeFrio = frio ? (Date.now() - new Date(frio.created_at)) / 864e5 : null;
  const desde = new Date(Date.now() - 2 * 3600_000).toISOString(), corte = Date.now() - CFG.riscoEntregaMin * 60_000;
  const msgs = await GET(`whatsapp_mensagens?select=wa_id,status,enviada_em,conversa_id&direcao=eq.saida&enviado_por=eq.${sessao.user_id}&enviada_em=gte.${desde}&order=enviada_em.desc&limit=200`);
  const internas = await conversasInternas(); // aviso ao time e ao David não mede entrega a lead (celular do vendedor desligado no domingo não é sinal de restrição)
  const minhas = msgs.filter(m => estado.meus_wa[m.wa_id] || CFG.loginExclusivo).filter(m => new Date(m.enviada_em) < corte && !internas.has(m.conversa_id));
  const naoEntregues = minhas.filter(m => !['entregue', 'lida', 'delivered', 'read'].includes(m.status));
  const falhas = minhas.filter(m => /erro|falha|fail/i.test(m.status || ''));
  estado.erros_envio = estado.erros_envio.filter(x => Date.now() - (x.t ?? x) < 30 * 60_000);
  const idadeDias = num ? (Date.now() - new Date(num.created_at)) / 864e5 : 99;
  return { numero: num?.nome, estadoNumero: num?.estado, numeroAberto: num?.estado === 'open', numeroAtualizado: num?.atualizado_em, amostra: minhas.length, naoEntregues: naoEntregues.length, taxaNaoEntrega: minhas.length ? naoEntregues.length / minhas.length : 0, falhas: falhas.length, errosEnvio30min: estado.erros_envio.filter(x => !x.numero || x.numero === num?.nome).length, errosEnvioTodos: estado.erros_envio.length, idadeDias: Math.round(idadeDias * 10) / 10, aquecendo: idadeDias < CFG.warmupDias, numeroFrio: frio?.nome || null, idadeDiasFrio: frio ? Math.round(idadeFrio * 10) / 10 : null, aquecendoFrio: frio ? idadeFrio < CFG.warmupDias : true }; // número frio não achado: trata como aquecendo
}
async function gerirRisco() {
  let sn; try { sn = await sinaisDeRisco(); } catch (e) { log({ ev: 'erro_risco', erro: String(e).slice(0, 150) }); return estado.risco.nivel; }
  const r = estado.risco; let nivel = null, motivo = '';
  if (r.numeroAtivo && r.numeroAtivo !== sn.numero) { estado.erros_envio = []; r.nivel = null; r.motivo = ''; r.naoAbertoDesde = 0; fs.rmSync(path.join(HERE, 'PAUSADO-RISCO'), { force: true }); log({ ev: 'risco_zerado_troca_numero', de: r.numeroAtivo, para: sn.numero }); }
  r.numeroAtivo = sn.numero;
  if (sn.estadoNumero && r.ultimoEstado && r.ultimoEstado !== sn.estadoNumero) { estado.quedas.push({ t: Date.now(), de: r.ultimoEstado, para: sn.estadoNumero, numero: sn.numero }); salvar(); if (r.ultimoEstado === 'open') { log({ ev: 'numero_caiu', numero: sn.numero, para: sn.estadoNumero }); r.reduzido_ate = Date.now() + 24 * 3600_000; try { await diagnosticoRisco(true); } catch {} } }
  r.ultimoEstado = sn.estadoNumero;
  if (!sn.numeroAberto) { r.naoAbertoDesde ||= Date.now(); salvar(); const paradoHa = (Date.now() - r.naoAbertoDesde) / 60_000; if (paradoHa >= 3 || r.nivel) { nivel = 'total'; motivo = `número ${sn.numero} em estado "${sn.estadoNumero}" há ${Math.round(paradoHa)} min`; } }
  else if (r.naoAbertoDesde) { r.naoAbertoDesde = 0; salvar(); }
  if (!nivel && sn.amostra >= 5 && sn.taxaNaoEntrega >= CFG.riscoTotal) { nivel = 'total'; motivo = `${sn.naoEntregues}/${sn.amostra} mensagens sem entrega em ${CFG.riscoEntregaMin} min`; }
  if (!nivel && (sn.falhas >= 3 || sn.errosEnvio30min >= 5)) { nivel = 'total'; motivo = `${sn.falhas} falhas de status / ${sn.errosEnvio30min} erros de envio em 30 min`; }
  if (!nivel && sn.amostra >= 5 && sn.taxaNaoEntrega >= CFG.riscoFrio) { nivel = 'frio'; motivo = `${sn.naoEntregues}/${sn.amostra} mensagens sem entrega`; }
  if (!nivel && sn.errosEnvioTodos >= 3) { nivel = 'frio'; motivo = `${sn.errosEnvioTodos} erros de envio em 30 min (qualquer número)`; }
  const hoje = agoraSP().toISOString().slice(0, 10);
  if (nivel && nivel !== r.nivel) { // entrou ou agravou
    if (!(r.nivel === 'total' && nivel === 'frio')) { r.nivel = nivel; r.motivo = motivo; r.desde = Date.now(); r.limpo_desde = 0; salvar();
      log({ ev: 'risco_pausa', nivel, motivo, sinais: sn }); fs.appendFileSync(path.join(HERE, 'risco.md'), `- ${agoraSP().toLocaleString('pt-BR')} · PAUSA ${nivel.toUpperCase()} · ${motivo}\n`);
      await alertar(`⛔ ${CFG.assinatura} em pausa (${nivel === 'total' ? 'TODOS os envios' : 'só abordagem fria'}) — ${motivo}. Sinais: entrega ${Math.round((1 - sn.taxaNaoEntrega) * 100)}% em ${sn.amostra} msgs, número ${sn.estadoNumero}. Retomo sozinho se normalizar por ${CFG.riscoCooldownMin} min (máx. 2x/dia); senão, rm ${path.join(HERE, 'PAUSADO-RISCO')}.`);
      fs.writeFileSync(path.join(HERE, 'PAUSADO-RISCO'), `${nivel} · ${motivo} · ${new Date().toISOString()}`); }
  } else if (!nivel && r.nivel) { // sinais limpos: cooldown e retomada limitada
    if (!r.limpo_desde) { r.limpo_desde = Date.now(); salvar(); }
    const retomadas = r.retomadas[hoje] || 0;
    if (Date.now() - r.limpo_desde >= CFG.riscoCooldownMin * 60_000 && retomadas < 2) {
      r.retomadas[hoje] = retomadas + 1; log({ ev: 'risco_retomada', de: r.nivel, retomadas: r.retomadas[hoje] }); fs.appendFileSync(path.join(HERE, 'risco.md'), `- ${agoraSP().toLocaleString('pt-BR')} · RETOMADA automática (${r.retomadas[hoje]}ª do dia)\n`);
      r.nivel = null; r.motivo = ''; r.limpo_desde = 0; salvar(); fs.rmSync(path.join(HERE, 'PAUSADO-RISCO'), { force: true });
      await alertar(`✅ ${CFG.assinatura} retomado: número aberto e entregas normais por ${CFG.riscoCooldownMin} min.`);
    }
  } else if (nivel && r.nivel) { r.limpo_desde = 0; }
  if (!r.nivel && fs.existsSync(path.join(HERE, 'PAUSADO-RISCO'))) { r.nivel = 'total'; r.motivo = 'pausa manual (arquivo PAUSADO-RISCO)'; } // ponytail: criar o arquivo à mão também pausa
  return r.nivel;
}
function loteAquecido(lote, sn) { return sn?.aquecendoFrio ? Math.max(1, Math.floor(lote / 2)) : lote; } // lote da abordagem fria: idade do número frio

// ---------- frente: boas-vindas a lead novo da Caixa de Leads (direto ao ponto, em minutos) ----------
function dadosDasNotas(notas) { // "Nicho: X | Faturamento: Y | Marketplaces: Z | Equipe: W"
  const o = {}; for (const m of (notas || '').matchAll(/(Nicho|Faturamento|Marketplaces|Equipe|Origem|Mensagem)\s*:\s*([^|]+)/gi)) o[m[1].toLowerCase()] = m[2].trim(); return o;
}
// Boas-vindas: texto padrão (dias úteis) e o de fim de semana (sábado e domingo). Fim de semana: fala do negócio, deseja bom domingo e avisa que retorna amanhã de manhã; não puxa venda e não marca horário.
// quando a mensagem sai: domingo → amanhã; sábado → segunda; dia útil cedo (cadastro de fim de semana enviado na segunda) → hoje
const QUANDO_FDS = () => { const d = agoraSP(); if (d.getDay() === 0) return 'amanhã de manhã'; if (d.getDay() === 6) return 'na segunda-feira de manhã'; return d.getHours() < 12 ? 'hoje de manhã' : 'amanhã de manhã'; };
const DESEJO_FDS = () => { const w = agoraSP().getDay(); return ['deseje um excelente domingo', 'deseje um ótimo começo de semana', 'deseje uma ótima terça', 'deseje uma ótima quarta', 'deseje uma ótima quinta', 'deseje uma ótima sexta e um bom fim de semana', 'deseje um excelente fim de semana'][w]; }; // o cumprimento acompanha o dia de verdade
const BV_PADRAO = `Escreva 1 ou 2 mensagens curtas, como ${CFG.remetente}: cumprimente pelo nome, mostre que leu o que ele preencheu (empresa, nicho, faturamento, onde vende), sem "bem-vindo" nem enrolação — direto ao ponto: diga em uma frase o que a Place2u faz por alguém nesse cenário e feche SEMPRE convidando para 15 minutos com o especialista, já com os dois horários disponíveis (ele não precisa decidir nada agora, é só entender o cenário e dizer o que faz sentido); se o lead preferir conversar antes por aqui, aceite e faça a pergunta de diagnóstico (SPIN) na resposta dele. Nada de preço. Use acao "responder". Não preencha agendamento.`;
const BV_B = `Escreva 1 ou 2 mensagens curtas, como ${CFG.remetente}: cumprimente pelo nome, mostre que leu o que ele preencheu (empresa, nicho, faturamento, onde vende), sem "bem-vindo" nem enrolação — direto ao ponto: diga em uma frase o que a Place2u faz por alguém nesse cenário e feche com UMA pergunta de diagnóstico (SPIN: situação ou problema) sobre o cenário dele. Não ofereça horário ainda. Nada de preço. Use acao "responder". Não preencha agendamento.`;
const BV_DOMINGO = () => `É FIM DE SEMANA. Escreva 1 mensagem curta, como ${CFG.remetente}: (1) cumprimente pelo nome e agradeça o contato; (2) fale um pouco do negócio dele no marketplace (empresa, nicho, onde vende), mostrando que você leu, sem fazer diagnóstico nem pergunta de venda; (3) fale em uma frase sobre a Place2u, sem prometer resultado; (4) ${DESEJO_FDS()}; (5) diga que o especialista chama ${QUANDO_FDS()}, e só isso. Se ele quiser falar hoje, pode dizer que a conversa continua amanhã cedo. Não ofereça horário, não pergunte nada que exija resposta agora, não cite preço nem Black Friday. Use acao "responder". Não preencha agendamento.`;
async function boasVindas() {
  const teste = flag('--boasvindas-teste');
  if (!CFG.boasVindas || (estado.risco.nivel === 'total' && !teste)) return;
  const h = agoraSP().getHours(); if (!teste && (h < CFG.bvHoraIni || h >= CFG.bvHoraFim)) return;
  const leads = await GET(`lead_inbox?select=id,title,notes,responsible,contact_id,organization_id,created_at,origin_id&status=eq.new&created_at=gte.${[estado.boasvindas_desde, new Date(Date.now() - (+env.BOASVINDAS_MAX_H || 48) * 3600_000).toISOString()].sort().pop()}&order=created_at.asc&limit=50`);
  const numero = leads.length ? await numeroParaNova() : null; let enviadosBV = 0;
  for (const lead of leads) {
    if (estado.boasvindas[lead.id]) continue;
    if (!teste && Date.now() < (estado.bv_falhas?.[lead.id]?.ate || 0)) continue; // falhou há pouco: espera, não insiste a cada rodada
    if (enviadosBV >= CFG.bvLote && !teste) break;
    const idadeMin = (Date.now() - new Date(lead.created_at)) / 60_000;
    const grp = grupoDoLead(lead);
    if (grp && !estado.grupos[lead.id] && !teste) { estado.grupos[lead.id] = { grupo: grp, t: lead.created_at, contact_id: lead.contact_id || null, sorteado_em: new Date().toISOString() }; salvar(); log({ ev: 'sorteio', lead: lead.id, grupo: grp, titulo: lead.title }); if (grp === 'oraculo') etiquetarOraculo(lead).catch(() => {}); }
    if (grp === 'humano' && idadeMin < CFG.resgateH * 60) continue; // grupo da SDR humana: o Oráculo não toca (só socorre se ninguém responder em SORTEIO_RESGATE_H h)
    if (grp === 'humano' && estado.grupos[lead.id] && !estado.grupos[lead.id].resgate && !teste) { estado.grupos[lead.id].resgate = new Date().toISOString(); salvar(); log({ ev: 'resgate_grupo_humano', lead: lead.id }); }
    if (idadeMin < (grp === 'oraculo' ? 0.5 : CFG.bvAtrasoMin)) continue; // grupo Oráculo: boas-vindas na hora; sem sorteio: dá uns minutos pro SDR humano chegar primeiro
    if (!teste && !podeEnviarAgora()) break; // espera a vez
    let telLead = null; // para a falha saber de que telefone se trata
    try {
      const lim = podeEnviar('bv-' + lead.id); if (lim) { log({ ev: 'pulo_' + lim, lead: lead.id }); continue; }
      const [ct] = lead.contact_id ? await GET(`contacts?select=id,name,phone&id=eq.${lead.contact_id}`) : [];
      const tel = (ct?.phone || '').replace(/\D/g, '');
      if (!tel || tel.length < 10) { estado.boasvindas[lead.id] = { t: new Date().toISOString(), pulado: 'sem telefone' }; salvar(); continue; }
      const telFull = tel.startsWith('55') ? tel : '55' + tel; telLead = telFull; if (estado.grupos[lead.id] && !estado.grupos[lead.id].tel) { estado.grupos[lead.id].tel = telFull; salvar(); }
      if (optOutado(telFull)) { estado.boasvindas[lead.id] = { t: new Date().toISOString(), pulado: 'opt-out' }; salvar(); continue; } // pediu para parar
      if (Object.entries(estado.boasvindas).some(([id, v]) => id !== lead.id && v.tel === telFull && !v.pulado) || Object.entries(estado.bv_falhas || {}).some(([id, v]) => id !== lead.id && v.tel === telFull)) { estado.boasvindas[lead.id] = { t: new Date().toISOString(), pulado: 'cadastro repetido (mesmo telefone)', tel: telFull }; salvar(); continue; }
      const conv = await GET(`whatsapp_conversas?select=id,status,ultima_mensagem_em,nome_contato&telefone=in.(${variantesTel(telFull).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
      if (conv.length) { // alguém do time já falou com ele depois que o lead entrou?
        const m = await GET(`whatsapp_mensagens?select=id&conversa_id=eq.${conv[0].id}&direcao=eq.saida&enviada_em=gte.${encodeURIComponent(lead.created_at)}&limit=1`);
        if (m.length) { estado.boasvindas[lead.id] = { t: new Date().toISOString(), pulado: 'time já falou', conversa_id: conv[0].id }; salvar(); continue; }
      }
      const org = lead.organization_id ? (await GET(`organizations?select=name,segment,instagram&id=eq.${lead.organization_id}`))[0] : null;
      const nd = dadosDasNotas(lead.notes);
      const origem = lead.origin_id ? (await GET(`deal_origins?select=name&id=eq.${lead.origin_id}`).catch(() => []))[0]?.name : '';
      const nomeLeadForm = ct?.name || lead.title.split(' - ')[0], nomeCliente = nomeValido(conv[0]?.nome_contato) ? conv[0].nome_contato : nomeLeadForm; // a conversa do WhatsApp já trata a pessoa por um nome: é esse
      const ctx = { nome: nomeCliente, empresa: org?.name || lead.title.split(' - ')[1] || '', nicho: nd.nicho || org?.segment || '', faturamento: nd.faturamento || '', ja_vende_em: nd.marketplaces || '', equipe: nd.equipe || '', origem, mensagem_do_formulario: nd.mensagem || '', chegou_ha_min: Math.round(idadeMin) };
      const cs = escolherCases(`${ctx.nicho} ${ctx.empresa} ${ctx.ja_vende_em}`, ctx.nicho, /shopee/i.test(ctx.ja_vende_em) ? 'Shopee' : /amazon/i.test(ctx.ja_vende_em) ? 'Amazon' : 'Mercado Livre');
      // cadastro feito no fim de semana (inclusive depois das 20h) recebe a boas-vindas de fim de semana, mesmo se for enviada na segunda cedo
      const diaDoCadastro = new Date(new Date(lead.created_at).toLocaleString('en-US', { timeZone: TZ })).getDay();
      const bvFimDeSemana = [0, 6].includes(agoraSP().getDay()) || [0, 6].includes(diaDoCadastro);
      const hBV = [...String(lead.id)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0), vencAB = MEROV.vencedorAB(merovAv), outraAB = vencAB === 'A_convite' ? 'B_diagnostico' : 'A_convite'; const varBV = bvFimDeSemana ? null : vencAB ? (hBV % 10 < 8 ? vencAB : outraAB) : (hBV % 2 ? 'B_diagnostico' : 'A_convite'); // Merovíngio: com evidência causal o vencedor vai para 80% (20% seguem testando); sem evidência, 50/50 // teste A/B da abertura: A convida já com 2 horários, B faz 1 pergunta de diagnóstico; a variante é fixa por lead
      const prompt = `## Lead NOVO que acabou de entrar pela Caixa de Leads (formulário/landing)\n${JSON.stringify(ctx, null, 1)}\n\n## Cases disponíveis (use no máximo 1, só se encaixar; pode não usar)\n${cs.slice(0, 3).map(c => `- ${c.cliente} (${c.categoria} / ${c.nicho}, ${c.canal}): ${c.conquista}`).join('\n')}\n\n## Horários para oferecer\n${horariosSugeridos().join(' ou ')}\n\n## Situação\nAgora: ${agoraSP().toLocaleString('pt-BR')}. MODO BOAS-VINDAS: ele pediu contato há ${Math.round(idadeMin)} min e ainda ninguém falou com ele. ${bvFimDeSemana ? BV_DOMINGO() : (varBV === 'B_diagnostico' ? BV_B : BV_PADRAO)} Preencha audio_texto com essa mesma mensagem dita como FALA do David (tu, pra, tá; de 15 a 30 segundos; abre com "${cap1(saudacaoSP())}, ${nomeCliente.split(' ')[0]}, David aqui, da Place").`;
      let r; if (env.BOASVINDAS_SO_OI === 'sim') r = { acao: 'responder', mensagens: [env.BOASVINDAS_TEXTO || 'Oi'] }; // pedido do David: lead novo recebe só "Oi" e o Oráculo espera ele responder
      else try { r = gerar(prompt); } catch (e) { log({ ev: 'erro_geracao', lead: lead.id, erro: String(e) }); continue; }
      const simBV = SIMULAR || flag('--boasvindas-teste');
      if (varBV && !simBV) { (estado.variantes_tel ||= {})[telFull] = varBV; salvar(); }
      log({ ev: 'boasvindas', variante: varBV || undefined, lead: lead.id, nome: ctx.nome, empresa: ctx.empresa, telefone: telFull, responsavel: lead.responsible, mensagens: r.mensagens, simulado: simBV });
      if (simBV) { console.log(`\n=== BOAS-VINDAS ${ctx.nome} (${ctx.empresa}, ${telFull}, há ${Math.round(idadeMin)} min)\n` + r.mensagens.map(m => '  » ' + m).join('\n')); continue; }
      if (r.acao !== 'responder' || !r.mensagens?.length) continue;
      r.mensagens = r.mensagens.map(t => corrigirSaudacao(t, nomeCliente, [nomeLeadForm]));
      let conversaId = conv[0]?.id || null; await vincularConversa(conversaId, ct.id);
      for (const t of r.mensagens.slice(0, 1)) {
        let res; try { res = await crm(conversaId ? { conversa_id: conversaId, texto: t } : { numero_id: numero.id, telefone: telFull, contact_id: ct.id, texto: t }); } catch (e) { contaErro(e, numero.nome); e.envio = true; throw e; }
        conversaId = res?.conversa_id || conversaId; if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(conversaId);
      }
      if (CFG.audio && CFG.audioBV && conversaId) enfileirarAudio({ id: conversaId, telefone: telFull, numero_id: numero.id, nome_contato: ctx.nome }, r.mensagens[0], r); // o áudio vai depois do texto (a conversa já está aberta)
      estado.boasvindas[lead.id] = { t: new Date().toISOString(), conversa_id: conversaId, tel: telFull }; if (estado.bv_falhas) delete estado.bv_falhas[lead.id]; estado.envios.push({ t: Date.now(), conversa_id: conversaId }); enviadosBV++; salvar();
      await planilha({ tipo: 'conversa', nome: ctx.nome, telefone: telFull, conversa_id: conversaId, acao: 'boas-vindas', case: r.case_usado, linhas: r.mensagens.slice(0, 2).map(t => ({ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto: t })) });
    } catch (e) { log({ ev: 'erro_boasvindas', lead: lead.id, erro: String(e).slice(0, 200) }); if (/→ 4\d\d/.test(String(e))) { estado.boasvindas[lead.id] = { t: new Date().toISOString(), pulado: String(e).slice(0, 120) }; salvar(); }
      else { const f = (estado.bv_falhas ||= {})[lead.id] ||= { n: 0 }; if (e.envio) f.n++; f.tel = telLead || f.tel || null; f.ate = Date.now() + ([30, 120][f.n - 1] || 30) * 60_000; if (f.n >= 3) { estado.boasvindas[lead.id] = { t: new Date().toISOString(), pulado: 'falhou 3 vezes: ' + String(e).slice(0, 80) }; delete estado.bv_falhas[lead.id]; log({ ev: 'boasvindas_desistiu', lead: lead.id }); } salvar(); if (e.envio) break; } } // envio falhou: o lote para, não bate no envio para cada lead da fila
  }
}

// ---------- acompanhamento de quem agendou: confirmação + consciência até comparecer ----------
async function lembretes() {
  try { await reconciliarReunioes(); } catch (e) { log({ ev: 'erro_reconciliar', erro: String(e).slice(0, 150) }); } // antes de tudo: o CRM manda
  if (estado.risco.nivel === 'total' && !flag('--lembretes-teste')) return;
  const agora = Date.now(), h = agoraSP().getHours(); if (!flag('--lembretes-teste') && (h < 6 || h >= 21 || !janelaEm(agoraSP()))) return;
  for (const [cid, r] of Object.entries(estado.reunioes)) {
    if (r.atividade && estado.confirmou[r.atividade]) continue; // já confirmou: acabou a régua de lembretes
    const quando = new Date(r.quando).getTime(), falta = quando - agora, desdeMarcou = agora - new Date(r.marcada_em).getTime();
    if (falta < -2 * 3600_000) continue; // já passou
    let etapa = null;
    if (falta <= 35 * 60_000 && falta > 5 * 60_000 && !r.enviados.m30) etapa = 'm30';
    else if (falta <= 2.2 * 3600_000 && falta > 40 * 60_000 && !r.enviados.h2) etapa = 'h2';
    else if (!r.enviados.d1 && h >= 9 && falta > 2.5 * 3600_000 && new Date(r.quando).toLocaleDateString('pt-BR', { timeZone: TZ }) === new Date(agora + 864e5).toLocaleDateString('pt-BR', { timeZone: TZ })) etapa = 'd1';
    else if (desdeMarcou >= 2 * 3600_000 && falta > 26 * 3600_000 && !r.enviados.c1) etapa = 'c1';
    else if (desdeMarcou >= 26 * 3600_000 && falta > 50 * 3600_000 && !r.enviados.c2 && r.enviados.c1 && agora - new Date(r.enviados.c1) > 22 * 3600_000) etapa = 'c2';
    if (etapa && env.LEMBRETES_ETAPAS && !env.LEMBRETES_ETAPAS.split(',').map(x => x.trim()).includes(etapa)) etapa = null; // David: sem pedir confirmação; só os lembretes do dia (LEMBRETES_ETAPAS=h2,m30)
    if (!etapa) continue;
    try {
      const [conv] = await GET(`whatsapp_conversas?select=id,telefone,nome_contato,contact_id,status,numero_id&id=eq.${cid}`); if (!conv) continue;
      const numeroFechado = conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open'; // lembrete é crítico: se o número da conversa caiu, vai pelo número ativo
      const msgs = (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${cid}&order=enviada_em.desc&limit=20`)).reverse();
      const ult = msgs[msgs.length - 1]; if (ult && ult.direcao === 'entrada') continue; // ele falou por último: o fluxo normal responde primeiro
      if (!SIMULAR && estado.envios.some(e => e.conversa_id === cid && e.t > Date.now() - 20 * 3600_000)) continue; // regra: 1 mensagem proativa por lead por dia
      const ctx = await contextoLead(conv); const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
      const qstr = new Date(r.quando).toLocaleString('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      const inst = {
        c1: `MODO CONSCIÊNCIA (1ª mensagem pós-agendamento, reunião em ${qstr} com ${r.closer.split(' ')[0]}). Objetivo: gerar valor e rapport, não lembrar horário. Pesquise na web UM fato VERDADEIRO e recente sobre o nicho "${r.nicho || ctx.campos?.['Nicho em que atua'] || 'o nicho dele'}" em marketplace no Brasil (E-Commerce Brasil, Mercado Livre/Shopee institucional, ABComm, Neotrust, Conversion, Olist, notícias de jornal). Escreva 1 mensagem curta: o fato com número/data e a fonte pelo nome (ex.: "segundo a E-Commerce Brasil, em out/2026…"), o que isso significa para a operação dele, e uma frase de rapport. Se NÃO encontrar fato confiável, não invente: mande só rapport ligado ao que ele contou. Preencha fonte com a URL.`,
        c2: `MODO CONSCIÊNCIA (2ª mensagem, reunião em ${qstr}). Mesma regra: UM fato verdadeiro com fonte sobre o canal/nicho dele (diferente do anterior), ou uma história real de cliente nosso do mesmo nicho (cases do contexto), ligada ao que ele quer. Termine lembrando de leve: "segue de pé ${qstr}?".`,
        d1: `MODO CONFIRMAÇÃO D-1 (reunião amanhã, ${qstr}, com ${r.closer.split(' ')[0]}). 1 mensagem: confirme se continua bom, peça um joinha, diga o que ele ganha em separar os 15 min (o especialista entra com a conta dele aberta; se houver 'Contas do lead' acima, use a principal como motivo, com o número exato: ex. 'amanhã a gente olha como não perder os R$ X em risco'), e deixe claro que pode reagendar por aqui. Pode incluir UM fato verdadeiro curto sobre o nicho se tiver fonte; senão não.`,
        h2: `MODO LEMBRETE (reunião hoje, ${qstr}, daqui a ~2h, ${souEu(r.closer) ? 'com você mesmo (você é quem faz a reunião: fale "comigo")' : 'com ' + r.closer.split(' ')[0]}). 1 mensagem curta e leve: horário, ${souEu(r.closer) ? '"te mando o link aqui um pouco antes"' : '"o ' + r.closer + ' vai te chamar por outro número com o link da reunião (pode salvar que é ele)"'}, e o que preparar (acesso à conta, 15 min sem correria). Sem fato de mercado.`,
        m30: `MODO LEMBRETE FINAL (reunião em ~30 min, ${qstr}). 1 frase: "em meia hora", ${souEu(r.closer) ? 'já já te mando o link aqui (a reunião é com você mesmo: fale "comigo")' : 'o ' + r.closer + ' te chama por outro número com o link'}, qualquer coisa me chama aqui. Não peça confirmação.`,
      }[etapa];
      const prompt = montarPrompt(conv, ctxPrompt, msgs, inst + (new Date().getDay() === 0 ? ' Hoje é DOMINGO: pode puxar um assunto leve de domingo (praia, família, descanso), sem vender e sem citar fato de mercado.' : '') + ' Use acao "responder". Não preencha agendamento. Nunca invente fato, número ou fonte.');
      if (!SIMULAR && !podeEnviarAgora('proativo')) continue; // sem vez agora: não gasta geração
      let g; try { g = (etapa === 'c1' || etapa === 'c2' || etapa === 'd1') ? gerarComBusca(prompt) : gerar(prompt); } catch (e) { log({ ev: 'erro_lembrete', conversa: cid, etapa, erro: String(e).slice(0, 150) }); continue; }
      const txts = (g.mensagens || []).map(x => x.trim()).filter(Boolean).slice(0, 1); if (!txts.length) continue; // regra: 1 mensagem por lembrete
      if (!SIMULAR && !podeEnviarAgora('proativo')) continue; // espera a vez ANTES de gerar/logar (antes repetia a cada rodada)
      r.enviados[etapa] = new Date().toISOString(); salvar(); // marca antes de enviar: nunca repete a mesma etapa
      log({ ev: 'lembrete', etapa, conversa: cid, nome: r.nome, quando: r.quando, fonte: g.fonte || null, fato: g.fato || null, mensagens: txts, simulado: SIMULAR });
      if (SIMULAR) { console.log(`\n=== LEMBRETE ${etapa} ${r.nome} (reunião ${qstr})\n` + txts.map(m => '  » ' + m).join('\n') + (g.fonte ? '\n  fonte: ' + g.fonte : '')); continue; }
      if (!podeEnviarAgora('proativo')) continue; // espera a vez
      if (numeroFechado) { const n = await numeroEnvio(); for (const t of txts.slice(0, 1)) { const res = await crm({ numero_id: n.id, telefone: conv.telefone, contact_id: conv.contact_id || null, texto: t }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(cid); } log({ ev: 'lembrete_via_outro_numero', conversa: cid, numero: n.nome }); }
      else await enviar(conv, txts, 'proativo');
      r.enviados[etapa] = new Date().toISOString(); salvar();
      await planilha({ tipo: 'conversa', nome: r.nome, telefone: conv.telefone, conversa_id: cid, acao: 'lembrete ' + etapa, linhas: txts.map(t => ({ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto: t })) });
    } catch (e) { log({ ev: 'erro_lembrete', conversa: cid, etapa, erro: String(e).slice(0, 150) }); }
  }
}

// ---------- lembretes do CRM: TODA reunião pendente (qualquer closer) recebe aviso 1 h antes e 10 min antes ----------
// Texto fixo na voz do David (sem IA, sem pedir confirmação). Liga com LEMBRETES_CRM=sim; etapas em LEMBRETES_CRM_ETAPAS (padrão h1,m10).
async function lembretesCRM() {
  if (env.LEMBRETES_CRM !== 'sim' || MODO_MANUAL) return;
  const agora = Date.now(); estado.lembretes_crm ||= {};
  for (const [k, v] of Object.entries(estado.lembretes_crm)) if (agora - (v.t || 0) > 3 * 864e5) delete estado.lembretes_crm[k];
  const etapasOk = (env.LEMBRETES_CRM_ETAPAS || 'h1,m10').split(',').map(x => x.trim());
  const acts = await GET(`activities?select=id,title,date_time,responsible,contact_id,deal_id,notes,google_event_id&type=eq.meeting&status=eq.pending&date_time=gte.${new Date(agora).toISOString()}&date_time=lte.${new Date(agora + 75 * 60_000).toISOString()}&order=date_time`).catch(() => []);
  for (const a of acts) {
    const falta = Date.parse(a.date_time) - agora, feito = estado.lembretes_crm[a.id] ||= { t: agora, enviados: {} };
    let etapa = null;
    if (falta <= 14 * 60_000 && falta > 2 * 60_000 && !feito.enviados.m10) etapa = 'm10';
    else if (falta <= 70 * 60_000 && falta > 40 * 60_000 && !feito.enviados.h1) etapa = 'h1';
    if (!etapa || !etapasOk.includes(etapa) || !a.contact_id) continue;
    try {
      const [ct] = await GET(`contacts?select=id,name,phone,email&id=eq.${a.contact_id}`); const tel = normTel(ct?.phone || '');
      if (!ct || !TEL_BR.test(tel) || ignorado(tel) || await numeroNosso(tel) || optOutado(tel) || ehCliente({ contact_id: ct.id, telefone: tel, email: ct.email })) { feito.enviados[etapa] = 'pulado'; salvar(); continue; }
      const nome = primeiroNomeDe(ct.name || ''), nomeOk = /^[A-Za-zÀ-ú]{2,15}$/.test(nome) ? nome[0].toUpperCase() + nome.slice(1).toLowerCase() : '';
      const hora = new Date(a.date_time).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).replace(':00', 'h').replace(':', 'h');
      const resp = a.responsible || '', eu = souEu(resp), com = eu ? 'comigo' : 'com o ' + primeiroNomeDe(resp) + (/gabri/i.test(resp) ? '' : '');
      const comTxt = /gabri/i.test(resp) ? 'com a Gabi' : com;
      const link = linkSalaPrime(a.google_event_id) || (String(a.notes || '').match(/https:\/\/meet\.google\.com\/[a-z0-9-]+/i) || [])[0]; // sala do sistema de consultoria (agenda) ou Meet das notas
      const oi = nomeOk ? `Oi, ${nomeOk}! ` : 'Oi! ';
      const txt = etapa === 'h1'
        ? `${oi}Passando pra lembrar: hoje às ${hora} tem a nossa reunião ${comTxt}, daqui a 1 horinha. Separa esse tempinho que vai valer a pena, tá bom? 🤝${link ? `\nO link da nossa sala já fica aqui: ${link} (é só abrir na hora e colocar teu nome)` : ''}`
        : `${nomeOk ? nomeOk + ', em' : 'Em'} 10 minutinhos começa a nossa reunião ${comTxt}.${link ? ' O link é esse: ' + link : eu ? ' Já já te mando o link aqui.' : ' Ele te chama com o link.'.replace('Ele', /gabri/i.test(resp) ? 'Ela' : 'Ele')} Bora! 💪`;
      feito.enviados[etapa] = new Date().toISOString(); salvar(); // marca antes: nunca repete
      const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status&contact_id=eq.${ct.id}&order=ultima_mensagem_em.desc&limit=1`).catch(() => []);
      if (conv) { conv.viaOutro = !!(conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open'); await enviar({ ...conv, nome_contato: conv.nome_contato || ct.name }, [txt], 'confirmacao'); }
      else { const n = await numeroEnvio(); const res = await crm({ numero_id: n.id, telefone: tel, contact_id: ct.id, texto: txt }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(res?.conversa_id || null); }
      log({ ev: 'lembrete_crm', etapa, atividade: a.id, nome: ct.name, closer: resp, quando: a.date_time, texto: txt });
    } catch (e) { if (e.ritmo) { delete feito.enviados[etapa]; salvar(); continue; } log({ ev: 'erro_lembrete_crm', atividade: a.id, etapa, erro: String(e).slice(0, 150) }); }
  }
}

// ---------- Coleta de fechamento (pedido do David, 08/12): dados cadastrais do WhatsApp → CRM; pergunta valor, prazo, forma, pago e início; avisa o Jurídico; tarefa para o vendedor ----------
// 1) Mensagem recebida com CPF ou CNPJ válido + mais um dado (e-mail, CEP ou endereço) = dados cadastrais: a IA barata extrai e o sistema preenche contato, empresa e negócio (só campo vazio; divergência vira nota).
// 2) Se há negócio aberto, pergunta no WhatsApp da pessoa: valor acordado, prazo, forma de pagamento, quanto já foi pago e data de início. Falta algo: pergunta mais 1 vez; sem resposta: lembra em 24 h e fecha com o que tem em 72 h.
// 3) Fechou a coleta: preenche o negócio, nota completa, mensagem ao Jurídico (JURIDICO_DESTINO) com o link do CRM e tarefa ao vendedor. Contrato assinado (contracts_v2) → tarefa "dar ganho" ao vendedor.
const COLETA = { valorPago: 'a4376b6e-6b4a-49f9-8ad2-042c28c573ff', dataInicio: '6e1e4446-4c43-447a-be4e-5b09db730cc2', prazo: 'fa7d18b9-9c6c-497a-9188-0ca5a5d242f7', forma: '3ea709f0-dd21-41f0-9c6c-769c0c278e29' };
const PRAZO_OPCAO = { 1: '1 Mês (um)', 2: '2 Meses (dois)', 3: '3 Meses (trës)', 4: '4 Meses (quatro)', 5: '5 Meses (cinco)', 6: '6 Meses (seis)', 7: '7 Meses (sete)', 8: '8 Meses (oito)', 9: '9 Meses (nove)', 12: '12 meses (doze)' };
const LINK_DEAL = id => `${env.CRM_APP_URL || 'https://crm.place2u.com.br'}/deal/${id}`;
const brlC = v => (v == null || isNaN(+v)) ? '' : (+v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = d => d ? d.split('-').reverse().join('/') : '';
function cpfOk(s) { const d = String(s || '').replace(/\D/g, ''); if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false; const dv = n => { let t = 0; for (let i = 0; i < n; i++) t += +d[i] * (n + 1 - i); const r = (t * 10) % 11; return r === 10 ? 0 : r; }; return dv(9) === +d[9] && dv(10) === +d[10]; }
function cnpjOk(s) { const d = String(s || '').replace(/\D/g, ''); if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false; const dv = n => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let t = 0; for (let i = 0; i < n; i++) t += +d[i] * p[i]; const r = t % 11; return r < 2 ? 0 : 11 - r; }; return dv(12) === +d[12] && dv(13) === +d[13]; }
function pareceCadastro(t) { // documento válido + mais um dado de cadastro
  t = String(t || ''); if (t.length < 30) return false;
  const docs = (t.match(/\d[\d.\-\/ ]{9,20}\d/g) || []).map(x => x.replace(/\D/g, ''));
  const doc = docs.some(d => cpfOk(d) || cnpjOk(d)); if (!doc) return false;
  return /[\w.+-]+@[\w-]+\.[\w.]+/.test(t) || /\b\d{5}-?\d{3}\b/.test(t.replace(/\d{9,}/g, '')) || /\b(rua|r\.|av\.?|avenida|travessa|alameda|estrada|rodovia|endere[cç]o|end\.?:|bairro|raz[aã]o)\b/i.test(t);
}
const S_TXT = { type: ['string', 'null'] };
const SCHEMA_CADASTRO = JSON.stringify({ type: 'object', additionalProperties: false, required: ['nome', 'cpf', 'email', 'estado_civil', 'telefone', 'rua', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep', 'razao_social', 'cnpj', 'empresa_email', 'empresa_rua', 'empresa_numero', 'empresa_complemento', 'empresa_bairro', 'empresa_cidade', 'empresa_uf', 'empresa_cep'],
  properties: Object.fromEntries(['nome', 'cpf', 'email', 'estado_civil', 'telefone', 'rua', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep', 'razao_social', 'cnpj', 'empresa_email', 'empresa_rua', 'empresa_numero', 'empresa_complemento', 'empresa_bairro', 'empresa_cidade', 'empresa_uf', 'empresa_cep'].map(k => [k, S_TXT])) });
const SCHEMA_FECHAMENTO = JSON.stringify({ type: 'object', additionalProperties: false, required: ['valor_acordado', 'prazo_meses', 'forma_pagamento', 'parcelas', 'valor_pago', 'data_inicio', 'observacao'], properties: {
  valor_acordado: { type: ['number', 'null'], description: 'valor total do contrato em reais' }, prazo_meses: { type: ['integer', 'null'] },
  forma_pagamento: { type: ['string', 'null'], enum: ['Pix', 'Boleto', 'Cartão de crédito', null] }, parcelas: { type: ['integer', 'null'] },
  valor_pago: { type: ['number', 'null'], description: 'quanto já foi pago (entrada); 0 se disse que ainda não pagou' }, data_inicio: { type: ['string', 'null'], description: 'YYYY-MM-DD' }, observacao: S_TXT } });
const ESTADO_CIVIL = t => { t = norm(t || ''); return /casad/.test(t) ? 'Casado(a)' : /solteir/.test(t) ? 'Solteiro(a)' : /divorc/.test(t) ? 'Divorciado(a)' : /vi[uú]v/.test(t) ? 'Viúvo(a)' : /uni[aã]o/.test(t) ? 'União estável' : null; };
const vazio = v => v == null || String(v).trim() === '' || String(v).trim() === 'None';
const FALTA_TXT = k => k === 'cadastro' ? 'teus dados pro contrato (nome completo, CPF, e-mail e endereço com CEP; se for no CNPJ, razão social e CNPJ)' : FALTA_NOME[k];
const FALTA_NOME = { valor_acordado: 'o valor que ficou acordado', prazo_meses: 'o prazo do contrato (quantos meses)', forma_pagamento: 'a forma de pagamento (Pix, boleto ou cartão)', valor_pago: 'quanto já foi pago', data_inicio: 'a data que vocês combinaram de começar' };

function preencherVazios(atual, novo) { const patch = {}, diverge = []; for (const [k, v] of Object.entries(novo)) { if (vazio(v)) continue; if (vazio(atual?.[k])) patch[k] = v; else if (norm(String(atual[k])).replace(/\W/g, '') !== norm(String(v)).replace(/\W/g, '')) diverge.push(`${k}: CRM "${atual[k]}" × enviado "${v}"`); } return { patch, diverge }; }

async function processarCadastro(conv, texto, previa = false) {
  const tel = normTel(conv.telefone || ''); if (!TEL_BR.test(tel) || ignorado(tel) || await numeroNosso(tel) || pessoaDoTime(tel)) return previa ? { pulado: 'telefone interno/time/inválido', tel: tel.slice(0, 6) } : null;
  let x; try { x = await gerarA(`Extraia os DADOS CADASTRAIS que a pessoa mandou no WhatsApp (para contrato). Não invente: o que não estiver no texto é null. CPF e CNPJ só dígitos. CEP só dígitos. UF com 2 letras. "Razão" / "razão social" = razao_social. Se só houver UM endereço e houver CNPJ, preencha o endereço da empresa E o da pessoa com ele. "Responsável" é o nome da pessoa. Bairro vai em bairro (nunca em complemento); complemento é só apto, sala, bloco, casa, fundos.\n\nTEXTO:\n${texto.slice(0, 3000)}`, { schema: SCHEMA_CADASTRO }); } catch (e) { log({ ev: 'erro_coleta_extracao', conversa: conv.id, erro: String(e).slice(0, 150) }); return previa ? { pulado: 'extração falhou', erro: String(e).slice(0, 200) } : null; }
  if (x.cpf && !cpfOk(x.cpf)) x.cpf = null; if (x.cnpj && !cnpjOk(x.cnpj)) x.cnpj = null; if (!x.cpf && !x.cnpj) return previa ? { pulado: 'sem CPF/CNPJ válido na extração' } : null;
  const rua = (r, b) => [r, b].filter(Boolean).join(', ') || null, cep = c => (c || '').replace(/\D/g, '') || null;
  const pessoa = { email: x.email, cpf: x.cpf, marital_status: ESTADO_CIVIL(x.estado_civil), address_street: rua(x.rua, x.bairro), address_number: x.numero, address_complement: x.complemento, address_city: x.cidade, address_state: (x.uf || '').toUpperCase().slice(0, 2) || null, address_zip: cep(x.cep) };
  const tel2 = normTel(x.telefone || ''); if (tel2 && !variantesTel(tel2).some(v => variantesTel(tel).includes(v))) pessoa.phone_secondary = tel2.replace(/^55/, '');
  const empresa = { name: x.razao_social, cnpj: x.cnpj, email: x.empresa_email || x.email, address_street: rua(x.empresa_rua, x.empresa_bairro), address_number: x.empresa_numero, address_complement: x.empresa_complemento, address_city: x.empresa_cidade, address_state: (x.empresa_uf || '').toUpperCase().slice(0, 2) || null, address_zip: cep(x.empresa_cep) };
  const cid = conv.contact_id || (previa ? null : await garantirContato(conv, x.nome || conv.nome_contato));
  const [ct] = cid ? await GET(`contacts?select=*&id=eq.${cid}`) : [null];
  const [deal] = cid ? await GET(`deals?select=id,title,status,value,responsible,organization_id,stage_id&contact_id=eq.${cid}&status=in.(open,won)&order=updated_at.desc&limit=1`) : [null];
  let org = null; if (empresa.cnpj) [org] = await GET(`organizations?select=*&cnpj=in.(${empresa.cnpj},${empresa.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '"$1.$2.$3/$4-$5"')})&limit=1`).catch(() => []);
  if (!org && (ct?.organization_id || deal?.organization_id)) [org] = await GET(`organizations?select=*&id=eq.${ct?.organization_id || deal.organization_id}`);
  const p1 = preencherVazios(ct, pessoa), p2 = org ? preencherVazios(org, empresa) : { patch: Object.fromEntries(Object.entries(empresa).filter(([, v]) => !vazio(v))), diverge: [] };
  const resumo = { contato: ct?.name || conv.nome_contato, deal: deal ? `${deal.title} (${deal.status}, ${deal.responsible})` : 'sem negócio', contato_preenche: p1.patch, empresa: org ? `existente: ${org.name}` : (empresa.name || empresa.cnpj ? 'criar' : 'sem empresa'), empresa_preenche: p2.patch, divergencias: [...p1.diverge, ...p2.diverge] };
  if (previa) return resumo;
  if (ct && Object.keys(p1.patch).length) await PATCH(`contacts?id=eq.${ct.id}`, p1.patch);
  if (!org && (empresa.name || empresa.cnpj)) { const r = await POST('organizations', { user_id: sessao.user_id, ...Object.fromEntries(Object.entries(empresa).filter(([, v]) => !vazio(v))), name: empresa.name || x.nome || conv.nome_contato || 'Empresa' }); org = Array.isArray(r) ? r[0] : r; }
  else if (org && Object.keys(p2.patch).length) await PATCH(`organizations?id=eq.${org.id}`, p2.patch);
  if (org?.id && ct && vazio(ct.organization_id)) await PATCH(`contacts?id=eq.${ct.id}`, { organization_id: org.id });
  if (org?.id && deal && vazio(deal.organization_id)) await PATCH(`deals?id=eq.${deal.id}`, { organization_id: org.id });
  const linhas = [x.nome && `Nome: ${x.nome}`, x.cpf && `CPF: ${x.cpf}`, x.estado_civil && `Estado civil: ${x.estado_civil}`, x.email && `E-mail: ${x.email}`, x.telefone && `Telefone: ${x.telefone}`, pessoa.address_street && `Endereço: ${[pessoa.address_street, x.numero, x.complemento, x.cidade, x.uf, x.cep].filter(Boolean).join(', ')}`, x.razao_social && `Razão social: ${x.razao_social}`, x.cnpj && `CNPJ: ${x.cnpj}`].filter(Boolean);
  await registrarNoCRM({ ...conv, contact_id: cid }, `📋 Dados cadastrais recebidos no WhatsApp e copiados para o CRM (contato${org ? ' e empresa' : ''}):\n${linhas.join('\n')}${resumo.divergencias.length ? `\n\n⚠️ Não sobrescrevi (já havia outro valor no CRM):\n${resumo.divergencias.join('\n')}` : ''}`, { chave: `cadastro|${diaSP(Date.now())}`, deal: deal?.id });
  log({ ev: 'coleta_cadastro', conversa: conv.id, contato: cid, deal: deal?.id || null, contato_campos: Object.keys(p1.patch), empresa: org?.id || null, divergencias: resumo.divergencias.length });
  estado.coleta.dados[cid] = { t: Date.now(), linhas, deal: deal?.id || null, org: org?.id || null, nome: x.nome || ct?.name || conv.nome_contato };
  salvar(); return resumo;
}

async function numeroColeta(conv) { // a conversa onde os dados chegaram, se for um número que o Oráculo pode usar; senão o do David; senão o principal
  const ns = await GET('whatsapp_numeros?select=id,nome,estado&ativo=eq.true').catch(() => []), open = id => ns.find(n => n.id === id && n.estado === 'open');
  if (conv.numero_id && !ehNumeroCloser({ numero_id: conv.numero_id }) && open(conv.numero_id)) return conv.numero_id;
  const dav = ns.find(n => /david/i.test(n.nome || '') && n.estado === 'open'); if (dav) return dav.id;
  return (await numeroEnvio())?.id || null;
}
async function coletaEnviar(cid, txt) {
  const p = estado.coleta.pend[cid]; const r = await crm({ numero_id: p.numero_id, telefone: p.tel, contact_id: cid, texto: semTravessao(txt) });
  if (r?.bloqueado_cliente || r?.bloqueado_closer) { log({ ev: 'coleta_envio_bloqueado', contato: cid }); return false; }
  if (r?.wa_id) estado.meus_wa[r.wa_id] = 1; if (r?.conversa_id) p.conv = r.conversa_id; marcarEnvio(r?.conversa_id || null, 'confirmacao'); p.t_ult = Date.now(); salvar(); return true;
}
async function coletaPerguntar(conv, cid, deal, nome, temCad = false) {
  const nm = primeiroNomeDe(nome || ''), n1 = /^[A-Za-zÀ-ú]{2,15}$/.test(nm) ? nm[0].toUpperCase() + nm.slice(1).toLowerCase() : '';
  estado.coleta.pend[cid] = { deal: deal.id, conv: conv.id, tel: normTel(conv.telefone), numero_id: await numeroColeta(conv), nome: n1, t: Date.now(), t_ult: Date.now(), n: 1, dados: {}, cad: temCad };
  const txt = temCad ? `Opa${n1 ? ', ' + n1 : ''}! Recebi teus dados aqui, já deixei tudo cadastrado ✅\nPra eu já passar pro contrato, me confirma rapidinho:\n1. Valor que ficou acordado\n2. Prazo do contrato\n3. Forma de pagamento (Pix, boleto ou cartão)\n4. Quanto já foi pago\n5. Data que vocês combinaram de começar`
    : `Opa${n1 ? ', ' + n1 : ''}! Pra eu já deixar tudo pronto pro teu contrato, me manda por aqui:\n1. Teus dados: nome completo, CPF, estado civil, e-mail e endereço com CEP (se for no CNPJ: razão social e CNPJ)\n2. Valor que ficou acordado\n3. Prazo do contrato\n4. Forma de pagamento (Pix, boleto ou cartão)\n5. Quanto já foi pago\n6. Data que vocês combinaram de começar`;
  if (!await coletaEnviar(cid, txt)) { delete estado.coleta.pend[cid]; salvar(); return; }
  log({ ev: 'coleta_perguntou', contato: cid, deal: deal.id });
}
async function coletaResposta(conv, msgsPre) { // true = tratou (o fluxo normal não responde esta mensagem)
  const p = estado.coleta.pend[conv.contact_id]; if (!p) return false;
  const msgs = msgsPre || (await GET(`whatsapp_mensagens?select=id,direcao,tipo,conteudo,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=20`)).reverse();
  const novas = msgs.filter(m => m.direcao === 'entrada' && Date.parse(m.enviada_em) > p.t_ult - 5000); if (!novas.length) return false;
  estado.respondidas[conv.id] = msgs[msgs.length - 1].id; salvar();
  const texto = novas.map(m => (m.tipo === 'audio' ? estado.transcricoes?.[m.id] : m.conteudo) || '').join('\n').trim(); if (!texto) return true;
  if (!p.cad && pareceCadastro(texto)) { const rc = await processarCadastro(conv, texto).catch(e => { log({ ev: 'erro_coleta', erro: String(e).slice(0, 150) }); return null; }); if (rc) p.cad = true; }
  let r; try { r = await gerarA(`Hoje é ${diaSP(Date.now())} (horário de Brasília). Perguntamos à pessoa, que acabou de fechar com a Place2u: valor acordado, prazo do contrato, forma de pagamento, quanto já foi pago e a data de início. Extraia SÓ o que ela respondeu (o resto null). "10/01" sem ano = a próxima ocorrência dessa data. "3x de 1.200" = valor_acordado 3600, parcelas 3. "paguei a entrada de 1 mil" = valor_pago 1000. "ainda não paguei" = valor_pago 0. Já sabíamos: ${JSON.stringify(p.dados)}.\n\nRESPOSTA DELA:\n${texto.slice(0, 2000)}`, { schema: SCHEMA_FECHAMENTO }); } catch (e) { log({ ev: 'erro_coleta_resposta', erro: String(e).slice(0, 150) }); return true; }
  for (const [k, v] of Object.entries(r || {})) if (v != null && v !== '' && k in FALTA_NOME || (k === 'parcelas' || k === 'observacao') && v) p.dados[k] = v;
  const faltam = [...(p.cad ? [] : ['cadastro']), ...Object.keys(FALTA_NOME).filter(k => p.dados[k] == null)];
  if (faltam.length && p.n < 2) { p.n++; await coletaEnviar(conv.contact_id, `Valeu${p.nome ? ', ' + p.nome : ''}! Anotado 🙏 Só me confirma ainda ${faltam.map(FALTA_TXT).join(', ').replace(/, ([^,]*)$/, ' e $1')}?`); log({ ev: 'coleta_falta', contato: conv.contact_id, faltam }); return true; }
  await coletaFinalizar(conv.contact_id, true); return true;
}
async function coletaFinalizar(cid, agradecer) {
  const p = estado.coleta.pend[cid]; if (!p) return; const d = p.dados;
  const [deal] = await GET(`deals?select=id,title,status,value,responsible&id=eq.${p.deal}`); if (!deal) { delete estado.coleta.pend[cid]; salvar(); return; }
  const atuais = Object.fromEntries((await GET(`custom_field_values?select=id,field_id,value&entity_id=eq.${deal.id}&field_id=in.(${Object.values(COLETA).join(',')})`)).map(c => [c.field_id, c]));
  const quer = { [COLETA.prazo]: PRAZO_OPCAO[d.prazo_meses] || null, [COLETA.forma]: d.forma_pagamento || null, [COLETA.valorPago]: d.valor_pago != null ? brlC(d.valor_pago) : null, [COLETA.dataInicio]: d.data_inicio || null };
  const ins = [], diverge = [];
  for (const [f, v] of Object.entries(quer)) { if (vazio(v)) continue; const a = atuais[f]; if (!a) ins.push({ user_id: sessao.user_id, entity: 'deal', entity_id: deal.id, field_id: f, value: v }); else if (vazio(a.value)) await PATCH(`custom_field_values?id=eq.${a.id}`, { value: v }); else if (String(a.value) !== String(v)) diverge.push(`${f === COLETA.prazo ? 'Prazo' : f === COLETA.forma ? 'Forma' : f === COLETA.valorPago ? 'Valor pago' : 'Data de início'}: CRM "${a.value}" × cliente "${v}"`); }
  if (ins.length) await POST('custom_field_values?on_conflict=entity_id,field_id', ins, 'resolution=ignore-duplicates,return=minimal');
  if (d.valor_acordado && (vazio(deal.value) || +deal.value === 0)) await PATCH(`deals?id=eq.${deal.id}`, { value: d.valor_acordado }); else if (d.valor_acordado && +deal.value !== +d.valor_acordado) diverge.push(`Valor: CRM ${brlC(deal.value)} × cliente ${brlC(d.valor_acordado)}`);
  const cad = estado.coleta.dados[cid]?.linhas || [];
  const fech = [`Valor acordado: ${d.valor_acordado != null ? brlC(d.valor_acordado) : 'NULL'}${d.parcelas ? ` (${d.parcelas}x)` : ''}`, `Prazo: ${d.prazo_meses ? d.prazo_meses + ' meses' : 'NULL'}`, `Forma de pagamento: ${d.forma_pagamento || 'NULL'}`, `Já pago: ${d.valor_pago != null ? brlC(d.valor_pago) : 'NULL'}`, `Início: ${d.data_inicio ? dataBR(d.data_inicio) : 'NULL'}`, d.observacao && `Obs.: ${d.observacao}`].filter(Boolean);
  const corpo = `${fech.join('\n')}${diverge.length ? `\n\n⚠️ Divergências (não sobrescrevi):\n${diverge.join('\n')}` : ''}\n\nCadastro:\n${cad.join('\n') || (p.cad ? '(ver contato no CRM)' : 'NULL (cliente ainda não mandou os dados)')}`;
  const conv = { id: p.conv, telefone: p.tel, contact_id: cid };
  await registrarNoCRM(conv, `🧾 Fechamento confirmado pelo cliente no WhatsApp:\n${corpo}`, { chave: `fechamento|${deal.id}`, deal: deal.id });
  let juridico = false;
  if (env.JURIDICO_DESTINO) { try { const r = await crm({ numero_id: p.numero_id, telefone: env.JURIDICO_DESTINO, texto: semTravessao(`🧾 *Novo contrato para gerar*\n*${deal.title}*\nVendedor: ${deal.responsible || '-'}\nCRM: ${LINK_DEAL(deal.id)}\n\n${corpo}`), __interno: true }); if (r?.wa_id) estado.meus_wa[r.wa_id] = 1; juridico = !r?.bloqueado_cliente; } catch (e) { log({ ev: 'erro_coleta_juridico', deal: deal.id, erro: String(e).slice(0, 150) }); } }
  await POST('activities', { user_id: sessao.user_id, type: 'task', title: `Fechamento de ${deal.title}: dados coletados${juridico ? ', Jurídico avisado' : ', mandar ao Jurídico'}`, date_time: new Date().toISOString(), responsible: deal.responsible, status: 'pending', deal_id: deal.id, contact_id: cid, notes: `${juridico ? 'O Jurídico já recebeu no WhatsApp.' : 'O Jurídico ainda NÃO recebeu (sem destino configurado): encaminhe.'} Quando o contrato for assinado, o sistema te avisa para dar ganho.\n\n${corpo}\n\nCRM: ${LINK_DEAL(deal.id)}` }).catch(e => log({ ev: 'erro_coleta_tarefa', erro: String(e).slice(0, 150) }));
  if (agradecer) await coletaEnviar(cid, `Perfeito${p.nome ? ', ' + p.nome : ''}! Anotei tudo e já passei pro time do contrato. Qualquer coisa é só me chamar por aqui 🤝`).catch(() => {});
  estado.coleta.feitos[deal.id] = { t: Date.now(), cid, juridico, dados: d }; delete estado.coleta.pend[cid]; salvar();
  log({ ev: 'coleta_finalizada', deal: deal.id, juridico, faltou: Object.keys(FALTA_NOME).filter(k => d[k] == null) });
}
async function coletaContratos() { // contrato assinado com negócio ainda aberto → tarefa para o vendedor dar ganho (uma vez por negócio)
  const desde = new Date(estado.coleta.inicio).toISOString();
  const cs = await GET(`contracts_v2?select=id,deal_id,contract_number,signed_at,total_value&status=eq.signed&signed_at=gte.${desde}&deleted_at=is.null`).catch(() => []);
  for (const c of cs) { if (!c.deal_id || estado.coleta.assinados[c.deal_id]) continue;
    const [deal] = await GET(`deals?select=id,title,status,responsible,contact_id&id=eq.${c.deal_id}`).catch(() => []); estado.coleta.assinados[c.deal_id] = Date.now(); salvar(); if (!deal || deal.status !== 'open') continue;
    const d = estado.coleta.feitos[deal.id]?.dados;
    await POST('activities', { user_id: sessao.user_id, type: 'task', title: `Contrato assinado: dar ganho em ${deal.title}`, date_time: new Date().toISOString(), responsible: deal.responsible, status: 'pending', deal_id: deal.id, contact_id: deal.contact_id, notes: `Contrato ${c.contract_number || ''} assinado em ${new Date(c.signed_at).toLocaleString('pt-BR', { timeZone: TZ })}. Pode marcar o negócio como ganho.${d?.data_inicio ? `\nInício combinado com o cliente: ${dataBR(d.data_inicio)}.` : ''}\n\nCRM: ${LINK_DEAL(deal.id)}` }).catch(e => log({ ev: 'erro_coleta_tarefa', erro: String(e).slice(0, 150) }));
    log({ ev: 'coleta_contrato_assinado', deal: deal.id, contrato: c.contract_number }); }
}
const GATILHO_COLETA = /juridico\s+(vai|ira|ja vai)\s+(gerar|preparar|fazer)\s+(o\s+|seu\s+|teu\s+)?contrato/; // frase do vendedor no chat do cliente: "meu jurídico vai gerar o contrato"
async function coletaGatilho(conv) {
  const tel = normTel(conv.telefone || ''); if (!TEL_BR.test(tel) || ignorado(tel) || await numeroNosso(tel) || pessoaDoTime(tel)) return;
  const cid = conv.contact_id || await garantirContato(conv, conv.nome_contato); if (!cid || estado.coleta.pend[cid]) return;
  const [deal] = await GET(`deals?select=id,title,status,responsible&contact_id=eq.${cid}&status=in.(open,won)&order=updated_at.desc&limit=1`);
  if (!deal) { log({ ev: 'coleta_sem_negocio', conversa: conv.id, contato: cid }); return; } if (estado.coleta.feitos[deal.id]) return;
  if (ehCliente({ contact_id: cid, telefone: tel })) { log({ ev: 'coleta_cliente_ativo', contato: cid }); return; }
  const ent = await GET(`whatsapp_mensagens?select=conteudo&conversa_id=eq.${conv.id}&direcao=eq.entrada&enviada_em=gte.${new Date(Date.now() - 30 * 864e5).toISOString()}&order=enviada_em.asc`).catch(() => []);
  const cad = ent.map(m => m.conteudo || '').filter(pareceCadastro).join('\n'); let temCad = false;
  if (cad) temCad = !!(await processarCadastro({ ...conv, contact_id: cid }, cad).catch(e => { log({ ev: 'erro_coleta', erro: String(e).slice(0, 150) }); return null; }));
  const [ct] = await GET(`contacts?select=name&id=eq.${cid}`).catch(() => []);
  await coletaPerguntar({ ...conv, contact_id: cid }, cid, deal, ct?.name || conv.nome_contato, temCad);
}
async function coletaRodada() {
  if (env.COLETA_FECHAMENTO !== 'sim') return;
  estado.coleta ||= {}; const C = estado.coleta; C.pend ||= {}; C.feitos ||= {}; C.dados ||= {}; C.msgs ||= {}; C.assinados ||= {}; C.inicio ||= Date.now(); C.ult ||= Date.now() - 10 * 60_000;
  if (Date.now() - (C._t || 0) < 120_000) return; C._t = Date.now();
  const ate = new Date().toISOString(), ms = await GETTodos(`whatsapp_mensagens?select=id,conversa_id,conteudo,enviada_em&direcao=eq.saida&conteudo=ilike.*contrato*&enviada_em=gt.${new Date(C.ult).toISOString()}&enviada_em=lte.${ate}&order=enviada_em.asc`).catch(() => null);
  if (ms) { C.ult = Date.parse(ate);
    for (const m of ms) { if (C.msgs[m.id] || !GATILHO_COLETA.test(norm(m.conteudo || ''))) continue; C.msgs[m.id] = Date.now();
      const [conv] = await GET(`whatsapp_conversas?select=id,telefone,numero_id,nome_contato,contact_id&id=eq.${m.conversa_id}`).catch(() => []); if (!conv) continue;
      log({ ev: 'coleta_gatilho', conversa: conv.id, nome: conv.nome_contato });
      try { await coletaGatilho(conv); } catch (e) { log({ ev: 'erro_coleta', conversa: conv.id, erro: String(e).slice(0, 150) }); } } }
  for (const [k, t] of Object.entries(C.msgs)) if (Date.now() - t > 7 * 864e5) delete C.msgs[k];
  for (const [cid, p] of Object.entries(C.pend)) { // sem resposta: lembra em 24 h (no horário) e fecha com o que tem em 72 h
    if (Date.now() - p.t > 72 * 3600_000) { await coletaFinalizar(cid, false).catch(e => log({ ev: 'erro_coleta', erro: String(e).slice(0, 150) })); continue; }
    if (p.n < 2 && Date.now() - p.t_ult > 24 * 3600_000 && janelaEm(agoraSP())) { p.n++; const faltam = [...(p.cad ? [] : ['cadastro']), ...Object.keys(FALTA_NOME).filter(k => p.dados[k] == null)]; await coletaEnviar(cid, `Oi${p.nome ? ', ' + p.nome : ''}! Passando aqui pra fechar teu cadastro: me confirma ${faltam.map(FALTA_TXT).join(', ').replace(/, ([^,]*)$/, ' e $1')}? 🙏`).catch(() => {}); } }
  await coletaContratos().catch(e => log({ ev: 'erro_coleta_contratos', erro: String(e).slice(0, 150) }));
  salvar();
}
// ---------- fila 40k+: faturou 40 mil ou mais, não agendou, não fechou, não respondeu ----------
const FILA40K = path.join(HERE, 'fila-40k.csv');
async function montarFila40k() {
  const faixas = ['R$ 40 Mil a R$ 100 Mil', 'R$100 Mil a R$300 Mil', 'R$300 Mil a R$1 Milhão', 'Acima de R$ 1 Milhão'];
  const cfv = await GET(`custom_field_values?select=entity_id,value&field_id=eq.${CRM.campos.faturamento}&value=in.(${faixas.map(f => '"' + f + '"').join(',')})&limit=5000`);
  const fat = Object.fromEntries(cfv.map(v => [v.entity_id, v.value]));
  const ids = Object.keys(fat); const deals = [];
  for (let i = 0; i < ids.length; i += 80) deals.push(...await GET(`deals?select=id,title,contact_id,organization_id,status,responsible,updated_at,loss_notes,stage_id&id=in.(${ids.slice(i, i + 80).join(',')})&status=neq.won`));
  const contatoIds = [...new Set(deals.map(d => d.contact_id).filter(Boolean))]; const contatos = {};
  for (let i = 0; i < contatoIds.length; i += 80) for (const c of await GET(`contacts?select=id,name,phone,organization_id&id=in.(${contatoIds.slice(i, i + 80).join(',')})`)) contatos[c.id] = c;
  const reunioes = new Set((await GET(`activities?select=contact_id&type=eq.meeting&status=eq.pending&date_time=gte.${new Date().toISOString()}&limit=2000`)).map(a => a.contact_id));
  const nichoCfv = await GET(`custom_field_values?select=entity_id,value&field_id=eq.${CRM.campos.nicho}&entity_id=in.(${ids.slice(0, 1000).join(',')})&limit=5000`).catch(() => []);
  const nicho = Object.fromEntries(nichoCfv.map(v => [v.entity_id, v.value]));
  const vendeCfv = await GET(`custom_field_values?select=entity_id,value&field_id=eq.${CRM.campos.ja_vende}&entity_id=in.(${ids.slice(0, 1000).join(',')})&limit=5000`).catch(() => []);
  const vende = Object.fromEntries(vendeCfv.map(v => [v.entity_id, v.value]));
  const corte = new Date(Date.now() - CFG.fila40kDiasSemContato * 864e5).toISOString();
  const linhas = []; const vistos = new Set();
  for (const d of deals.sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''))) {
    const c = contatos[d.contact_id]; if (!c || !c.phone) continue;
    const tel = c.phone.replace(/\D/g, ''); const telFull = tel.startsWith('55') ? tel : '55' + tel; if (telFull.length < 12 || vistos.has(telFull)) continue;
    if (reunioes.has(d.contact_id)) continue; // já tem reunião marcada
    const convs = await GET(`whatsapp_conversas?select=id&telefone=in.(${variantesTel(telFull).join(',')})&limit=3`);
    let respondeu = false;
    for (const cv of convs) { const m = await GET(`whatsapp_mensagens?select=id&conversa_id=eq.${cv.id}&direcao=eq.entrada&enviada_em=gte.${corte}&limit=1`); if (m.length) { respondeu = true; break; } }
    if (respondeu) continue; // conseguimos contato recentemente: fica no fluxo normal
    vistos.add(telFull);
    linhas.push({ 'ID CRM': d.id, Nome: c.name || d.title, Empresa: d.title, Telefone: telFull, Nicho: nicho[d.id] || '', Faturamento: fat[d.id], 'Já vende em': vende[d.id] || '', Status: d.status, Closer: d.responsible || '', Observação: (d.loss_notes || '').replace(/\s+/g, ' ').slice(0, 300) });
  }
  const cols = ['ID CRM', 'Nome', 'Empresa', 'Telefone', 'Nicho', 'Faturamento', 'Já vende em', 'Status', 'Closer', 'Observação'];
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  fs.writeFileSync(FILA40K, cols.join(',') + '\n' + linhas.map(l => cols.map(c => q(l[c])).join(',')).join('\n') + '\n');
  log({ ev: 'fila40k_montada', total: linhas.length, comFaturamento: ids.length, negocios: deals.length });
  return linhas.length;
}
function lerFila40k() {
  if (!fs.existsSync(FILA40K)) return [];
  const [h, ...ls] = fs.readFileSync(FILA40K, 'utf8').split('\n').filter(Boolean);
  const cols = h.split(',').map(x => x.replace(/^"|"$/g, ''));
  return ls.map(l => { const vals = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (ch === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (ch === ',' && !q) { vals.push(cur); cur = ''; } else cur += ch; } vals.push(cur); const o = {}; cols.forEach((c, i) => o[c] = (vals[i] || '').trim()); return o; });
}
async function abordagem40k(max) {
  const h = agoraSP().getHours(), dow = agoraSP().getDay();
  if (!flag('--fila40k-teste') && (dow === 0 || h < 6 || h >= 18)) return; // seg–sáb 9–18h
  const numero = await numeroFrio(); if (!numero) return; let enviados = 0;
  for (const lead of lerFila40k()) {
    if (enviados >= max || frioRestante() <= 0) break; // teto frio compartilhado (inscritos + perdidos + 40k)
    const tel = lead.Telefone; if (!tel || estado.disparos[tel] || optOutado(tel)) continue;
    if (!SIMULAR && !flag('--fila40k-teste') && !podeEnviarNumero(numero.id)) break; // espera a vez
    try {
      const lim = podeEnviar('40k-' + tel); if (lim) { log({ ev: 'pulo_' + lim }); break; }
      const [d] = await GET(`deals?select=contact_id,organization_id&id=eq.${lead['ID CRM']}`).catch(() => []);
      const ctx = d ? await contextoLead({ nome_contato: lead.Nome, telefone: tel, contact_id: d.contact_id }) : { nome: lead.Nome, telefone: tel };
      const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
      const cs = escolherCases(`${lead.Nicho} ${lead.Empresa} ${lead['Já vende em']}`, lead.Nicho, /shopee/i.test(lead['Já vende em']) ? 'Shopee' : /amazon/i.test(lead['Já vende em']) ? 'Amazon' : 'Mercado Livre');
      const existe = await GET(`whatsapp_conversas?select=id,status&telefone=in.(${variantesTel(tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
      const prompt = `## Lead 40k+ sem contato (CRM)\n${JSON.stringify({ nome: lead.Nome, empresa: lead.Empresa, nicho: lead.Nicho, faturamento: lead.Faturamento, ja_vende_em: lead['Já vende em'], status_negocio: lead.Status, ultimo_closer: lead.Closer, observacao: lead.Observação }, null, 1)}\n\n## Dados do CRM\n${JSON.stringify(ctxPrompt, null, 1)}\n\n## Cases disponíveis (use no máximo 1)\n${cs.slice(0, 3).map(c => `- ${c.cliente} (${c.categoria} / ${c.nicho}, ${c.canal}): ${c.conquista}`).join('\n')}\n\n## Horários para oferecer\n${horariosSugeridos().join(' ou ')}\n\n## Situação\nAgora: ${agoraSP().toLocaleString('pt-BR')}. MODO AIDA (${lead.Faturamento ? 'lead que fatura ' + lead.Faturamento + ', ' : ''}${lead.Status === 'manual' ? 'contato que o David pediu para chamar; use só o que souber dele e, se faltar contexto, abra com curiosidade genuína sobre o negócio dele' : 'conversou com a Place2u e sumiu — não respondeu nem marcou'}). Escreva 2 mensagens curtas como ${CFG.remetente}${existe.length ? '' : ' (este número nunca conversou com você: apresente-se em poucas palavras na primeira frase — "aqui é o David, da Place2u")'}, sem citar que ele "sumiu" ou perdeu: (1) ATENÇÃO + INTERESSE: abra com um dado dele que surpreende (faturamento × canal zerado ou travado, o que isso representa por mês) e UMA prova (case/fato real); (2) DESEJO + AÇÃO: a imagem concreta do que muda pra ele em 60 dias e UMA pergunta fácil de responder (sim/não ou uma escolha entre duas coisas) que faça ele falar — a pergunta é obrigatória e vem por último; não ofereça horário ainda. Nada de preço. Use acao "responder". Não preencha agendamento.`;
      let r; try { r = gerar(prompt); } catch (e) { log({ ev: 'erro_geracao', abordagem40k: tel, erro: String(e) }); continue; }
      const sim = SIMULAR || flag('--fila40k-teste');
      log({ ev: 'abordagem40k', nome: lead.Nome, telefone: tel, faturamento: lead.Faturamento, mensagens: r.mensagens, simulado: sim });
      if (sim) { console.log(`\n=== AIDA 40k+ ${lead.Nome} (${lead.Empresa}, ${lead.Faturamento}, ${tel})\n` + r.mensagens.map(m => '  » ' + m).join('\n')); enviados++; continue; }
      if (r.acao !== 'responder' || !r.mensagens?.length) continue;
      let conversaId = existe[0]?.id || null;
      const contactId = d?.contact_id || await garantirContato({ telefone: tel, nome_contato: lead.Nome }).catch(() => null); // sem negócio no CRM: acha o contato pelo telefone ou cria antes do primeiro envio
      await vincularConversa(conversaId, contactId);
      for (const t of r.mensagens.slice(0, 1)) {
        let res; try { res = await crm(conversaId ? { conversa_id: conversaId, texto: t } : { numero_id: numero.id, telefone: tel, contact_id: contactId, texto: t }); } catch (e) { contaErro(e, numero.nome); throw e; }
        conversaId = res?.conversa_id || conversaId; if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(conversaId);
      }
      estado.disparos[tel] = { t: new Date().toISOString(), conversa_id: conversaId, nome: lead.Nome, fila: '40k' }; estado.envios.push({ t: Date.now(), conversa_id: conversaId }); enviados++; salvar();
      await planilha({ tipo: 'conversa', nome: lead.Nome, telefone: tel, conversa_id: conversaId, acao: 'aida-40k', case: r.case_usado, linhas: r.mensagens.slice(0, 2).map(t => ({ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto: t })) });
    } catch (e) { log({ ev: 'erro_abordagem40k', telefone: tel, erro: String(e).slice(0, 200) }); if (/→ 4\d\d/.test(String(e))) { estado.disparos[tel] = { t: new Date().toISOString(), nome: lead.Nome, pulado: String(e).slice(0, 120) }; salvar(); } else break; }
  }
}

// ---------- gatilho: follow-up de quem não respondeu (só conversas que o Oráculo conduz) ----------
// Formato de cada passo da régua (escolhido pela análise de cadência: oferecer horário é o que mais vira agendamento; áudio e texto curto, o que mais traz resposta).
// Régua de pausas (sem ficar em cima): cada toque é diferente e o último encerra.
/** Toques da régua sem IA: modelos curtos com o nome e, no toque de valor, um case real do nicho (busca, sem gerar texto). */
function toqueRegua(passo, ctx, conv, msgs) {
  const nm = primeiroNomeDe(ctx.nome || conv.nome_contato), nome = /^[A-Za-zÀ-ú]{2,15}$/.test(nm) ? nm : '', oi = nome ? `${nome}, ` : '';
  const k = (conv.id.charCodeAt(0) + passo.toString().length) % 2;
  if (passo === 'fim') return `${oi}vou pausar nossa conversa por aqui pra não te incomodar. Quando quiser retomar, é só me responder que a gente continua de onde parou. Boas vendas!`;
  if (passo === 0) return [`${oi}conseguiu ver minha última mensagem? Fico no aguardo pra gente seguir.`, `${oi}ficou alguma dúvida do que a gente conversou? Me conta que eu te ajudo.`][k];
  const txt = msgs.filter(m => m.direcao === 'entrada').map(m => m.conteudo || '').join(' '), [c] = escolherCases(txt, ctx.campos?.['Nicho em que atua'] || '', '', 1);
  if (c && c.oficial && !c.alerta && /\d/.test(c.resultado || '')) return `${oi}lembrei de ti: um cliente nosso de ${c.nicho.toLowerCase()} ${/shopee|amazon|tiktok/i.test(c.canal) ? 'na' : 'no'} ${c.canal} foi ${c.resultado}. Faz sentido olhar um caminho parecido pra tua loja?`;
  return `${oi}se fizer sentido, o especialista olha o teu caso em 15 minutos, sem compromisso. Quer que eu veja um horário?`;
}
const PAUSA_PASSO = {
  0: 'PASSO 1 (1 dia de silêncio): UMA frase leve retomando o ponto exato da conversa, sem cobrança, terminando numa pergunta fácil de responder. Nada de horário.',
  1: 'PASSO 2 (mais 2 dias): entregue UMA coisa útil para o caso dele (um insight do nicho ou meia frase de case real) e pergunte se faz sentido olhar isso com o especialista. Sem pressa.',
  fim: 'ÚLTIMO PASSO (mais 3 dias): mensagem curta e elegante de encerramento: diga que vai pausar a conversa por aqui para não incomodar e que, quando ele quiser retomar, é só responder. Sem culpa, sem pressão, sem horário.',
};
const CADENCIA_PASSO = {
  1: 'PASSO D1: mensagem CURTA (até 160 caracteres) retomando o ponto exato da conversa, terminando numa pergunta fácil de responder.',
  3: 'PASSO D3: ofereça 2 horários concretos para os 15 minutos com o especialista (escolha entre duas opções). Curto e direto.',
  5: 'PASSO D5: traga UMA prova do mesmo nicho/canal (case real pelo nome) em 1 a 2 frases e pergunte se faz sentido para o caso dele.',
  8: 'PASSO D8: entregue algo útil sem pedir nada (uma dica prática ou a conta que ajuda no caso dele) e termine oferecendo 2 horários.',
  12: 'PASSO D12 (último da régua): mensagem leve de porta aberta: diga que não vai mais insistir por aqui e que, quando ele quiser retomar, é só responder. Sem culpa, sem pressão.',
};
async function followups() {
  if (estado.risco.nivel) return;
  const h = agoraSP().getHours(), dow = agoraSP().getDay();
  if (h < 6 || h >= 20 || !janelaEm(agoraSP())) return; // follow-up todos os dias, das 9h às 20h, dentro da janela de envio (domingo liberado pelo David em 15/11)
  if (!SIMULAR && Date.now() - (estado.ultimo_followup || 0) < CFG.tickMin * 60_000) return; // varredura a cada N min (a simulação sempre olha)
  const corteHumano = new Date(Date.now() - CFG.followupHumanoH * 3600_000).toISOString();
  const convs = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,ultima_mensagem_em,aguardando_resposta_desde&status=in.(aberta,aguardando)&aguardando_resposta_desde=is.null&ultima_mensagem_em=lte.${corteHumano}&ultima_mensagem_em=gte.${new Date(Date.now() - 13 * 864e5).toISOString()}&order=ultima_mensagem_em.desc&limit=300`);
  let enviados = 0; estado.ultimo_followup = Date.now(); salvar();
  if (!SIMULAR && Date.now() - (estado.ultimo_followup_envio || 0) < (+env.FOLLOWUP_GAP_MIN || 20) * 60_000) return; // espaçado: um follow-up a cada FOLLOWUP_GAP_MIN minutos
  estado.followup_espera ||= {}; for (const [k, t] of Object.entries(estado.followup_espera)) if (t < Date.now()) delete estado.followup_espera[k];
  const telsRodada = new Set(); // a mesma pessoa em duas conversas (números nossos diferentes) recebe um follow-up só
  for (const conv of convs) {
    try {
      if (enviados >= CFG.followupLote) break;
      if (SO_UMA && conv.id !== SO_UMA) continue;
      if (estado.agendados[conv.id] || estado.vendas?.[conv.id]) continue; // já tem reunião marcada ou venda em curso/paga
      if (optOutado(conv.telefone)) continue; // pediu para parar
      if (estado.pausas?.[conv.id]) continue; // pediu para falar depois: volta no prazo combinado (retomarPausadas)
      if (estado.followup_espera?.[conv.id]) continue; // o ritmo segurou há pouco: tenta de novo mais tarde
      { const gio = await numeroGiovanna(); if (gio && conv.numero_id === gio.id) continue; } // conversas da Giovanna têm o ritmo dela
      let f = estado.followups[conv.id] || { n: 0, t: 0 };
      if (f.n >= CFG.cadenciaIntervalos.length || Date.now() - f.t < CFG.followupH * 3600_000) continue; // régua de pausas (CADENCIA_INTERVALOS=1,2,3)
      const msgs = (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=40`)).reverse();
      const ult = msgs[msgs.length - 1];
      if (!ult || ult.direcao !== 'saida') continue;
      if (f.t && msgs.some(m => m.direcao === 'entrada' && Date.parse(m.enviada_em) > f.t)) f = { n: 0, t: 0 }; // ele respondeu depois do último toque: a régua recomeça
      const minha = ehMinha(ult);
      if (minha && Date.now() - new Date(ult.enviada_em) < CFG.followupH * 3600_000) continue; // do Oráculo: espera FOLLOWUP_H
      if (!minha && Date.now() - new Date(ult.enviada_em) < CFG.followupHumanoH * 3600_000) continue; // do time: espera FOLLOWUP_HUMANO_H
      if (!msgs.some(m => m.direcao === 'entrada' && m.tipo === 'texto' || m.tipo === 'audio')) continue; // lead nunca falou nada
      // régua de pausas: o lead parou de responder → espera 1 dia, toca; espera 2 dias, toca; espera 3 dias, encerra com elegância e arquiva
      const INT = CFG.cadenciaIntervalos, passoCad = f.n, diaD = Math.round((Date.now() - new Date(ult.enviada_em)) / 864e5);
      if (passoCad >= INT.length) continue; // já arquivado
      const tmp = estado.temp?.[conv.id]?.c || 'indefinido';
      if (['frio', 'desqualificado'].includes(tmp) || (tmp === 'indefinido' && passoCad >= 1)) { // sem sinal de que vai agendar: não insiste, arquiva em silêncio
        if (Date.now() - new Date(ult.enviada_em) < (INT[passoCad] * 24 - 2) * 3600_000) continue;
        (estado.arquivados ||= {})[conv.id] = { t: Date.now(), motivo: `sem sinal (${tmp})` }; estado.followups[conv.id] = { n: INT.length, t: Date.now(), tel: normTel(conv.telefone) }; salvar();
        try { await PATCH(`whatsapp_conversas?id=eq.${conv.id}`, { status: 'encerrada' }); } catch { } log({ ev: 'lead_arquivado', conversa: conv.id, nome: conv.nome_contato, motivo: tmp, silencioso: true }); continue; }
      if (Date.now() - new Date(ult.enviada_em) < (INT[passoCad] * 24 - 2) * 3600_000) continue; // ainda dentro da pausa
      const stepN = Math.max(f.n, passoCad), vsTel = variantesTel(normTel(conv.telefone));
      if (vsTel.some(v => telsRodada.has(v)) || Object.entries(estado.followups).some(([id, x]) => id !== conv.id && x.tel && vsTel.includes(x.tel) && Date.now() - x.t < CFG.followupH * 3600_000)) continue;
      vsTel.forEach(v => telsRodada.add(v));
      if (funilDaConversa(conv.id)) continue; // retomada do funil nos últimos 14 dias: a régua manda, com ou sem resposta (sem horário por cima)
      { const en = estado.ensino?.[conv.id]; if (en && !en.pulo && Date.now() - en.t < 3 * 864e5) continue; } // recebeu micro-aula há menos de 3 dias: a aula é o toque do período
      const lim = podeEnviar(conv.id); if (lim) { log({ ev: 'pulo_' + lim, conversa: conv.id }); continue; }
      const horas = Math.round((Date.now() - new Date(ult.enviada_em)) / 3600_000);
      const ctx = await contextoLead(conv); if (categoriaLead(ctx) !== 'sdr') { log({ ev: 'regua_pulada', conversa: conv.id, categoria: categoriaLead(ctx) }); continue; }
      const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
      const ultimoPasso = stepN === CFG.cadenciaIntervalos.length - 1;
      const extra = `${PAUSA_PASSO[ultimoPasso ? 'fim' : stepN] || ''}\nMODO FOLLOW-UP (${diaD} dia(s) de silêncio, toque ${f.n + 1} de ${CFG.cadenciaIntervalos.length}): a última mensagem é ${minha ? 'SUA' : 'do time (humano, aparece como PLACE2U)'} e o lead está em silêncio há ${horas}h, sem reunião marcada. Escreva 1 mensagem curta (no máximo 2) retomando o ponto onde a conversa parou, sem repetir o que você já disse e sem cobrar, conduzindo pelo SPIN conforme o toque: ${f.n === 0 ? 'toque 1 = pergunta de PROBLEMA (o que mais trava hoje nas vendas dele, com base no que ele já contou)' : f.n === 1 ? 'toque 2 = pergunta de IMPLICAÇÃO (o que esse problema já custa: vendas perdidas, margem, tempo, a temporada de fim de ano passando)' : 'toque 3+ = pergunta de NECESSIDADE (como seria resolver isso; o que mudaria se tivesse um caminho claro) e convide para uma conversa com o especialista perguntando QUAL DIA E HORÁRIO fica bom pra ele'}. Faça ele QUERER a reunião; não empurre horário pronto. Só ofereça os dois horários acima se ele já disse que quer conversar. ${f.n + 1 >= CFG.maxFollowups ? 'Este é o último follow-up: deixe a porta aberta com leveza ("se não for o momento, sem problema; fico por aqui") e ainda assim dê os horários.' : ''} Use acao "responder". Não preencha agendamento.`;
      let r; if (CFG.followupIA) { try { r = gerar(montarPrompt(conv, ctxPrompt, msgs, extra)); } catch (e) { log({ ev: 'erro_geracao', conversa: conv.id, erro: String(e) }); continue; } }
      else r = { acao: 'responder', mensagens: [toqueRegua(ultimoPasso ? 'fim' : stepN, ctx, conv, msgs)], case_usado: null }; // automação: modelo pronto, sem IA
      log({ ev: 'followup', n: f.n + 1, dia: diaD, conversa: conv.id, nome: conv.nome_contato, horas, acao: r.acao, mensagens: r.mensagens, simulado: SIMULAR });
      if (SIMULAR) { console.log(`\n=== FOLLOW-UP ${f.n + 1} ${conv.nome_contato} (${conv.telefone}, ${horas}h em silêncio)\n` + r.mensagens.map(m => '  » ' + m).join('\n')); continue; }
      if (r.acao !== 'responder' || !r.mensagens?.length) continue;
      await enviar(conv, r.mensagens.map(x => x.trim()).filter(Boolean).slice(0, 1), 'proativo'); enviados++; estado.ultimo_followup_envio = Date.now(); enfileirarAudio(conv, r.mensagens[0], r);
      estado.followups[conv.id] = { n: stepN + 1, t: Date.now(), dia: diaD, tel: normTel(conv.telefone) }; salvar();
      if (ultimoPasso) { (estado.arquivados ||= {})[conv.id] = { t: Date.now(), motivo: 'régua de pausas concluída sem resposta' }; salvar(); try { await PATCH(`whatsapp_conversas?id=eq.${conv.id}`, { status: 'encerrada' }); } catch (e) { log({ ev: 'erro_arquivar', conversa: conv.id, erro: String(e).slice(0, 150) }); }
        anotar(conv, 'Conversa arquivada pelo Oráculo: 3 toques sem resposta (pausas de 1, 2 e 3 dias). Se o lead escrever, ela volta sozinha.', { chave: `arquivo|${conv.id}|${Date.now()}` }); log({ ev: 'lead_arquivado', conversa: conv.id, nome: conv.nome_contato }); }
      await planilha({ tipo: 'conversa', nome: conv.nome_contato, telefone: conv.telefone, conversa_id: conv.id, acao: `follow-up D${diaD} (${stepN + 1}º da régua)`, case: r.case_usado, linhas: r.mensagens.slice(0, 2).map(t => ({ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto: t })) });
      const lf = leadDaFila(conv.telefone); if (lf) await planilha({ tipo: 'toque', toque: f.n + 2, telefone: conv.telefone, id_crm: lf['ID CRM'], nome: lf.Nome, empresa: lf.Empresa, mensagem: r.mensagens.slice(0, 2).join('\n'), quem: CFG.remetente.split(',')[0] });
    } catch (e) { if (e.ritmo) { estado.followup_espera[conv.id] = Date.now() + 2 * 3600_000; salvar(); } log({ ev: 'erro_followup', conversa: conv.id, erro: String(e) }); }
  }
}


// ---------- lead ocupado: pausa a conversa e volta no prazo combinado ----------
estado.pausas ||= {}; // conversa -> { desde, ate, motivo }
const OCUPADO = /(to|tô|estou|estamos|ando)\s+(muito\s+)?(ocupad|corrid|em reuni|dirigindo|trabalhando|atendendo|sem tempo)|agora n[aã]o (d[aá]|posso|consigo)|n[aã]o (posso|consigo) (falar|conversar|agora)|me (chama|fala|liga|procura) (mais tarde|depois|amanh[aã]|outro dia|semana que vem)|(mais tarde|depois) (eu )?(te )?(falo|chamo|retorno|respondo)|sem tempo (agora|hoje)/i;
function ateDaPausa(horas) { // espera em horas, ajustada para voltar em horário comercial (segunda a sexta, 9h às 19h)
  let t = Date.now() + Math.min(Math.max(+horas || 24, 2), 96) * 3600_000;
  for (let i = 0; i < 8; i++) { const l = new Date(new Date(t).toLocaleString('en-US', { timeZone: TZ })), h = l.getHours(), dow = l.getDay(); if (dow >= 1 && dow <= 5 && h >= 9 && h < 19) break; t += (h >= 19 || dow === 0 || dow === 6 ? 24 - h + 9 : 9 - h) * 3600_000; }
  return t;
}
async function retomarPausadas() { // quando o prazo da pausa vence, volta à conversa pelo ponto onde parou
  if (estado.risco.nivel || MODO_MANUAL) return;
  const sp = agoraSP(), h = sp.getHours(); if (h < 9 || h >= 19 || !janelaEm(sp)) return;
  const devidas = Object.entries(estado.pausas).filter(([, p]) => p.ate <= Date.now()); let n = 0;
  for (const [cid, pz] of devidas) {
    if (n >= 2) break;
    try {
      const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status&id=eq.${cid}`);
      if (!conv || conv.status !== 'aberta' || optOutado(conv.telefone) || estado.agendados[cid]) { delete estado.pausas[cid]; salvar(); continue; }
      const msgs = (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${cid}&order=enviada_em.desc&limit=40`)).reverse(), ult = msgs[msgs.length - 1];
      if (!ult || ult.direcao === 'entrada') { delete estado.pausas[cid]; salvar(); continue; } // ele voltou a falar: o fluxo normal assume
      if (!podeEnviarAgora('proativo')) break;
      conv.viaOutro = !!(conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open');
      const ctx = await contextoLead(conv); const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
      const extra = `MODO RETOMADA: o lead disse que estava ocupado (${pz.motivo || 'sem tempo'}) e você combinou voltar agora. Escreva 1 mensagem curta (no máximo 2 frases) retomando exatamente o ponto onde pararam, sem cobrar e sem repetir o que já disse; pergunte se agora é um bom momento e, se não for, ofereça outro horário. Use acao "responder". Não preencha agendamento.`;
      const r = gerar(montarPrompt(conv, ctxPrompt, msgs, extra)); const txts = (r.mensagens || []).map(x => x.trim()).filter(Boolean).slice(0, 1);
      log({ ev: 'retomada_pausa', conversa: cid, nome: conv.nome_contato, motivo: pz.motivo, mensagens: txts }); if (!txts.length) { delete estado.pausas[cid]; salvar(); continue; }
      await enviar(conv, txts, 'proativo'); enfileirarAudio(conv, txts[0], r); delete estado.pausas[cid]; estado.followups[cid] = { n: estado.followups[cid]?.n || 0, t: Date.now() }; salvar(); n++;
    } catch (e) { if (!e.ritmo) log({ ev: 'erro_retomada_pausa', conversa: cid, erro: String(e).slice(0, 150) }); }
  }
}

// ---------- confirmar durante o dia todas as reuniões marcadas (pelo Oráculo e pelas outras SDR do CRM) ----------
// Prioridade: não espera cota (sai pela fila única, pelo número reserva se o da conversa caiu). Com informação do lead (campos do CRM ou conversa),
// a mensagem retoma a dor dele e vai com um card feito por código (dia, hora, especialista, "na pauta" e "você sai com"); sem informação, mensagem e card diretos.
// Se a conversa revelar dor/objetivo/faturamento e o negócio estiver com esses campos vazios, preenche o CRM.
const SCHEMA_CONF = JSON.stringify({ type: 'object', additionalProperties: false, properties: {
  mensagem: { type: 'string', description: 'confirmação no WhatsApp, até ~380 caracteres: dia, hora e especialista exatos, 1 frase retomando a dor DELE (nas palavras dele) e o que ele ganha com os 15 min, terminando com pedido de OK ou de outro horário. Sem travessão, sem preço' },
  pauta: { type: 'string', description: 'a dor dele em até 60 caracteres para o card (ex.: "Vendas paradas na Shopee mesmo com estoque")' },
  ganho: { type: 'string', description: 'o que ele leva da conversa, até 70 caracteres, sem prometer resultado (ex.: "Os 3 ajustes que fazem teu anúncio vender")' },
  crm: JSON.parse(SCHEMA).properties.crm,
}, required: ['mensagem', 'pauta', 'ganho', 'crm'] });
estado.confirmados_dia ||= {}; // atividade -> { t, conversa }
async function confirmarReunioesDoDia(previa = false) { // previa: só lista quem receberia, sem enviar nem gravar
  if (!previa && (estado.risco.nivel || MODO_MANUAL)) return;
  const sp = agoraSP(), h = sp.getHours(); if (!previa && (h < 8 || h >= 18 || !janelaEm(sp))) return;
  if (!previa && Date.now() - (estado.ultima_confirmacao_dia || 0) < 10 * 60_000) return; if (!previa) estado.ultima_confirmacao_dia = Date.now();
  for (const [k, v] of Object.entries(estado.confirmados_dia)) if (Date.now() - v.t > 3 * 864e5) delete estado.confirmados_dia[k];
  const de = new Date(Date.now() + 45 * 60_000).toISOString(), ate = new Date(Date.now() + 30 * 3600_000).toISOString();
  const acts = await GET(`activities?select=id,title,date_time,responsible,contact_id,deal_id&type=eq.meeting&status=eq.pending&date_time=gte.${de}&date_time=lte.${ate}&order=date_time.asc&limit=60`);
  const doOraculo = Object.fromEntries(Object.values(estado.reunioes).map(r => [r.atividade, r])); const motivos = {}, mot = m => { motivos[m] = (motivos[m] || 0) + 1; }; let n = 0;
  const hojeSP = diaSP(Date.now()), amanhaSP = diaSP(Date.now() + 864e5);
  for (const a of acts) {
    if (n >= CFG.confMaxRodada) break;
    try {
      if (estado.confirmou[a.id]) { mot('lead_ja_confirmou'); continue; }
      const rr = doOraculo[a.id], recente = rr && ['d1', 'h2', 'm30'].some(k => rr.enviados?.[k] && Date.now() - new Date(rr.enviados[k]) < 20 * 3600_000);
      if (estado.confirmados_dia[a.id] || recente || !a.contact_id) { mot(estado.confirmados_dia[a.id] ? 'ja_confirmada' : recente ? 'oraculo_ja_lembrou' : 'sem_contato'); continue; } // as do Oráculo só entram se o lembrete d1/h2/m30 não saiu
      const diaA = diaSP(new Date(a.date_time).getTime()), horaA = +new Date(a.date_time).toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false });
      if (diaA === amanhaSP && !(h >= 16 && horaA < 12)) { mot('amanha_so_de_tarde'); continue; } // de amanhã: só a de manhã cedo, confirmada na tarde anterior
      if (diaA !== hojeSP && diaA !== amanhaSP) { mot('fora_do_dia'); continue; }
      const [ct] = await GET(`contacts?select=id,name,phone&id=eq.${a.contact_id}`); if (!ct?.phone) { mot('sem_telefone'); continue; }
      let tel = String(ct.phone).replace(/\D/g, ''); if (!tel.startsWith('55')) tel = '55' + tel; if (!/^55\d{10,11}$/.test(tel) || ehFoneCloser(tel) || optOutado(tel)) { mot('telefone_invalido_ou_optout'); continue; }
      if (!previa && !podeEnviarAgora('confirmacao')) { mot('fora_do_horario'); break; } // confirmação é prioridade: não espera cota
      const primeiro = (ct.name || '').trim().split(/\s+/)[0], closer = (a.responsible || 'nosso especialista').split(' ')[0], quando = new Date(a.date_time).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).replace(':00', 'h').replace(':', 'h');
      const dia = diaA === hojeSP ? 'hoje' : 'amanhã', texto = `${primeiro ? primeiro + ', ' : ''}passando pra confirmar nossa conversa ${dia} às ${quando} com ${closer}, nosso especialista. Segue de pé pra você? Se precisar mudar o horário, me fala por aqui que eu ajusto.`;
      const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,aguardando_resposta_desde&telefone=in.(${variantesTel(tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
      if (previa) { console.log(`  » ${ct.name} (${tel}) · reunião ${new Date(a.date_time).toLocaleString('pt-BR', { timeZone: TZ })} com ${a.responsible}${conv?.aguardando_resposta_desde ? ' · PULA: ele falou por último' : ''}\n    ${texto}`); n++; continue; }
      if (conv?.aguardando_resposta_desde) { mot('lead_falou_por_ultimo'); continue; } // ele falou por último: o fluxo normal responde primeiro
      if (conv && estado.envios.some(e => e.conversa_id === conv.id && e.t > Date.now() - 60 * 60_000)) { mot('falei_ha_menos_de_1h'); continue; } // já falei com ele há pouco
      estado.confirmados_dia[a.id] = { t: Date.now(), conversa: conv?.id || null }; salvar(); // marca antes de enviar: nunca repete
      let pers = null; // personalização: campos do negócio + conversa; sem informação, vai o texto direto
      try {
        const cfv = a.deal_id ? await GET(`custom_field_values?select=value,custom_fields(name)&entity_id=eq.${a.deal_id}`).catch(() => []) : [];
        const campos = {}; for (const v of cfv) if (v.value && v.custom_fields?.name) campos[v.custom_fields.name] = Array.isArray(v.value) ? v.value.join(', ') : String(v.value);
        const msgsL = conv ? (await GET(`whatsapp_mensagens?select=id,direcao,tipo,conteudo,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=14`)).reverse() : [];
        const falas = msgsL.filter(m => m.direcao === 'entrada' && (m.conteudo || estado.transcricoes[m.id]));
        if (campos.DOR || campos.Objetivos || falas.length >= 2) {
          const prompt = `## MODO CONFIRMAÇÃO DE REUNIÃO (escreva como ${CFG.remetente.split(',')[0]}, da Place2u)\nReunião: ${dia} às ${quando} com ${closer}, especialista da Place2u (15 minutos, online).\nLead: ${ct.name}\n\n## Campos do negócio no CRM\n${Object.entries(campos).map(([k, v]) => `- ${k}: ${String(v).slice(0, 300)}`).join('\n') || '- vazios'}\n\n## Conversa (mais antiga → mais recente)\n${msgsL.map(m => `${m.direcao === 'entrada' ? 'LEAD' : 'PLACE2U'}: ${(m.tipo === 'audio' ? '[áudio] ' + (estado.transcricoes[m.id] || '') : (m.conteudo || '[' + m.tipo + ']')).slice(0, 300)}`).join('\n') || '(sem conversa)'}\n\nEscreva a confirmação retomando a dor DELE e preencha o bloco crm só com o que a conversa ou os campos revelam (null no resto). Responda só o JSON.`;
          pers = await gerarA(prompt, { schema: SCHEMA_CONF });
        }
      } catch (e) { log({ ev: 'erro_confirmacao_personalizada', atividade: a.id, erro: String(e).slice(0, 150) }); }
      const textoFinal = pers?.mensagem ? semTravessao(pers.mensagem) : texto;
      let convId = conv?.id || null;
      if (conv) { conv.viaOutro = !!(conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open'); await enviar(conv, [textoFinal], 'confirmacao'); enfileirarAudio(conv, textoFinal); }
      else { const nm = await numeroParaNova(); const res = await crm({ numero_id: nm.id, telefone: tel, contact_id: ct.id, texto: textoFinal }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; convId = res?.conversa_id || res?.conversa?.id || null; marcarEnvio(convId || ct.id, 'confirmacao'); }
      try { if (convId && CFG.cardAgenda) { const arq = path.join(RECORTES, `confirmacao-${a.id.slice(0, 8)}-${Date.now()}.png`), diaCard = `${dia === 'hoje' ? 'Hoje' : 'Amanhã'}, ${diaCurto(a.date_time).toLowerCase()}`; // card da confirmação (código: dados exatos)
        const rc = await spawnA(PY, ['-I', path.join(HERE, 'confirmacao_card.py'), arq, primeiro || '', diaCard, horaCurta(a.date_time), closer, String(pers?.pauta || '').slice(0, 90), String(pers?.ganho || '').slice(0, 100)], { timeout: 60_000 });
        if (rc.status === 0) { await enviarMidia(convId, arq, ''); marcarImagem(convId); } else log({ ev: 'erro_card_confirmacao', erro: (rc.stderr || '').slice(-200) }); } } catch (e) { log({ ev: 'erro_card_confirmacao', atividade: a.id, erro: String(e).slice(0, 150) }); }
      if (pers?.crm && conv && Object.values(pers.crm).some(v => v && (!Array.isArray(v) || v.length))) { try { const ctx = await contextoLead(conv); await atualizarCRM(conv, ctx, { crm: pers.crm, agendamento: null }); } catch (e) { log({ ev: 'erro_crm_confirmacao', atividade: a.id, erro: String(e).slice(0, 150) }); } } // ficha do negócio: preenche o que a conversa revelou
      log({ ev: 'confirmacao_dia', atividade: a.id, lead: ct.name, closer: a.responsible, quando: a.date_time, personalizada: !!pers?.mensagem, pauta: pers?.pauta || undefined }); n++;
    } catch (e) { if (!e.ritmo) log({ ev: 'erro_confirmacao_dia', atividade: a.id, erro: String(e).slice(0, 150) }); }
  }
  if (!previa) log({ ev: 'confirmacoes_rodada', candidatas: acts.length, enviadas: n, motivos });
}


// ---------- pós-reunião: acompanhamento educativo de quem já fez a reunião e está em negociação ----------
// Ensina a precificar (quem não sabe a conta) e explica os pilares (quem não tem noção), retoma o ponto onde a conversa parou; nunca "vamos fechar". Playbook em docs/playbook-pos-reuniao.md
estado.pos_reuniao ||= {}; // atividade -> { n, t, conversa, nivel }
const POS_DIAS = [1, 4, 9, 14], POS_OBJETIVO = ['retomar o ponto exato onde a reunião parou usando a DOR e a explicação que o closer registrou no CRM (campos dor, objetivos, justificativa, resumo, objeção). Se existirem, abra com "Sabia que…" ligando a dor dele ao framework certo (funil de Ads, formação de preço, BCG/Ansoff, ciclo financeiro, P.L.A.C.E. ou AIDA), peça imagem_ia tipo framework com a etapa dele destacada, explique em 2 ou 3 frases e pergunte qual dúvida ficou. Se o CRM não tiver a dor, pergunte uma coisa só sobre ela', 'continuar o ensino: o passo seguinte da precificação ou o próximo pilar, resolvendo a dúvida pendente', 'ângulo novo: exemplo com a conta dele ou um case do nicho (situação, ação, número, só dos cases da lista) e ofereça o especialista para a dúvida que sobrou', 'descobrir por que não avançou: pergunte com leveza e sem cobrança o que pesou mais, oferecendo opções curtas (preço, momento, sócio ou decisor, dúvida técnica, outra proposta, outro) e peça uma palavra só. Se ele responder, preencha objecao com o motivo e a conversa vira viva; encerre com a porta aberta'];
async function feedbackReuniao(previa = false) { // toda reunião realizada: pergunta ao lead como foi e se a expectativa ficou alinhada (uma vez por reunião)
  if (!previa && (estado.risco.nivel || MODO_MANUAL || CFG.feedbackReuniao === false)) return;
  const sp = agoraSP(), h = sp.getHours(), dow = sp.getDay(); if (!previa && (dow === 0 || h < 9 || h >= 22 || !janelaEm(sp))) return;
  if (!previa && Date.now() - (estado.ultimo_feedback || 0) < 4 * 60_000) return; if (!previa) estado.ultimo_feedback = Date.now();
  estado.feedback ||= {}; // atividade -> { t, contato, closer }
  const acts = await GETTodos(`activities?select=id,date_time,responsible,contact_id,deal_id,result&type=eq.meeting&status=eq.done&date_time=gte.${new Date(Date.parse(PONTO_ZERO) - 7 * 864e5).toISOString()}&date_time=lte.${new Date(Date.now() - 2 * 3600_000).toISOString()}&order=date_time.desc`);
  const motivos = {}, mot = m => { motivos[m] = (motivos[m] || 0) + 1; }, jaCt = new Set(Object.values(estado.feedback).map(x => x.contato)); let n = 0;
  for (const a of acts) {
    if (n >= 3) break;
    try {
      if (estado.feedback[a.id]) { mot('ja_perguntado'); continue; }
      if (!a.contact_id || /cancel|no.?show|n[aã]o compareceu|n[aã]o atendeu|remarc/i.test(a.result || '')) { mot('sem_contato_ou_nao_aconteceu'); continue; }
      if (jaCt.has(a.contact_id)) { estado.feedback[a.id] = { t: Date.now(), contato: a.contact_id, repetido: true }; mot('lead_ja_respondeu_sobre_outra_reuniao'); continue; } // segunda reunião do mesmo lead: não pergunta de novo
      const [ct] = await GET(`contacts?select=id,name,phone&id=eq.${a.contact_id}`); if (!ct?.phone) { mot('sem_telefone'); continue; }
      const closer = primeiroNomeDe(a.responsible) || 'nosso especialista', nome = nomeValido(ct.name) ? primeiroNomeDe(ct.name) + ', ' : '';
      const texto = `${nome}aqui é o ${CFG.remetente.split(',')[0]}, da Place2u. Queria saber de ti: como foi a reunião com ${/^david/i.test(closer) ? 'a gente' : 'o ' + closer}? Ficou claro o que a gente entrega e isso bate com o que tu precisa hoje? Pode ser sincero, tua resposta me ajuda a melhorar.`.replace('o Amanda', 'a Amanda').replace('o Gabriela', 'a Gabriela').replace('o Rayssa', 'a Rayssa').replace('o Julia', 'a Julia');
      if (previa) { console.log(`  » ${ct.name} · reunião ${new Date(a.date_time).toLocaleDateString('pt-BR', { timeZone: TZ })} com ${a.responsible}`); n++; continue; }
      if (!podeEnviarAgora('feedback')) { mot('sem_vez_no_ritmo'); break; }
      const ok = await enviarAoContato(ct, texto, 'feedback'); if (!ok) { mot('sem_vez_optout_ou_lead_falou_por_ultimo'); continue; }
      estado.feedback[a.id] = { t: Date.now(), contato: a.contact_id, closer: a.responsible }; jaCt.add(a.contact_id); salvar(); n++;
      log({ ev: 'feedback_reuniao', atividade: a.id, lead: ct.name, closer: a.responsible });
      await notaAtividade(a.id, `🗣️ Perguntei ao lead como foi a reunião e se a expectativa ficou alinhada (${new Date().toLocaleString('pt-BR', { timeZone: TZ })}).`).catch(() => {});
    } catch (e) { if (!e.ritmo) log({ ev: 'erro_feedback', atividade: a.id, erro: String(e).slice(0, 150) }); }
  }
  if (previa) console.log(`  reuniões realizadas na janela: ${acts.length} · motivos de quem ficou de fora: ${JSON.stringify(motivos)}`); else if (n || Object.keys(motivos).some(k => k !== 'ja_perguntado')) log({ ev: 'feedback_rodada', enviados: n, motivos });
}
async function ensinoCadencia(previa = false) { // cadência de ensino: leva cada lead por uma trilha de frameworks (1 micro-aula por dia), inclusive quem já fez reunião; o lead só aprende, ninguém vende nada
  if (!previa && (estado.risco.nivel || MODO_MANUAL || !CFG.ensino)) return;
  const sp = agoraSP(), h = sp.getHours(), dow = sp.getDay(); if (!previa && (dow === 0 || dow === 6 || h < 9 || h >= 22 || !janelaEm(sp))) return;
  if (!previa && Date.now() - (estado.ultimo_ensino || 0) < 2 * 60_000) return; if (!previa) estado.ultimo_ensino = Date.now();
  estado.ensino ||= {}; const hoje = diaSP(Date.now()), feitosHoje = Object.values(estado.ensino).filter(x => diaSP(x.t || 0) === hoje).length; if (!previa && feitosHoje >= CFG.ensinoMaxDia) return;
  let combos = []; try { combos = JSON.parse(lerArq(path.join(CONH, 'frameworks-combos.json')) || '[]'); } catch { return; } if (!combos.length) return;
  const reunioes = new Set((await GETTodos(`activities?select=contact_id,result&type=eq.meeting&status=eq.done&date_time=gte.${new Date(Date.now() - 45 * 864e5).toISOString()}`)).filter(a => !/cancel|no.?show|n[aã]o compareceu|n[aã]o atendeu/i.test(a.result || '')).map(a => a.contact_id));
  const convs = await GET('whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,aguardando_resposta_desde,ultima_mensagem_em&status=in.(aguardando,aberta,encerrada)&aguardando_resposta_desde=is.null&order=ultima_mensagem_em.desc&limit=800'); // aguardando = a bola está com o lead; encerrada só entra quem já fez reunião
  const etN = await etapasNutricao(), negoc = new Map((etN.length ? await GETTodos(`deals?select=id,contact_id,stage_id,responsible&status=eq.open&stage_id=in.(${etN.map(e => e.id).join(',')})`) : []).map(d => [d.contact_id, d])); // negócios em apresentação, proposta ou negociação
  if (previa) console.log(`  conversas com a bola conosco: ${convs.length} · reunião feita (45 d): ${reunioes.size} · em negociação: ${negoc.size}`);
  const peso = c => negoc.has(c.contact_id) ? 2 : reunioes.has(c.contact_id) ? 1 : 0; convs.sort((a, b) => peso(b) - peso(a)); // negociação primeiro, depois quem já fez reunião
  estado.ensino_espera ||= {}; const ESPERA_H = { sem_negocio_aberto: 24, ja_cliente: 168, atividade_futura: 6, humano_falou_ha_menos_de_3_dias: 12, nao_e_a_conversa_mais_recente_do_lead: 24, mensagem_ha_menos_de_20h: 3, ultima_nao_e_nossa: 2, encerrada_sem_reuniao: 24, pausa_funil_optout_ou_interno: 12 };
  const motivos = {}, mot = m => { motivos[m] = (motivos[m] || 0) + 1; if (convAtual && ESPERA_H[m] && !previa) estado.ensino_espera[convAtual] = Date.now() + ESPERA_H[m] * 3600_000; }, vistosCt = new Set(); let n = 0, convAtual = null; // conversa descartada por motivo lento fica em espera: a próxima varredura não refaz as mesmas consultas
  for (const conv of convs) {
    if (n >= 5 || (!previa && feitosHoje + n >= CFG.ensinoMaxDia)) break;
    try {
      convAtual = conv.id; if ((estado.ensino_espera[conv.id] || 0) > Date.now()) { motivos.em_espera = (motivos.em_espera || 0) + 1; continue; }
      if (!conv.contact_id || vistosCt.has(conv.contact_id)) { mot('contato_repetido_ou_sem_contato'); continue; } vistosCt.add(conv.contact_id);
      if (grupoDaConversa(conv)?.grupo === 'humano') { mot('grupo_sdr_humana'); continue; } // experimento: lead sorteado para a SDR humana não recebe micro-aula do Oráculo
      const st0 = estado.fw_trilha?.[conv.id], en = Object.values(estado.ensino).filter(x => x === estado.ensino[conv.id] || x.contato === conv.contact_id).sort((a, b) => b.t - a.t)[0], dn = negoc.get(conv.contact_id); if (en && Date.now() - en.t < (dn ? 3 * 864e5 : 20 * 3600_000)) { mot(dn ? 'negociacao_intervalo_3_dias' : 'ja_ensinou_hoje'); continue; } // em negociação: 1 micro-aula a cada 3 dias
      const nu = dn && estado.nutricao?.[dn.id]; if (nu && (nu.encerrado || nu.portaAberta || (nu.descanso_ate && Date.now() < nu.descanso_ate) || Date.now() - (nu.t || 0) < 2 * 864e5)) { mot('nutricao_recente_ou_em_descanso'); continue; }
      if (conv.status === 'encerrada' && !reunioes.has(conv.contact_id) && !dn) { mot('encerrada_sem_reuniao'); continue; }
      if (!conv.contact_id || estado.pausas?.[conv.id] || funilDaConversa(conv.id) || optOutado(String(conv.telefone || '').replace(/\D/g, '')) || ehFoneCloser(String(conv.telefone || '').replace(/\D/g, ''))) { mot('pausa_funil_optout_ou_interno'); continue; }
      if (Object.values(estado.pos_reuniao || {}).some(x => x.conversa === conv.id && Date.now() - x.t < 2 * 864e5)) { mot('pos_reuniao_recente'); continue; }
      if (Object.values(estado.feedback || {}).some(x => x.contato === conv.contact_id && !x.repetido && Date.now() - x.t < 2 * 864e5)) { mot('feedback_recente'); continue; }
      const noNum = Object.values(estado.ensino).filter(x => x.numero === conv.numero_id && Date.now() - x.t < 3600_000).length; if (!previa && noNum >= 8) { mot('teto_por_numero_na_hora'); continue; } // no máximo 8 micro-aulas por hora em cada número
      const [ultC] = await GET(`whatsapp_conversas?select=id,aguardando_resposta_desde&contact_id=eq.${conv.contact_id}&order=ultima_mensagem_em.desc&limit=1`); if (ultC && (ultC.id !== conv.id || ultC.aguardando_resposta_desde)) { mot('nao_e_a_conversa_mais_recente_do_lead'); continue; }
      if (estado.agendados?.[conv.id] || (await GET(`activities?select=id&contact_id=eq.${conv.contact_id}&type=in.(meeting,call,follow_up)&status=eq.pending&date_time=gte.${new Date().toISOString()}&limit=1`)).length) { mot('atividade_futura'); continue; }
      if ((await GET(`deals?select=id&contact_id=eq.${conv.contact_id}&status=eq.won&limit=1`)).length) { mot('ja_cliente'); continue; }
      const [d] = await GET(`deals?select=id,status&contact_id=eq.${conv.contact_id}&status=eq.open&limit=1`); if (!d) { mot('sem_negocio_aberto'); continue; }
      const msgs = (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=40`)).reverse(), ult = msgs[msgs.length - 1];
      if (!ult || ult.direcao !== 'saida') { mot('ultima_nao_e_nossa'); continue; }
      if (msgs.some(m => m.direcao === 'saida' && !ehMinha(m) && Date.now() - new Date(m.enviada_em) < 3 * 864e5)) { mot('humano_falou_ha_menos_de_3_dias'); continue; }
      if (Date.now() - new Date(ult.enviada_em) < 20 * 3600_000) { mot('mensagem_ha_menos_de_20h'); continue; }
      conv.viaOutro = !!(conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open');
      const ctx = await contextoLead(conv), { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx; conv.nome_contato ||= ctx.nome || '';
      let resumo = ''; if (dn || reunioes.has(conv.contact_id)) { try { const [mt] = await GET(`activities?select=notes,result,responsible,date_time&contact_id=eq.${conv.contact_id}&type=eq.meeting&status=eq.done&order=date_time.desc&limit=1`); resumo = [mt?.result, mt?.notes, ctx.negocio?.notas].filter(Boolean).join('\n').replace(/\s+\n/g, '\n').slice(0, 1500); } catch {} }
      const texto = norm([resumo, ...Object.values(ctx.campos || {}), ...msgs.filter(m => m.direcao === 'entrada').slice(-6).map(m => m.conteudo || '')].join(' ')), usaAds = /\bads\b|\broas\b|\bacos\b|campanha|anuncio pago|trafego pago/.test(texto);
      const vistos = en?.vistos || [], pendente = c => c.trilha.some(x => !vistos.includes(x)), pelaDor = combos.find(c => { try { return new RegExp(c.regex).test(texto); } catch { return false; } });
      const ordem = [st0 && combos.find(c => c.nome === st0.nome), pelaDor, combos.find(c => c.nome === (usaAds ? 'ads-sem-retorno' : 'margem-aperta')), ...combos].filter(Boolean); // trilha atual, depois a da dor dele, depois as demais: ao terminar um tema, alterna para o próximo
      const casa = ordem.find(pendente); if (!casa) { mot('tudo_ensinado'); continue; }
      const st = st0 && st0.nome === casa.nome ? st0 : { nome: casa.nome, i: -1, h: '', t: 0 }; let prox = st.i + 1; while (prox < casa.trilha.length && vistos.includes(casa.trilha[prox])) prox++; if (prox >= casa.trilha.length) { mot('trilha_concluida'); continue; }
      const arq = casa.trilha[prox], digest = cortarResumo(lerArq(path.join(CONH, 'digest', arq))); if (!digest) { mot('framework_sem_arquivo'); continue; }
      if (previa === true) { console.log(`  » ${conv.nome_contato} · ${dn ? 'EM NEGOCIAÇÃO' : reunioes.has(conv.contact_id) ? 'já fez reunião' : 'sem reunião'}${resumo ? ' · com resumo da reunião' : ''} · trilha ${casa.nome} passo ${prox + 1} de ${casa.trilha.length} (${arq})`); n++; continue; }
      if (!previa && !podeEnviarAgora('ensino')) { const falta = (estado.proximo_envio_em || 0) - Date.now(); if (falta > 0 && falta <= 95_000 && janelaEm(agoraSP())) await new Promise(r => setTimeout(r, falta + 500)); } // só o intervalo entre envios: espera a vez (até ~1,5 min) em vez de desistir
      if (!previa && !podeEnviarAgora('ensino')) { mot('sem_vez_no_ritmo'); estado.ultimo_ensino = Date.now() - 100_000; break; } // teto da hora: tenta de novo em ~20 s
      const extra = `MODO ENSINO (trilha "${casa.nome}", passo ${prox + 1} de ${casa.trilha.length}${dn ? `; ele está em NEGOCIAÇÃO com ${(dn.responsible || 'o especialista').split(' ')[0]}: leia o resumo da reunião abaixo, identifique a dificuldade dele e o nível de consciência (N0 sem noção, N1 vende sem conta, N2 opera com dúvida pontual, N3 técnico) e ensine exatamente o ponto que trava (Ads, ACOS, ROAS, preço ou margem) no nível dele. Não fale de proposta, valor, desconto, condição, prazo de decisão nem pressione; a negociação é do closer` : reunioes.has(conv.contact_id) ? '; ele já fez reunião com a gente, retome com leveza e pergunte como está a situação dele' : ''}).${resumo ? `\n## Resumo da reunião e notas do negócio (INTERNO: use para entender a dor, nunca cite que leu)\n${resumo}\n` : ''} Objetivo: o lead APRENDER e subir o nível de consciência, nunca comprar. Use somente o framework abaixo, só este passo, uma ideia. ${usaAds ? 'Ele já faz Ads: fale de acompanhar o resultado e ir chegando ao ROAS alvo aos poucos, pela margem dele, sem mexer em tudo de uma vez. ' : ''}Abra DIRETO com "Sabia que…" (sem "opa, tudo certo?", sem "fiquei pensando", sem saudação longa) ligado ao caso dele (usa a dor, o nicho e o que ele já disse), explique em 2 ou 3 frases curtas, proponha o exercício de 5 minutos e termine com UMA pergunta. Se ajudar, peça imagem_ia tipo framework. Escreva 1 mensagem, até ~500 caracteres, na voz do David (tu, pra, tá, sem travessão), em tom de afirmação ("faça isso", "pega o produto X e calcula"), sem falar de ti em primeira pessoa, e termine com UMA única pergunta simples e aberta. Pode ensinar os degraus ou passos do framework juntos se ficarem curtos. Use acao "responder". Não preencha agendamento, não fale de valor, serviço, proposta, condição nem convide pra reunião; NUNCA mande planilha, arquivo ou link. Dê o passo a passo em texto. Pode dizer que dá pra chegar a bons resultados, nunca garantir. Se citar prova de resultado, use UM case da lista de cases do prompt (mesmo nicho ou mesmo canal), com o nome do cliente e só os números que estão escritos nele; sem case parecido, não cite número nenhum.\n\n## Framework deste passo (${arq})\n${digest}`;
      const r = gerar(montarPrompt(conv, ctxPrompt, msgs, extra)); const txts = (r.mensagens || []).map(x => x.trim()).filter(Boolean).slice(0, 1);
      if (previa) { console.log(`\n=== ${conv.nome_contato} · ${dn ? 'negociação' : 'reunião feita'} · ${casa.nome} passo ${prox + 1} (${arq})\n${txts.join('\n')}${r.imagem_ia?.pedido ? '\n[imagem: ' + r.imagem_ia.pedido.slice(0, 160) + ']' : ''}`); n++; continue; }
      if (r.acao !== 'responder' || !txts.length) { estado.ensino[conv.id] = { ...(estado.ensino[conv.id] || {}), t: Date.now(), contato: conv.contact_id, pulo: true }; salvar(); log({ ev: 'ensino_sem_mensagem', conversa: conv.id, motivo: r.motivo }); continue; }
      await enviar(conv, txts, 'ensino'); n++; // o estado só é gravado depois que a mensagem saiu
      st.i = prox; st.t = Date.now(); st.ens = 1; estado.fw_trilha ||= {}; estado.fw_trilha[conv.id] = st; estado.ensino[conv.id] = { t: Date.now(), trilha: casa.nome, passo: prox + 1, contato: conv.contact_id, numero: conv.numero_id, vistos: [...(en?.vistos || []), arq] }; salvar();
      log({ ev: 'ensino_cadencia', conversa: conv.id, nome: conv.nome_contato, trilha: casa.nome, passo: prox + 1, arquivo: arq, negociacao: !!dn, mensagens: txts });
      enfileirarAudio(conv, txts[0], r);
      if (temCarrossel(arq) && podeCarrossel(conv.id, arq)) { estado.fila_midia.push({ tipo: 'carrossel', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, fw: arq, t: Date.now() }); salvar(); } else if (CFG.imagemIA && IMG_FW[arq] && podeImagem(conv.id)) { estado.fila_midia.push({ tipo: 'imagem_ia', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, ia: { tipo: 'framework', fw: arq, legenda: IMG_FW[arq][0] }, t: Date.now() }); salvar(); } // toda micro-aula leva o diagrama do framework
      await planilha({ tipo: 'conversa', nome: conv.nome_contato, telefone: conv.telefone, conversa_id: conv.id, acao: 'ensino ' + casa.nome + ' ' + (prox + 1), linhas: txts.map(t => ({ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto: t })) });
    } catch (e) { if (!e.ritmo) log({ ev: 'erro_ensino', conversa: conv.id, erro: String(e).slice(0, 150) }); }
  }
  if (previa) console.log('  motivos de quem ficou de fora: ' + JSON.stringify(motivos)); else { salvar(); log({ ev: 'ensino_rodada', enviados: n, motivos }); }
}
async function posReuniao(previa = false) {
  if (!previa && (estado.risco.nivel || MODO_MANUAL || CFG.posReuniao === false)) return;
  const sp = agoraSP(), h = sp.getHours(), dow = sp.getDay(); if (!previa && (dow === 0 || dow === 6 || h < 9 || h >= 18 || !janelaEm(sp))) return;
  if (!previa && Date.now() - (estado.ultimo_pos_reuniao || 0) < 20 * 60_000) return; if (!previa) estado.ultimo_pos_reuniao = Date.now();
  const hoje = diaSP(Date.now()), enviadosHoje = Object.values(estado.pos_reuniao).filter(x => diaSP(x.t || 0) === hoje).length; if (!previa && enviadosHoje >= CFG.posReuniaoMaxDia) return;
  const acts = await GET(`activities?select=id,date_time,responsible,contact_id,deal_id,result&type=eq.meeting&status=eq.done&date_time=gte.${new Date(Date.now() - 16 * 864e5).toISOString()}&date_time=lte.${new Date(Date.now() - 20 * 3600_000).toISOString()}&order=date_time.asc&limit=80`);
  const motivos = {}, mot = m => { motivos[m] = (motivos[m] || 0) + 1; }; let n = 0; const playbook = lerArq(path.join(HERE, 'docs', 'playbook-pos-reuniao.md'));
  for (const a of acts) {
    if (n >= 2) break;
    try {
      if (!a.contact_id || !a.deal_id || /cancel|no.?show|n[aã]o compareceu|n[aã]o atendeu/i.test(a.result || '')) { mot('sem_contato_deal_ou_cancelada'); continue; }
      const st = estado.pos_reuniao[a.id] || { n: 0, t: 0 }; if (st.n >= POS_DIAS.length) { mot('toques_esgotados'); continue; }
      const dias = (Date.now() - new Date(a.date_time)) / 864e5; if (dias < POS_DIAS[st.n] || (st.t && Date.now() - st.t < 2 * 864e5)) { mot('fora_do_dia_da_regua'); continue; } // próximo toque no dia da régua, com 2 dias de folga entre toques
      const [d] = await GET(`deals?select=id,status,responsible&id=eq.${a.deal_id}`); if (!d || d.status !== 'open') { mot('negocio_nao_aberto'); continue; } // ganho ou perdido: o acompanhamento acaba
      const [ct] = await GET(`contacts?select=id,name,phone&id=eq.${a.contact_id}`); if (!ct?.phone) { mot('sem_telefone'); continue; }
      let tel = String(ct.phone).replace(/\D/g, ''); if (!tel.startsWith('55')) tel = '55' + tel; if (!/^55\d{10,11}$/.test(tel) || ehFoneCloser(tel) || optOutado(tel)) { mot('telefone_invalido_interno_ou_optout'); continue; }
      const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,aguardando_resposta_desde&telefone=in.(${variantesTel(tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
      if (!conv || !['aberta', 'aguardando'].includes(conv.status) || conv.aguardando_resposta_desde || estado.pausas?.[conv.id] || funilDaConversa(conv.id)) { mot(!conv ? 'sem_conversa' : conv.aguardando_resposta_desde ? 'lead_falou_por_ultimo' : 'conversa_fechada_pausa_ou_funil'); continue; } // sem conversa para continuar, ele falou por último (o fluxo normal responde), em pausa, ou o funil já cuida
      const msgs = (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=40`)).reverse(), ult = msgs[msgs.length - 1];
      if (!ult || ult.direcao !== 'saida') { mot('ultima_msg_nao_e_nossa'); continue; }
      if (msgs.some(m => m.direcao === 'saida' && !ehMinha(m) && Date.now() - new Date(m.enviada_em) < 3 * 864e5)) { mot('closer_falou_ha_menos_de_3_dias'); continue; } // o closer falou nos últimos 3 dias: a conversa é dele
      if (Date.now() - new Date(ult.enviada_em) < 20 * 3600_000) { mot('mensagem_ha_menos_de_20h'); continue; } // 1 mensagem por dia
      if (previa) { console.log(`  » ${ct.name} (${tel}) · reunião ${new Date(a.date_time).toLocaleDateString('pt-BR', { timeZone: TZ })} com ${a.responsible} · toque ${st.n + 1} de 4 (D+${POS_DIAS[st.n]})`); n++; continue; }
      if (!podeEnviarAgora('proativo')) break;
      conv.viaOutro = !!(conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open');
      const ctx = await contextoLead(conv); const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
      const extra = `MODO PÓS-REUNIÃO (toque ${st.n + 1} de ${POS_DIAS.length}, D+${POS_DIAS[st.n]} depois da reunião com ${(a.responsible || 'o especialista').split(' ')[0]}). Objetivo deste toque: ${POS_OBJETIVO[st.n]}. Identifique o nível de conhecimento dele (N0, N1, N2 ou N3; na dúvida, o mais baixo; sem informação, desconhecido) e preencha nivel_posreuniao. Escreva 1 mensagem, até ~500 caracteres, na voz do David. Use acao "responder". Não preencha agendamento e não fale de valor, condição ou fechamento.\n\n${playbook}`;
      const r = gerar(montarPrompt(conv, ctxPrompt, msgs, extra)); const txts = (r.mensagens || []).map(x => x.trim()).filter(Boolean).slice(0, 1);
      log({ ev: 'pos_reuniao', atividade: a.id, conversa: conv.id, nome: ct.name, toque: st.n + 1, nivel: r.nivel_posreuniao || 'desconhecido', mensagens: txts });
      if (r.acao !== 'responder' || !txts.length) continue;
      estado.pos_reuniao[a.id] = { n: st.n + 1, t: Date.now(), conversa: conv.id, nivel: r.nivel_posreuniao || 'desconhecido' }; salvar(); // marca antes de enviar: nunca repete o toque
      await enviar(conv, txts, 'proativo'); n++; enfileirarAudio(conv, txts[0], r);
      if (r.imagem_ia?.pedido && CFG.imagemIA && podeImagem(conv.id)) { estado.fila_midia.push({ tipo: 'imagem_ia', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, ia: r.imagem_ia, t: Date.now() }); salvar(); }
      await planilha({ tipo: 'conversa', nome: ct.name, telefone: tel, conversa_id: conv.id, acao: 'pós-reunião ' + (st.n + 1), linhas: txts.map(t => ({ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto: t })) });
    } catch (e) { if (!e.ritmo) log({ ev: 'erro_pos_reuniao', atividade: a.id, erro: String(e).slice(0, 150) }); }
  }
  if (previa) console.log('  motivos de quem ficou de fora: ' + JSON.stringify(motivos));
}


// ---------- cliente confirmou a reunião: para de mandar mensagem, marca "Confirmada" no CRM e leva o negócio para o funil do closer ----------
estado.confirmou ||= {}; // atividade -> { t, conversa }
estado.links ||= {};     // atividade -> link da call (capturado quando o Oráculo cria o evento)
estado.link_enviado ||= {}; // atividade -> { t }
const CONFIRMOU_RE = /^\s*(👍|✅|🙏|👌|ok\b|okay|sim\b|isso|pode\b|pode sim|pode ser|confirmad|confirmo|combinad|fechad|beleza|blz|t[aá] bom|t[aá] [oó]timo|t[aá] certo|t[aá] confirmado|certo\b|perfeito|show\b|claro|com certeza|[oó]timo|bora|segue|mant[eé]m|estarei|estaremos|t[oô] dentro|t[oô] l[aá]|vou sim|estou l[aá]|pode confirmar)/i;
let etapaApresentacaoCache = null;
async function etapaApresentacao() { // etapa "Apresentação comercial" do funil do closer
  if (etapaApresentacaoCache) return etapaApresentacaoCache;
  const fn = await GET('funnels?select=id,name'), ids = idsDoCloser(fn); if (!ids.length) return null;
  const et = await GET(`funnel_stages?select=id,name,funnel_id&funnel_id=in.(${ids.join(',')})`);
  return (etapaApresentacaoCache = et.find(e => /apresenta/i.test(e.name))?.id || null);
}
async function registrarConfirmacaoDoLead(conv, ctx) { // devolve true se registrou
  const rm = ctx.reuniao_ja_marcada; if (!rm?.atividade_id || estado.confirmou[rm.atividade_id]) return false;
  estado.confirmou[rm.atividade_id] = { t: Date.now(), conversa: conv.id }; salvar();
  try { if (ctx.negocio_id) await marcarConfirmada(ctx.negocio_id); } // só o campo 'Status Confirmação da reunião': a etapa é do closer
  catch (e) { log({ ev: 'erro_confirmacao_crm', conversa: conv.id, erro: String(e).slice(0, 150) }); }
  log({ ev: 'reuniao_confirmada_pelo_lead', conversa: conv.id, nome: conv.nome_contato, atividade: rm.atividade_id, negocio: ctx.negocio_id, etapa: 'Apresentação comercial' });
  const tel = CFG.closerFones[normNome(rm.com)]; if (tel) alertar(`✅ *${conv.nome_contato || 'O lead'}* confirmou a reunião de ${rm.quando}. O negócio foi para Apresentação comercial no seu funil. Manda o link da reunião pelo teu WhatsApp: eu já avisei que tu vai chamar por outro número.`, [tel]).catch(() => {});
  return true;
}
// 25 minutos antes: manda o link da call ao lead (reuniões de qualquer SDR)
function acharLink(o, d = 0) { if (!o || d > 6) return null; if (typeof o === 'string') return /https?:\/\/\S*(meet\.google\.com|zoom\.us|teams\.microsoft|teams\.live)\S*/i.test(o) ? o.match(/https?:\/\/\S+/)[0] : null; if (typeof o === 'object') for (const v of Object.values(o)) { const r = acharLink(v, d + 1); if (r) return r; } return null; }
async function enviarLinkDaCall() {
  if (estado.risco.nivel || MODO_MANUAL) return;
  const de = new Date(Date.now() + 15 * 60_000).toISOString(), ate = new Date(Date.now() + 27 * 60_000).toISOString();
  const acts = await GET(`activities?select=id,date_time,responsible,contact_id,deal_id,notes&type=eq.meeting&status=eq.pending&date_time=gte.${de}&date_time=lte.${ate}&order=date_time.asc&limit=20`);
  for (const a of acts) {
    try {
      if (estado.link_enviado[a.id]) continue;
      const link = estado.links[a.id] || acharLink(a.notes);
      if (!link && !estado.confirmou[a.id]) { estado.link_enviado[a.id] = { t: Date.now(), semLink: true }; salvar(); log({ ev: 'link_call_ausente', atividade: a.id, closer: a.responsible }); continue; } // quem não confirmou recebe a 2ª confirmação em áudio; o closer recebe o lembrete de 30 min
      if (!link) log({ ev: 'link_call_ausente', atividade: a.id, closer: a.responsible }); // quem confirmou recebe o lembrete mesmo sem o link; o closer manda o link
      const [ct] = a.contact_id ? await GET(`contacts?select=id,name,phone&id=eq.${a.contact_id}`) : []; if (!ct?.phone) continue;
      let tel = String(ct.phone).replace(/\D/g, ''); if (!tel.startsWith('55')) tel = '55' + tel; if (!/^55\d{10,11}$/.test(tel) || ehFoneCloser(tel) || optOutado(tel)) continue;
      if (!podeEnviarAgora('resposta')) continue; // tenta de novo na próxima rodada (janela de 12 min)
      const primeiro = primeiroNomeDe(ct.name), hora = new Date(a.date_time).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).replace(':00', 'h').replace(':', 'h'), closer = primeiroNomeDe(a.responsible) || 'nosso especialista';
      const texto = link ? `${primeiro ? primeiro + ', ' : ''}daqui a pouco, às ${hora}, a gente se vê por esse link: ${link}\nÉ com o ${closer}, nosso especialista. Qualquer imprevisto me avisa por aqui.` : `${primeiro ? primeiro + ', ' : ''}daqui a pouco, às ${hora}, é a tua reunião com o ${a.responsible || closer}, nosso especialista. Ele vai te chamar por outro número com o link da reunião, é ele mesmo. Qualquer imprevisto me avisa.`;
      const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status&telefone=in.(${variantesTel(tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
      estado.link_enviado[a.id] = { t: Date.now() }; salvar(); // marca antes de enviar: nunca repete
      if (conv) { conv.viaOutro = !!(conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open'); await enviar(conv, [texto], 'resposta'); }
      else { const nm = await numeroParaNova(); const res = await crm({ numero_id: nm.id, telefone: tel, contact_id: ct.id, texto }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(res?.conversa_id || ct.id); }
      log({ ev: 'link_call_enviado', atividade: a.id, lead: ct.name, closer: a.responsible, quando: a.date_time });
    } catch (e) { if (e.ritmo) { delete estado.link_enviado[a.id]; salvar(); } else log({ ev: 'erro_link_call', atividade: a.id, erro: String(e).slice(0, 150) }); }
  }
}

// ---------- áudio de confirmação para todos: "Bom dia, posso confirmar sua reunião às ...?" (direto e reto, na voz do David) ----------
const NUM_EXT = ['zero', 'uma', 'duas', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze'];
function horaFalada(d) { // como se fala: "às duas da tarde", "à uma e meia da tarde", "ao meio-dia", "às sete e meia da noite"
  const l = new Date(new Date(d).toLocaleString('en-US', { timeZone: TZ })), h = l.getHours(), m = l.getMinutes();
  const min = m === 0 ? '' : m === 30 ? ' e meia' : m === 15 ? ' e quinze' : m === 45 ? ' e quarenta e cinco' : ' e ' + ({ 10: 'dez', 20: 'vinte', 40: 'quarenta', 50: 'cinquenta' }[m] || m);
  if (h === 12) return 'ao meio-dia' + min;
  const h12 = h > 12 ? h - 12 : h, periodo = h < 12 ? 'da manhã' : h < 18 ? 'da tarde' : 'da noite';
  return `${h12 === 1 ? 'à' : 'às'} ${NUM_EXT[h12]}${min} ${periodo}`;
}
const saudacaoSP = (d = agoraSP()) => { const h = d.getHours(); return h >= 18 ? 'boa noite' : h >= 12 ? 'boa tarde' : 'bom dia'; }; // horário de Brasília: 7h–11h59 bom dia, 12h–17h59 boa tarde, 18h–23h59 boa noite
const cap1 = t => String(t || '').replace(/^./, c => c.toUpperCase());
const PEDIDO_AUDIO_CONF = path.join(HERE, 'pedidos', 'audio-confirmar-todos');
let audioConfOcupado = false;
estado.audio_enviado_dia ||= {}; estado.audio_segundo_dia ||= {}; // atividade -> { t }: 1º áudio (7h) e 2º áudio (25 min antes)
async function audioConfirmarTodos(previa = false, periodico = false, modo = 'perguntar', opc = {}) { // periodico: roda sozinho durante o dia (8h às 18h; as de amanhã de manhã só a partir das 16h); sem periodico: pedido do David, vale qualquer hora
  if (audioConfOcupado && !previa) return;
  if (periodico) { const sp = agoraSP(), hh = sp.getHours(), chave = modo === 'segundo' ? 'ultima_audio_seg' : 'ultima_audio_conf'; if (estado.risco.nivel || MODO_MANUAL || hh < 7 || hh >= 20 || !janelaEm(sp) || Date.now() - (estado[chave] || 0) < (modo === 'segundo' ? 4 : 15) * 60_000) return; estado[chave] = Date.now(); }
  for (const m of [estado.audio_enviado_dia, estado.audio_segundo_dia]) for (const [k, v] of Object.entries(m)) if (Date.now() - v.t > 2 * 864e5) delete m[k];
  if (!previa) audioConfOcupado = true;
  try {
    const agora = Date.now(), acts = await GET(`activities?select=id,date_time,responsible,contact_id&type=eq.meeting&status=eq.pending&date_time=gte.${new Date(agora + (modo === 'segundo' ? 8 : 30) * 60_000).toISOString()}&date_time=lte.${new Date(agora + (modo === 'segundo' ? 32 * 60_000 : 20 * 3600_000)).toISOString()}&order=date_time.asc&limit=80`);
    const hojeSP = diaSP(agora), amanhaSP = diaSP(agora + 864e5), h = agoraSP().getHours(), saud = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite', cand = [], motivos = {}, mot = m => { motivos[m] = (motivos[m] || 0) + 1; };
    for (const a of acts) {
      const dia = diaSP(new Date(a.date_time).getTime()), horaA = +new Date(a.date_time).toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false });
      if (dia !== hojeSP) { mot('fora_do_dia'); continue; } // 7h: todas as reuniões do dia
      if (modo === 'lembrar') { if (!estado.confirmou[a.id] || estado.lembrou?.[a.id] || dia !== hojeSP || new Date(a.date_time) - agora < 100 * 60_000) { mot('fora_do_lembrete'); continue; } }
      else if (modo === 'segundo') { if (estado.confirmou[a.id] || !estado.audio_enviado_dia[a.id] || estado.audio_segundo_dia[a.id] || Date.now() - estado.audio_enviado_dia[a.id].t < 60 * 60_000) { mot('fora_do_segundo_envio'); continue; } }
      else { if (estado.confirmou[a.id]) { mot('ja_confirmou'); continue; } if (estado.audio_enviado_dia[a.id] && (!opc.todos || Date.now() - estado.audio_enviado_dia[a.id].t < 30 * 60_000)) { mot('ja_recebeu_audio'); continue; } if (!opc.todos && estado.confirmados_dia[a.id]) { mot('ja_recebeu_confirmacao'); continue; } }
      const [ct] = a.contact_id ? await GET(`contacts?select=id,name,phone&id=eq.${a.contact_id}`) : []; if (!ct?.phone) { mot('sem_telefone'); continue; }
      let tel = String(ct.phone).replace(/\D/g, ''); if (!tel.startsWith('55')) tel = '55' + tel; if (!/^55\d{10,11}$/.test(tel) || ehFoneCloser(tel) || optOutado(tel)) { mot('telefone_invalido_ou_optout'); continue; }
      const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,aguardando_resposta_desde&telefone=in.(${variantesTel(tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
      if (conv?.aguardando_resposta_desde) { mot('lead_falou_por_ultimo'); continue; }
      cand.push({ a, ct, tel, conv, modo, abrir: conv && conv.status === 'aberta' && !(conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open'), texto: modo === 'segundo' ? `${cap1(saudacaoSP())}, David aqui, da Place. Lembra da nossa reunião daqui a pouco, ${horaFalada(a.date_time)}? [pausa] Posso confirmar?` : modo === 'lembrar' ? `${cap1(saudacaoSP())}, David aqui, da Place, passando pra lembrar que você confirmou uma reunião com meu especialista, ${horaFalada(a.date_time)}. [pausa] Tá tudo certo?` : `${cap1(saudacaoSP())}, David aqui, da Place. Lembra que temos uma reunião ${dia === amanhaSP ? 'amanhã' : 'hoje'} ${horaFalada(a.date_time)}? [pausa] Posso confirmar?` });
    }
    if (previa) { console.log(`Áudios de confirmação que sairiam agora (${cand.length}); nada é enviado. Motivos de quem ficou de fora: ${JSON.stringify(motivos)}`); for (const c of cand) console.log(`  » ${c.ct.name} (${mascTel(c.tel)}) · ${new Date(c.a.date_time).toLocaleString('pt-BR', { timeZone: TZ })} com ${c.a.responsible}\n    "${c.texto}"`); return; }
    if (!cand.length) { log({ ev: 'audio_conf_todos', candidatos: 0, motivos }); return; }
    log({ ev: 'audio_conf_plano', com_audio: cand.filter(c => c.abrir).length, so_texto: cand.filter(c => !c.abrir).length });
    // gera um áudio por texto distinto, todos de uma vez (o modelo carrega uma vez só)
    const comAudio = cand; // todos recebem o áudio; sem conversa aberta, uma frase curta abre a conversa antes (o CRM só aceita arquivo em conversa aberta)
    let bons = {};
    if (comAudio.length) {
      const textos = [...new Set(comAudio.map(c => c.texto))], pasta = path.join(VOZ, 'out'); fs.mkdirSync(pasta, { recursive: true });
      const itens = textos.map((t, i) => ({ texto: falarPt(t), original: t, saida: path.join(pasta, `conf-${Date.now()}-${i}.ogg`) })), jl = path.join(pasta, `lote-${Date.now()}.json`);
      fs.writeFileSync(jl, JSON.stringify(itens.map(({ texto, saida }) => ({ texto, saida }))));
      const g = await spawnA(PYVOZ, ['-I', path.join(VOZ, 'falar.py'), '--lote', jl], { timeout: 1_800_000 });
      let lote; try { lote = JSON.parse(g.stdout.trim().split('\n').pop()).lote; } catch { log({ ev: 'erro_audio_conf_todos', erro: (g.stderr || g.stdout).slice(-300) }); return; }
      const t = await spawnA(PY, ['-I', path.join(HERE, 'transcrever.py'), ...itens.map(i => i.saida)], { timeout: 600_000 }); let ouvido = {}; try { ouvido = JSON.parse(t.stdout.trim().split('\n').pop()); } catch {}
      bons = {}; for (const it of itens) { const r = lote?.find(x => x.arquivo === it.saida); const sim = Math.max(similaridade(it.texto.replace(/\[pausa\]/g, ' '), ouvido[it.saida] || ''), similaridade(it.original.replace(/\[pausa\]/g, ' '), ouvido[it.saida] || '')); if (r?.ok && sim >= 0.6) bons[it.original] = it.saida; else log({ ev: 'audio_conf_reprovado', texto: it.original, similaridade: Math.round(sim * 100) / 100 }); }
    }
    let n = 0;
    for (const c of cand.filter(c => !bons[c.texto])) { // áudio reprovado na conferência: sai o texto
      try {
        const primeiro = primeiroNomeDe(c.ct.name), txt = c.modo === 'segundo' ? `${cap1(saudacaoSP())}${primeiro ? ', ' + primeiro : ''}, aqui é o David, da Place. Lembra da nossa reunião daqui a pouco, ${horaFalada(c.a.date_time)}? Posso confirmar?` : c.modo === 'lembrar' ? `${cap1(saudacaoSP())}${primeiro ? ', ' + primeiro : ''}, aqui é o David, da Place, passando pra lembrar que você confirmou uma reunião com meu especialista, ${horaFalada(c.a.date_time)}. Tá tudo certo?` : `${cap1(saudacaoSP())}${primeiro ? ', ' + primeiro : ''}, aqui é o David, da Place. Lembra que temos uma reunião hoje ${horaFalada(c.a.date_time)}? Posso confirmar?`;
        const nm = await numeroParaNova(); if (c.modo === 'lembrar') (estado.lembrou ||= {})[c.a.id] = { t: Date.now() }; else if (c.modo === 'segundo') estado.audio_segundo_dia[c.a.id] = { t: Date.now() }; else { estado.confirmados_dia[c.a.id] = { t: Date.now(), conversa: c.conv?.id || null }; estado.audio_enviado_dia[c.a.id] = { t: Date.now() }; } salvar();
        const res = await crm({ numero_id: nm.id, telefone: c.tel, contact_id: c.ct.id, texto: txt }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(res?.conversa_id || c.ct.id); n++;
        log({ ev: 'audio_conf_enviado', atividade: c.a.id, lead: c.ct.name, closer: c.a.responsible, quando: c.a.date_time, texto: txt, formato: 'texto (sem conversa aberta)' });
      } catch (e) { if (c.modo === 'segundo') delete estado.audio_segundo_dia[c.a.id]; else { delete estado.confirmados_dia[c.a.id]; delete estado.audio_enviado_dia[c.a.id]; } if (estado.lembrou) delete estado.lembrou[c.a.id]; salvar(); log({ ev: 'erro_audio_conf', atividade: c.a.id, erro: String(e).slice(0, 150) }); }
    }
    for (const c of comAudio) {
      const arq = bons[c.texto]; if (!arq) continue;
      try {
        if (!podeEnviarAgora('resposta')) { await new Promise(r => setTimeout(r, 30_000)); } // o fila crm() espaça os envios; aqui só respeita o teto por hora
        const midia = { base64: `data:audio/ogg;base64,${fs.readFileSync(arq).toString('base64')}`, nome: path.basename(arq), tipo: 'audio', mime: 'audio/ogg' };
        let convId = c.abrir ? c.conv.id : null;
        if (!c.abrir) { // abre a conversa com uma frase curta e só então manda o áudio
          const primeiro = primeiroNomeDe(c.ct.name), nm = await numeroParaNova(), abertura = `${cap1(saudacaoSP())}${primeiro ? ', ' + primeiro : ''}! Vou te mandar um áudio rápido sobre a sua reunião ${c.modo === 'segundo' ? 'daqui a pouco' : 'de hoje'}.`;
          const r0 = await crm({ numero_id: nm.id, telefone: c.tel, contact_id: c.ct.id, texto: abertura }); if (r0?.wa_id) estado.meus_wa[r0.wa_id] = 1; marcarEnvio(r0?.conversa_id || c.ct.id); convId = r0?.conversa_id || null;
          if (!convId) { const [cv] = await GET(`whatsapp_conversas?select=id&telefone=in.(${variantesTel(c.tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`); convId = cv?.id || null; }
          if (!convId) throw new Error('conversa não abriu depois da frase de abertura');
        }
        if (c.modo === 'lembrar') (estado.lembrou ||= {})[c.a.id] = { t: Date.now() }; else if (c.modo === 'segundo') estado.audio_segundo_dia[c.a.id] = { t: Date.now() }; else { estado.confirmados_dia[c.a.id] = { t: Date.now(), conversa: c.conv?.id || null, audio: true }; estado.audio_enviado_dia[c.a.id] = { t: Date.now() }; } salvar(); // marca antes de enviar: nunca repete
        const res = await crm({ conversa_id: convId, texto: '', midia });
        if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(res?.conversa_id || convId || c.ct.id); n++;
        log({ ev: 'audio_conf_enviado', atividade: c.a.id, lead: c.ct.name, closer: c.a.responsible, quando: c.a.date_time, texto: c.texto });
      } catch (e) { if (c.modo === 'segundo') delete estado.audio_segundo_dia[c.a.id]; else { delete estado.confirmados_dia[c.a.id]; delete estado.audio_enviado_dia[c.a.id]; } if (estado.lembrou) delete estado.lembrou[c.a.id]; salvar(); log({ ev: 'erro_audio_conf', atividade: c.a.id, erro: String(e).slice(0, 150) }); }
    }
    log({ ev: 'audio_conf_todos', candidatos: cand.length, enviados: n, motivos });
  } finally { if (!previa) audioConfOcupado = false; }
}

// ---------- quem não confirmou: oferece dois horários livres (todas as agendas) e deixa remarcar ----------
estado.reoferta ||= {}; // atividade -> { t }
async function reofertarNaoConfirmados() {
  if (estado.risco.nivel || MODO_MANUAL) return;
  const sp = agoraSP(), hh = sp.getHours(); if (hh < 8 || hh >= 20 || !janelaEm(sp) || Date.now() - (estado.ultima_reoferta || 0) < 10 * 60_000) return; estado.ultima_reoferta = Date.now();
  let n = 0;
  for (const [aid, c] of Object.entries(estado.confirmados_dia)) {
    if (n >= 2) break;
    try {
      if (estado.confirmou[aid] || estado.reoferta[aid] || Date.now() - c.t < 2 * 3600_000) continue; // espera 2 h pela resposta
      const [a] = await GET(`activities?select=id,date_time,responsible,contact_id&id=eq.${aid}&status=eq.pending`); if (!a) continue;
      const falta = new Date(a.date_time) - Date.now(); if (falta < 60 * 60_000 || falta > 30 * 3600_000) continue; // com menos de 1 h para a reunião não adianta oferecer troca
      const [ct] = await GET(`contacts?select=id,name,phone&id=eq.${a.contact_id}`); if (!ct?.phone) continue;
      let tel = String(ct.phone).replace(/\D/g, ''); if (!tel.startsWith('55')) tel = '55' + tel;
      const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,aguardando_resposta_desde&telefone=in.(${variantesTel(tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
      if (!conv || conv.aguardando_resposta_desde || estado.pausas?.[conv.id]) continue; // ele respondeu (o fluxo normal cuida) ou pediu para falar depois
      if (!podeEnviarAgora('resposta')) break;
      const opcoes = (await proximosSlotsLivres(6, new Date(), false)).filter(o => Math.abs(+o.quando - +new Date(a.date_time)) > 30 * 60_000).slice(0, 2); if (opcoes.length < 2) continue;
      const primeiro = primeiroNomeDe(ct.name), hora = new Date(a.date_time).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).replace(':00', 'h').replace(':', 'h');
      const texto = `${primeiro ? primeiro + ', ' : ''}não consegui seu retorno pra confirmar as ${hora}. Se precisar mudar, tenho ${opcoes[0].texto} ou ${opcoes[1].texto}. Qual fica melhor, ou segue as ${hora} mesmo?`;
      estado.reoferta[aid] = { t: Date.now() }; salvar();
      conv.viaOutro = !!(conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open');
      await enviar(conv, [texto], 'resposta'); n++;
      log({ ev: 'reoferta_horarios', atividade: aid, lead: ct.name, opcoes: opcoes.map(o => o.texto) });
      const tc = CFG.closerFones[normNome(a.responsible)]; if (tc) alertar(`⏳ *${ct.name}* ainda não confirmou a reunião das ${hora}. Mandei duas opções de horário livre para ele escolher.`, [tc]).catch(() => {});
    } catch (e) { if (e.ritmo) delete estado.reoferta[aid]; else log({ ev: 'erro_reoferta', atividade: aid, erro: String(e).slice(0, 150) }); }
  }
}

// ---------- corrigir a agenda: conflito de horário, closer sem agenda conectada e reunião fora do expediente (só lead quente) ----------
// Lead quente = potencial de compra do serviço (faturamento acima de 7 mil). Sem lead quente: só realoca entre closers (sem falar com o lead) ou avisa o David.
estado.agenda_corrigida ||= {}; // atividade -> { t, motivo, acao }
estado.aprov_existente ||= {};  // atividade -> pedido de OK ao closer para reunião já marcada fora do expediente
function agruparConflitos(acts) { // dois ou mais compromissos do mesmo closer no mesmo horário: o mais antigo fica, os outros são o problema
  const grupos = {}; for (const a of acts) (grupos[normNome(a.responsible) + '|' + new Date(a.date_time).toISOString()] ||= []).push(a);
  return Object.values(grupos).filter(g => g.length > 1).flatMap(g => g.sort((x, y) => Date.parse(x.created_at || 0) - Date.parse(y.created_at || 0)).slice(1));
}
async function leadQuenteDoContato(contactId) {
  try { const ctx = await contextoLead({ contact_id: contactId, nome_contato: '', telefone: '' }); const fx = faixaDoLead(ctx); return fx === 'assessoria' || fx === 'consultoria40k'; } catch { return false; }
}
async function enviarAoContato(ct, texto, tipo = 'resposta') { // manda ao telefone do contato, na conversa que já existe ou numa nova pelo número ativo; false se não pôde
  let tel = String(ct?.phone || '').replace(/\D/g, ''); if (!tel) return false; if (!tel.startsWith('55')) tel = '55' + tel;
  if (!/^55\d{10,11}$/.test(tel) || ehFoneCloser(tel) || optOutado(tel) || !podeEnviarAgora(tipo)) return false;
  const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,aguardando_resposta_desde&telefone=in.(${variantesTel(tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
  if (conv?.aguardando_resposta_desde) return false; // ele falou por último: o fluxo normal responde
  if (conv) { conv.viaOutro = !!(conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open'); await enviar(conv, [texto], tipo); }
  else { const nm = await numeroParaNova(); const res = await crm({ numero_id: nm.id, telefone: tel, contact_id: ct.id, texto }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(res?.conversa_id || ct.id); }
  return true;
}
async function ofertarNovoHorario(a, ct, motivo) { // até duas opções livres de todas as agendas: uma hoje mais tarde (se houver) e uma no dia seguinte
  const todas = await proximosSlotsLivres(10, new Date(), false), quando = +new Date(a.date_time), hoje = diaSP(Date.now()), longe = o => Math.abs(+o.quando - quando) > 30 * 60_000;
  const hojeOpt = todas.find(o => longe(o) && diaSP(+o.quando) === hoje && +o.quando > Date.now() + 90 * 60_000), amanhaOpt = todas.find(o => diaSP(+o.quando) > hoje);
  let ops = [hojeOpt, amanhaOpt].filter(Boolean); for (const o of todas) { if (ops.length >= 2) break; if (longe(o) && !ops.includes(o)) ops.push(o); } if (ops.length < 2) return false;
  const primeiro = primeiroNomeDe(ct.name), hora = new Date(a.date_time).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).replace(':00', 'h').replace(':', 'h');
  const ok = await enviarAoContato(ct, `${primeiro ? primeiro + ', ' : ''}preciso ajustar o horário da nossa reunião (${hora}). Consigo ${ops[0].texto} ou ${ops[1].texto}, qual fica melhor pra tu?`);
  if (ok) log({ ev: 'novo_horario_ofertado', atividade: a.id, lead: ct.name, motivo, opcoes: ops.map(o => o.texto) });
  return ok;
}
async function corrigirAgenda() {
  if (estado.risco.nivel || MODO_MANUAL || !CFG.corrigirAgenda) return;
  const sp = agoraSP(), hh = sp.getHours(); if (hh < 7 || hh >= 20 || Date.now() - (estado.ultima_correcao_agenda || 0) < 15 * 60_000) return; estado.ultima_correcao_agenda = Date.now();
  const agora = Date.now(), daOrdem = new Set(CFG.ordem.flat());
  const acts = (await GET(`activities?select=id,title,date_time,responsible,contact_id,deal_id,notes,google_event_id,google_synced,created_at,type&type=eq.meeting&status=eq.pending&date_time=gte.${new Date(agora + 45 * 60_000).toISOString()}&date_time=lte.${new Date(agora + 36 * 3600_000).toISOString()}&order=date_time.asc&limit=150`)).filter(a => daOrdem.has(normNome(a.responsible)));
  const problemas = agruparConflitos(acts).map(a => ({ a, motivo: 'conflito de horário' })); for (const a of acts) if (!a.google_synced && !problemas.some(p => p.a.id === a.id)) problemas.push({ a, motivo: 'closer sem agenda conectada' });
  let feitos = 0;
  for (const { a, motivo } of problemas) {
    if (feitos >= 2) break; const j = estado.agenda_corrigida[a.id]; if (j && agora - j.t < 6 * 3600_000) continue; estado.agenda_corrigida[a.id] = { t: agora, motivo }; salvar(); feitos++;
    try {
      let livres = []; try { livres = await closersDisponiveis(new Date(a.date_time), { excluir: [a.responsible] }); } catch {}
      const para = livres.find(c => c.name !== a.responsible && estado.agenda_conectada?.[c.name]?.ok !== false);
      if (para) { await reatribuirAtividade(a, para, { motivo }); estado.agenda_corrigida[a.id].acao = 'realocada para ' + para.name; log({ ev: 'agenda_corrigida', atividade: a.id, motivo, de: a.responsible, para: para.name, quando: a.date_time }); continue; }
      const [ct] = a.contact_id ? await GET(`contacts?select=id,name,phone&id=eq.${a.contact_id}`) : [];
      if (ct && await leadQuenteDoContato(a.contact_id) && await ofertarNovoHorario(a, ct, motivo)) { estado.agenda_corrigida[a.id].acao = 'novo horário ofertado ao lead'; continue; }
      estado.agenda_corrigida[a.id].acao = 'só aviso'; alertar(`⚠️ Agenda: ${motivo} na reunião de ${ct?.name || a.title} (${quandoTxt(a.date_time)}, ${a.responsible}). Ninguém livre nesse horário. Resolva manualmente.`, [CFG.alerta]).catch(() => {});
    } catch (e) { log({ ev: 'erro_corrigir_agenda', atividade: a.id, erro: String(e).slice(0, 160) }); }
  }
  // reunião já marcada fora do expediente: pergunta ao closer (só lead quente)
  for (const a of acts) {
    if (!precisaAprovacao(new Date(a.date_time)) || estado.aprov_existente[a.id] || !a.contact_id) continue;
    try {
      if (!(await leadQuenteDoContato(a.contact_id))) { estado.aprov_existente[a.id] = { status: 'ignorada', t: agora }; continue; }
      const [ct] = await GET(`contacts?select=id,name,phone&id=eq.${a.contact_id}`), tel = CFG.closerFones[normNome(a.responsible)]; if (!tel) continue;
      if (!(await alertar(`🗓️ Preciso do seu OK\n\n*${ct?.name || 'Lead'}* tem reunião com você ${quandoTxt(a.date_time)} (fora do expediente). Você consegue fazer?\nResponde *SIM* ou *NÃO* por aqui. Se for NÃO, eu tento outro closer ou mudo o dia com o lead.`, [tel]))) continue;
      estado.aprov_existente[a.id] = { status: 'pendente', closer: a.responsible, pedida_em: Date.now(), tentados: [a.responsible], contact_id: a.contact_id, quando: a.date_time }; salvar(); log({ ev: 'ok_closer_pedido', atividade: a.id, closer: a.responsible });
    } catch (e) { log({ ev: 'erro_ok_closer', atividade: a.id, erro: String(e).slice(0, 150) }); }
  }
  for (const [aid, ap] of Object.entries(estado.aprov_existente)) {
    if (ap.status !== 'pendente') continue;
    try {
      const resp = await respostaDoCloser(ap), min = (Date.now() - ap.pedida_em) / 60_000, alt = CFG.closerFonesAlt[normNome(ap.closer)];
      if (!resp && alt && !ap.alt && min >= AP_ALT_MIN) { ap.alt = true; salvar(); await alertar(`(sem resposta no outro número) Você consegue fazer a reunião de ${quandoTxt(ap.quando)} (fora do expediente)? Responde SIM ou NÃO.`, [alt]); }
      if (resp === 'sim') {
        if (ap.paraTroca) { try { const [a] = await GET(`activities?select=id,title,type,notes,date_time,responsible,google_event_id&id=eq.${aid}&status=eq.pending`), cl = await carregarClosers(), novo = cl.todos.find(x => x.name === ap.closer); if (a && novo && a.responsible !== novo.name) await reatribuirAtividade(a, novo, { motivo: `${primeiroNomeDe(ap.tentados[0])} não conseguiu fazer fora do expediente` }); } catch (e) { log({ ev: 'erro_ok_closer', atividade: aid, erro: String(e).slice(0, 150) }); continue; } } // o outro closer topou: a reunião passa para ele
        ap.status = 'ok'; salvar(); log({ ev: 'ok_closer_sim', atividade: aid, closer: ap.closer }); continue; }
      if (resp === 'nao' || min >= AP_TIMEOUT_MIN) { // outro closer do expediente estendido; se ninguém, muda o dia com o lead
        const [a] = await GET(`activities?select=id,title,date_time,responsible,contact_id,google_event_id&id=eq.${aid}&status=eq.pending`); if (!a) { ap.status = 'sumiu'; salvar(); continue; }
        let outro = null; try { outro = (await closersDisponiveis(new Date(a.date_time), { excluir: ap.tentados })).find(c => !ap.tentados.includes(c.name)); } catch {}
        if (outro) { const tel2 = CFG.closerFones[normNome(outro.name)]; if (tel2 && await alertar(`🗓️ Preciso do seu OK\n\nTem uma reunião ${quandoTxt(a.date_time)} (fora do expediente) e o ${primeiroNomeDe(ap.closer)} não consegue. Você consegue fazer?\nResponde *SIM* ou *NÃO* por aqui.`, [tel2])) { ap.tentados.push(outro.name); ap.closer = outro.name; ap.pedida_em = Date.now(); ap.alt = false; ap.paraTroca = true; salvar(); } else { ap.tentados.push(outro.name); salvar(); } continue; }
        const [ct] = await GET(`contacts?select=id,name,phone&id=eq.${a.contact_id}`); const ok = ct && await ofertarNovoHorario(a, ct, 'closer sem disponibilidade fora do expediente'); ap.status = ok ? 'dia_mudado' : 'sem_saida'; salvar();
        if (!ok) alertar(`⚠️ Nenhum closer consegue a reunião de ${ct?.name || a.title} (${quandoTxt(a.date_time)}) e não consegui oferecer outro horário ao lead. Resolva manualmente.`, [CFG.alerta]).catch(() => {});
      }
    } catch (e) { log({ ev: 'erro_ok_closer', atividade: aid, erro: String(e).slice(0, 150) }); }
  }
}

// ---------- prioridade de agenda: lead de alto potencial tem preferência sobre lead de baixo potencial no mesmo horário ----------
estado.prioridades ||= {}; // conversa -> { conv, ctx, ag, resumo, slot, vitima, status }
async function rankDoDeal(dealId) { try { const [v] = await GET(`custom_field_values?select=value&entity_id=eq.${dealId}&field_id=eq.${CRM.campos.faturamento}`); return rankFaixa(v?.value); } catch { return 0; } }
function escolherVitima(cands, rankHot) { // cands: [{ a, rank, confirmado }]; só desloca lead de até 7 mil (ou sem faturamento) que NÃO confirmou, e só para quem é de faixa maior
  if (rankHot < 2) return null;
  return cands.filter(c => !c.confirmado && c.rank <= 1 && rankHot > c.rank).sort((x, y) => x.rank - y.rank || Date.parse(y.a.created_at || 0) - Date.parse(x.a.created_at || 0))[0] || null;
}
async function abrirVagaPorPrioridade(conv, ctx, ag, resumo, quando) { // true = pediu ao lead de menor potencial para mudar de horário
  const rankHot = rankFaixa(ctx.campos?.['Faturamento mensal?'] || ctx.empresa?.estimated_revenue || ''); if (rankHot < 2) return false;
  const daOrdem = new Set(CFG.ordem.flat());
  const acts = (await GET(`activities?select=id,title,date_time,responsible,contact_id,deal_id,created_at&type=eq.meeting&status=eq.pending&date_time=eq.${encodeURIComponent(quando.toISOString())}`)).filter(a => daOrdem.has(normNome(a.responsible)));
  const cands = []; for (const a of acts) cands.push({ a, rank: a.deal_id ? await rankDoDeal(a.deal_id) : 0, confirmado: !!estado.confirmou[a.id] });
  const v = escolherVitima(cands, rankHot); if (!v) return false;
  const [ct] = v.a.contact_id ? await GET(`contacts?select=id,name,phone&id=eq.${v.a.contact_id}`) : []; if (!ct) return false;
  if (!(await ofertarNovoHorario(v.a, ct, 'prioridade de agenda'))) return false;
  estado.prioridades[conv.id] = { conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato, contact_id: conv.contact_id || null }, ctx: { nome: ctx.nome, email: ctx.email || null, negocio_id: ctx.negocio_id || null, organization_id: ctx.organization_id || null, campos: ctx.campos || {}, empresa: ctx.empresa ? { segment: ctx.empresa.segment, estimated_revenue: ctx.empresa.estimated_revenue } : null }, ag, resumo: resumo || '', slot: quando.toISOString(), vitima: v.a.id, vitimaLead: ct.name, rankHot, rankVitima: v.rank, criada: Date.now(), status: 'aguardando' };
  salvar(); log({ ev: 'prioridade_vaga_pedida', conversa: conv.id, slot: quando.toISOString(), vitima: v.a.id, vitima_lead: ct.name, rank_quente: rankHot, rank_vitima: v.rank });
  return true;
}
async function processarPrioridades() {
  if (MODO_MANUAL) return;
  for (const [cid, p] of Object.entries(estado.prioridades)) {
    if (p.status !== 'aguardando') continue;
    try {
      const [v] = await GET(`activities?select=id,status,date_time&id=eq.${p.vitima}`), liberou = !v || v.status !== 'pending' || Date.parse(v.date_time) !== Date.parse(p.slot);
      if (liberou) {
        const a = await agendarNoCRM(p.conv, p.ctx, p.ag, p.resumo, { motivo: `prioridade de agenda: ${p.vitimaLead || 'outro lead'} mudou de horário` }); // o horário vago vai para o lead de maior potencial
        estado.agendados[cid] = p.ag.data + ' ' + p.ag.hora; p.status = 'ok'; salvar();
        const primeiro = primeiroNomeDe(p.ctx.nome || p.conv.nome_contato);
        const conf = await confirmarReuniao(p.conv, a.atividade?.id, `${primeiro ? primeiro + ', ' : ''}liberei o horário: ${quandoTxt(a.quando)}, ${comQuem(a.closer.name)}. ${quemChamaLink(a.closer.name)}`, p.ctx.negocio_id);
        log({ ev: 'prioridade_agendada', conversa: cid, closer: a.closer.name, confirmacao: conf }); continue;
      }
      if (Date.now() - p.criada > 90 * 60_000) { // o outro lead não respondeu: oferece alternativas ao de maior potencial
        p.status = 'expirou'; salvar(); const alt = await proximosSlotsLivres(2, new Date(), false).catch(() => []), pn = primeiroNomeDe(p.ctx.nome || p.conv.nome_contato);
        if (alt.length) await enviar(p.conv, [`${pn ? pn + ', ' : ''}não consegui liberar aquele horário. Tenho ${alt.map(o => o.texto).join(' ou ')}, qual fica melhor pra tu?`], 'resposta');
        log({ ev: 'prioridade_expirou', conversa: cid });
      }
    } catch (e) { if (!e.ritmo) log({ ev: 'erro_prioridade', conversa: cid, erro: String(e).slice(0, 160) }); if (e.conflito) { p.status = 'falhou'; salvar(); } }
  }
}

// ---------- acompanhamento em áudio de quem está em negociação: até 15 toques diferentes, sem ser chato ----------
// Conteúdo: notícia do canal, case, pergunta sobre a situação, dica, quebra de objeção, check-in humano. Playbook: docs/nutricao-negociacao.md e docs/nutricao-toques.json
estado.nutricao ||= {}; // negócio -> { n, t, tipos, polite, semResposta, avaliado, descanso_ate, portaAberta, encerrado, conversa }
const NUT_JSON = path.join(HERE, 'docs', 'nutricao-toques.json'), NUT_MD = path.join(HERE, 'docs', 'nutricao-negociacao.md');
const NUT_GAPS = [2, 3, 3, 4, 4, 5, 5, 7, 7, 7, 10, 10, 14, 14, 21]; // dias de espera antes de cada toque (1º: 2 dias parado)
const POLIDO_RE = /^(\W*(ok+|okay|blz|beleza|valeu|vlw|obrigad[oa]|obg|show|top|certo|entendi|t[aá]|bom|👍|🙏|👏|✅|rs+|kk+|ha(ha)+)\W*)+$/iu;
const lerToques = () => { try { return JSON.parse(fs.readFileSync(NUT_JSON, 'utf8')); } catch { return null; } };
let nutEtapasCache = null;
async function etapasNutricao() { if (nutEtapasCache) return nutEtapasCache; const ids = idsDoCloser(await GET('funnels?select=id,name')); if (!ids.length) return []; const et = await GET(`funnel_stages?select=id,name,funnel_id&funnel_id=in.(${ids.join(',')})`); return (nutEtapasCache = et.filter(e => /apresenta|enviar proposta|negocia/i.test(e.name)).map(e => ({ id: e.id, nome: e.name.trim() }))); }
const NEG_RE = /para de (me )?(mandar|chamar)|pare de|quem [eé] (voc[eê]|vc)|como (voc[eê]|vc) (pegou|conseguiu) (o )?meu (n[uú]mero|contato)|n[aã]o (quero|tenho) (mais )?interesse|me (tira|tire|remove|remova)|n[aã]o me (chame|procure|mande)|spam|bloque/i, SO_TEXTO_RE = /s[oó] (por )?texto|n[aã]o (gosto|curto|consigo ouvir|consigo escutar).{0,12}[aá]udio|manda (em )?texto|sem [aá]udio/i, TOQUES_CONTEUDO = ['noticia_canal', 'dica_pratica', 'case_nicho', 'curiosidade_dado', 'bastidores', 'sazonalidade'];
function avaliarEngajamento(st, msgs) { // olha o que o lead fez depois do último toque: sem resposta, só educação ("ok", "obrigado", 👍) ou resposta de verdade
  if (!st.n || st.avaliado === st.n || !st.t) return;
  const depois = msgs.filter(m => m.direcao === 'entrada' && +new Date(m.enviada_em) > st.t && m.tipo !== 'sistema');
  st.avaliado = st.n;
  const txtDepois = depois.map(m => m.conteudo || '').join(' ');
  if (NEG_RE.test(txtDepois)) { st.encerrado = true; return; } // pediu para parar, hostil ou perguntou quem somos: acabou
  if (SO_TEXTO_RE.test(txtDepois)) st.soTexto = true;
  if (!depois.length) { st.semResposta = (st.semResposta || 0) + 1; return; }
  const polidas = depois.every(m => m.tipo === 'texto' && ((m.conteudo || '').trim().length <= 24 && POLIDO_RE.test((m.conteudo || '').trim())));
  const ultTipo = (st.tipos || [])[(st.tipos || []).length - 1];
  if (polidas) { if (!TOQUES_CONTEUDO.includes(ultTipo)) st.polite = (st.polite || 0) + 1; } else { st.polite = 0; st.semResposta = 0; } // 'ok, valeu' depois de conteúdo é só agradecimento (não conta); resposta de verdade zera a conta
}
async function nutricaoNegociacao(previa = false) {
  if (!previa && (!CFG.nutricao || estado.risco.nivel || reduzido() || MODO_MANUAL || SIMULAR)) return; // número em modo reduzido (houve queda): nenhum acompanhamento
  const sp = agoraSP(), dow = sp.getDay(), h = sp.getHours(); if (!previa && (dow === 0 || dow === 6 || h < 9 || h >= 18 || !janelaEm(sp))) return;
  const hoje = diaSP(Date.now()); if (!previa && (Object.values(estado.nutricao).filter(x => diaSP(x.t || 0) === hoje).length >= CFG.nutricaoMaxDia || Date.now() < (estado.nutricao_proximo || 0))) return;
  const pb = lerToques(); if (!pb?.toques?.length) { if (!estado.nut_sem_playbook) { estado.nut_sem_playbook = 1; log({ ev: 'nutricao_sem_playbook' }); } return; }
  if (!previa && !podeEnviarAgora('proativo')) return;
  const etapas = await etapasNutricao(); if (!etapas.length) return; const nomeEtapa = Object.fromEntries(etapas.map(e => [e.id, e.nome]));
  const deals = await GETTodos(`deals?select=id,title,contact_id,status,responsible,stage_id,updated_at&status=eq.open&stage_id=in.(${etapas.map(e => e.id).join(',')})`);
  const agora = Date.now(), motivos = {}, mot = m => { motivos[m] = (motivos[m] || 0) + 1; }; let feitos = 0, vistos = 0;
  for (const d of deals.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))) {
    if (!previa && feitos >= 1) break; // um toque por rodada
    const st = estado.nutricao[d.id] || { n: 0, t: 0, tipos: [] };
    if (st.encerrado) { mot('encerrado'); continue; } if (st.descanso_ate && agora < st.descanso_ate) { mot('descansando'); continue; }
    const esperaDias = st.portaAberta ? 21 : (pb.cadencia_dias?.length ? pb.cadencia_dias : NUT_GAPS)[Math.min(st.n, (pb.cadencia_dias?.length || NUT_GAPS.length) - 1)], ref = Math.max(st.t || 0, Date.parse(d.updated_at) || 0);
    if (agora - ref < esperaDias * 864e5) { mot('ainda_nao_e_a_hora'); continue; }
    if (st.n >= 15) { mot('15_toques_feitos'); continue; }
    const [ct] = d.contact_id ? await GET(`contacts?select=id,name,phone&id=eq.${d.contact_id}`) : []; if (!ct?.phone) { mot('sem_telefone'); continue; }
    let tel = String(ct.phone).replace(/\D/g, ''); if (!tel.startsWith('55')) tel = '55' + tel; if (!TEL_BR.test(tel) || ehFoneCloser(tel) || optOutado(tel)) { mot('telefone_invalido_interno_ou_optout'); continue; }
    const [conv] = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,aguardando_resposta_desde&telefone=in.(${variantesTel(tel).join(',')})&status=eq.aberta&order=ultima_mensagem_em.desc&limit=1`);
    if (!conv) { mot('sem_conversa_aberta'); continue; } if (conv.aguardando_resposta_desde || estado.pausas?.[conv.id] || funilDaConversa(conv.id)) { mot('lead_falou_por_ultimo_pausa_ou_funil'); continue; }
    if (conv.numero_id && numerosEstado[conv.numero_id] && numerosEstado[conv.numero_id] !== 'open') { mot('numero_da_conversa_fechado'); continue; }
    if ((await GET(`activities?select=id&contact_id=eq.${d.contact_id}&type=in.(meeting,call,follow_up)&status=eq.pending&date_time=gte.${new Date(agora).toISOString()}&limit=1`)).length) { mot('atividade_futura'); continue; }
    const msgs = (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=40`)).reverse(), ult = msgs[msgs.length - 1];
    if (!ult || ult.direcao !== 'saida') { mot('ultima_msg_nao_e_nossa'); continue; }
    if (msgs.some(m => m.direcao === 'saida' && !ehMinha(m) && agora - new Date(m.enviada_em) < 3 * 864e5)) { mot('closer_falou_ha_menos_de_3_dias'); continue; }
    if (agora - new Date(ult.enviada_em) < 20 * 3600_000) { mot('mensagem_ha_menos_de_20h'); continue; } // 1 mensagem por dia
    { const en = estado.ensino?.[conv.id]; if (en && !en.pulo && agora - en.t < 2 * 864e5) { mot('ensino_recente'); continue; } }
    avaliarEngajamento(st, msgs); estado.nutricao[d.id] = st; vistos++;
    const parar = (st.polite || 0) >= 2 || (st.semResposta || 0) >= 2; // só educação ou silêncio: descansa; depois um último toque de porta aberta; depois encerra
    if (parar && st.portaAberta) { st.encerrado = true; salvar(); log({ ev: 'nutricao_encerrada', negocio: d.id, nome: ct.name, polite: st.polite, semResposta: st.semResposta }); continue; }
    if (st.encerrado) { salvar(); log({ ev: 'nutricao_encerrada', negocio: d.id, nome: ct.name, motivo: 'sinal de saída do lead' }); continue; }
    const tipoFinal = pb.toques[pb.toques.length - 1], hojeISO = diaSP(agora), livres = pb.toques.filter(t => !(st.tipos || []).includes(t.id) && (!parar || t.id === tipoFinal.id) && (!t.valido_ate || hojeISO <= t.valido_ate) && (t.id !== tipoFinal.id || parar));
    if (!livres.length) { mot('sem_tipo_livre'); continue; }
    if (previa) { console.log(`  » ${ct.name} · ${nomeEtapa[d.stage_id]} · ${d.responsible || '?'} · toque ${st.n + 1} de 15${parar ? ' (PORTA ABERTA: ele só respondia por educação ou sumiu)' : ''} · engajamento: polite=${st.polite || 0} semResposta=${st.semResposta || 0}`); feitos++; continue; }
    const ctx = await contextoLead(conv); const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
    const lista = livres.slice(0, 8).map(t => `- ${t.id} (${t.nome}; gatilho: ${t.gatilho}; objetivo: ${t.objetivo}; usar quando: ${t.usar_quando}${t.exige_case ? '; usa case da lista' : ''}${t.exige_busca_na_web ? '; usa notícia COM FONTE' : ''}) exemplo de estilo (não copie): "${t.exemplo_falado}"`).join('\n');
    const extra = `MODO ACOMPANHAMENTO EM ÁUDIO (toque ${st.n + 1} de 15) para quem está em NEGOCIAÇÃO com o especialista ${primeiroNomeDe(d.responsible) || ''}. Objetivo: o lead curtir conversar com a gente e se aproximar da decisão por confiança, sem pressão. Escolha UM tipo de toque desta lista, o que melhor encaixa no que o CRM diz dele (nicho, canal, dor, objetivo, objeção, produto indicado, resumo, notas), e preencha tipo_toque com o id:\n${lista}\n${parar ? 'ATENÇÃO: ele vem respondendo só por educação ou sumiu: este é o ÚLTIMO toque, de porta aberta, leve, perguntando se ainda faz sentido ou se o momento mudou.\n' : ''}Escreva UMA mensagem falada de 35 a 70 palavras, na voz do David (tu, pra, tá), terminando em UMA pergunta concreta. Notícia ou dado de mercado só com fonte verdadeira (use a busca e preencha fonte_noticia); case só da lista de cases. Nunca fale valor, parcela ou condição, nunca pressione, nunca diga "vamos fechar", nunca repita o que já foi dito na conversa. Use acao "responder". Não preencha agendamento.\n\n${lerArq(NUT_MD).slice(0, 9000)}`;
    let r; try { r = gerar(montarPrompt(conv, ctxPrompt, msgs, extra), { web: livres.some(t => t.exige_busca_na_web) }); } catch (e) { log({ ev: 'erro_nutricao', negocio: d.id, erro: String(e).slice(0, 160) }); st.t = agora - (esperaDias - 1) * 864e5; salvar(); continue; }
    const texto = (r.mensagens || []).map(x => x.trim()).filter(Boolean)[0] || '';
    if (texto && texto.split(/\s+/).length > 80) { log({ ev: 'nutricao_pulada', negocio: d.id, nome: ct.name, motivo: 'longo_demais' }); st.t = agora - (esperaDias - 1) * 864e5; salvar(); continue; }
    if (r.acao !== 'responder' || !texto || FUNIL_PROIBIDO.test(texto)) { log({ ev: 'nutricao_pulada', negocio: d.id, nome: ct.name, motivo: !texto ? 'sem_texto' : 'regra' }); st.t = agora - (esperaDias - 1) * 864e5; salvar(); continue; }
    if (!podeEnviarAgora('proativo')) break;
    st.n++; st.t = agora; (st.tipos ||= []).push(r.tipo_toque || `toque${st.n}`); st.conversa = conv.id; if (parar) st.portaAberta = true; if (parar) st.descanso_ate = agora + 21 * 864e5; estado.nutricao[d.id] = st; estado.nutricao_proximo = agora + sorteio(15, 40) * 60_000; salvar(); // gravado antes do envio
    conv.viaOutro = false;
    if (r.imagem_ia?.pedido && CFG.imagemIA) { estado.fila_midia.push({ tipo: 'imagem_ia', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, ia: r.imagem_ia, t: Date.now() }); salvar(); }
    if (CFG.audio && !st.soTexto && !((st.semResposta || 0) >= 1)) enfileirarAudio(conv, texto, r); else await enviar(conv, [texto], 'proativo'); // áudio (voz do David); quem pediu texto ou ficou sem responder o toque anterior recebe só texto
    log({ ev: 'nutricao_toque', negocio: d.id, nome: ct.name, etapa: nomeEtapa[d.stage_id], n: st.n, tipo: r.tipo_toque, fonte: r.fonte_noticia || undefined, texto });
    anotar(conv, `Acompanhamento ${st.n} de 15 (${r.tipo_toque || 'toque'}): "${texto}"`, { chave: `nutricao|${d.id}|${st.n}`, deal: d.id }); await gravarNotas(); feitos++;
  }
  if (previa) console.log(`Acompanhamentos que sairiam agora: ${feitos}. Motivos de quem ficou de fora: ${JSON.stringify(motivos)}`);
}

// ---------- autonomia do closer: cada reunião é perguntada (SIM/NÃO); NÃO = agradece e passa para o próximo da ordem ----------
estado.aceite ||= {};         // atividade -> { closer, status: fila|pendente|ok|recusou|sem_resposta|fora, pedida_em, tentados, quando, alt }
estado.lembrete_closer ||= {}; // atividade -> t (lembrete de 30 min ao closer) · 'resumo|closer|dia' -> t (agenda do dia)
const closerOcupadoEmPergunta = nome => Object.values(estado.aceite).some(x => x.status === 'pendente' && normNome(x.closer) === normNome(nome))
  || Object.values(estado.aprovacoes || {}).some(x => x.status === 'pendente' && normNome(x.closer || '') === normNome(nome))
  || Object.values(estado.aprov_existente || {}).some(x => x.status === 'pendente' && normNome(x.closer || '') === normNome(nome));
async function notaAtividade(id, texto) { try { const [a] = await GET(`activities?select=notes&id=eq.${id}`); await PATCH(`activities?id=eq.${id}`, { notes: `${a?.notes ? a.notes + '\n\n' : ''}${texto}` }); } catch (e) { log({ ev: 'erro_nota_atividade', atividade: id, erro: String(e).slice(0, 120) }); } }
async function passarParaOutroCloser(aid, ac) {
  const [a] = await GET(`activities?select=id,title,type,notes,date_time,responsible,contact_id,deal_id,google_event_id&id=eq.${aid}&status=eq.pending`); if (!a) return;
  let livres = []; try { livres = await closersDisponiveis(new Date(a.date_time), { excluir: ac.tentados }); } catch {}
  const para = livres.find(c => !ac.tentados.includes(c.name) && !/^david/i.test(c.name) && estado.agenda_conectada?.[c.name]?.ok !== false) || livres.find(c => !ac.tentados.includes(c.name) && estado.agenda_conectada?.[c.name]?.ok !== false);
  if (para) {
    await reatribuirAtividade(a, para, { motivo: `${primeiroNomeDe(ac.closer)} não conseguiu fazer` });
    await notaAtividade(aid, `📋 ${ac.closer} não conseguiu fazer; passou para ${para.name} (${new Date().toLocaleString('pt-BR', { timeZone: TZ })}).`);
    estado.aceite[aid] = { closer: para.name, status: 'fila', tentados: [...ac.tentados, para.name], quando: a.date_time, criada: Date.now() }; salvar(); return;
  }
  const [ct] = a.contact_id ? await GET(`contacts?select=id,name,phone&id=eq.${a.contact_id}`) : [];
  const ok = ct && await ofertarNovoHorario(a, ct, 'o especialista não conseguiu e não havia outro livre');
  await notaAtividade(aid, `📋 ${ac.closer} não conseguiu fazer e não havia outro closer livre. ${ok ? 'O lead recebeu novas opções de horário.' : 'Precisa de ajuste manual.'}`);
  alertar(`⚠️ ${ac.closer} não consegue a reunião de ${ct?.name || a.title} (${quandoTxt(a.date_time)}) e não há outro closer livre. ${ok ? 'Ofereci novos horários ao lead.' : 'Resolva manualmente.'}`, [CFG.alerta]).catch(() => {});
}
async function aceiteDosClosers() {
  if (!CFG.aceiteCloser || estado.risco.nivel === 'total' || MODO_MANUAL) return;
  const sp = agoraSP(), hh = sp.getHours(); if (hh < 7 || hh >= 21 || Date.now() - (estado.ultimo_aceite || 0) < 60_000) return; estado.ultimo_aceite = Date.now();
  const agora = Date.now(), daOrdem = new Set(CFG.ordem.flat());
  const acts = (await GET(`activities?select=id,title,date_time,responsible,contact_id,deal_id&type=eq.meeting&status=eq.pending&date_time=gte.${new Date(agora + 45 * 60_000).toISOString()}&date_time=lte.${new Date(agora + 30 * 3600_000).toISOString()}&order=date_time.asc&limit=100`)).filter(a => daOrdem.has(normNome(a.responsible)) && !/^david/i.test(a.responsible));
  for (const a of acts) { // reunião nova (ou que trocou de closer) entra na fila de pergunta
    const ac = estado.aceite[a.id];
    if (estado.aprov_existente?.[a.id]?.status === 'pendente') continue;
    if (!ac || (normNome(ac.closer) !== normNome(a.responsible) && ac.status !== 'pendente')) estado.aceite[a.id] = { closer: a.responsible, status: 'fila', tentados: [...new Set([...(ac?.tentados || []), a.responsible])], quando: a.date_time, criada: agora };
  }
  for (const [aid, ac] of Object.entries(estado.aceite)) { // respostas de quem foi perguntado
    if (ac.status !== 'pendente') continue;
    try {
      const resp = await respostaDoCloser({ closer: ac.closer, pedida_em: ac.pedida_em }), min = (agora - ac.pedida_em) / 60_000, tel = CFG.closerFones[normNome(ac.closer)], alt = CFG.closerFonesAlt[normNome(ac.closer)];
      if (resp === 'sim') { ac.status = 'ok'; salvar(); log({ ev: 'closer_aceitou', atividade: aid, closer: ac.closer }); await notaAtividade(aid, `✅ ${ac.closer} confirmou que faz esta reunião (${new Date().toLocaleString('pt-BR', { timeZone: TZ })}).`); continue; }
      if (resp === 'nao') { ac.status = 'recusou'; salvar(); log({ ev: 'closer_recusou', atividade: aid, closer: ac.closer }); if (tel) alertar(`Valeu por avisar, ${primeiroNomeDe(ac.closer)}! Já passo essa reunião pra outro especialista.`, [tel]).catch(() => {}); await passarParaOutroCloser(aid, ac); continue; }
      if (alt && !ac.alt && min >= 15) { ac.alt = true; salvar(); await alertar(`(sem resposta no outro número) Você consegue fazer a reunião ${quandoTxt(ac.quando)}? Responde SIM ou NÃO.`, [alt]); }
      if (min >= 45 || new Date(ac.quando) - agora < 60 * 60_000) { ac.status = 'sem_resposta'; salvar(); log({ ev: 'closer_sem_resposta', atividade: aid, closer: ac.closer }); } // silêncio: a reunião continua com ele (ele recebe o lembrete de 30 min)
    } catch (e) { log({ ev: 'erro_aceite', atividade: aid, erro: String(e).slice(0, 150) }); }
  }
  const fila = Object.entries(estado.aceite).filter(([, x]) => x.status === 'fila').sort((p, q) => Date.parse(p[1].quando) - Date.parse(q[1].quando));
  for (const [aid, ac] of fila) { // pergunta uma reunião por vez a cada closer
    const a = acts.find(x => x.id === aid); if (!a) { ac.status = 'fora'; continue; }
    if (closerOcupadoEmPergunta(ac.closer)) continue;
    const tel = CFG.closerFones[normNome(ac.closer)]; if (!tel) { ac.status = 'sem_telefone'; continue; }
    const [ct] = a.contact_id ? await GET(`contacts?select=name,phone&id=eq.${a.contact_id}`) : [], rk = a.deal_id ? await rankDoDeal(a.deal_id) : 0;
    const fr = await fraseDoVendedor(ac.closer);
    const ok = await alertar(`🗓️ ${primeiroNomeDe(ac.closer)}, reunião pra você: *${ct?.name || (a.title || '').replace(/^Reunião Place2u & /, '')}* ${quandoTxt(a.date_time)}${rk ? ' · faturamento ' + FAIXAS_NOME[rk] : ''}.${fr ? '\n\n' + fr : ''}\n\nVocê consegue fazer? Responde *SIM* ou *NÃO*.`, [tel]);
    if (ok) { ac.status = 'pendente'; ac.pedida_em = Date.now(); log({ ev: 'closer_perguntado', atividade: aid, closer: ac.closer }); }
  }
  for (const [k, v] of Object.entries(estado.aceite)) if (Date.parse(v.quando) < agora - 864e5) delete estado.aceite[k];
  salvar();
}
async function lembretesCloser() { // agenda do dia às 7h30 e lembrete 30 min antes de cada reunião (com a situação do lead)
  if (estado.risco.nivel === 'total' || MODO_MANUAL) return;
  const sp = agoraSP(), hh = sp.getHours(), mm = sp.getMinutes(); if (hh < 7 || hh >= 21 || Date.now() - (estado.ultimo_lembrete_closer || 0) < 60_000) return; estado.ultimo_lembrete_closer = Date.now();
  const agora = Date.now(), hoje = diaSP(agora), daOrdem = new Set(CFG.ordem.flat());
  const acts = (await GET(`activities?select=id,title,date_time,responsible,contact_id,deal_id&type=eq.meeting&status=eq.pending&date_time=gte.${new Date(agora - 10 * 60_000).toISOString()}&date_time=lte.${new Date(agora + 16 * 3600_000).toISOString()}&order=date_time.asc&limit=100`)).filter(a => daOrdem.has(normNome(a.responsible)));
  const situacao = a => estado.confirmou[a.id] ? '✅ lead confirmou' : estado.audio_enviado_dia?.[a.id] || estado.confirmados_dia?.[a.id] ? '⏳ lead ainda não confirmou' : '• confirmação ainda não enviada';
  if (hh > 7 || (hh === 7 && mm >= 30)) for (const closer of [...new Set(acts.map(a => a.responsible))]) { // agenda do dia
    const k = `resumo|${normNome(closer)}|${hoje}`; if (estado.lembrete_closer[k]) continue; const tel = CFG.closerFones[normNome(closer)]; if (!tel) continue;
    const doDia = acts.filter(a => a.responsible === closer && diaSP(Date.parse(a.date_time)) === hoje); if (!doDia.length) continue;
    const linhas = []; for (const a of doDia) { const [ct] = a.contact_id ? await GET(`contacts?select=name&id=eq.${a.contact_id}`) : []; linhas.push(`• ${new Date(a.date_time).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })} ${ct?.name || a.title} · ${situacao(a)}`); }
    estado.lembrete_closer[k] = agora; salvar();
    await alertar(`☀️ ${cap1(saudacaoSP())}, ${primeiroNomeDe(closer)}! Sua agenda de hoje:\n${linhas.join('\n')}\n\nEu confirmo com cada lead e te aviso 30 min antes de cada uma.`, [tel]);
  }
  for (const a of acts) { // 30 min antes
    const falta = Date.parse(a.date_time) - agora; if (falta > 35 * 60_000 || falta < 15 * 60_000 || estado.lembrete_closer[a.id]) continue;
    const tel = CFG.closerFones[normNome(a.responsible)]; if (!tel) continue;
    const [ct] = a.contact_id ? await GET(`contacts?select=name,phone&id=eq.${a.contact_id}`) : [], rk = a.deal_id ? await rankDoDeal(a.deal_id) : 0, link = estado.links?.[a.id];
    estado.lembrete_closer[a.id] = agora; salvar();
    await alertar(`⏰ ${primeiroNomeDe(a.responsible)}, daqui a 30 min (${new Date(a.date_time).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })}): *${ct?.name || a.title}*${ct?.phone ? ' · ' + fmtFone(String(ct.phone).replace(/\\D/g, '')) : ''}${rk ? ' · faturamento ' + FAIXAS_NOME[rk] : ''}\n${situacao(a)}${(() => { const cid = Object.keys(estado.reunioes).find(k => estado.reunioes[k]?.atividade === a.id); const l = cid ? CICLOS.linhas(CICLOS.calcular(estado.numeros?.[cid])) : []; return l.length ? '\n📊 ' + l.slice(0, 2).join('\n📊 ') : ''; })()}\n${link ? 'Link da call: ' + link : 'O link da call não está no CRM: se ele não recebeu pelo convite, mande pra ele por aqui.'}${a.deal_id ? '\nFicha: ' + CFG.url + '/deal/' + a.deal_id : ''}`, [tel]);
    log({ ev: 'lembrete_closer', atividade: a.id, closer: a.responsible });
  }
  for (const k of Object.keys(estado.lembrete_closer)) if (agora - estado.lembrete_closer[k] > 3 * 864e5) delete estado.lembrete_closer[k];
}

// ---------- e-mail marketing personalizado (ActiveCampaign): a etapa do CRM aciona a régua; o texto de cada e-mail é escrito pela IA para o lead ----------
estado.email_ac ||= {}; // contato CRM -> { ac, regua, t, etapa, email }
const AC_URL = (env.ACTIVECAMPAIGN_URL || '').replace(/\/$/, ''), AC_KEY = env.ACTIVECAMPAIGN_KEY || '';
const AC_REGUAS = { 'closer': { tag: 're-closer', nome: 'Régua 2 · Closer Pós-Reunião', foco: 'ajudar a decidir: responder a dúvida mais provável e mostrar que quem já passou por isso avançou' }, 'negociacao': { tag: 're-negociacao-travada', nome: 'Régua 3 · Negociação Travada', foco: 'desarmar a objeção registrada com um dado e um caso parecido, sem pressão' }, 'reativacao': { tag: 're-reativacao', nome: 'Régua 4 · Reativação', foco: 'dar um motivo novo para voltar a conversar: o que mudou no mercado dele e quem já voltou a vender' }, 'curiosidade': { tag: 're-curiosidade', nome: 'Régua 7 · Curiosidade e Conversa', foco: 'despertar curiosidade com um dado do canal dele e um caso do mesmo nicho, só para puxar conversa' }, 'sdr': { tag: 're-sdr', nome: 'Régua 1 · SDR', foco: 'despertar curiosidade com um dado do canal dele e um caso do mesmo nicho' } };
async function ac(metodo, caminho, corpo) { // cliente enxuto da API v3 do ActiveCampaign; erro vira exceção curta (sem a chave)
  const r = await fetch(`${AC_URL}/api/3/${caminho}`, { method: metodo, headers: { 'Api-Token': AC_KEY, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
  const t = await r.text(); if (!r.ok) throw new Error(`AC ${metodo} ${caminho.split('?')[0]} → ${r.status} ${t.slice(0, 160)}`);
  return t ? JSON.parse(t) : {};
}
let acMapa = null;
async function acIds() { // ids dos campos (por tag de personalização) e das tags (por nome)
  if (acMapa) return acMapa; const f = await ac('GET', 'fields?limit=100'), t = await ac('GET', 'tags?limit=200');
  return (acMapa = { campos: Object.fromEntries(f.fields.map(x => [x.perstag, x.id])), tags: Object.fromEntries(t.tags.map(x => [x.tag, x.id])) });
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
async function acSync(ct, campos) { // cria/atualiza o contato pelo e-mail, inscreve na lista Leads Comerciais e devolve o id no AC
  const m = await acIds(), [nome, ...resto] = String(ct.name || '').trim().split(/\s+/);
  const fieldValues = Object.entries(campos).filter(([k, v]) => m.campos[k] && v).map(([k, v]) => ({ field: m.campos[k], value: String(v).slice(0, 4000) }));
  const r = await ac('POST', 'contact/sync', { contact: { email: ct.email, firstName: nome || '', lastName: resto.join(' '), phone: ct.phone || '', fieldValues } });
  const id = r.contact.id; await ac('POST', 'contactLists', { contactList: { list: 10, contact: id, status: 1 } }).catch(() => {}); return id;
}
async function acTag(acId, tag) { const m = await acIds(); if (!m.tags[tag]) throw new Error('tag inexistente no AC: ' + tag); await ac('POST', 'contactTags', { contactTag: { contact: acId, tag: m.tags[tag] } }).catch(e => { if (!/duplicate|already/i.test(String(e))) throw e; }); }
async function textoDoEmail(regua, ct, conv) { // parágrafo personalizado: dor dele + dado de mercado com fonte + case do mesmo nicho, na voz do David
  const ctx = await contextoLead(conv); const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
  const cs = escolherCases(`${ctx.campos?.['Nicho em que atua'] || ''} ${ctx.empresa?.name || ''}`, ctx.campos?.['Nicho em que atua'] || '', /shopee/i.test(ctx.campos?.['Marketplace escolhido'] || '') ? 'Shopee' : /amazon/i.test(ctx.campos?.['Marketplace escolhido'] || '') ? 'Amazon' : 'Mercado Livre');
  const prompt = `## Lead para e-mail (CRM)\n${JSON.stringify(ctxPrompt, null, 1)}\n\n## Cases disponíveis (use no máximo 1; só números que estão aqui)\n${cs.slice(0, 3).map(c => `- ${c.cliente} (${c.categoria} / ${c.nicho}, ${c.canal}): ${c.conquista}`).join('\n')}\n\n## Tarefa\nMODO E-MAIL (${regua.nome}). Escreva UM parágrafo de e-mail de 70 a 120 palavras, na voz do David (tu, pra, tá; sem "prezado"; sem travessão), que será colocado no meio de um e-mail da régua. Objetivo: ${regua.foco}. Abra pelo que o CRM diz da dor ou do objetivo dele (sem inventar); traga UM dado ou novidade do canal/nicho dele com fonte verdadeira (use a busca e devolva a URL em "fonte"); conte o case em situação, ação e número (só se encaixar); feche com um convite leve para responder o e-mail ou chamar no WhatsApp. Nunca fale preço, parcela ou desconto, nunca prometa resultado, nunca pressione. Devolva o parágrafo em mensagens[0].`;
  const r = await gerarComBuscaA(prompt); const texto = (r.mensagens || [])[0]?.trim(); if (!texto) throw new Error('IA sem texto'); return { texto, fonte: r.fonte || null, case: cs[0]?.cliente || null };
}
async function candidatosEmail() { // quem entra em qual régua (um contato, uma régua: closer > negociação > reativação > SDR)
  const agora = Date.now(), fn = await GET('funnels?select=id,name'), et = await GET('funnel_stages?select=id,name,funnel_id'), porFunil = Object.fromEntries(fn.map(f => [f.id, f.name])), nomeEtapa = Object.fromEntries(et.map(e => [e.id, `${porFunil[e.funnel_id]} · ${e.name.trim()}`]));
  const cand = new Map(), add = (contactId, regua, dealId, etapa, ref) => { if (contactId && !cand.has(contactId)) cand.set(contactId, { contactId, regua, dealId, etapa: etapa || '', ref }); };
  const feitas = await GETTodos(`activities?select=contact_id,deal_id,result,date_time&type=eq.meeting&status=eq.done&date_time=gte.${new Date(agora - 14 * 864e5).toISOString()}&date_time=lte.${new Date(agora - 20 * 3600_000).toISOString()}`);
  const abertos = Object.fromEntries((await GETTodos('deals?select=id,contact_id,stage_id,status,updated_at,created_at&status=eq.open')).map(d => [d.id, d]));
  for (const a of feitas) if (!/cancel|no.?show|n[aã]o compareceu/i.test(a.result || '') && abertos[a.deal_id] && !/pagamento|aceite/i.test(nomeEtapa[abertos[a.deal_id].stage_id] || '')) add(a.contact_id, 'closer', a.deal_id, nomeEtapa[abertos[a.deal_id].stage_id], a.date_time);
  for (const d of Object.values(abertos)) { const n = nomeEtapa[d.stage_id] || ''; if (/closer · negocia/i.test(n) && agora - Date.parse(d.updated_at) >= 5 * 864e5) add(d.contact_id, 'negociacao', d.id, n, d.updated_at); }
  for (const l of (estado.campanha?.levas || [])) for (const i of l.itens || []) if (i.status === 'enviado' && i.contact_id && agora - Date.parse(l.inicio) >= 864e5) add(i.contact_id, 'reativacao', i.deal_id || null, 'Campanha de perdidos (WhatsApp)', l.inicio);
  for (const d of Object.values(abertos)) { const n = nomeEtapa[d.stage_id] || ''; if (/reativa/i.test(n)) add(d.contact_id, 'reativacao', d.id, n, d.updated_at); }
  for (const d of Object.values(abertos)) { const n = nomeEtapa[d.stage_id] || ''; if (/sdr · (caixa|primeiro|cad[eê]ncia)/i.test(n) && agora - Date.parse(d.created_at) >= 3 * 864e5) add(d.contact_id, 'sdr', d.id, n, d.created_at); }
  for (const d of Object.values(abertos)) { const n = nomeEtapa[d.stage_id] || ''; if (/sdr · /i.test(n) && !/reuni|repasse/i.test(n) && agora - Date.parse(d.updated_at) >= 7 * 864e5) add(d.contact_id, 'reativacao', d.id, n + ' (parou de responder)', d.updated_at); }
  const perdidos = await GETTodos('deals?select=id,contact_id,stage_id,updated_at&status=eq.lost&order=updated_at.desc&limit=1500'); for (const d of perdidos) add(d.contact_id, 'reativacao', d.id, 'Perdido', d.updated_at);
  return [...cand.values()];
}
async function emailMarketing(previa = false) {
  if (!previa && (!CFG.emailMarketing || !AC_URL || !AC_KEY || MODO_MANUAL || SIMULAR)) return;
  const sp = agoraSP(), dow = sp.getDay(), h = sp.getHours(); if (!previa && (dow === 0 || dow === 6 || h < 8 || h >= 19)) return;
  const hoje = diaSP(Date.now()); if (!previa && (Object.values(estado.email_ac).filter(x => diaSP(x.t || 0) === hoje).length >= CFG.emailMaxDia || Date.now() < (estado.email_proximo || 0))) return;
  const cand = await candidatosEmail(), agora = Date.now(), motivos = {}, mot = m => { motivos[m] = (motivos[m] || 0) + 1; }, porRegua = {}, fila = []; let feitos = 0;
  const lote = Math.max(1, Math.min(CFG.emailLote, CFG.emailMaxDia - Object.values(estado.email_ac).filter(x => diaSP(x.t || 0) === hoje).length));
  const ids = cand.map(c => c.contactId), cts = {}; for (const lote of chunks(ids, 80)) for (const c of await GET(`contacts?select=id,name,email,phone,tags,notes&id=in.(${lote.join(',')})`)) cts[c.id] = c;
  for (const c of cand) {
    const ct = cts[c.contactId]; if (!ct) { mot('sem_contato'); continue; }
    if (!EMAIL_RE.test(String(ct.email || '').trim())) { mot('sem_email'); continue; }
    if (OPT_OUT.test([ct.tags, ct.notes].join(' '))) { mot('opt_out'); continue; }
    if (ehCliente({ contact_id: ct.id, email: ct.email, telefone: ct.phone })) { mot('cliente_ativo'); continue; }
    const j = estado.email_ac[ct.id]; if (j && j.regua === c.regua && agora - j.t < 30 * 864e5) { mot('ja_entrou_na_regua_ha_menos_de_30_dias'); continue; }
    if (j && agora - j.t < 7 * 864e5) { mot('recebeu_outra_regua_ha_menos_de_7_dias'); continue; }
    porRegua[c.regua] = (porRegua[c.regua] || 0) + 1;
    if (previa) { if (feitos < 12) console.log(`  » ${AC_REGUAS[c.regua].nome} · ${ct.name} · ${String(ct.email).replace(/^(.).*(@.*)$/, '$1***$2')} · ${c.etapa}`); feitos++; continue; }
    if (fila.length >= lote) break; // lote por rodada
    fila.push({ c, ct, j });
  }
  const processar = async ({ c, ct, j }) => {
    let regua = AC_REGUAS[c.regua], conv = { id: null, telefone: ct.phone || '', nome_contato: ct.name, contact_id: ct.id };
    try {
      const r = await textoDoEmail(regua, ct, conv), ctx = await contextoLead(conv), cf = ctx.campos || {};
      const acId = await acSync({ ...ct, email: String(ct.email).trim() }, { NICHO: cf['Nicho em que atua'], MARKETPLACE: cf['Marketplace escolhido'], FATURAMENTO: cf['Faturamento mensal?'], ETAPA: c.etapa.split(' · ').pop(), PIPELINE: c.etapa.split(' · ')[0], DOR: cf['DOR'] || cf['Dor'], OBJETIVO: cf['Objetivos'], OBJEO: cf['Objeção'], CLOSER: ctx.negocio?.closer, EMPRESA: ctx.empresa?.name, CASE_PROVA: r.case, TEXTO_IA: r.texto, LINK_AGENDAMENTO: `https://wa.me/55${String(CFG.alerta).replace(/^55/, '')}` });
      if (c.regua === 'reativacao' || c.regua === 'sdr') { if (r.case) { c.regua = 'curiosidade'; regua = AC_REGUAS.curiosidade; } } // perdido ou sem resposta: Régua 7 quando há case real do nicho (o e-mail 3 depende dele); senão segue a régua de origem
      await acTag(acId, regua.tag);
      estado.email_ac[ct.id] = { ac: acId, regua: c.regua, t: agora, etapa: c.etapa, email: ct.email, nome: ct.name, texto: r.texto }; salvar();
      log({ ev: 'email_ac_entrou', contato: ct.id, nome: ct.name, regua: regua.nome, etapa: c.etapa, case: r.case, fonte: r.fonte || undefined });
      await registrarNoCRM(conv, `📧 Entrou na ${regua.nome} no ActiveCampaign. Texto personalizado do e-mail: "${r.texto.slice(0, 300)}${r.texto.length > 300 ? '…' : ''}"`, { chave: `email|${c.regua}|${diaSP(agora)}`, deal: c.dealId || undefined });
      await planilha({ tipo: 'conversa', nome: ct.name, telefone: ct.phone || '', acao: 'e-mail ' + regua.nome, linhas: [{ quando: new Date().toISOString(), quem: 'David (e-mail)', texto: r.texto }] });
      feitos++;
    } catch (e) { log({ ev: 'erro_email_ac', contato: ct.id, regua: c.regua, erro: String(e).replace(AC_KEY, '***').slice(0, 220) }); estado.email_ac[ct.id] = { ...(j || {}), t: agora, regua: c.regua, erro: true }; salvar(); }
  };
  if (!previa && fila.length) { let i = 0; await Promise.all(Array.from({ length: Math.min(6, fila.length) }, async () => { while (i < fila.length) await processar(fila[i++]); })); estado.email_proximo = Date.now() + sorteio(8, 15) * 60_000; salvar(); log({ ev: 'email_ac_lote', enviados: feitos, fila: fila.length }); }
  // saída da régua: o negócio mudou de etapa => tag 'avancou'
  if (!previa) { let n = 0; for (const [cid, j] of Object.entries(estado.email_ac)) { if (n >= 10 || !j.ac || j.avancou || !j.etapa) continue; const d = Object.values((await GET(`deals?select=id,stage_id,contact_id&contact_id=eq.${cid}&status=eq.open&limit=1`)) || [])[0]; if (!d) continue; const nome = (await GET(`funnel_stages?select=name,funnel_id&id=eq.${d.stage_id}`))[0]; if (nome && !j.etapa.endsWith(nome.name.trim())) { try { await acTag(j.ac, 'avancou'); j.avancou = true; salvar(); log({ ev: 'email_ac_avancou', contato: cid, de: j.etapa, para: nome.name.trim() }); } catch {} n++; } } }
  if (previa) console.log(`Entrariam nas réguas (${cand.length} candidatos): ${JSON.stringify(porRegua)} · fora: ${JSON.stringify(motivos)}`);
}
async function emailRespondeu(contactId) { const j = estado.email_ac[contactId]; if (!j?.ac || j.respondeu) return; try { await acTag(j.ac, 'respondeu'); j.respondeu = true; salvar(); log({ ev: 'email_ac_respondeu', contato: contactId }); } catch (e) { log({ ev: 'erro_email_ac', contato: contactId, erro: String(e).replace(AC_KEY, '***').slice(0, 160) }); } } // lead respondeu no WhatsApp: sai da régua

// ---------- cards de agenda feitos por código (dados exatos): reunião marcada e novo horário; no máximo 1 imagem por lead por dia e 3 na jornada ----------
estado.img_lead ||= {}; // conversa -> [timestamps]
function podeImagem(convId) { const l = estado.img_lead[convId] || []; return l.length < 6 && !l.some(t => Date.now() - t < 20 * 3600_000); }
function marcarImagem(convId) { (estado.img_lead[convId] ||= []).push(Date.now()); salvar(); }
const diaCurto = q => { const d = new Date(q), sem = d.toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'long' }).replace(/-feira.*/, ''), dm = d.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' }); return `${sem.charAt(0).toUpperCase() + sem.slice(1)}, ${dm}`; };
const horaCurta = q => new Date(q).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
function enfileirarCardAgenda(conv, d) { if (!CFG.cardAgenda || !conv?.id) return; estado.fila_midia.push({ tipo: 'card_agenda', conv: { id: conv.id, telefone: conv.telefone, numero_id: conv.numero_id, nome_contato: conv.nome_contato }, d, t: Date.now() }); salvar(); }
async function enviarCardAgenda(item) {
  if (Date.now() - item.t > 20 * 60_000) { log({ ev: 'card_agenda_descartado', conversa: item.conv.id, motivo: 'velho' }); return; } // mídia nunca atrasa o que é urgente
  if (!podeImagem(item.conv.id)) { log({ ev: 'card_agenda_pulado', conversa: item.conv.id, motivo: 'limite de imagens do lead' }); return; }
  const d = item.d, arq = path.join(RECORTES, `agenda-${item.conv.id.slice(0, 8)}-${Date.now()}.png`);
  const args = [path.join(HERE, 'agenda_card.py'), arq, d.antiga ? 'novo' : 'agenda', primeiroNomeDe(d.nome), diaCurto(d.quando), horaCurta(d.quando), primeiroNomeDe(d.closer), d.canal || '', ...(d.antiga ? [diaCurto(d.antiga), horaCurta(d.antiga)] : [])];
  const r = await spawnA(PY, ['-I', ...args], { timeout: 60_000 }); if (r.status !== 0) { log({ ev: 'erro_card_agenda', erro: (r.stderr || '').slice(-200) }); return; }
  await enviarMidia(item.conv.id, arq, d.antiga ? 'Ajustei o horário. Vale este novo.' : `Salva aí pra não esquecer. O ${d.closer} vai te chamar por outro número com o link da reunião.`);
  marcarImagem(item.conv.id); log({ ev: 'card_agenda_enviado', conversa: item.conv.id, modo: d.antiga ? 'novo' : 'agenda' });
}
// ---------- loop ----------
// ---------- reengajar: campanha de levas de 7, do quente ao frio, com porta de resposta ----------
// Textos sem data (a campanha pode começar em qualquer dia). Alternados: um texto diferente por lead, em rodízio.
const CAMPANHA_TEXTOS = [
  // 1 · curiosidade + pergunta de dor (abre a conversa, sem vender)
  s => `${s} Tudo bem? Aqui é o David, CEO da Place2u. Lembrei de você e queria entender uma coisa: o que mais tá travando suas vendas no marketplace hoje, anúncio, preço ou estoque? Pergunto porque quero te ajudar a destravar isso, sem compromisso.`,
  // 2 · autoridade + reciprocidade (apresentação como CEO, oferta de valor antes de pedir nada)
  s => `${s} David aqui, diretor executivo da Place2u. Preparei um diagnóstico rápido de um anúncio parecido com o seu, com 3 pontos que costumam travar a venda. Se quiser, te mando sem custo nenhum, é só responder "manda".`,
  // 3 · urgência real (Black Friday) + pedido de compromisso pequeno
  s => `${s} Passando rapidinho porque a Black Friday tá chegando e a janela pra ajustar anúncio e estoque é curta. Se topar, eu olho com você o que mudar antes da correria. Consegue 15 minutos esta semana?`,
];
const primeiroNome = n => (String(n || '').trim().split(/\s+/)[0] || '').replace(/^./, c => c.toUpperCase());
const saudacao = n => (primeiroNome(n) ? `Oi, ${primeiroNome(n)}!` : 'Oi!');
async function GETTodos(p) { // PostgREST devolve no máximo 1000 linhas por chamada: pagina
  let out = [], o = 0; for (;;) { const pg = await GET(`${p}${p.includes('?') ? '&' : '?'}limit=1000&offset=${o}`); out = out.concat(pg); if (pg.length < 1000) break; o += 1000; } return out;
}
// Fila hot→cold: quente = já conversou e sumiu, ou tem proposta sem resposta; morno = perdido nos últimos 90 dias; frio = perdido há mais tempo.
async function montarCampanha() {
  const agora = Date.now(), seteDias = agora - 7 * 864e5, noventaDias = agora - 90 * 864e5;
  const convs = await GETTodos('whatsapp_conversas?select=id,telefone,contact_id');
  const cidConv = Object.fromEntries(convs.map(c => [c.id, c.contact_id]));
  const entradas = await GETTodos('whatsapp_mensagens?select=conversa_id,enviada_em&direcao=eq.entrada&order=enviada_em.desc');
  const ultEntrada = {}; for (const m of entradas) { const k = cidConv[m.conversa_id]; if (k && !ultEntrada[k]) ultEntrada[k] = m.enviada_em; }
  const stages = await GET('funnel_stages?select=id,name'); const idsProposta = stages.filter(x => /proposta/i.test(x.name)).map(x => x.id);
  const negocios = await GETTodos('deals?select=contact_id,status,updated_at,stage_id');
  const ganhou = new Set(negocios.filter(d => d.status === 'won').map(d => d.contact_id));
  const emProposta = new Set(negocios.filter(d => idsProposta.includes(d.stage_id) && d.status !== 'won').map(d => d.contact_id));
  const perdidoEm = {}; for (const d of negocios) if (d.status === 'lost' && d.contact_id) perdidoEm[d.contact_id] = Math.max(perdidoEm[d.contact_id] || 0, Date.parse(d.updated_at) || 0);
  const emReuniao = new Set(Object.keys(estado.reunioes || {}).map(cid => cidConv[cid]).filter(Boolean));
  const cids = [...new Set([...Object.keys(perdidoEm), ...emProposta])];
  const contatos = {}; for (let i = 0; i < cids.length; i += 80) for (const c of await GET(`contacts?select=id,name,phone&id=in.(${cids.slice(i, i + 80).join(',')})`)) contatos[c.id] = c;
  const jaContatados = new Set((estado.campanha?.levas || []).flatMap(l => l.itens.map(i => i.contact_id)));
  const fila = [], vistos = new Set();
  for (const cid of cids) {
    const c = contatos[cid]; if (!c || jaContatados.has(cid)) continue;
    if (ganhou.has(cid) || emReuniao.has(cid)) continue;
    if (ultEntrada[cid] && Date.parse(ultEntrada[cid]) > seteDias) continue; // falou comigo nos últimos 7 dias: já está no fluxo normal
    const tel = normTel(c.phone); if (!TEL_BR.test(tel) || optOutado(tel) || vistos.has(tel)) continue; vistos.add(tel);
    const respondeu = !!ultEntrada[cid];
    const tier = (respondeu || emProposta.has(cid)) ? 1 : (perdidoEm[cid] && perdidoEm[cid] >= noventaDias ? 2 : 3); // 1 quente, 2 morno, 3 frio
    const ultimo = Math.max(Date.parse(ultEntrada[cid] || 0) || 0, perdidoEm[cid] || 0);
    fila.push({ contact_id: cid, tel, nome: c.name || '', tier, ultimo, status: 'na_fila' });
  }
  fila.sort((a, b) => a.tier - b.tier || b.ultimo - a.ultimo);
  estado.campanha = { ...(estado.campanha || {}), montada_em: new Date().toISOString(), fila: fila.map(({ ultimo, ...x }) => x), levas: estado.campanha?.levas || [], seq: estado.campanha?.seq || 0 };
  salvar();
  const porTier = fila.reduce((a, x) => (a[x.tier] = (a[x.tier] || 0) + 1, a), {});
  log({ ev: 'campanha_montada', total: fila.length, quente: porTier[1] || 0, morno: porTier[2] || 0, frio: porTier[3] || 0 });
  return { total: fila.length, quente: porTier[1] || 0, morno: porTier[2] || 0, frio: porTier[3] || 0 };
}
async function respostasDaLeva(leva) { // quantos da leva responderam depois do envio
  let n = 0;
  for (const it of leva.itens.filter(i => i.status === 'enviado' && i.conversa_id)) {
    const r = await GET(`whatsapp_mensagens?select=id&conversa_id=eq.${it.conversa_id}&direcao=eq.entrada&enviada_em=gt.${it.enviado_em}&limit=1`);
    if (r.length) n++;
  }
  return n;
}
async function motivoCampanha(item) { // checagem na hora do envio: o plano é de horas antes
  if (optOutado(item.tel)) return 'opt_out';
  if (item.contact_id && (await GET(`deals?select=id&contact_id=eq.${item.contact_id}&status=eq.won&limit=1`)).length) return 'ganhou';
  const desde = new Date(Date.now() - 7 * 864e5).toISOString();
  const cv = await GET(`whatsapp_conversas?select=id&telefone=in.(${variantesTel(item.tel).join(',')})&limit=5`);
  for (const c of cv) {
    if (estado.reunioes && estado.reunioes[c.id]) return 'reuniao';
    if ((await GET(`whatsapp_mensagens?select=id&conversa_id=eq.${c.id}&direcao=eq.entrada&enviada_em=gt.${desde}&limit=1`)).length) return 'respondeu_recente';
  }
  return null;
}
let semFrioLog = 0;
async function reengajar(nivelRisco = null) {
  const C = estado.campanha; if (!C || !CFG.campanhaAtiva) return;
  if (SIMULAR || MODO_MANUAL) return;
  if (C.pausado) return; // erro de envio: fica parada até --campanha-retomar
  if (nivelRisco) return; // risco: a campanha simplesmente não anda nesta rodada
  const ag = agoraSP(), dow = ag.getDay(), h = ag.getHours();
  const fds = dow === 0 || dow === 6;
  if (fds ? (!CFG.campanhaFds || h < 6 || h >= (CFG.hFimFds || 20)) : (h < 6 || h >= 18)) return; // seg–sex 9–18h; sábado e domingo só com CAMPANHA_FDS=sim, até o fim da janela
  if (!C.levas) C.levas = [];
  let leva = C.levas.at(-1);
  const agora = Date.now();
  if (!leva || leva.fim) {
    if (!C.fila.length) return; // acabou
    if (leva) { // porta: 20–30% responderam (2 de 7) → avança; senão espera 1h30 desde o fim da leva
      const resp = await respostasDaLeva(leva);
      const esperou = agora >= new Date(leva.fim).getTime() + 90 * 60_000;
      if (resp < 2 && !esperou) return;
      leva.respostas = resp;
    }
    const hoje = C.levas.filter(l => diaSP(l.inicio) === diaSP()).length;
    if (hoje >= CFG.campanhaLevasDia) return; // limite de levas por dia
    const pegos = C.fila.splice(0, 7);
    leva = { n: C.levas.length + 1, inicio: new Date().toISOString(), fim: null, itens: pegos.map(x => ({ ...x, status: 'pendente', texto: CAMPANHA_TEXTOS[(C.seq++) % 3](saudacao(x.nome)) })) };
    C.levas.push(leva); salvar();
    log({ ev: 'campanha_leva_aberta', leva: leva.n, tiers: leva.itens.map(i => i.tier), tamanho: leva.itens.length });
  }
  const item = leva.itens.find(i => i.status === 'pendente');
  if (!item) { leva.fim = new Date().toISOString(); salvar(); return; }
  if (agora < (C.proximo_envio_em || 0)) return; // intervalo humano entre um envio e outro
  const numero = await numeroFrio(); if (!numero) { if (Date.now() - (semFrioLog || 0) > 600_000) { semFrioLog = Date.now(); log({ ev: 'campanha_sem_numero_frio' }); } return; }
  if (!podeEnviarNumero(numero.id)) return; // teto do número frio (não disputa com as confirmações do número principal)
  const motivo = await motivoCampanha(item);
  if (motivo) { item.status = 'pulado'; item.motivo = motivo; salvar(); log({ ev: 'campanha_pulado', leva: leva.n, lead: item.nome, motivo }); return; }
  item.status = 'enviando'; salvar(); // se cair aqui, nunca reenvia
  let res;
  try { res = await crm({ numero_id: numero.id, telefone: item.tel, contact_id: item.contact_id || null, texto: item.texto }); }
  catch (e) {
    contaErro(e, numero.nome);
    if (/→ 4\d\d/.test(String(e))) { item.status = 'pulado'; item.motivo = 'erro_4xx'; salvar(); return; } // sem WhatsApp: só esse contato
    item.status = 'erro'; C.pausado = 'erro de envio'; salvar(); log({ ev: 'campanha_pausada', motivo: C.pausado, erro: String(e).slice(0, 150) }); return;
  }
  item.status = 'enviado'; item.enviado_em = new Date().toISOString(); item.conversa_id = res?.conversa_id || null;
  if (res?.wa_id) estado.meus_wa[res.wa_id] = 1;
  marcarEnvio(item.conversa_id, 'proativo'); // pacing do número
  estado.disparos[item.tel] = { t: item.enviado_em, conversa_id: item.conversa_id, nome: item.nome, fila: 'reengajar' };
  if (item.conversa_id) estado.respondidas[item.conversa_id] = null;
  C.proximo_envio_em = Date.now() + sorteio(CFG.inscGapMin, CFG.inscGapMax) * 60_000;
  if (!leva.itens.some(i => i.status === 'pendente')) leva.fim = item.enviado_em;
  salvar();
  log({ ev: 'reengajar', leva: leva.n, tier: item.tier, lead: item.nome, texto: item.texto, conversa: item.conversa_id });
  await planilha({ tipo: 'toque', toque: 1, telefone: item.tel, nome: item.nome, mensagem: item.texto, quem: CFG.remetente.split(',')[0], origem: 'reengajar' });
}

// ---------- retomarFunil: retoma, na conversa que já existe, os negócios abertos parados no funil do closer (Pagamento > Aceite verbal > Negociação) ----------
// Desligada por padrão (FUNIL_ATIVO=sim liga). Régua por negócio em estado.funil[dealId] = { n, t, conversa_id, etapa, status, resp, nome, aviso }: toque 1 e, 7 dias depois e só em silêncio, toque 2. Nunca mais que 2.
// Regras puras (sem rede; quem testa é --autoteste-funil):
const FUNIL_ETAPAS = [/pagamento/i, /aceite/i, /negocia/i, /apresenta/i]; // 0 e 1 (pagamento/aceite) ficam FORA da régua: quem fala é o closer // ordem de prioridade; os ids vêm de funnel_stages pelo nome
const ordemEtapa = nome => FUNIL_ETAPAS.findIndex(re => re.test(nome || '')); // -1 = etapa fora da régua
const ordenarFunil = ds => [...ds].sort((a, b) => a.ordem - b.ordem || Date.parse(a.updated_at) - Date.parse(b.updated_at)); // dentro da etapa, o parado há mais tempo primeiro
const janelaFunil = (d, c = CFG) => d.getDay() >= 1 && d.getDay() <= 5 && d.getHours() >= 6 && d.getHours() < 18 && janelaEm(d, c); // d: horário de São Paulo
const funilHoje = (est = estado, agora = Date.now()) => Object.values(est.funil || {}).filter(f => f.t && diaSP(f.t) === diaSP(agora)).length; // envios da régua hoje (teto FUNIL_MAX_DIA)
const funilDaConversa = (convId, est = estado, agora = Date.now()) => Object.entries(est.funil || {}).find(([, f]) => f.conversa_id === convId && f.status === 'enviado' && agora - f.t < 14 * 864e5) || null; // [dealId, f] da retomada dos últimos 14 dias
const deveAvisarFunil = (f, respostaEm, agora = Date.now()) => !!f && !f.aviso && agora - f.t < 14 * 864e5 && +new Date(respostaEm) > f.t; // primeira resposta a uma retomada, ainda sem aviso ao vendedor
const mascTel = t => String(t || '').replace(/^(\d{4})\d+(\d{2})$/, '$1*****$2');
const FUNIL_PROIBIDO_RE = /R\$|\breais\b|black|desconto|parcel|\b\d+\s?x\b|\d+\s?%/i;
const FUNIL_PROIBIDO = { test: t => FUNIL_PROIBIDO_RE.test(t) || PRECO_FRIO.test(t) || /\bmil\b|https?:\/\/|www\.|condi[cç][aã]o especial|promo[cç][aã]o|\b\d{1,2}\s?h\b|amanh[ãa]\s+(de\s+)?(manh[ãa]|tarde|cedo)/i.test(t) }; // a retomada não cita preço, desconto, parcela, Black Friday, link nem horário (inclui a guarda de preço do envio a frio)
const ERRO_400 = /→ 400\b/; // só o 400 pula o negócio; 401, 403, 429 e 5xx pausam a régua
const idsDoCloser = funis => funis.filter(f => /closer/i.test(f.name)).map(f => f.id); // outros funis repetem os nomes das etapas: vale só o do closer
const etapasDaRegua = (idsCloser, stages) => stages.filter(s => ordemEtapa(s.name) > -1 && idsCloser.includes(s.funnel_id));
function notaRespostaFunil(f) { // o lead respondeu a uma retomada: a conversa segue com o especialista, não com a venda do SDR
  const esp = primeiroNome(f.resp) || 'o especialista';
  return `\n## Retomada do funil\nEste negócio é do especialista ${esp} (etapa ${f.etapa}). Ele já recebeu uma retomada e respondeu. NÃO cite preço, valor, parcela nem condição; NÃO ofereça horário novo; NÃO gere venda, link nem agendamento (deixe venda e agendamento vazios). Diga que ${esp} chama. Se ele quiser avançar ou negociar, use acao "humano".`;
}
function motivoFunil(x, agora = Date.now(), est = estado) { // por que este negócio fica de fora agora (null = pode receber). x: { deal, naEtapa, tel, interno, convs, conv, convIds, ultEntrada, ultimaMsg, humanoEm, reuniao }
  const D3 = 3 * 864e5, H20 = 20 * 3600_000, f = (est.funil || {})[x.deal.id], vs = variantesTel(x.tel || '');
  if (x.deal.status !== 'open') return 'ganho_ou_perdido';
  if (!x.naEtapa) return 'saiu_da_etapa';
  if (x.cliente) return 'cliente'; // já comprou: não recebe régua de venda
  if (x.ordem === 0 || x.ordem === 1) return 'etapa_fechamento'; // aceite verbal e pagamento: o Oráculo não fala
  if (x.deal.updated_at && agora - Date.parse(x.deal.updated_at) < D3) return 'closer_mexeu'; // o closer mexeu há pouco, por fora do inbox
  if (!TEL_BR.test(x.tel || '')) return 'sem_celular';
  if (x.interno) return 'interno';
  if (x.optCRM || vs.some(v => (est.optout || {})[v])) return 'opt_out'; // pedido de saída: na conversa ou anotado no CRM
  if (!x.conv) return x.convs ? 'lead_nunca_escreveu' : 'sem_conversa';
  if (x.atividade) return 'atividade_pendente'; // ligação, follow-up ou reunião pendente no CRM (do negócio ou do contato)
  if (x.convIds.some(id => +new Date(est.reunioes?.[id]?.quando || 0) > agora)) return 'reuniao_pendente';
  if (x.convIds.some(id => est.vendas?.[id])) return 'venda_em_curso'; // cobrancas() já cuida do link
  if (vs.some(v => est.disparos?.[v]?.fila === 'reengajar') || (est.campanha?.levas || []).some(l => l.itens.some(i => vs.includes(i.tel) && (i.status === 'enviado' || i.status === 'enviando')))) return 'recebeu_reengajar';
  if (Object.entries(est.funil || {}).some(([k, g]) => k !== String(x.deal.id) && x.convIds.includes(g.conversa_id) && agora - g.t < 30 * 864e5)) return 'duplicado'; // outro negócio da mesma conversa já teve retomada: uma pessoa, uma régua
  if (f && f.status !== 'enviado') return f.status === 'pulado' ? 'pulado_antes' : 'envio_incerto'; // caiu no meio de um envio ou deu erro: nunca reenvia sozinho
  if (f && x.ultEntrada > f.t) return 'respondeu'; // saiu da régua: a conversa normal assume
  if (f && f.n >= 3) return 'teto_3_toques'; // 2 textos + 1 imagem de impacto; depois disso, ligação da SDR
  if (f && f.n >= 2 && !CFG.funilImpacto) return 'teto_2_toques';
  if (f && agora - f.t < 7 * 864e5) return 'aguarda_7_dias';
  if (agora - (x.humanoEm || 0) < D3) return 'humano_recente';
  if (agora - (x.ultimaMsg || 0) < D3) return 'conversa_viva'; // followups ou o closer cuidam
  if ((est.envios || []).some(e => x.convIds.includes(e.conversa_id) && e.tipo !== 'resposta' && agora - e.t < H20) || vs.some(v => agora - +new Date(est.disparos?.[v]?.t || 0) < H20) || x.convIds.some(id => agora - (est.followups?.[id]?.t || 0) < H20) || Object.values(est.boasvindas || {}).some(b => x.convIds.includes(b.conversa_id) && agora - +new Date(b.t || 0) < H20)) return 'proativo_20h';
  if (x.conv.numero !== 'open') return 'numero_fechado'; // não troca de número: pula
  return null;
}
function extraFunil(ordem, n, resp, dias) { // instrução do texto por etapa e toque
  const esp = primeiroNome(resp) || 'o especialista';
  const corpo = ordem >= 2 ? `NUTRIÇÃO (etapa ${ordem === 3 ? 'Apresentação' : 'Negociação'}, o especialista ${esp} conduz): mande UMA coisa de valor, curta: um case real do mesmo nicho/canal ou uma novidade útil do marketplace dele, sem pedir decisão, sem horário, sem preço e sem cobrança. Termine com uma pergunta leve sobre o negócio dele (não sobre a proposta).` : ordem === 2
    ? (n === 1 ? `Retome o ponto exato em que a conversa parou e pergunte se ficou alguma dúvida do que o especialista (${esp}) apresentou.` : 'Este é o segundo e último toque: pergunte, com leveza, qual foi a decisão, e deixe a porta aberta (se não for o momento, sem problema).')
    : `Ele JÁ disse sim (etapa ${ordem === 0 ? 'Pagamento' : 'Aceite verbal'}). Faça UMA pergunta só: o que falta para concluir. Não diga que você resolve valor ou condição: quem resolve é o ${esp}. Não use as palavras etapa, funil ou parado.${n === 2 ? ' Este é o segundo e último toque: deixe a porta aberta com leveza.' : ''} Não mande link novo e não invente valor.`;
  const gatilho = n === 1 ? 'GATILHO deste toque: reciprocidade e empatia. Reconheça o momento dele (decidir investimento não é simples), ofereça algo útil sem pedir nada em troca (por exemplo, te mandar a conta do que ficou em aberto) e termine com UMA pergunta concreta de escolha entre 2 ou 3 opções, não aberta (por exemplo: o que pesa mais hoje pra decidir, o investimento, o prazo ou a segurança do resultado?).' : 'GATILHO deste toque: aversão à perda real e compromisso pequeno. Mostre, sem número e sem pressão, o que ele segue perdendo enquanto o ponto fica em aberto (a vitrine parada, o concorrente na frente) e peça um sim ou não curto sobre o próximo passo. Escassez só se for verdade: a agenda do especialista é limitada, nunca invente vaga ou prazo.';
  return `MODO RETOMADA DO FUNIL (toque ${n} de 2): ${gatilho} Este lead tem negócio aberto com o especialista ${esp} e a conversa está parada há ${dias} dia(s). Escreva UMA mensagem curta, no tom do David, clara e executiva, com uma ideia só. ${corpo} REGRAS ABSOLUTAS: NÃO negocie valor; NÃO cite preço, valor, desconto, parcela nem porcentagem; NÃO mencione Black Friday nem condição especial; NÃO ofereça horário de reunião (ele já fez reunião) a menos que ele peça; NÃO se ofereça para destravar ou negociar; NÃO use case nem número de resultado. Se ele quiser avançar, diga que você chama o ${esp}. Encerre com UMA pergunta só. Use acao "responder". Não preencha agendamento nem venda.`;
}
// Lê o CRM (só leitura) e devolve { etapas, fila, fora, todos }: fila na ordem de envio; fora = motivo -> quantos; todos = cada negócio com o seu motivo. soDeal: confere de novo um único negócio (na hora do envio).
async function montarFunil(soDeal = null) {
  const agora = Date.now(), d3 = new Date(agora - 3 * 864e5).toISOString();
  const doCloser = idsDoCloser(await GET('funnels?select=id,name'));
  if (!doCloser.length) { log({ ev: 'funil_sem_closer' }); return { etapas: [], fila: [], fora: {}, todos: [] }; } // sem funil do closer, a régua não anda
  const etapas = etapasDaRegua(doCloser, await GET('funnel_stages?select=id,name,funnel_id'));
  const etapaDe = Object.fromEntries(etapas.map(s => [s.id, s]));
  if (!etapas.length) return { etapas, fila: [], fora: {}, todos: [] };
  const deals = ordenarFunil((await GETTodos(`deals?select=id,title,contact_id,status,responsible,stage_id,updated_at&${soDeal ? `id=eq.${soDeal}` : `status=eq.open&stage_id=in.(${etapas.map(s => s.id).join(',')})`}`)).map(d => ({ ...d, ordem: etapaDe[d.stage_id] ? ordemEtapa(etapaDe[d.stage_id].name) : 9 }))); // 9 = saiu das etapas da régua
  const cids = [...new Set(deals.map(d => d.contact_id).filter(Boolean))], contatos = {};
  for (const lote of chunks(cids, 80)) for (const c of await GET(`contacts?select=id,name,phone,tags,notes&id=in.(${lote.join(',')})`)) contatos[c.id] = c;
  const ganhos = new Set(); for (const lote of chunks(cids, 80)) for (const g of await GETTodos(`deals?select=contact_id&status=eq.won&contact_id=in.(${lote.join(',')})`)) ganhos.add(g.contact_id); // cliente ativo
  const tels = [...new Set(cids.map(id => normTel(contatos[id]?.phone)).filter(t => TEL_BR.test(t)))];
  let convs = []; for (const lote of chunks(tels.flatMap(variantesTel), 80)) convs = convs.concat(await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,ultima_mensagem_em&telefone=in.(${lote.join(',')})`));
  const numeros = Object.fromEntries((await GET('whatsapp_numeros?select=id,estado')).map(n => [n.id, n.estado]));
  const ultEntrada = {}, humanoEm = {}, recente = {};
  for (const lote of chunks(convs.map(c => c.id), 60)) {
    for (const m of await GETTodos(`whatsapp_mensagens?select=conversa_id,enviada_em,conteudo&direcao=eq.entrada&conversa_id=in.(${lote.join(',')})&order=enviada_em.desc`)) if (!ROBO.test(m.conteudo || '')) ultEntrada[m.conversa_id] ||= +new Date(m.enviada_em); // resposta automática não conta como resposta do lead
    for (const m of await GETTodos(`whatsapp_mensagens?select=conversa_id,wa_id,direcao,enviado_por,enviada_em&enviada_em=gte.${d3}&conversa_id=in.(${lote.join(',')})&order=enviada_em.desc`)) { recente[m.conversa_id] ||= +new Date(m.enviada_em); if (m.direcao === 'saida' && !ehMinha(m)) humanoEm[m.conversa_id] ||= +new Date(m.enviada_em); }
  }
  const ativ = await GET(`activities?select=contact_id,deal_id&type=in.(meeting,call,follow_up)&status=eq.pending&date_time=gte.${new Date(agora).toISOString()}&limit=2000`); // reunião, ligação ou follow-up pendente no futuro
  const comAtiv = new Set(ativ.flatMap(a => [a.contact_id, a.deal_id]).filter(Boolean));
  const internos = new Set([...Object.values(CFG.closerFones || {}), CFG.alerta, ...CFG.alertaPago, ...CFG.numerosIgnorar].filter(Boolean).flatMap(variantesTel));
  const fila = [], fora = {}, todos = [], vistos = new Set();
  for (const d of deals) {
    const c = contatos[d.contact_id], tel = normTel(c?.phone), vs = variantesTel(tel);
    const meus = convs.filter(v => vs.includes(v.telefone)), comFala = meus.filter(v => ultEntrada[v.id]).sort((a, b) => new Date(b.ultima_mensagem_em || 0) - new Date(a.ultima_mensagem_em || 0));
    const max = f => Math.max(0, ...meus.map(f));
    const x = { deal: d, naEtapa: d.ordem < 9, etapa: etapaDe[d.stage_id]?.name || '', ordem: d.ordem, nome: c?.name || d.title || '', tel, interno: vs.some(v => internos.has(v)), convs: meus.length,
      conv: comFala[0] ? { ...comFala[0], nome_contato: c?.name || comFala[0].nome_contato, contact_id: comFala[0].contact_id || d.contact_id, numero: numeros[comFala[0].numero_id] || '' } : null, convIds: meus.map(v => v.id),
      ultEntrada: max(v => ultEntrada[v.id] || 0), ultimaMsg: max(v => Math.max(recente[v.id] || 0, +new Date(v.ultima_mensagem_em || 0))), humanoEm: max(v => humanoEm[v.id] || 0), atividade: comAtiv.has(d.id) || comAtiv.has(d.contact_id), cliente: ganhos.has(d.contact_id), optCRM: OPT_OUT.test([c?.tags, c?.notes].join(' ')) };
    const motivo = motivoFunil(x, agora) || (vistos.has(tel) ? 'duplicado' : null); // uma pessoa, uma régua
    todos.push(x); if (motivo) { fora[motivo] = (fora[motivo] || 0) + 1; x.motivo = motivo; continue; }
    vistos.add(tel); fila.push(x);
  }
  return { etapas, fila, fora, todos };
}
function textoFunil(x, msgs, ctx) { // gera o texto do próximo toque; devolve '' se o modelo não respondeu dentro das regras (2 tentativas)
  const n = (estado.funil[x.deal.id]?.n || 0) + 1, dias = Math.max(3, Math.round((Date.now() - x.ultimaMsg) / 864e5));
  const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
  const prompt = montarPrompt(x.conv, ctxPrompt, msgs, extraFunil(x.ordem, n, x.deal.responsible, dias), true);
  for (const reforco of ['', ' A tentativa anterior citou preço, desconto, parcela, porcentagem ou Black Friday: reescreva sem nada disso.']) {
    const r = gerar(prompt + reforco), t = (r.mensagens || []).map(s => s.trim()).filter(Boolean)[0] || '';
    if (r.acao === 'responder' && t && !FUNIL_PROIBIDO.test(t)) return t;
  }
  return '';
}
const msgsFunil = async convId => (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${convId}&order=enviada_em.desc&limit=40`)).reverse();
const FUNIL_LIBERAR = path.join(HERE, 'pedidos', 'funil-retomar');
let funilEsperaAte = 0; const funilPulos = new Set(); // em memória: fila vazia (espera a próxima varredura) e negócios cujo texto não saiu dentro das regras
async function retomarFunil(nivelRisco = null) {
  if (!estado.funil_pausado && !SIMULAR && !MODO_MANUAL && fs.existsSync(FUNIL_LIBERAR)) fs.unlinkSync(FUNIL_LIBERAR); // pedido de --funil-retomar sem pausa não vale: apaga
  if (!CFG.funilAtivo || SIMULAR || MODO_MANUAL) return;
  if (estado.funil_pausado && fs.existsSync(FUNIL_LIBERAR)) { fs.unlinkSync(FUNIL_LIBERAR); delete estado.funil_pausado; salvar(); log({ ev: 'funil_liberado' }); } // --funil-retomar deixa o pedido em arquivo: o serviço é o único que grava o estado
  if (estado.funil_pausado || nivelRisco) return; // erro de envio: parada até --funil-retomar; qualquer risco: não anda
  if (!janelaFunil(agoraSP())) return; // segunda a sexta, 9h às 18h
  const agora = Date.now();
  if (agora < (estado.funil_proximo_em || 0) || agora < funilEsperaAte) return; // intervalo próprio entre um envio e outro
  if (funilHoje() >= CFG.funilMaxDia) return;
  if (!podeEnviarAgora('proativo')) return; // antes de gastar geração
  const { fila } = await montarFunil();
  const x = fila.find(i => !funilPulos.has(i.deal.id));
  if (!x) { funilEsperaAte = agora + CFG.tickMin * 60_000; return; }
  const lim = podeEnviar(x.conv.id); if (lim) { funilPulos.add(x.deal.id); log({ ev: 'funil_pulado', negocio: x.deal.id, motivo: lim }); return; }
  const msgs = await msgsFunil(x.conv.id);
  const nPrev = (estado.funil[x.deal.id]?.n || 0) + 1;
  if (nPrev === 3) return toqueImpacto(x, msgs);
  let texto; try { texto = textoFunil(x, msgs, await contextoLead(x.conv)); } catch (e) { funilPulos.add(x.deal.id); log({ ev: 'erro_geracao', conversa: x.conv.id, erro: String(e).slice(0, 200) }); return; }
  if (!texto) { funilPulos.add(x.deal.id); log({ ev: 'funil_pulado', negocio: x.deal.id, nome: x.nome, motivo: 'texto_fora_da_regra' }); return; }
  const [y] = (await montarFunil(x.deal.id)).todos; // a geração leva minutos: confere tudo de novo na hora do envio
  if (!y || y.motivo || y.conv?.id !== x.conv.id) { log({ ev: 'funil_pulado', negocio: x.deal.id, nome: x.nome, motivo: y?.motivo || 'mudou' }); return; }
  if (!podeEnviarAgora('proativo') || !janelaFunil(agoraSP())) return;
  const antes = estado.funil[x.deal.id], n = (antes?.n || 0) + 1;
  const f = estado.funil[x.deal.id] = { n, t: Date.now(), conversa_id: x.conv.id, etapa: x.etapa, status: 'enviando', resp: x.deal.responsible || '', nome: x.nome }; salvar(); // gravado ANTES: se cair aqui, nunca reenvia
  try { await enviar(x.conv, [texto], 'proativo'); }
  catch (e) {
    if (e.ritmo) { if (antes) estado.funil[x.deal.id] = antes; else delete estado.funil[x.deal.id]; salvar(); return; } // nada saiu: tenta na próxima rodada
    if (ERRO_400.test(String(e))) { f.status = 'pulado'; f.motivo = 'erro_400'; estado.funil_proximo_em = Date.now() + sorteio(CFG.inscGapMin, CFG.inscGapMax) * 60_000; salvar(); log({ ev: 'funil_pulado', negocio: x.deal.id, nome: x.nome, motivo: 'erro_400' }); return; } // só esse negócio: o 400 é do número/telefone, não do envio
    f.status = 'erro'; estado.funil_pausado = 'erro de envio'; salvar(); log({ ev: 'funil_pausado', negocio: x.deal.id, erro: String(e).slice(0, 150) });
    await alertar(`⚠️ A retomada do funil parou: erro ao enviar para ${x.nome} (${x.etapa}): ${String(e).slice(0, 120)}. Confira no inbox se a mensagem saiu e libere com: node oraculo.mjs --funil-retomar\n${CFG.url}/inbox`); return;
  }
  f.status = 'enviado'; estado.funil_proximo_em = Date.now() + sorteio(CFG.inscGapMin, CFG.inscGapMax) * 60_000; salvar(); enfileirarAudio(x.conv, texto);
  log({ ev: 'funil_retomada', n, etapa: x.etapa, negocio: x.deal.id, conversa: x.conv.id, nome: x.nome, responsavel: x.deal.responsible, texto });
  anotar(x.conv, `Retomada do funil (toque ${n} de 2, etapa ${x.etapa}): "${texto}"`, { chave: `funil|${x.deal.id}|${n}`, deal: x.deal.id });
  await planilha({ tipo: 'conversa', nome: x.nome, telefone: x.tel, conversa_id: x.conv.id, acao: 'retomada funil ' + n, linhas: [{ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto }] });
  await gravarNotas();
}

async function toqueImpacto(x, msgs) { // 3º toque: imagem de impacto + legenda (mesmas travas do envio de texto)
  let p; try { p = await pecaDeImpacto(x, msgs, await contextoLead(x.conv)); } catch (e) { funilPulos.add(x.deal.id); log({ ev: 'erro_impacto', negocio: x.deal.id, erro: String(e).slice(0, 150) }); return; }
  if (!p) { funilPulos.add(x.deal.id); log({ ev: 'funil_pulado', negocio: x.deal.id, nome: x.nome, motivo: 'peca_impacto_falhou' }); return; }
  const [y] = (await montarFunil(x.deal.id)).todos; if (!y || y.motivo || y.conv?.id !== x.conv.id) { log({ ev: 'funil_pulado', negocio: x.deal.id, nome: x.nome, motivo: y?.motivo || 'mudou' }); return; }
  if (!podeEnviarAgora('proativo') || !janelaFunil(agoraSP())) return;
  const antes = estado.funil[x.deal.id];
  const f = estado.funil[x.deal.id] = { ...antes, n: 3, t: Date.now(), conversa_id: x.conv.id, etapa: x.etapa, status: 'enviando', conceito: p.conceito, nome: x.nome }; salvar();
  try { await enviarMidia(x.conv.id, p.arquivo, p.legenda); } catch (e) { f.status = 'erro'; salvar(); log({ ev: 'erro_impacto_envio', negocio: x.deal.id, erro: String(e).slice(0, 150) }); return; }
  f.status = 'enviado'; estado.funil_proximo_em = Date.now() + sorteio(CFG.inscGapMin, CFG.inscGapMax) * 60_000; salvar();
  log({ ev: 'funil_impacto', negocio: x.deal.id, conversa: x.conv.id, nome: x.nome, conceito: p.conceito, legenda: p.legenda });
  anotar(x.conv, `Retomada do funil (toque 3 de 3: imagem de impacto, "${p.conceito}"): "${p.legenda}"`, { chave: `funil|${x.deal.id}|3`, deal: x.deal.id });
  await planilha({ tipo: 'conversa', nome: x.nome, telefone: x.tel, conversa_id: x.conv.id, acao: 'retomada funil 3 (imagem de impacto)', linhas: [{ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto: `[imagem: ${p.conceito}] ${p.legenda}` }] });
}
// ---------- 3º toque: imagem de impacto ("vaca roxa") e, sem resposta, ligação da SDR com aviso no #aquisição ----------
// Depois dos 2 toques de texto sem resposta (e 7 dias), o lead recebe UMA imagem que chama atenção e faz refletir (metáfora de produto, cena do mercado
// ou piada leve com a situação, nunca com a pessoa; sem animais) com uma legenda curta. Passa por lista de palavras proibidas e por um revisor antes de sair. Se em FUNIL_LIGACAO_H horas ele ainda não responder, a SDR do lead (quem agendou a reunião no CRM;
// se foi o Oráculo, a de menor carga) recebe a SUGESTÃO de ligar, com roteiro, e o caso vai para o canal #aquisição.
const IMPACTO_PROIBIDO = /\b(vac[ao]s?|boi|touro|porc[oa]s?|burr[oa]s?|jument[oa]|ant[ao]s?|galinhas?|gansos?|cobras?|ratos?|macac[oa]s?|baleias?|elefantes?|bich[oa]s?|anima(l|is)|cachorr[oa]s?|cadel[ao]s?|gat[ao]s?|ovelhas?|bode|cabras?|hien[ao]s?|tartarugas?|lesmas?|preguiça|dinossauro|gord[ao]|feio|feia|velh[ao]|burrice|idiota|lerd[ao])\b/i; // a peça nunca pode soar como comparação ou crítica à pessoa
const SCHEMA_IMPACTO = JSON.stringify({ type: 'object', additionalProperties: false, properties: {
  conceito: { type: 'string', description: 'a ideia da peça em 1 frase (ex.: "o produto diferente: no meio de 200 anúncios iguais, só o diferente é lembrado")' },
  pedido_imagem: { type: 'string', description: 'descrição visual para o gerador de imagem: UMA cena simples e surpreendente, com no máximo 5 palavras escritas na imagem, em português' },
  legenda: { type: 'string', description: 'texto que vai junto da imagem: até 260 caracteres, leve (pode ter humor), que faz a pessoa refletir sobre a situação DELA e termina numa pergunta fácil de responder' },
}, required: ['conceito', 'pedido_imagem', 'legenda'] });
async function pecaDeImpacto(x, msgs, ctx) { for (let i = 0; i < 2; i++) { const p = await pecaDeImpacto1(x, msgs, ctx, i); if (p) return p; } return null; } // 2 tentativas: barrada na 1ª, refaz
async function pecaDeImpacto1(x, msgs, ctx, tentativa = 0) {
  const usados = Object.values(estado.funil || {}).map(f => f.conceito).filter(Boolean).slice(-12);
  const conversa = msgs.slice(-12).map(m => `${m.direcao === 'entrada' ? 'LEAD' : 'PLACE2U'}: ${String(m.tipo === 'audio' ? '[áudio] ' + (estado.transcricoes[m.id] || '') : m.conteudo || '[' + m.tipo + ']').slice(0, 300)}`).join('\n');
  const prompt = `## MODO PEÇA DE IMPACTO (3º e último toque da retomada; o lead não respondeu 2 mensagens)
Crie UMA peça que faça ${ctx.nome || x.nome} parar o dedo e pensar: uma imagem impactante e uma legenda curta. Referências: o produto que se destaca (uma caixa laranja no meio de caixas cinzas iguais: só o diferente é lembrado), uma cena real do mercado (a vitrine da busca com 200 produtos iguais, o concorrente vendendo enquanto ele espera, o carrinho abandonado), ou uma piada leve sobre a ROTINA de quem vende em marketplace. Precisa chamar atenção E fazer refletir sobre a situação DELE (use o que ele contou: nicho, canal, dor). Nada de cobrança, culpa ou "tô te esperando".
SEGURANÇA (obrigatório): a metáfora é SEMPRE sobre produto, anúncio, loja ou mercado, NUNCA sobre a pessoa. Proibido qualquer animal, bicho ou personagem que possa ser lido como comparação com quem recebe; proibido corpo, aparência, idade, gênero, inteligência ou qualquer coisa que soe como apelido, deboche ou crítica pessoal. A piada é com a situação, nunca com a pessoa. Na dúvida, escolha a opção mais segura.
Proibido: preço, desconto, parcela, porcentagem, Black Friday, link, horário, prometer resultado, inventar número.${tentativa ? ' A tentativa anterior foi barrada pela revisão de segurança: escolha uma ideia ainda mais neutra, só com produtos e telas.' : ''} Não repita estes conceitos já usados: ${usados.join(' | ') || 'nenhum'}.
Lead: ${ctx.nome || x.nome} · etapa ${x.etapa} · especialista ${primeiroNomeDe(x.deal.responsible) || 'da Place2u'}${ctx.empresa ? ' · empresa ' + ctx.empresa : ''}
Conversa (mais antiga → mais recente):
${conversa || '(sem mensagens)'}
Responda só o JSON.`;
  const r = await gerarA(prompt, { schema: SCHEMA_IMPACTO });
  const legenda = semTravessao(String(r.legenda || '').trim()); if (!legenda || FUNIL_PROIBIDO.test(legenda)) return null;
  const proib = [r.conceito, r.pedido_imagem, legenda].join(' ').replace(/\b(sem|nenhum|nenhuma|n[ãa]o|nada de|zero)\s+(\S+\s+){0,3}?(anima(l|is)|bich[oa]s?|pessoas?|personagens?)\b/gi, ' ').match(IMPACTO_PROIBIDO); // "sem animais" é a regra sendo seguida, não violada if (proib) { log({ ev: 'impacto_barrado', motivo: 'palavra proibida: ' + proib[0], conceito: r.conceito }); return null; }
  const rev = await gerarA(`Você revisa uma peça que uma empresa vai mandar no WhatsApp para um potencial cliente (pode ser homem ou mulher, de qualquer idade). Responda se ALGUÉM poderia se sentir ofendido, ridicularizado, comparado a um animal, ou entender a imagem ou a legenda como deboche ou crítica pessoal. Seja rigoroso: na dúvida, ok = false.\nConceito: ${r.conceito}\nDescrição da imagem: ${r.pedido_imagem}\nLegenda: ${legenda}`, { schema: JSON.stringify({ type: 'object', additionalProperties: false, properties: { ok: { type: 'boolean' }, motivo: { type: 'string' } }, required: ['ok', 'motivo'] }) }).catch(() => ({ ok: false, motivo: 'revisor indisponível' }));
  if (!rev.ok) { log({ ev: 'impacto_barrado', motivo: String(rev.motivo).slice(0, 200), conceito: r.conceito }); return null; }
  const arq = await gerarImagemIA('atencao', `${r.pedido_imagem}\nSem animais e sem pessoas caricatas: a cena é sobre produtos, anúncios, loja ou mercado. Um único destaque em laranja.`);
  return arq ? { arquivo: arq, legenda, conceito: String(r.conceito || '').slice(0, 200) } : null;
}
async function sdrDoLead(dealId) { // quem agendou a reunião no CRM, se for SDR ou closer em treinamento; senão null (o rodízio decide)
  if (!dealId) return null;
  try { const [a] = await GET(`activities?select=user_id,notes&deal_id=eq.${dealId}&type=eq.meeting&order=created_at.asc&limit=1`); if (!a?.user_id || /Agendado por .*via WhatsApp/i.test(a.notes || '')) return null;
    const u = await FN('list-users', {}), us = Array.isArray(u) ? u : (u.users || u.data || []), nome = us.find(x => x.id === a.user_id)?.name; if (!nome) return null;
    const p = CFG.time.find(t => normNome(t.nome) === normNome(nome)); return p && ['sdr', 'treinamento'].includes(p.papel) ? nome : null; } catch { return null; }
}
async function funilLigacoes() {
  if (!CFG.funilImpacto || SIMULAR || MODO_MANUAL || !janelaFunil(agoraSP())) return;
  const alvos = Object.entries(estado.funil || {}).filter(([, f]) => f.n === 3 && f.status === 'enviado' && !f.ligacao && Date.now() - f.t > CFG.funilLigacaoH * 3600_000); if (!alvos.length) return;
  const cl = await carregarClosers(), ativos = CFG.sdrsLigacao.map(n => cl.todos.find(x => x.active && normNome(x.name) === normNome(n))).filter(Boolean), hoje = diaSP(Date.now());
  const carga = n => Object.values(estado.ligacoes || {}).filter(l => l.sdr === n && diaSP(l.t) === hoje).length + Object.values(estado.funil).filter(f => f.ligacao?.sdr === n && diaSP(f.ligacao.t) === hoje).length;
  for (const [dealId, f] of alvos.slice(0, 4)) {
    const [x] = (await montarFunil(dealId)).todos; f.ligacao = { t: Date.now() };
    if (!x || x.deal.status !== 'open' || (x.ultEntrada || 0) > f.t) { f.ligacao.motivo = !x || x.deal.status !== 'open' ? 'fechado_ou_perdido' : 'respondeu'; salvar(); continue; }
    const doCrm = await sdrDoLead(dealId), sdr = doCrm || [...ativos].sort((a, b) => carga(a.name) - carga(b.name))[0]?.name; if (!sdr) { f.ligacao.motivo = 'sem_sdr'; salvar(); log({ ev: 'ligacao_sem_sdr' }); continue; }
    f.ligacao = { t: Date.now(), sdr, origem: doCrm ? 'quem agendou' : 'rodízio' }; salvar();
    let dd = null; try { dd = await dadosDoNegocio(dealId); } catch { }
    const leitura = dd ? [dd.campos['Dor'] || dd.campos['DOR'] || '', dd.campos['Nicho em que atua'] ? 'nicho ' + dd.campos['Nicho em que atua'] : '', dd.campos['Marketplace escolhido'] ? 'canal ' + dd.campos['Marketplace escolhido'] : ''].filter(Boolean).join(' · ') : '';
    const emp = dd?.deal?.title ? String(dd.deal.title).split('|')[1]?.trim() || '' : '', tel = fmtFone(x.tel);
    const roteiro = [`Abrir pelo nome e dizer que é da Place2u, do time do ${primeiroNomeDe(x.deal.responsible) || 'especialista'}`, 'Perguntar se ele viu a imagem que mandamos (é o gancho da ligação)', 'Uma pergunta aberta: o que mudou desde a conversa com o especialista?', 'Se fizer sentido, oferecer 15 min com o especialista ou uma ajuda prática (diagnóstico da conta, cadastro junto)', 'Registrar o resultado na atividade do CRM'];
    const notes = `📞 Sugestão de ligação do Oráculo (retomada sem resposta).\nLead: ${x.nome}${emp ? ' · ' + emp : ''} · ${tel}\nEtapa: ${x.etapa} · Especialista: ${x.deal.responsible || '—'}\nO que aconteceu: 2 mensagens de retomada e 1 imagem de impacto ("${f.conceito || 'peça de atenção'}"), sem resposta.${leitura ? '\nO que sabemos: ' + leitura : ''}\n\nRoteiro:\n${roteiro.map(r => '• ' + r).join('\n')}`;
    try { const res = await fetch(`${CFG.url}/rest/v1/activities`, { method: 'POST', headers: { ...(await hdr()), Prefer: 'return=representation' }, body: JSON.stringify({ user_id: sessao.user_id, type: 'call', title: `Ligar para ${x.nome} (sugestão do Oráculo)`, date_time: new Date(Date.now() + 30 * 60_000).toISOString(), responsible: sdr, status: 'pending', deal_id: dealId, contact_id: x.deal.contact_id || null, notes }) });
      if (res.ok) { const [atv] = await res.json(); f.ligacao.atividade = atv?.id; } else log({ ev: 'erro_ligacao_funil', deal: dealId, erro: (await res.text()).slice(0, 150) }); } catch (e) { log({ ev: 'erro_ligacao_funil', deal: dealId, erro: String(e).slice(0, 150) }); }
    salvar();
    const foneSdr = foneDoTime(sdr), link = `${CFG.url}/deal/${dealId}`;
    if (foneSdr) await alertar(`📞 ${primeiroNomeDe(sdr)}, sugestão: liga pro *${x.nome}*${emp ? ' (' + emp + ')' : ''} · ${tel}\nEle não respondeu 2 mensagens nem a imagem que mandamos. Às vezes uma voz destrava o que o WhatsApp não destrava.\nEtapa: ${x.etapa} · Especialista: ${x.deal.responsible || '—'}${leitura ? '\nO que sabemos: ' + leitura : ''}\nGancho: pergunta se ele viu a imagem e o que mudou desde a conversa com o especialista.\nRoteiro na atividade: ${link}`, [foneSdr]).catch(() => {});
    if (CFG.discordAquisicao) { try { await fetch(CFG.discordAquisicao, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'Oráculo · Place2u', allowed_mentions: { parse: [] }, content: `📞 **Sugestão de ligação** · ${x.nome}${emp ? ' · ' + emp : ''} · ${tel}\nEtapa ${x.etapa} · especialista ${x.deal.responsible || '—'} · SDR sugerida: **${sdr}** (${f.ligacao.origem})\nSem resposta a 2 mensagens e à imagem de impacto. Quem puder, liga e registra o resultado na atividade do CRM.`.slice(0, 1990) }) }); } catch (e) { log({ ev: 'erro_discord', erro: String(e).slice(0, 150) }); } }
    log({ ev: 'funil_ligacao', deal: dealId, nome: x.nome, sdr, origem: f.ligacao.origem, atividade: f.ligacao.atividade }); participou({ contact_id: x.deal.contact_id, telefone: x.tel }, 'ligação pedida à SDR');
    await planilha({ tipo: 'conversa', nome: x.nome, telefone: x.tel, acao: 'sugestão de ligação · ' + sdr, linhas: [{ quando: new Date().toISOString(), quem: 'Oráculo', texto: `Sugestão de ligação para ${sdr} (${f.ligacao.origem})` }] });
  }
}

// ---------- negociação sem conversa no CRM: abre a conversa pelo número principal, com aviso ao responsável ----------
// Negócios em Negociação, parados há 5+ dias, sem atividade futura e sem conversa no CRM (o closer falou por outro canal). 1 toque, até FUNIL_NOVAS_DIA por dia, só seg–sex 9–18h. O responsável é avisado no WhatsApp para poder vetar.
estado.funil_novas ||= {}; // negócio -> { t, nome }
async function funilSemConversa(previa = false) {
  if (env.FUNIL_NOVAS === 'nao' && !previa) return; // não abre conversa nova em negócio do closer
  if (!CFG.funilAtivo || (!previa && (SIMULAR || MODO_MANUAL || estado.risco.nivel || estado.funil_pausado))) return;
  if (!previa && (!janelaFunil(agoraSP()) || Date.now() < (estado.funil_novas_proximo || 0))) return;
  const hoje = diaSP(Date.now()); if (!previa && Object.values(estado.funil_novas).filter(v => diaSP(v.t) === hoje).length >= CFG.funilNovasDia) return;
  if (!previa && !podeEnviarAgora('proativo')) return;
  const { todos } = await montarFunil(), agora = Date.now();
  const cand = todos.filter(x => x.motivo === 'sem_conversa' && x.naEtapa && x.ordem === 2 && x.tel && TEL_BR.test(x.tel) && !x.interno && !x.cliente && !x.optCRM && !x.atividade && !estado.funil_novas[x.deal.id] && agora - Date.parse(x.deal.updated_at) >= 5 * 864e5).sort((p, q) => Date.parse(q.deal.updated_at) - Date.parse(p.deal.updated_at)); // os mais recentes primeiro: ainda estão quentes
  if (previa) { console.log(`Negociações sem conversa que receberiam a abertura (${cand.length}):`); for (const x of cand.slice(0, 15)) console.log(`  » ${x.nome} · ${mascTel(x.tel)} · ${Math.round((agora - Date.parse(x.deal.updated_at)) / 864e5)} dias parado · ${x.deal.responsible || '?'}`); return; }
  const x = cand[0]; if (!x) return;
  const pseudo = { id: null, telefone: x.tel, nome_contato: x.nome, contact_id: x.deal.contact_id, numero_id: null }, dias = Math.round((agora - Date.parse(x.deal.updated_at)) / 864e5), esp = primeiroNome(x.deal.responsible) || 'o especialista';
  const ctx = await contextoLead(pseudo); const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
  const extra = extraFunil(2 - 1, 1, x.deal.responsible, dias) + ` ESTA É UMA CONVERSA NOVA por aqui: apresente-se em meia frase ("aqui é o David, da Place2u") e diga que vocês estão acompanhando o que ele conversou com ${esp}. Não escreva "retomando" nem "continuando nossa conversa".`;
  let texto = ''; for (const reforco of ['', ' A tentativa anterior citou preço, desconto, parcela, porcentagem ou Black Friday: reescreva sem nada disso.']) {
    const r = gerar(montarPrompt(pseudo, ctxPrompt, [], extra + reforco, true)), t = (r.mensagens || []).map(m => m.trim()).filter(Boolean)[0] || '';
    if (r.acao === 'responder' && t && !FUNIL_PROIBIDO.test(t)) { texto = t; break; } }
  estado.funil_novas_proximo = Date.now() + sorteio(CFG.inscGapMin, CFG.inscGapMax) * 60_000;
  if (!texto) { estado.funil_novas[x.deal.id] = { t: Date.now(), nome: x.nome, pulado: 'texto_fora_da_regra' }; salvar(); log({ ev: 'funil_novas_pulado', negocio: x.deal.id, nome: x.nome, motivo: 'texto_fora_da_regra' }); return; }
  if (!podeEnviarAgora('proativo')) return;
  const numero = await numeroParaNova(); if (!numero || numero.estado !== 'open') return;
  estado.funil_novas[x.deal.id] = { t: Date.now(), nome: x.nome }; salvar(); // gravado antes do envio: nunca repete
  const res = await crm({ numero_id: numero.id, telefone: x.tel, contact_id: x.deal.contact_id, texto }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; marcarEnvio(res?.conversa_id || x.deal.contact_id);
  if (res?.conversa_id) enfileirarAudio({ id: res.conversa_id, telefone: x.tel, numero_id: numero.id, nome_contato: x.nome }, texto);
  log({ ev: 'funil_novas_enviado', negocio: x.deal.id, nome: x.nome, responsavel: x.deal.responsible, dias_parado: dias, numero: numero.nome, texto });
  const tel = CFG.closerFones[normNome(x.deal.responsible)]; if (tel) await alertar(`📨 Retomei a negociação de *${x.nome}* (parada há ${dias} dias) pelo WhatsApp do David, com um toque curto de acompanhamento. Se ele responder, a conversa fica no inbox: ${CFG.url}/inbox`, [tel]).catch(() => {});
  await planilha({ tipo: 'conversa', nome: x.nome, telefone: x.tel, conversa_id: res?.conversa_id || '', acao: 'negociação sem conversa', linhas: [{ quando: new Date().toISOString(), quem: CFG.remetente.split(',')[0], texto }] });
}
async function avisarRespostaFunil(conv, ult) { // lead respondeu a uma retomada: UM aviso ao responsável do negócio. Nunca lança nem muda o que a conversa normal faz
  try {
    if (SIMULAR || MODO_MANUAL) return;
    const [id, f] = funilDaConversa(conv.id) || []; if (!deveAvisarFunil(f, ult.enviada_em)) return;
    if (!janelaEm(agoraSP())) return; // fora da janela de envio: a próxima resposta avisa (a chave não é gravada agora)
    f.aviso = Date.now(); salvar(); // chave gravada antes do envio: nunca duplica
    const txt = `💬 ${f.nome || conv.nome_contato || 'Lead'} respondeu à retomada do funil (${f.etapa}): "${String(ult.conteudo || '[' + ult.tipo + ']').slice(0, 160)}"\nO negócio é seu. Responda por aqui: ${CFG.url}/inbox`;
    const tel = CFG.closerFones[normNome(f.resp)];
    if (!(tel && await alertar(txt, [tel]))) await alertar(`(${f.resp || 'sem responsável'} não recebeu este aviso: sem telefone em CLOSERS_TELEFONES ou envio falhou)\n` + txt);
    log({ ev: 'funil_resposta', negocio: id, conversa: conv.id, responsavel: f.resp });
    anotar(conv, `Lead respondeu à retomada do funil (${f.etapa}). Responsável avisado: ${f.resp || 'ninguém (sem responsável)'}.`, { chave: `funil_resposta|${id}`, deal: id });
  } catch (e) { log({ ev: 'erro_funil_aviso', conversa: conv.id, erro: String(e).slice(0, 150) }); }
}
async function funilLista() { // node oraculo.mjs --funil-lista (só leitura; não gera texto, não grava nada)
  const { etapas, fila, fora } = await montarFunil();
  console.log(`Etapas encontradas em funnel_stages: ${etapas.map(s => s.name).join(' | ') || 'nenhuma'}`);
  console.log(`\nENTRAM NA RÉGUA: ${fila.length}`); for (const e of [...new Set(fila.map(x => x.etapa))]) console.log(`  ${e}: ${fila.filter(x => x.etapa === e).length}`);
  console.log(`\nFICAM DE FORA: ${Object.values(fora).reduce((a, b) => a + b, 0)}`); for (const [m, q] of Object.entries(fora).sort((a, b) => b[1] - a[1])) console.log(`  ${m}: ${q}`);
  console.log('\nPRIMEIROS DA FILA:'); for (const x of fila.slice(0, 10)) console.log(`  ${x.nome} · ${x.etapa} · ${Math.round((Date.now() - x.ultimaMsg) / 864e5)} dias parado · ${x.deal.responsible || 'sem responsável'} · ${mascTel(x.tel)}`);
  console.log(`\nFUNIL_ATIVO=${CFG.funilAtivo ? 'sim' : 'nao'} · teto ${CFG.funilMaxDia}/dia · enviados hoje ${funilHoje()}${estado.funil_pausado ? ' · PAUSADO: ' + estado.funil_pausado : ''}`);
}
async function funilSimular(n) { // node oraculo.mjs --funil-simular [N] [--com-numero-fechado]: gera e imprime; não envia e não grava estado
  if (!SIMULAR || !MODO_MANUAL) throw new Error('--funil-simular só roda em modo simulado');
  const { fila: f0, todos } = await montarFunil();
  const fila = flag('--com-numero-fechado') ? f0.concat(todos.filter(x => x.motivo === 'numero_fechado')) : f0; // só para ver o texto enquanto o número da conversa está fora do ar; o envio real continua pulando
  for (const x of fila.slice(0, n)) {
    let t; try { t = textoFunil(x, await msgsFunil(x.conv.id), await contextoLead(x.conv)); } catch (e) { t = '(erro de geração: ' + String(e).slice(0, 150) + ')'; }
    console.log(`\n=== RETOMADA toque ${(estado.funil[x.deal.id]?.n || 0) + 1} · ${x.nome} · ${x.etapa} · ${x.deal.responsible || 'sem responsável'} · ${mascTel(x.tel)}${x.motivo ? ' · HOJE FICARIA DE FORA: ' + x.motivo : ''}\n  » ${t || '(texto fora da regra nas 2 tentativas: seria pulado)'}`);
  }
  console.log(`\n${Math.min(n, fila.length)} simulado(s) de ${fila.length} na fila. Nada foi enviado nem gravado.`);
}
function autotesteFunil() { // node oraculo.mjs --autoteste-funil (offline: sem rede, sem .env, sem estado.json; não grava nada)
  let n = 0; const ok = (c, m) => { if (!c) throw new Error('FALHOU: ' + m); n++; console.log('  ok  ' + m); };
  const A = Date.parse('2026-11-18T14:00:00-03:00'), D = 864e5, tel = '5511988887777'; // quarta-feira, 14h
  const base = (o = {}) => ({ deal: { id: 'd1', status: 'open' }, naEtapa: true, tel, interno: false, convs: 1, conv: { id: 'c1', numero: 'open' }, convIds: ['c1'], ultEntrada: A - 20 * D, ultimaMsg: A - 10 * D, humanoEm: A - 10 * D, reuniao: false, ...o });
  const m = (o, est = {}) => motivoFunil(base(o), A, est);
  ok(['Pagamento', 'Aceite verbal', 'Negociação', 'Proposta'].map(ordemEtapa).join() === '0,1,2,-1', '1. etapas: Pagamento, Aceite verbal, Negociação; outra etapa fica fora');
  ok(ordenarFunil([{ id: 'n', ordem: 2, updated_at: '2026-11-10' }, { id: 'p-velho', ordem: 0, updated_at: '2026-11-01' }, { id: 'a', ordem: 1, updated_at: '2026-11-12' }, { id: 'p-novo', ordem: 0, updated_at: '2026-11-09' }]).map(d => d.id).join() === 'p-velho,p-novo,a,n', '2. ordem: Pagamento > Aceite > Negociação; na etapa, o parado há mais tempo primeiro');
  ok(m() === null, '3. negócio aberto, parado há 10 dias, lead já escreveu, número aberto: entra');
  ok(m({ deal: { id: 'd1', status: 'won' } }) === 'ganho_ou_perdido' && m({ deal: { id: 'd1', status: 'lost' } }) === 'ganho_ou_perdido' && m({ naEtapa: false }) === 'saiu_da_etapa', '4. ganho, perdido ou fora da etapa: fica de fora');
  ok(m({ tel: '551133334444' }) === 'sem_celular' && m({ tel: '' }) === 'sem_celular' && m({ interno: true }) === 'interno', '5. sem celular brasileiro válido (ou telefone do time): fica de fora');
  ok(m({}, { optout: { [tel]: { t: 1 } } }) === 'opt_out' && m({}, { optout: { '551188887777': { t: 1 } } }) === 'opt_out', '6. quem pediu para sair (com ou sem o nono dígito): fica de fora');
  ok(m({ conv: null, convs: 0 }) === 'sem_conversa' && m({ conv: null, convs: 1 }) === 'lead_nunca_escreveu', '7. sem conversa, ou conversa em que o lead nunca escreveu: fica de fora');
  ok(m({ atividade: true }) === 'atividade_pendente' && m({}, { reunioes: { c1: { quando: new Date(A + D).toISOString() } } }) === 'reuniao_pendente' && m({}, { reunioes: { c1: { quando: new Date(A - D).toISOString() } } }) === null, '8. reunião pendente futura: fica de fora; reunião que já passou não segura');
  ok(m({}, { vendas: { c1: { status: 'pending' } } }) === 'venda_em_curso', '9. venda em curso em estado.vendas: fica de fora (cobrancas cuida do link)');
  ok(m({}, { disparos: { [tel]: { t: new Date(A - 30 * D).toISOString(), fila: 'reengajar' } } }) === 'recebeu_reengajar' && m({}, { campanha: { levas: [{ itens: [{ tel, status: 'enviado' }] }] } }) === 'recebeu_reengajar' && m({}, { campanha: { levas: [{ itens: [{ tel, status: 'pulado' }] }] } }) === null, '10. já recebeu a campanha de reengajar: fica de fora (pulado na campanha não conta)');
  ok(m({ ultimaMsg: A - 2 * D }) === 'conversa_viva' && m({ ultimaMsg: A - 3 * D - 1 }) === null, '11. qualquer mensagem nos últimos 3 dias: conversa viva, fica de fora');
  ok(m({ humanoEm: A - 2 * D, ultimaMsg: A - 2 * D }) === 'humano_recente', '12. humano do time escreveu nos últimos 3 dias: fica de fora');
  ok(m({}, { envios: [{ t: A - 19 * 3600e3, conversa_id: 'c1', tipo: 'proativo' }] }) === 'proativo_20h' && m({}, { envios: [{ t: A - 19 * 3600e3, conversa_id: 'c1', tipo: 'resposta' }] }) === null && m({}, { envios: [{ t: A - 21 * 3600e3, conversa_id: 'c1', tipo: 'proativo' }] }) === null && m({}, { disparos: { [tel]: { t: new Date(A - 3600e3).toISOString() } } }) === 'proativo_20h' && m({}, { followups: { c1: { n: 1, t: A - 3600e3 } } }) === 'proativo_20h', '13. mensagem proativa do Oráculo nas últimas 20 h: fica de fora; resposta a lead não conta');
  ok(m({ conv: { id: 'c1', numero: 'close' } }) === 'numero_fechado' && m({ conv: { id: 'c1', numero: '' } }) === 'numero_fechado', '14. número da conversa fora de "open": pula, não troca de número');
  const t1 = (dias, o = {}) => ({ funil: { d1: { n: 1, t: A - dias * D, conversa_id: 'c1', status: 'enviado', ...o } } });
  ok(m({}, t1(6.9)) === 'aguarda_7_dias' && m({}, t1(7)) === null, '15. toque 2 só 7 dias depois do toque 1');
  ok(m({ ultEntrada: A - D, ultimaMsg: A - 5 * D }, t1(8)) === 'respondeu', '16. lead que respondeu depois do toque sai da régua');
  ok(m({}, t1(8, { n: 3 })) === 'teto_3_toques' && m({}, t1(19, { n: 3 })) === 'teto_3_toques' && m({}, t1(3, { n: 2 })) === 'aguarda_7_dias', '17. nunca mais que 3 toques (2 textos + imagem de impacto), 7 dias entre eles');
  ok(m({}, t1(30, { status: 'enviando' })) === 'envio_incerto' && m({}, t1(30, { status: 'erro' })) === 'envio_incerto' && m({}, t1(30, { status: 'pulado' })) === 'pulado_antes', '18. caiu no meio do envio, erro ou 4xx: nunca reenvia sozinho');
  const hoje = k => ({ funil: Object.fromEntries(Array.from({ length: k }, (_, i) => ['d' + i, { n: 1, t: A - i * 60_000 }]).concat([['ontem', { n: 1, t: A - D }]])) });
  ok(funilHoje(hoje(6), A) === 6 && funilHoje(hoje(5), A) < CFG.funilMaxDia && funilHoje(hoje(6), A) >= CFG.funilMaxDia && CFG.funilMaxDia === 6 && CFG.funilAtivo === false, '19. teto diário: padrão 6, conta só os envios de hoje; régua desligada por padrão');
  const sp = s => new Date(s); // janelaFunil recebe o horário de São Paulo já convertido
  ok(janelaFunil(sp('2026-11-18T06:00:00')) && janelaFunil(sp('2026-11-18T17:59:00')) && !janelaFunil(sp('2026-11-18T05:59:00')) && !janelaFunil(sp('2026-11-18T18:00:00')), '20. hora: das 6h às 18h');
  ok(janelaFunil(sp('2026-11-16T10:00:00')) && janelaFunil(sp('2026-11-20T10:00:00')) && !janelaFunil(sp('2026-11-21T10:00:00')) && !janelaFunil(sp('2026-11-22T10:00:00')) && !janelaFunil(sp('2026-11-18T10:00:00'), { hIni: 11, hFim: 21 }), '21. dia: segunda a sexta; sábado e domingo não; respeita a janela geral de envio');
  const est = t1(2), [id, f] = funilDaConversa('c1', est, A);
  ok(id === 'd1' && deveAvisarFunil(f, new Date(A - D).toISOString(), A) && !deveAvisarFunil(f, new Date(A - 3 * D).toISOString(), A) && funilDaConversa('outra', est, A) === null && funilDaConversa('c1', t1(15), A) === null, '22. aviso ao vendedor: só resposta posterior a uma retomada dos últimos 14 dias');
  f.aviso = A; ok(!deveAvisarFunil(f, new Date(A - D).toISOString(), A), '23. chave do aviso gravada: a segunda resposta não avisa de novo');
  ok(FUNIL_PROIBIDO.test('fica R$ 3.000') && FUNIL_PROIBIDO.test('em 10x') && FUNIL_PROIBIDO.test('condição de Black Friday') && FUNIL_PROIBIDO.test('alguma dúvida de parcela') && !FUNIL_PROIBIDO.test('Ficou alguma dúvida do que o Luis apresentou?') && /NÃO cite preço/.test(extraFunil(2, 1, 'Luis Fernando', 9)) && /decisão/.test(extraFunil(2, 2, 'Luis Fernando', 9)) && /JÁ disse sim/.test(extraFunil(0, 1, '', 5)), '24. texto: guarda de preço, parcela e Black Friday; instrução por etapa e toque');
  ok(mascTel(tel) === '5511*****77', '25. telefone mascarado na lista');
  ok(m({ deal: { id: 'd1', status: 'open', updated_at: new Date(A - 2 * D).toISOString() } }) === 'closer_mexeu' && m({ deal: { id: 'd1', status: 'open', updated_at: new Date(A - 4 * D).toISOString() } }) === null, '26. o closer mexeu nos últimos 3 dias: fica de fora; mexeu há 4 dias: entra');
  ok(m({ atividade: true }) === 'atividade_pendente' && m({ cliente: true }) === 'cliente' && m({ optCRM: true }) === 'opt_out', '27. ligação, follow-up ou reunião pendente no CRM; cliente ativo; pedido de saída anotado no CRM: ficam de fora');
  ok(m({}, { funil: { d0: { n: 1, t: A - 5 * D, conversa_id: 'c1', status: 'enviado' } } }) === 'duplicado' && m({}, { funil: { d0: { n: 1, t: A - 31 * D, conversa_id: 'c1', status: 'enviado' } } }) === null && m({}, { funil: { d0: { n: 1, t: A - 5 * D, conversa_id: 'outra', status: 'enviado' } } }) === null, '28. outro negócio da mesma conversa com retomada nos últimos 30 dias: fica de fora (uma pessoa, uma régua)');
  ok(ROBO.test('Agradece seu contato, em breve retornamos') && !ROBO.test('quanto fica pra mim?'), '29. resposta automática é reconhecida (não conta como resposta do lead)');
  ok(FUNIL_PROIBIDO.test('te mando https://pay.exemplo.com') && FUNIL_PROIBIDO.test('tenho condição especial') && FUNIL_PROIBIDO.test('essa promoção vale') && FUNIL_PROIBIDO.test('são mil reais') && FUNIL_PROIBIDO.test('consigo amanhã de manhã') && FUNIL_PROIBIDO.test('posso às 15h') && FUNIL_PROIBIDO.test('fica 3.300 por mês') && !FUNIL_PROIBIDO.test('Ficou alguma dúvida do que o Luis apresentou?'), '30. guarda de texto: link, mil, condição especial, promoção, horário e o que o envio a frio já proíbe');
  ok(etapasDaRegua(idsDoCloser([{ id: 'f1', name: 'Closer' }, { id: 'f2', name: 'Growth' }]), [{ id: 's1', name: 'Negociação', funnel_id: 'f1' }, { id: 's2', name: 'Negociação', funnel_id: 'f2' }]).map(s => s.id).join() === 's1' && etapasDaRegua(idsDoCloser([{ id: 'f2', name: 'Growth' }]), [{ id: 's2', name: 'Negociação', funnel_id: 'f2' }]).length === 0, '31. sem funil Closer, a régua não anda; com ele, só as etapas dele');
  ok(ERRO_400.test('whatsapp-send → 400 Bad') && !ERRO_400.test('whatsapp-send → 401') && !ERRO_400.test('x → 429') && !ERRO_400.test('x → 502') && !ERRO_400.test('x → 4000'), '32. só o 400 pula o negócio; 401, 429 e 5xx pausam');
  ok(/NÃO ofereça horário novo/.test(notaRespostaFunil({ resp: 'Luis Fernando', etapa: 'Negociação' })) && /"humano"/.test(notaRespostaFunil({ resp: 'Luis Fernando', etapa: 'Negociação' })) && /UMA pergunta/.test(extraFunil(0, 1, '', 5)) && /UMA pergunta/.test(extraFunil(1, 1, '', 5)), '33. lead respondeu: nota sem preço, sem horário e sem venda; Pagamento e Aceite pedem uma pergunta só');
  console.log(`\nAUTOTESTE DO FUNIL: ${n} verificações passaram, nenhuma falhou.`);
}

// ---------- autoteste da agenda: node oraculo.mjs --autoteste-agenda (offline: sem rede, sem .env, sem estado.json; não grava nada) ----------
async function autotesteAgenda() {
  let n = 0; const ok = (c, m) => { if (!c) throw new Error('FALHOU: ' + m); n++; console.log('  ok  ' + m); };
  let d = new Date(Date.now() + 7 * 864e5); while (new Date(d.toLocaleString('en-US', { timeZone: TZ })).getDay() !== 2) d = new Date(d.getTime() + 864e5); // uma terça-feira no futuro
  const DIA = diaSP(d), T = (h, dia = DIA) => Date.parse(`${dia}T${h}:00-03:00`), maisDias = k => diaSP(T('12:00') + k * 864e5);
  const Lu = 'Luis Fernando', Am = 'Amanda Augusto', Ri = 'Ricardo Gomes', Ga = 'Gabriela Rezende', niveis = [[Lu, Am], [Ri], [Ga]], R = { bloqueioMin: 1, indisp: [] };
  ok(JSON.stringify(CFG.ordem) === JSON.stringify(niveis.map(x => x.map(normNome))) && CFG.bloqueioMin === 1 && Object.keys(CFG.closerFones).length === 4, '0. padrões: ordem Luis+Amanda > Ricardo > Gabriela, sem intervalo entre reuniões, 4 telefones');

  let oc = { [Lu]: [T('10:00')] };
  ok(ocupado(Lu, T('10:00'), oc, R) && !ocupado(Lu, T('09:00'), oc, R) && !ocupado(Lu, T('11:00'), oc, R) && !ocupado(Am, T('10:00'), oc, R), '1. reunião às 10h00 bloqueia só as 10h00 da mesma pessoa; 09h e 11h ficam livres (sem intervalo)');

  oc = { [Lu]: [T('10:10')] };
  ok(ocupado(Lu, T('10:10'), oc, R) && !ocupado(Lu, T('11:00'), oc, R) && !ocupado(Lu, T('10:00'), oc, R), '2. reunião às 10h10 bloqueia só esse minuto; as reuniões em hora inteira vizinhas ficam livres');

  oc = {}; const ult = {}, seq = [];
  ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00'].forEach((h, i) => { const [c] = escolherVendedores(T(h), oc, niveis, { ...R, ultima: ult }); seq.push(c); (oc[c] ||= []).push(T(h)); ult[c] = i + 1; });
  ok(seq.every((c, i) => [Lu, Am].includes(c) && (!i || c !== seq[i - 1])) && escolherVendedores(T('09:00'), {}, niveis, { ...R, ultima: { [Lu]: 5, [Am]: 2 } })[0] === Am, '3. Luis e Amanda alternam em 6 marcações seguidas; no empate vai quem recebeu há mais tempo (' + seq.map(x => x.split(' ')[0]).join(', ') + ')');

  const em10 = o => escolherVendedores(T('10:00'), o, niveis, R)[0];
  ok(em10({ [Lu]: [T('10:00')] }) === Am && em10({ [Lu]: [T('10:00')], [Am]: [T('10:00')] }) === Ri && em10({ [Lu]: [T('10:00')], [Am]: [T('10:00')], [Ri]: [T('10:00')] }) === Ga && em10({ [Lu]: [T('10:00')], [Am]: [T('10:00')], [Ri]: [T('10:00')], [Ga]: [T('10:00')] }) === undefined && em10({ [Ri]: [], [Ga]: [] }) !== Ri,
    '4. Ricardo só entra com Luis e Amanda ocupados; Gabriela só com os três; com os quatro ocupados não há ninguém (CONFLITO)');

  const ind = lerIndisponiveis(`Luis Fernando:${DIA}, Amanda Augusto: ${maisDias(-1)}..${maisDias(1)}, lixo`);
  ok(ind.length === 2 && escolherVendedores(T('10:00'), {}, niveis, { ...R, indisp: ind })[0] === Ri && escolherVendedores(T('10:00', maisDias(1)), {}, niveis, { ...R, indisp: ind })[0] === Lu && escolherVendedores(T('10:00', maisDias(2)), {}, niveis, { ...R, indisp: ind }).length === 2 && escolherVendedores(T('10:00'), {}, niveis, { ...R, excluir: [Lu, Am, Ri] })[0] === Ga,
    '5. quem está indisponível no dia (um dia ou período) nunca é escolhido');

  const at = (id, h) => ({ id, date_time: new Date(T(h)).toISOString() });
  let pl = planoRedistribuicao([at('c', '13:00'), at('a', '10:00'), at('b', '11:00')], Ri, { [Ri]: [T('10:00'), T('11:00'), T('13:00')] }, () => niveis, R);
  const porV = {}; for (const p of pl.plano) (porV[p.para] ||= []).push(Date.parse(p.a.date_time));
  ok(pl.plano.length === 3 && !pl.remarcar.length && pl.plano.every(p => p.para !== Ri) && Object.values(porV).every(l => l.every((t, i) => l.every((u, j) => i === j || Math.abs(t - u) >= 60_000))), '6a. redistribuição não empilha reuniões vizinhas no mesmo vendedor (' + pl.plano.map(p => p.para.split(' ')[0]).join(', ') + ')');
  pl = planoRedistribuicao([at('a', '10:00'), at('b', '10:00'), at('c', '11:00')], Ri, {}, () => [[Lu], [Ri]], R);
  ok(pl.plano.map(p => p.a.id).join() === 'a,c' && pl.remarcar.map(a => a.id).join() === 'b', '6b. sem vaga a reunião vai para a lista de remarcar e o horário do lead não muda');

  const livro = {}, k = chaveAviso('atv1', 'recebeu', 'Luís Fernando ', T('10:00'));
  ok(marcarAviso(livro, k) && !marcarAviso(livro, chaveAviso('atv1', 'recebeu', 'luis fernando', new Date(T('10:00')).toISOString())) && marcarAviso(livro, chaveAviso('atv1', 'perdeu', Lu, T('10:00'))) && marcarAviso(livro, chaveAviso('atv1', 'recebeu', Lu, T('10:20'))), '7a. a mesma chave de aviso só vale uma vez; outro tipo ou outro horário é outro aviso');

  // 7b e 8: o agendarNoCRM de verdade, com o CRM trocado por um falso em memória (nenhuma chamada de rede)
  const chamadas = []; let agenda = [];
  const usuarios = [Lu, Am, Ri, Ga].map(x => ({ id: x, name: x, active: true, email: x.split(' ')[0].toLowerCase() + '@teste.local' }));
  globalThis.fetch = async (url, o = {}) => {
    const m = o.method || 'GET', u = String(url).replace(CFG.url, '').split('?')[0], acao = u.includes('/functions/') ? (JSON.parse(o.body || '{}').action || '') : '';
    chamadas.push(`${m} ${u}${acao ? ' ' + acao : ''}`); if (m === 'POST' && u.endsWith('/activities')) { try { ultimoPostAtividade = JSON.parse(o.body); } catch {} }
    const corpo = u.endsWith('list-users') ? usuarios : u.endsWith('google-calendar-sync') ? { eventId: 'g-teste' } : u.endsWith('whatsapp_numeros') ? [{ id: 'n1', nome: 'teste', estado: 'open' }] : u.endsWith('/activities') ? (m === 'GET' ? agenda : [{ id: 'nova' }]) : {};
    return { ok: true, status: 200, json: async () => corpo, text: async () => JSON.stringify(corpo) };
  };
  anon = 'teste'; sessao = { access_token: 'teste', expires_at: Date.now() / 1000 + 3600, user_id: 'u1' };
  let ultimoPostAtividade = null;
  const reun = (resp, h) => ({ responsible: resp, date_time: new Date(T(h)).toISOString(), created_at: new Date().toISOString() });
  const conv = { id: 'c1', telefone: '5513999990000', nome_contato: 'Lead Teste', contact_id: null }, antiga = { quando: new Date(T('10:00')).toISOString(), closer: Lu, closerEmail: 'luis@teste.local', atividade: 'antiga', google: 'g1', nome: 'Lead Teste', enviados: {} };
  estado.reunioes.c1 = antiga;
  agenda = [reun(Lu, '10:00'), reun(Lu, '14:00'), reun(Am, '14:00'), reun(Ri, '14:00'), reun(Ga, '14:00')];
  let erro = null; try { await agendarNoCRM(conv, { nome: 'Lead Teste' }, { data: DIA, hora: '14:00', texto: 'terça às 14h' }, ''); } catch (e) { erro = e; }
  ok(erro?.conflito && estado.reunioes.c1 === antiga && !chamadas.some(c => /^(PATCH|POST \/rest|POST .*google|POST .*whatsapp-send)/.test(c)), '8a. reagendar sem vendedor livre dá CONFLITO e a reunião antiga fica intacta (nada cancelado, nada criado, nenhum aviso)');

  chamadas.length = 0; agenda = [reun(Lu, '10:00'), reun(Am, '11:00'), reun(Ri, '11:00'), reun(Ga, '11:00')];
  const a = await agendarNoCRM(conv, { nome: 'Lead Teste' }, { data: DIA, hora: '11:00', texto: 'terça às 11h' }, '');
  const iNova = chamadas.indexOf('POST /rest/v1/activities'), iCancela = chamadas.indexOf('PATCH /rest/v1/activities'), envios = () => chamadas.filter(c => c.includes('whatsapp-send')).length;
  ok(a.closer.name === Lu && estado.reunioes.c1.atividade === 'nova' && iNova > -1 && iCancela > iNova && envios() === 1, '8b. reagendar para o horário vizinho fica com o mesmo vendedor; a antiga só é cancelada depois de a nova existir; 1 aviso de remarcada');
  await avisarVendedor(Lu, 'remarcada', { atividade: 'nova', quando: a.quando.toISOString(), nome: 'Lead Teste' }); await avisarVendedor(Lu, 'remarcada', { atividade: 'nova', quando: a.quando, nome: 'Lead Teste' });
  ok(envios() === 1, '7b. o mesmo aviso pedido de novo (duas vezes) não sai outra vez');

  chamadas.length = 0; delete estado.reunioes.c2; agenda = [reun(Lu, '15:00')];
  const b = await agendarNoCRM({ ...conv, id: 'c2' }, { nome: 'Outro Lead' }, { data: DIA, hora: '15:00', texto: 'terça às 15h' }, '');
  ok(b.closer.name === Am && envios() === 1 && !chamadas.some(c => c.startsWith('PATCH')), '9. reunião nova: vai para quem está livre no primeiro nível e sai 1 aviso de "recebeu"');
  const sab = Date.parse('2026-11-21T10:00:00-03:00'), dom = Date.parse('2026-11-22T10:00:00-03:00'), seg = h => Date.parse(`2026-11-16T${h}:00-03:00`);
  ok(precisaAprovacao(sab) && precisaAprovacao(dom) && precisaAprovacao(seg('19:00')) && precisaAprovacao(seg('20:00')) && !precisaAprovacao(seg('18:00')) && !precisaAprovacao(seg('09:00')), '10. precisa do OK do closer: sábado, domingo e segunda a sexta a partir das 19h; horário comercial não');
  ok(interpretarRespostaCloser('Sim, consigo!') === 'sim' && interpretarRespostaCloser('pode') === 'sim' && interpretarRespostaCloser('👍') === 'sim' && interpretarRespostaCloser('Não consigo nesse horário') === 'nao' && interpretarRespostaCloser('não') === 'nao' && interpretarRespostaCloser('depois te falo') === null && interpretarRespostaCloser('') === null, '11. resposta do closer: sim, não, ou sem entender (espera outra mensagem)');
  ok(ehFoneCloser('5511999990001') && ehFoneCloser('5511999990009') && !ehFoneCloser('5513900000000'), '12. telefone do closer (principal ou alternativo) é reconhecido; lead não');
  ok(['Tô muito ocupado agora', 'agora não dá, me chama mais tarde', 'estou dirigindo', 'depois eu te falo', 'me chama amanhã'].every(t => OCUPADO.test(t)) && !['Quero marcar uma reunião', 'Qual o valor da assessoria?', 'Vendo no mercado livre e shopee'].some(t => OCUPADO.test(t)), '13. lead ocupado é reconhecido; conversa normal não é');
  { const seg0 = Date.parse('2026-11-16T18:30:00-03:00'), antes = Date.now; Date.now = () => seg0; const q = new Date(ateDaPausa(2)), l = new Date(q.toLocaleString('en-US', { timeZone: TZ })); Date.now = antes;
    ok(l.getDay() === 2 && l.getHours() === 9, '14. pausa de 2h pedida às 18h30 de segunda volta terça às 9h (horário comercial)'); }
  { const sex = Date.parse('2026-11-20T15:00:00-03:00'), antes = Date.now; Date.now = () => sex; const l = new Date(new Date(ateDaPausa(48)).toLocaleString('en-US', { timeZone: TZ })); Date.now = antes;
    ok(l.getDay() === 1 && l.getHours() >= 9 && l.getHours() < 19, '15. pausa de 48h pedida na sexta cai na segunda em horário comercial'); }
  ok(corrigirSaudacao('Luis, tudo certo? Aqui é o David', 'Cassia', ['Luis Horn']) === 'Cassia, tudo certo? Aqui é o David' && corrigirSaudacao('Cassia, bom dia', 'Cassia') === 'Cassia, bom dia' && corrigirSaudacao('Perfeito, anotado', 'Cassia') === 'Perfeito, anotado' && corrigirSaudacao('Amanda, bom dia', 'João Silva') === 'João, bom dia' && corrigirSaudacao('Oi, tudo bem?', 'Cassia') === 'Oi, tudo bem?', '16. nome do cliente: saudação com nome do time ou do formulário vira o nome certo; palavra comum não muda');
  { chamadas.length = 0; delete estado.reunioes.c3; agenda = [{ id: 'a1', responsible: Lu, date_time: new Date(T('10:00')).toISOString(), google_event_id: 'g9', created_at: new Date().toISOString() }];
    const b3 = await agendarNoCRM({ id: 'c3', telefone: '5513999990003', nome_contato: 'Cliente Remarca', contact_id: 'ct3' }, { nome: 'Cliente Remarca' }, { data: DIA, hora: '14:00', texto: 'terça às 14h' }, '');
    ok(!!b3.atividade && chamadas.includes('POST /rest/v1/activities') && chamadas.includes('PATCH /rest/v1/activities') && /RE-AGENDAMENTO/.test(ultimoPostAtividade?.title || '') && /RE-AGENDAMENTO\. Motivo: .+Horário anterior/s.test(ultimoPostAtividade?.notes || ''), '17. remarcação de reunião marcada por outra SDR: cria o novo horário com RE-AGENDAMENTO e o motivo no título e nas notas (Discord/Google), cancela o antigo e libera o horário, sem duplicar'); }
  ok(['👍', 'Confirmado!', 'sim, pode ser', 'combinado', 'Beleza'].every(t => CONFIRMOU_RE.test(t)) && !['não consigo nesse horário', 'qual o valor?', 'posso mudar o horário?'].some(t => CONFIRMOU_RE.test(t)), '18. confirmação do lead é reconhecida; pedido de mudança ou pergunta não');
  ok(acharLink({ a: { b: 'Reunião https://meet.google.com/abc-defg-hij fim' } }) === 'https://meet.google.com/abc-defg-hij' && acharLink({ x: 'https://exemplo.com/nada' }) === null && acharLink(null) === null, '19. acha o link da call (Meet/Zoom/Teams) dentro da resposta; outro link não vale');
  ok(horaFalada(T('09:00')) === 'às nove da manhã' && horaFalada(T('13:30')) === 'à uma e meia da tarde' && horaFalada(T('14:00')) === 'às duas da tarde' && horaFalada(T('12:00')) === 'ao meio-dia' && horaFalada(T('19:30')) === 'às sete e meia da noite', '20. hora falada em português: às nove da manhã, à uma e meia da tarde, ao meio-dia, às sete e meia da noite');
  ok(saudacaoSP(new Date(2026, 10, 16, 7, 0)) === 'bom dia' && saudacaoSP(new Date(2026, 10, 16, 11, 59)) === 'bom dia' && saudacaoSP(new Date(2026, 10, 16, 12, 0)) === 'boa tarde' && saudacaoSP(new Date(2026, 10, 16, 17, 59)) === 'boa tarde' && saudacaoSP(new Date(2026, 10, 16, 18, 0)) === 'boa noite' && saudacaoSP(new Date(2026, 10, 16, 23, 59)) === 'boa noite', '21. saudação por horário de Brasília: 7h–11h59 bom dia, 12h–17h59 boa tarde, 18h–23h59 boa noite');
  { const mk = (id, resp, h, cria) => ({ id, responsible: resp, date_time: new Date(T(h)).toISOString(), created_at: cria }), cf = agruparConflitos([mk('a', Lu, '10:00', '2026-11-10T10:00:00Z'), mk('b', Lu, '10:00', '2026-11-12T10:00:00Z'), mk('c', Am, '10:00', '2026-11-11T10:00:00Z'), mk('d', Lu, '11:00', '2026-11-11T10:00:00Z')]);
    ok(cf.length === 1 && cf[0].id === 'b', '22. conflito de horário: o compromisso mais antigo fica e o mais novo do mesmo closer é o problema; closers diferentes ou horários diferentes não são conflito'); }
  ok(['Até R$ 7.000', 'R$ 7 Mil a R$40 Mil', 'R$ 40 Mil a R$ 100 Mil', 'R$100 Mil a R$300 Mil', 'R$300 Mil a R$1 Milhão', 'Acima de R$ 1 Milhão', '', null].map(rankFaixa).join() === '1,2,3,4,5,6,0,0', '23. faixa de faturamento vira escala térmica 1 a 6 (0 = sem informação)');
  { const mk = (id, rank, conf, cria) => ({ a: { id, created_at: cria }, rank, confirmado: conf });
    ok(escolherVitima([mk('A', 1, false, '2026-11-12T10:00:00Z'), mk('B', 1, true, '2026-11-13T10:00:00Z'), mk('C', 3, false, '2026-11-13T10:00:00Z'), mk('D', 0, false, '2026-11-11T10:00:00Z')], 4)?.a.id === 'D' && escolherVitima([mk('A', 1, true, '2026-11-12T10:00:00Z')], 4) === null && escolherVitima([mk('A', 1, false, '2026-11-12T10:00:00Z')], 1) === null && escolherVitima([mk('C', 3, false, '2026-11-12T10:00:00Z')], 5) === null, '24. prioridade: só desloca lead de até 7 mil que não confirmou, para um lead de faixa maior (>= 7 mil); quem confirmou ou tem faixa alta não é deslocado'); }
  { const T0 = Date.parse('2026-11-10T12:00:00Z'), mk = (c, d = '2026-11-11T12:00:00Z') => ({ direcao: 'entrada', tipo: 'texto', conteudo: c, enviada_em: d });
    const s1 = { n: 1, t: T0 }; avaliarEngajamento(s1, [mk('Ok, obrigado!')]); const s2 = { n: 1, t: T0 }; avaliarEngajamento(s2, []); const s3 = { n: 2, t: T0, polite: 1, semResposta: 1 }; avaliarEngajamento(s3, [mk('Tô avaliando, quanto tempo leva pra começar a ver resultado?')]); const s4 = { n: 1, t: T0, avaliado: 1 }; avaliarEngajamento(s4, []);
    ok(s1.polite === 1 && !s1.semResposta && s2.semResposta === 1 && s3.polite === 0 && s3.semResposta === 0 && !s4.semResposta, '25. engajamento: "ok, obrigado" conta como só educação; silêncio conta como sem resposta; resposta de verdade zera as contas; o mesmo toque não é avaliado duas vezes'); }
  { const T0 = Date.parse('2026-11-10T12:00:00Z'), mk = c => ({ direcao: 'entrada', tipo: 'texto', conteudo: c, enviada_em: '2026-11-11T12:00:00Z' });
    const a = { n: 1, t: T0, tipos: ['dica_pratica'] }; avaliarEngajamento(a, [mk('Valeu!')]); const b = { n: 1, t: T0, tipos: ['pergunta_rotina'] }; avaliarEngajamento(b, [mk('Valeu!')]); const c = { n: 1, t: T0, tipos: ['dica_pratica'] }; avaliarEngajamento(c, [mk('quem é você? como pegou meu número?')]); const e = { n: 1, t: T0, tipos: ['retomada'] }; avaliarEngajamento(e, [mk('prefiro só texto, não curto áudio')]);
    ok(!a.polite && b.polite === 1 && c.encerrado === true && e.soTexto === true && !e.encerrado, '26. "valeu" depois de dica não é desinteresse; "valeu" a uma pergunta direta conta; "quem é você / como pegou meu número" encerra; "só texto" passa o lead para texto'); }
  { const c1 = estado.img_lead, base = '2026-11-17T14:00:00-03:00'; estado.img_lead = {}; const a0 = podeImagem('x'); marcarImagem('x'); const a1 = podeImagem('x'); estado.img_lead = { y: [30, 40, 50, 60, 70, 80].map(h => Date.now() - h * 3600_000) }; const a2 = podeImagem('y'); estado.img_lead = c1;
    ok(diaCurto(base) === 'Terça, 17/11' && horaCurta(base) === '14h00' && a0 === true && a1 === false && a2 === false, '27. card de agenda: dia e hora no formato do card; limite de imagens: 1 por dia por lead e 6 na jornada'); }
  { const mc = { closers: ['Gabriela Rezende', 'Ricardo Gomes'], grade: { 4: { dia: '2026-11-17', h: 10 }, 5: { dia: '2026-11-17', h: 11 } }, pos: { a1: { dia: '2026-11-17', h: 10, closer: 'Gabriela Rezende', lead: 'Jacielle' } } };
    const cel = '🤖 Jacielle 🔁\nNegociação · 40%\n⏳ não confirmada', base = [[''], [''], [''], ['10:00', cel, ''], ['11:00', '', '']];
    ok(movimentosNaGrade(mc, base).length === 0, 'P1. planilha igual ao que foi escrito: nenhum movimento');
    const mv = movimentosNaGrade(mc, [[''], [''], [''], ['10:00', cel, cel], ['11:00', '', '']]); ok(mv.length === 1 && mv[0].id === 'a1' && mv[0].para.closer === 'Ricardo Gomes' && mv[0].para.h === 10, 'P2. célula copiada para o Ricardo na mesma linha: troca de closer');
    ok(movimentosNaGrade(mc, [[''], [''], [''], ['10:00', '', cel], ['11:00', '', '']]).length === 1, 'P3. célula recortada e colada no Ricardo: troca de closer');
    ok(movimentosNaGrade(mc, [[''], [''], [''], ['10:00', '', ''], ['11:00', '', '']]).length === 0, 'P4. célula apagada: não mexe em nada');
    ok(movimentosNaGrade(mc, [[''], [''], ['10:00', cel, '']]) === null, 'P5. linhas fora do lugar: não mexe em nada'); }
  { const B = 60, h = x => T(x), oc2 = { [Lu]: pontosDeBloqueio(h('14:00'), h('17:00'), B) }, R60 = { bloqueioMin: B, indisp: [] };
    ok(['14:00', '15:00', '16:00'].every(x => ocupado(Lu, h(x), oc2, R60)) && !ocupado(Lu, h('13:00'), oc2, R60) && !ocupado(Lu, h('17:00'), oc2, R60), 'G1. compromisso do Google 14h–17h bloqueia 14h, 15h e 16h; 13h e 17h ficam livres');
    const oc3 = { [Am]: pontosDeBloqueio(h('09:45'), h('10:15'), B) };
    ok(ocupado(Am, h('09:00'), oc3, R60) && ocupado(Am, h('10:00'), oc3, R60) && !ocupado(Am, h('11:00'), oc3, R60), 'G2. compromisso de 30 min às 9h45 bloqueia 9h e 10h (reunião de 1 h encostaria nele); 11h livre');
    ok(escolherVendedores(h('15:00'), oc2, niveis, R60)[0] === Am, 'G3. Luis com compromisso pessoal às 15h: a reunião vai para a Amanda'); }
  console.log(`\nAUTOTESTE DA AGENDA: ${n} verificações passaram, nenhuma falhou.`);
}

// ---------- planilha: aba REUNIÕES AGENDADAS (todas as reuniões do CRM; o Apps Script da planilha recebe tipo 'agenda') ----------
async function linhasReunioes() {
  const u = await FN('list-users', {}), usuarios = Array.isArray(u) ? u : (u.users || u.data || []), nomeDe = id => usuarios.find(x => x.id === id)?.name || '';
  const acts = await GETTodos('activities?select=*&type=eq.meeting&order=date_time.desc');
  const deals = Object.fromEntries((await GETTodos('deals?select=id,title,responsible')).map(d => [d.id, d])), cts = Object.fromEntries((await GETTodos('contacts?select=id,name,phone')).map(c => [c.id, c]));
  const fmt = d => d ? new Date(d).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const cabecalho = ['Reunião (data)', 'Hora', 'Lead', 'Telefone', 'Closer', 'SDR', 'Agendado por', 'Marcada em', 'Status', 'Resultado', 'Negócio'];
  const linhas = acts.map(a => {
    const d = deals[a.deal_id] || {}, c = cts[a.contact_id] || {}, [dia, hora] = fmt(a.date_time).split(', '), porOraculo = /Agendado por .*via WhatsApp/i.test(a.notes || '');
    return [dia || '', hora || '', c.name || (a.title || '').replace(/^Reunião Place2u & /, ''), String(c.phone || ''), a.responsible || '', d.responsible && d.responsible !== a.responsible ? d.responsible : '', porOraculo ? 'Oráculo IA (David via WhatsApp)' : nomeDe(a.user_id), fmt(a.created_at), a.status === 'done' ? 'realizada' : 'pendente', a.result || '', d.title || ''].map(x => String(x ?? '').replace(/[\t\n\r]+/g, ' '));
  });
  return { cabecalho, linhas };
}

// ---------- planilha: aba AGENDA · PONTO ZERO (quem agendou) e MULTICALENDÁRIO (todas as agendas dos closers) ----------
const PONTO_ZERO = '2026-11-13T00:00:00-03:00'; // sexta-feira passada: início da medição
async function dadosDaAgenda() { // reuniões com etapa do CRM, probabilidade, produto indicado e quem agendou
  const u = await FN('list-users', {}), usuarios = Array.isArray(u) ? u : (u.users || u.data || []), nomeDe = id => usuarios.find(x => x.id === id)?.name || '';
  const desde = new Date(Date.parse(PONTO_ZERO)).toISOString(), ate = new Date(Date.now() + 12 * 864e5).toISOString();
  const acts = await GETTodos(`activities?select=*&type=eq.meeting&date_time=lte.${ate}&or=(created_at.gte.${desde},date_time.gte.${new Date(Date.now() - 864e5).toISOString()})&order=date_time.asc`);
  const dealIds = [...new Set(acts.map(a => a.deal_id).filter(Boolean))], ctIds = [...new Set(acts.map(a => a.contact_id).filter(Boolean))];
  const deals = {}, cts = {}, campos = {}, etapas = Object.fromEntries((await GET('funnel_stages?select=id,name,funnel_id')).map(e => [e.id, e.name.trim()])), funis = Object.fromEntries((await GET('funnels?select=id,name')).map(f => [f.id, f.name]));
  const etapaFunil = Object.fromEntries((await GET('funnel_stages?select=id,funnel_id')).map(e => [e.id, funis[e.funnel_id] || '']));
  for (const lote of chunks(dealIds, 80)) { for (const d of await GET(`deals?select=id,title,status,probability,stage_id,responsible&id=in.(${lote.join(',')})`)) deals[d.id] = d;
    for (const v of await GET(`custom_field_values?select=entity_id,field_id,value&entity_id=in.(${lote.join(',')})&field_id=in.(${CRM.campos.produto_ideal},${CRM.campos.faturamento})`)) (campos[v.entity_id] ||= {})[v.field_id] = v.value; }
  for (const lote of chunks(ctIds, 80)) for (const c of await GET(`contacts?select=id,name,phone&id=in.(${lote.join(',')})`)) cts[c.id] = c;
  return acts.map(a => {
    const d = deals[a.deal_id] || {}, c = cts[a.contact_id] || {}, cf = campos[a.deal_id] || {}, porOraculo = /Agendado por .*via WhatsApp/i.test(a.notes || ''), criador = nomeDe(a.user_id);
    const classe = porOraculo ? 'SDR David (IA)' : (/^david/i.test(criador) ? 'David (manual no CRM)' : (CFG.ordem.flat().includes(normNome(criador)) && !/rayssa|gabriela|julia/i.test(criador) ? 'Closer/outro' : 'SDR humana')), reag = /RE-AGENDAMENTO/i.test(a.notes || '') || /RE-AGENDAMENTO/i.test(a.title || '');
    return { id: a.id, quando: a.date_time, criada: a.created_at, lead: c.name || (a.title || '').replace(/^Reunião Place2u & /, '').replace(/ \(RE-AGENDAMENTO\)$/, ''), tel: String(c.phone || ''), closer: a.responsible || '', quem: porOraculo ? 'David (IA)' : criador, classe, status: a.status === 'done' ? (/cancel/i.test(a.result || '') ? 'cancelada' : 'realizada') : 'pendente', resultado: a.result || '', reag,
      etapa: d.stage_id ? `${etapas[d.stage_id] || ''}${etapaFunil[d.stage_id] ? ' (' + etapaFunil[d.stage_id] + ')' : ''}` : '', prob: d.probability ?? '', produto: cf[CRM.campos.produto_ideal] || '', faixa: cf[CRM.campos.faturamento] || '', negocio: d.title || '', negocioStatus: d.status || '' };
  });
}
const fmtDH = d => { const [dia, hora] = new Date(d).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).split(', '); return [dia, hora]; };
// faturamento em escala térmica: do frio (até 7 mil) ao quente (acima de 1 milhão)
const FAIXAS_NOME = ['sem faturamento', 'Até 7 mil', '7 a 40 mil', '40 a 100 mil', '100 a 300 mil', '300 mil a 1 mi', 'Acima de 1 mi'], FAIXAS_COR = ['#FFFFFF', '#DCE6F2', '#FFF2B3', '#FFD28A', '#FF9F6B', '#F26B5B', '#D93A3A'];
function rankFaixa(f) { const x = norm(String(f || '')).trim(); if (!x) return 0; if (/^ate/.test(x)) return 1; if (/acima/.test(x)) return 6; const n = +(x.match(/\d+/) || [0])[0]; return n === 7 ? 2 : n === 40 ? 3 : n === 100 ? 4 : n === 300 ? 5 : 0; }
const confTxt = r => r.status !== 'pendente' ? '' : (estado.reoferta?.[r.id] && !estado.confirmou?.[r.id] ? '🟠 remarcação pedida' : `${estado.confirmou?.[r.id] ? '✅ confirmada' : '⏳ não confirmada'}${r.reag ? ' · 🔁 reagendada' : ''}`);
function abaPontoZero(linhas) {
  const dados = linhas.filter(r => Date.parse(r.criada) >= Date.parse(PONTO_ZERO)).sort((a, b) => Date.parse(a.quando) - Date.parse(b.quando));
  const L = 16, pad = (arr) => [...arr, ...Array(L - arr.length).fill('')], cab = ['Reunião (data)', 'Hora', 'Lead', 'Telefone', 'Closer', 'Quem agendou', 'Classificação', 'Re-agendamento', 'Marcada em', 'Status', 'Etapa do CRM', 'Probabilidade (%)', 'Produto indicado', 'Faturamento', 'Negócio', 'Confirmação'];
  const por = {}; for (const r of dados) { (por[r.classe] ||= { n: 0, real: 0 }).n++; if (r.status === 'realizada') por[r.classe].real++; }
  const valores = [], fundos = [], negrito = [], branco = Array(L).fill('#FFFFFF'); const add = (v, f, b) => { valores.push(pad(v)); fundos.push(f || branco); if (b) negrito.push(valores.length); };
  add(['PONTO ZERO', '', 'Reuniões marcadas desde sexta 13/11, por quem agendou · cor da linha = faixa de faturamento (frio → quente)'], Array(L).fill('#FFF1E8'), true);
  add(['Faturamento', '', ...FAIXAS_NOME.slice(1)], pad(['#F5F5F5', '#F5F5F5', ...FAIXAS_COR.slice(1)]).map(c => c || '#FFFFFF'), true);
  add(['Classificação', 'Marcadas', 'Realizadas'], Array(L).fill('#FFE9DA'), true);
  for (const [k, v] of Object.entries(por)) add([k, v.n, v.real]);
  add(['Total', dados.length, dados.filter(r => r.status === 'realizada').length], null, true);
  add([]); const linhaCab = valores.length + 1; add(cab, Array(L).fill('#FFD9C2'), true);
  for (const r of dados) { const [d, h] = fmtDH(r.quando), [dm, hm] = fmtDH(r.criada); add([d, h, r.lead, r.tel, r.closer, r.quem, r.classe, r.reag ? 'sim' : '', `${dm} ${hm}`, r.status, r.etapa, r.prob === '' ? '' : Number(r.prob), r.produto, r.faixa, r.negocio, confTxt(r)], Array(L).fill(FAIXAS_COR[rankFaixa(r.faixa)])); }
  return { nome: 'AGENDA · PONTO ZERO', valores, fundos, larguras: [90, 55, 170, 120, 130, 120, 120, 90, 120, 80, 220, 90, 140, 130, 200, 170], congelarLinhas: linhaCab, negritoLinhas: negrito, textoCols: [4] };
}
function abaMulticalendario(linhas) {
  const closers = CFG.ordem.flat().map(n => linhas.find(r => normNome(r.closer) === n)?.closer || n.replace(/\b\w/g, c => c.toUpperCase())), horas = []; for (let h = 8; h <= 20; h++) horas.push(h);
  const cores = ['#FFE3CC', '#DDEBFF', '#E5F5DD', '#F3E1FF', '#FFF3C4'], valores = [], fundos = [], negrito = [], W = closers.length + 1, grade = {}, pos = {};
  const fix = a => { const r = a.slice(0, W); while (r.length < W) r.push(''); return r; };
  valores.push(fix(['MULTI-CALENDÁRIO', 'Cada célula: lead · etapa do CRM · prob. de fechamento · produto indicado', '🤖 marcada pelo SDR David (IA)', '👤 marcada por SDR humana', '🔁 re-agendamento · ✅ confirmada · ⏳ não confirmada · 🟠 remarcação pedida', '✔ já realizada · Para repassar: copie a célula do lead e cole na coluna do outro closer, na mesma linha'] )); fundos.push(Array(W).fill('#FFD9C2')); negrito.push(1);
  valores.push(fix(['Cor = faturamento', ...FAIXAS_NOME.slice(1)])); fundos.push(fix(['#F5F5F5', ...FAIXAS_COR.slice(1)])); negrito.push(2);
  const hojeSP = diaSP(Date.now()), proximos = []; for (let i = 0; i < 10; i++) { const d = diaSP(Date.now() + i * 864e5); const dow = new Date(d + 'T12:00:00-03:00').getDay(); if (dow !== 0 || linhas.some(r => diaSP(Date.parse(r.quando)) === d)) proximos.push(d); }
  for (const dia of proximos) {
    const dd = new Date(dia + 'T12:00:00-03:00'), nome = dd.toLocaleDateString('pt-BR', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit' });
    valores.push([nome.toUpperCase() + (dia === hojeSP ? ' · HOJE' : ''), ...closers]); fundos.push(['#FFB98A', ...closers.map((_, i) => cores[i % cores.length])]); negrito.push(valores.length);
    for (const h of horas) {
      const linha = [`${String(h).padStart(2, '0')}:00`], fundo = ['#F5F5F5'];
      for (const c of closers) {
        const ms = linhas.filter(r => normNome(r.closer) === normNome(c) && r.status !== 'cancelada' && diaSP(Date.parse(r.quando)) === dia && +new Date(r.quando).toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }) === h);
        linha.push(ms.map(r => `${r.classe === 'SDR David (IA)' ? '🤖' : '👤'} ${r.lead}${r.reag ? ' 🔁' : ''}\n${[r.etapa.replace(/ \(.*\)$/, ''), r.prob !== '' ? r.prob + '%' : '', r.produto, r.faixa ? FAIXAS_NOME[rankFaixa(r.faixa)] : ''].filter(Boolean).join(' · ')}${r.status === 'realizada' ? ' ✔' : ''}${confTxt(r) ? '\n' + confTxt(r) : ''}`).join('\n──\n')); for (const r of ms) if (r.status === 'pendente') pos[r.id] = { dia, h, closer: c, lead: r.lead };
        fundo.push(!ms.length ? '#FFFFFF' : FAIXAS_COR[Math.max(...ms.map(r => rankFaixa(r.faixa)))]);
      }
      if (linha.slice(1).some(Boolean) || (h >= 9 && h <= 19)) { valores.push(linha); fundos.push(fundo); grade[valores.length] = { dia, h }; }
    }
    valores.push(Array(W).fill('')); fundos.push(Array(W).fill('#FFFFFF'));
  }
  return { nome: 'MULTICALENDÁRIO', valores, fundos, larguras: [70, ...closers.map(() => 230)], congelarLinhas: 2, negritoLinhas: negrito, textoCols: [1], grade, closers, pos };
}
async function postarAba(aba) { // envia uma aba inteira ao Apps Script (em lotes de 300 linhas)
  for (let i = 0; i === 0 || i < aba.valores.length; i += 300) {
    const r = await fetch(CFG.webhookBF, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipo: 'aba', modo: i === 0 ? 'substituir' : 'acrescentar', nome: aba.nome, valores: aba.valores.slice(i, i + 300), fundos: aba.fundos.slice(i, i + 300), ...(i === 0 ? { larguras: aba.larguras, congelarLinhas: aba.congelarLinhas, negritoLinhas: aba.negritoLinhas, textoCols: aba.textoCols } : {}) }), redirect: 'follow' });
    if (!r.ok) throw new Error(`webhook aba ${aba.nome} ${r.status}`);
  }
}
const nomesDaCelula = t => String(t || '').split('\n──\n').map(b => b.split('\n')[0].replace(/^(🤖|👤)\s*/u, '').replace(/\s*✔\s*$/u, '').replace(/\s*🔁\s*$/u, '').trim()).filter(Boolean);
function movimentosNaGrade(mc, valores) { // compara o que a planilha mostra com o que o Oráculo escreveu: devolve [{ id, lead, de, para: { dia, h, closer } }]
  const onde = {};
  for (const [row, g] of Object.entries(mc.grade)) { const lin = valores[row - 1]; if (!lin || String(lin[0]).slice(0, 2) !== String(g.h).padStart(2, '0')) return null; // layout diferente do que foi escrito: não mexe
    mc.closers.forEach((c, i) => { for (const n of nomesDaCelula(lin[i + 1])) (onde[norm(n)] ||= []).push({ dia: g.dia, h: g.h, closer: c }); }); }
  const out = [];
  for (const [id, p] of Object.entries(mc.pos)) {
    if (Object.values(mc.pos).filter(x => norm(x.lead) === norm(p.lead)).length > 1) continue; // dois agendamentos do mesmo lead: ambíguo, não mexe
    const novo = (onde[norm(p.lead)] || []).filter(l => !(l.dia === p.dia && l.h === p.h && normNome(l.closer) === normNome(p.closer)));
    if (novo.length === 1) out.push({ id, lead: p.lead, de: p, para: novo[0] });
  }
  return out;
}
async function movimentosDaPlanilha(forcar = false) { // célula do lead colada na coluna de outro closer (MULTICALENDÁRIO) → troca o closer no CRM e no Google Agenda
  const mc = estado.multical; if (!mc || !CFG.webhookBF || SIMULAR || MODO_MANUAL || (!forcar && Date.now() - (estado.multical_lido || 0) < 45_000)) return;
  estado.multical_lido = Date.now();
  const r = await fetch(CFG.webhookBF, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipo: 'ler', nome: 'MULTICALENDÁRIO' }), redirect: 'follow' }), j = await r.json().catch(() => null);
  if (!j?.valores) return; const movs = movimentosNaGrade(mc, j.valores); if (!movs?.length) return;
  estado.multical_feito ||= {}; let cl = null;
  for (const m of movs) {
    const chave = `${m.id}|${m.para.dia}|${m.para.h}|${normNome(m.para.closer)}`; if (estado.multical_feito[chave]) continue; estado.multical_feito[chave] = Date.now(); salvar();
    try {
      const [a] = await GET(`activities?select=id,title,type,notes,date_time,responsible,contact_id,deal_id,google_event_id&id=eq.${m.id}&status=eq.pending`); if (!a) continue;
      if (m.para.dia !== m.de.dia || m.para.h !== m.de.h) { alertar(`⚠️ Planilha: ${m.lead} foi movido para outro horário (${m.para.dia} ${m.para.h}h). Troca de horário não é automática (o lead precisa ser avisado). Ajuste no CRM ou me peça para remarcar.`, [CFG.alerta]).catch(() => {}); log({ ev: 'planilha_mudou_horario', atividade: m.id, lead: m.lead, para: m.para }); continue; }
      cl ||= await carregarClosers(); const para = cl.todos.find(x => normNome(x.name) === normNome(m.para.closer)); if (!para || normNome(a.responsible) === normNome(para.name)) continue;
      const res = await reatribuirAtividade(a, para, { forcar: true, motivo: 'repasse feito na planilha' });
      await notaAtividade(m.id, `📋 Repasse feito na planilha: de ${a.responsible} para ${para.name} (${new Date().toLocaleString('pt-BR', { timeZone: TZ })}).`).catch(() => {});
      if (estado.aceite?.[m.id]) estado.aceite[m.id] = { closer: para.name, status: 'fila', tentados: [...new Set([...(estado.aceite[m.id].tentados || []), a.responsible, para.name])], quando: a.date_time, criada: Date.now() };
      salvar(); log({ ev: 'planilha_troca_closer', atividade: m.id, lead: m.lead, de: a.responsible, para: para.name, res });
    } catch (e) { log({ ev: 'erro_planilha_troca_closer', atividade: m.id, lead: m.lead, erro: String(e).slice(0, 200) }); alertar(`⚠️ Planilha: não consegui passar ${m.lead} para ${m.para.closer}: ${String(e.message || e).slice(0, 140)}`, [CFG.alerta]).catch(() => {}); }
  }
  for (const [k, t] of Object.entries(estado.multical_feito)) if (Date.now() - t > 2 * 864e5) delete estado.multical_feito[k];
}
const DIAS_REGUA = { curiosidade: [0, 3, 7, 11, 14, 18], reativacao: [0, 3, 6, 10, 14, 19, 23], closer: [], negociacao: [], sdr: [] };
function abaEmailReguas() {
  const L = 9, cab = ['Lead', 'E-mail', 'Régua', 'Entrou em', 'Dias na régua', 'E-mail atual (estimado)', 'Etapa de origem no CRM', 'Situação', 'Texto personalizado'], v = [], f = [], hoje = Date.now();
  const lin = Object.entries(estado.email_ac || {}).filter(([, x]) => x.regua && !x.erro).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
  const porRegua = {}; for (const [, x] of lin) porRegua[AC_REGUAS[x.regua]?.nome || x.regua] = (porRegua[AC_REGUAS[x.regua]?.nome || x.regua] || 0) + 1;
  v.push(['E-MAIL · RÉGUAS DO ACTIVECAMPAIGN', 'Quem está recebendo e em qual régua · atualizado a cada sincronização', '', '', '', '', '', '', '']); f.push(Array(L).fill('#FFF1E8'));
  v.push(['Total na fila de e-mail', lin.length, ...Object.entries(porRegua).flat(), ...Array(Math.max(0, L - 2 - Object.keys(porRegua).length * 2)).fill('')].slice(0, L)); f.push(Array(L).fill('#FFE9DA'));
  v.push(Array(L).fill('')); f.push(Array(L).fill('#FFFFFF')); v.push(cab); f.push(Array(L).fill('#FFD9C2'));
  const cor = { curiosidade: '#E5F5DD', reativacao: '#FFF3C4', closer: '#DDEBFF', negociacao: '#F3E1FF', sdr: '#FFE3CC' };
  for (const [, x] of lin) { const dias = Math.floor((hoje - x.t) / 864e5), passos = DIAS_REGUA[x.regua] || [], k = passos.length ? passos.filter(d => d <= dias).length : 0;
    const sit = x.concluida ? 'concluída' : x.respondeu ? 'respondeu: saiu da régua' : passos.length && k >= passos.length && dias > passos[passos.length - 1] + 2 ? 'concluída' : 'em andamento';
    v.push([x.nome || '', x.email || '', AC_REGUAS[x.regua]?.nome || x.regua, new Date(x.t).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }), dias, passos.length ? `e-mail ${Math.max(1, Math.min(k, passos.length))} de ${passos.length}` : 'sequência da régua', x.etapa || '', sit, x.texto ? String(x.texto).slice(0, 220) : '']); f.push(Array(L).fill(cor[x.regua] || '#FFFFFF')); }
  return { nome: 'E-MAIL · RÉGUAS', valores: v, fundos: f, larguras: [170, 210, 220, 110, 80, 150, 230, 160, 420], congelarLinhas: 4, negritoLinhas: [1, 2, 4], textoCols: [] };
}
async function sincronizarAbasAgenda() { try { await movimentosDaPlanilha(true); } catch (e) { log({ ev: 'erro_planilha_movimentos', erro: String(e).slice(0, 150) }); } const linhas = await dadosDaAgenda(); await postarAba(abaPontoZero(linhas)); await postarAba(abaEmailReguas()); const mcAba = abaMulticalendario(linhas); await postarAba(mcAba); estado.multical = { grade: mcAba.grade, closers: mcAba.closers, pos: mcAba.pos, t: Date.now() }; salvar(); log({ ev: 'abas_agenda_planilha', reunioes: linhas.length }); }
async function sincronizarAgenda(forcar = false) { // 1x por hora (ou quando uma reunião é marcada): reescreve a aba em lotes
  if (!CFG.webhookBF || SIMULAR || (!forcar && Date.now() - (estado.agenda_planilha_em || 0) < 900_000)) return; // a cada 15 min, e na hora quando uma reunião é marcada, remarcada ou trocada de closer
  const { cabecalho, linhas } = await linhasReunioes();
  for (let i = 0; i === 0 || i < linhas.length; i += 400) {
    const r = await fetch(CFG.webhookBF, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipo: 'agenda', modo: i === 0 ? 'substituir' : 'acrescentar', cabecalho, linhas: linhas.slice(i, i + 400) }), redirect: 'follow' });
    if (!r.ok) throw new Error('webhook agenda ' + r.status);
  }
  estado.agenda_planilha_em = Date.now(); salvar(); log({ ev: 'agenda_planilha', linhas: linhas.length });
  try { await sincronizarAbasAgenda(); } catch (e) { log({ ev: 'erro_abas_agenda', erro: String(e).slice(0, 200) }); } // ponto zero + multicalendário
}
async function rodada() {
  if (fs.existsSync(path.join(HERE, 'PAUSADO'))) return;
  const nivelRisco = await gerirRisco();
  await atualizarHorarios();
  if (env.SDR_PRINCIPAL === 'nao') { try { await rodadaCloser(); } catch (e) { log({ ev: 'erro_closer', erro: String(e).slice(0, 150) }); } try { await alertasExternos(); } catch { } try { await reconciliarReunioes(); } catch (e) { log({ ev: 'erro_reconciliar', erro: String(e).slice(0, 150) }); } return; } // SDR principal desligado pelo David: só o número do closer trabalha
  if (nivelRisco === 'total') { log({ ev: 'pulo_risco_total', motivo: estado.risco.motivo }); try { await rodadaCloser(); } catch (e) { log({ ev: 'erro_closer', erro: String(e).slice(0, 150) }); } try { await reconciliarReunioes(); } catch (e) { log({ ev: 'erro_reconciliar', erro: String(e).slice(0, 150) }); } return; } // observa, não envia nada ao lead; só acerta as reuniões com o CRM e avisa o vendedor
  let convs = await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,ultima_mensagem,ultima_mensagem_em,aguardando_resposta_desde&status=eq.aberta&aguardando_resposta_desde=not.is.null&order=aguardando_resposta_desde.asc&limit=100`);
  try { await atualizarClientes(); } catch (e) { log({ ev: 'erro_clientes', erro: String(e).slice(0, 150) }); }
  { const antes = convs.length; const cli = convs.filter(c => ehCliente({ conversa_id: c.id, contact_id: c.contact_id, telefone: c.telefone })); convs = convs.filter(c => !cli.includes(c)); for (const c of cli) await avisarCliente(c); if (cli.length) log({ ev: 'conversas_de_clientes_puladas', n: cli.length, de: antes }); }
  if (SO_UMA) convs = SIMULAR && MSG_FAKE ? await GET(`whatsapp_conversas?select=id,numero_id,telefone,nome_contato,contact_id,status,ultima_mensagem,ultima_mensagem_em,aguardando_resposta_desde&id=eq.${SO_UMA}`) : convs.filter(c => c.id === SO_UMA);
  try { await drenarConfirmacoes(); } catch (e) { log({ ev: 'erro_confirmacao', erro: String(e).slice(0, 150) }); } // antes das respostas: confirmação de reunião tem a vez
  try { await campanhaAgendaDavid(); } catch (e) { log({ ev: 'erro_agenda_david', erro: String(e).slice(0, 150) }); } // a agenda tem a vez antes dos follow-ups (meta: 40 reuniões no mês)
  try { await processarAprovacoes(); } catch (e) { log({ ev: 'erro_aprovacoes', erro: String(e).slice(0, 150) }); } // OK dos closers para reunião fora do expediente
  { const fila = [...convs]; await Promise.all(Array.from({ length: Math.min(CFG.concorrencia, fila.length) }, async () => { while (fila.length) { const c = fila.shift(); try { await tratar(c); } catch (e) { if (!e.ritmo) log({ ev: 'erro_conversa', conversa: c.id, erro: String(e) }); } } })); await gravarNotas(); } // várias conversas pensam ao mesmo tempo; o envio segue a fila única no ritmo; notas do CRM depois dos envios
  await drenarFilaMidia(); await drenarFilaMidia(); // até 2 mídias por rodada (imagem ou card primeiro; áudio em segundo plano)
  await boasVindas();
  await lembretes();
  try { await lembretesCRM(); } catch (e) { log({ ev: 'erro_lembrete_crm', erro: String(e).slice(0, 150) }); }
  try { await coletaRodada(); } catch (e) { log({ ev: 'erro_coleta', erro: String(e).slice(0, 150) }); }
  try { await resumosVendedores(); } catch (e) { log({ ev: 'erro_resumo_vendedor', erro: String(e).slice(0, 150) }); }
  try { await mentorRodada(); } catch (e) { log({ ev: 'erro_mentor', erro: String(e).slice(0, 150) }); }
  try { await buracosRodada(); } catch (e) { log({ ev: 'erro_buracos', erro: String(e).slice(0, 150) }); }
  try { await mutiraoAgenda(); } catch (e) { log({ ev: 'erro_mutirao', erro: String(e).slice(0, 150) }); }
  try { await calcularPesosClosers(); } catch (e) { log({ ev: 'erro_pesos', erro: String(e).slice(0, 150) }); }
  try { await remarcarPerdidas(); } catch (e) { log({ ev: 'erro_remarcacao', erro: String(e).slice(0, 150) }); }
  try { await campanhaGiovanna(); } catch (e) { log({ ev: 'erro_giovanna', erro: String(e).slice(0, 150) }); }
  try { await campanhaPerdidosDavid(); } catch (e) { log({ ev: 'erro_perdido_david', erro: String(e).slice(0, 150) }); }
  try { await campanhaNatalCafe(); } catch (e) { log({ ev: 'erro_natal_cafe', erro: String(e).slice(0, 150) }); }
  try { await toqueCide(); } catch (e) { log({ ev: 'erro_cide_toque', erro: String(e).slice(0, 150) }); }
  try { await campanhaCloser(); } catch (e) { log({ ev: 'erro_closer', erro: String(e).slice(0, 150) }); }
  try { await alertasExternos(); } catch (e) { log({ ev: 'erro_alerta_externo', erro: String(e).slice(0, 150) }); }
  try { await bxSemResposta(); } catch (e) { log({ ev: 'erro_bx_arte', erro: String(e).slice(0, 150) }); }
  bxDisparo().catch(e => { bxDisparoRodando = false; log({ ev: 'erro_bx_disparo', erro: String(e).slice(0, 150) }); }); // em segundo plano: a rodada segue respondendo
  try { await planilhaOfertas(); } catch (e) { log({ ev: 'erro_planilha_ofertas', erro: String(e).slice(0, 150) }); }
  try { await cadenciaRodada(); } catch (e) { log({ ev: 'erro_cadencia', erro: String(e).slice(0, 150) }); }
  try { await sincronizarCasesOficiais(); } catch (e) { log({ ev: 'erro_cases_oficiais', erro: String(e).slice(0, 150) }); }
  try { if (estado.ofertas_medidas_dia !== diaSP(Date.now())) { estado.ofertas_medidas_dia = diaSP(Date.now()); await medirOfertas(); } } catch (e) { log({ ev: 'erro_medir_ofertas', erro: String(e).slice(0, 150) }); }
  try { await discordConfirmacoes(); } catch (e) { log({ ev: 'erro_discord', erro: String(e).slice(0, 150) }); }
  if (fs.existsSync(PEDIDO_AUDIO_CONF) && !audioConfOcupado) { fs.unlinkSync(PEDIDO_AUDIO_CONF); audioConfirmarTodos(false, false, 'perguntar', { todos: true }).catch(e => log({ ev: 'erro_audio_conf_todos', erro: String(e).slice(0, 200) })); } // pedido do David (todos com reunião hoje): roda em segundo plano, dentro do serviço (um só processo envia)
  if (!globalThis.__emailRodando) { globalThis.__emailRodando = true; emailMarketing().catch(e => log({ ev: 'erro_email_ac', erro: String(e).replace(AC_KEY, '***').slice(0, 150) })).finally(() => { globalThis.__emailRodando = false; }); }
  try { } catch (e) { log({ ev: 'erro_email_ac', erro: String(e).replace(AC_KEY, '***').slice(0, 150) }); }
  try { await nutricaoNegociacao(); } catch (e) { log({ ev: 'erro_nutricao', erro: String(e).slice(0, 150) }); }
  try { await aceiteDosClosers(); } catch (e) { log({ ev: 'erro_aceite', erro: String(e).slice(0, 150) }); }
  try { await lembretesCloser(); } catch (e) { log({ ev: 'erro_lembrete_closer', erro: String(e).slice(0, 150) }); }
  try { await processarPrioridades(); } catch (e) { log({ ev: 'erro_prioridade', erro: String(e).slice(0, 150) }); }
  try { await corrigirAgenda(); } catch (e) { log({ ev: 'erro_corrigir_agenda', erro: String(e).slice(0, 150) }); }
  try { await reofertarNaoConfirmados(); } catch (e) { log({ ev: 'erro_reoferta', erro: String(e).slice(0, 150) }); }
  try { await enviarLinkDaCall(); } catch (e) { log({ ev: 'erro_link_call', erro: String(e).slice(0, 150) }); }
  if (CFG.audio && CFG.audioConf && !audioConfOcupado) setTimeout(() => audioConfirmarTodos(false, true, 'segundo').catch(e => log({ ev: 'erro_audio_conf_todos', erro: String(e).slice(0, 200) })), 20_000); // 25 min antes: quem não respondeu recebe a confirmação de novo
  if (CFG.audio && CFG.audioConf) audioConfirmarTodos(false, true).catch(e => log({ ev: 'erro_audio_conf_todos', erro: String(e).slice(0, 200) })); // confirmação em áudio, direta (substitui o texto)
  if (!(CFG.audio && CFG.audioConf) && env.CONFIRMAR_REUNIOES !== 'nao') try { await confirmarReunioesDoDia(); } catch (e) { log({ ev: 'erro_confirmacao_dia', erro: String(e).slice(0, 150) }); }
  try { await posReuniao(); } catch (e) { log({ ev: 'erro_pos_reuniao', erro: String(e).slice(0, 150) }); }
  try { await feedbackReuniao(); } catch (e) { log({ ev: 'erro_feedback', erro: String(e).slice(0, 150) }); }
  if (!globalThis.__ensinoRodando) { globalThis.__ensinoRodando = true; ensinoCadencia().catch(e => log({ ev: 'erro_ensino', erro: String(e).slice(0, 150) })).finally(() => { globalThis.__ensinoRodando = false; }); } // em segundo plano: a varredura não trava o resto do Oráculo
  try { await retomarPausadas(); } catch (e) { log({ ev: 'erro_retomada_pausa', erro: String(e).slice(0, 150) }); }
  try { await pedidosManuais(); } catch (e) { log({ ev: 'erro_pedidos', erro: String(e).slice(0, 150) }); }
  try { await cobrancas(); } catch (e) { log({ ev: 'erro_cobrancas', erro: String(e).slice(0, 150) }); }
  await gravarNotas();
  try { await disparoInscritos(nivelRisco); } catch (e) { log({ ev: 'erro_inscritos', erro: String(e).slice(0, 150) }); }
  try { await reengajar(nivelRisco); } catch (e) { log({ ev: 'erro_reengajar', erro: String(e).slice(0, 150) }); }
  try { await retomarFunil(nivelRisco); } catch (e) { log({ ev: 'erro_funil', erro: String(e).slice(0, 150) }); }
  try { await funilSemConversa(); } catch (e) { log({ ev: 'erro_funil_novas', erro: String(e).slice(0, 150) }); }
  try { await funilLigacoes(); } catch (e) { log({ ev: 'erro_funil_ligacoes', erro: String(e).slice(0, 150) }); }
  if (!nivelRisco && fs.existsSync(FILA40K) && Date.now() - (estado.ultimo_lote_40k || 0) >= CFG.fila40kIntervaloMin * 60_000) { const antes = Object.keys(estado.disparos).length; await abordagem40k(CFG.fila40kLote); if (Object.keys(estado.disparos).length > antes) { estado.ultimo_lote_40k = Date.now(); salvar(); } }
  await followups();
  await reenviarPendentes();
  try { await movimentosDaPlanilha(); } catch (e) { log({ ev: 'erro_planilha_movimentos', erro: String(e).slice(0, 150) }); }
  try { await sincronizarAgenda(); } catch (e) { log({ ev: 'erro_agenda_planilha', erro: String(e).slice(0, 150) }); }
  if (!nivelRisco && !abordagemPausada() && CFG.disparoHora > 0 && CFG.disparoLote > 0 && Date.now() - (estado.ultimo_lote || 0) >= CFG.disparoIntervaloMin * 60_000) { const antes = Object.keys(estado.disparos).length; const sn = await sinaisDeRisco().catch(() => null); await disparar(loteAquecido(CFG.disparoLote, sn)); if (Object.keys(estado.disparos).length > antes) { estado.ultimo_lote = Date.now(); salvar(); } }
  if (Date.now() - (estado.diagnostico_em || 0) > 3600_000) { try { await diagnosticoRisco(false); } catch (e) { log({ ev: 'erro_diagnostico', erro: String(e).slice(0, 120) }); } estado.diagnostico_em = Date.now(); salvar(); }
  if (Date.now() - (estado.aprendeu_em || 0) > 3600_000) { try { await aprender(); } catch (e) { log({ ev: 'erro_aprender', erro: String(e) }); } estado.aprendeu_em = Date.now(); salvar(); }
}

(async () => {
  if (flag('--autoteste-conhecimento')) { autotesteConhecimento(); return; }
  if (flag('--autoteste-funil')) { autotesteFunil(); return; }
  if (AUTOTESTE) { await autotesteAgenda(); return; } // antes de qualquer login ou leitura do CRM
  if (TESTE) { // offline, a partir do export do inbox
    await prepararSemantica().catch(() => {}); // a bateria testa com a busca por significado, como em produção
    const dados = JSON.parse(fs.readFileSync(TESTE, 'utf8'));
    const tr = fs.existsSync(path.join(HERE, '..', 'inbox', 'transcricoes.json')) ? JSON.parse(fs.readFileSync(path.join(HERE, '..', 'inbox', 'transcricoes.json'), 'utf8')) : {};
    Object.assign(estado.transcricoes, tr);
    for (const c of dados.filter(c => !SO_UMA || c.id === SO_UMA)) {
      const msgs = c.msgs.map((m, i) => ({ id: c.audios?.[i] || `t${i}`, direcao: m[1], tipo: m[2], conteudo: m[3], enviada_em: '2026-' + m[0] + ':00' }));
      await tratar({ ...c, status: 'aberta' }, msgs);
    }
    return;
  }
  await token();
  if (flag('--modelos-meta')) { // valida e (com META_WABA_ID + META_TOKEN e --confirmar) envia os modelos para aprovação na Meta
    const OF = await import('./oficial.mjs'), { modelos } = OF.carregar(); let ruins = 0;
    for (const m of modelos) { const p = OF.validarModelo(m); if (p.length) { ruins++; console.log('✗', m.name, p.join('; ')); } }
    if (ruins) { console.log(`${ruins} modelo(s) com problema: corrija antes de enviar.`); return; }
    const waba = env.META_WABA_ID, tok = env.META_TOKEN;
    if (!flag('--confirmar') || !waba || !tok) { for (const m of modelos) console.log(`\n— ${m.name} (${m.category}) · ${m.quando}\n${OF.preencherModelo(m, m.components.find(c => c.type === 'BODY').example?.body_text?.[0] || [])}`); console.log(`\n${modelos.length} modelos válidos. Para enviar à Meta: META_WABA_ID e META_TOKEN no .env e rode com --confirmar.`); return; }
    for (const m of modelos) { const { quando, uso, ...corpo } = m; const r = await fetch(`https://graph.facebook.com/v21.0/${waba}/message_templates`, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }); const j = await r.json().catch(() => ({})); console.log(r.ok ? `✓ ${m.name} enviado (status ${j.status || '?'})` : `✗ ${m.name}: ${j.error?.message || r.status}`); }
    return; }
  if (flag('--coleta-previa')) { // mostra o que a coleta faria (sem gravar nem enviar): --coleta-previa <dias>
    await atualizarClientes(true).catch(() => {}); const dias = +process.argv[process.argv.indexOf('--coleta-previa') + 1] || 7;
    const ms = await GETTodos(`whatsapp_mensagens?select=id,conversa_id,conteudo,enviada_em&direcao=eq.entrada&enviada_em=gte.${new Date(Date.now() - dias * 864e5).toISOString()}&order=enviada_em.asc`);
    const convs = [...new Set(ms.filter(m => pareceCadastro(m.conteudo)).map(m => m.conversa_id))]; console.log(ms.length, 'mensagens;', convs.length, 'conversas com dados cadastrais');
    for (const id of convs) { const [conv] = await GET(`whatsapp_conversas?select=id,telefone,numero_id,nome_contato,contact_id&id=eq.${id}`); const txt = ms.filter(m => m.conversa_id === id && pareceCadastro(m.conteudo)).map(m => m.conteudo).join('\n');
      const r = await processarCadastro(conv, txt, true).catch(e => ({ erro: String(e).slice(0, 150) })); console.log('\n—', conv.nome_contato, JSON.stringify(r, null, 1).replace(/\b(\d{3})\d{5,8}(\d{2})\b/g, '$1•••$2')); }
    process.exit(0); }
  if (flag('--transcrever-conv')) { const id = arg('--transcrever-conv', ''); const msgs = (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${id}&order=enviada_em.desc&limit=30`)).reverse(); await transcrever(msgs); for (const m of msgs.filter(x => ['audio', 'video'].includes(x.tipo))) console.log(m.enviada_em.slice(11, 16), m.direcao === 'entrada' ? 'LEAD' : 'NÓS', '→', estado.transcricoes[m.id] || '(sem transcrição)'); process.exit(0); } // diagnóstico: transcreve e mostra os áudios de uma conversa
  if (flag('--cide-previa')) { await toqueCide(+process.argv[process.argv.indexOf('--cide-previa') + 1] || 10); process.exit(0); }
  if (flag('--conflito-teste')) { const q = new Date(arg('--conflito-teste', '') + ':00-03:00'); const conv = { id: 'teste', nome_contato: 'Maria Teste' }; console.log('todos ocupados?', await slotSemCloser(conv, q, false)); { const oc = await agendaOcupada(true), cl = await carregarClosers(), r = regraAgenda(); console.log('livres no horário:', cl.todos.filter(x => x.active).map(x => x.name).filter(n => !ocupado(n, q, oc, r)).join(', ')); } console.log(await mensagemConflito(conv, { nome: 'Maria' }, q)); delete estado.conflitos_ofertados?.teste; process.exit(0); }
  if (flag('--dono')) { for (const t of process.argv.slice(process.argv.indexOf('--dono') + 1)) { const d = await numeroDono(t).catch(e => String(e)); console.log(t.slice(0, 6) + '•••', '→', d?.nome || d, d?.estado || ''); } process.exit(0); } // diagnóstico: qual número é o dono da pessoa
  if (flag('--natal-cafe-previa')) { await campanhaNatalCafe(+process.argv[process.argv.indexOf('--natal-cafe-previa') + 1] || 5); process.exit(0); }
  if (flag('--enviar-pessoal')) { // pedido do David: mensagens escritas à mão saindo pelo número pessoal dele (arquivo JSON [{contact_id, telefone, texto}]); mantém todos os bloqueios, 60-120 s entre envios
    await atualizarClientes(true).catch(() => {}); const lista = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--enviar-pessoal') + 1], 'utf8'));
    const dav = (await GET('whatsapp_numeros?select=id,nome,estado&ativo=eq.true')).find(n => /david/i.test(n.nome || '')); if (!dav || dav.estado !== 'open') { console.log('ERRO número do David fora do ar'); process.exit(1); }
    for (const [k, it] of lista.entries()) { const tel = normTel(it.telefone || '');
      if (!TEL_BR.test(tel) || ignorado(tel) || await numeroNosso(tel) || optOutado(tel) || ehCliente({ contact_id: it.contact_id, telefone: tel })) { console.log('PULADO', it.nome || tel); continue; }
      try { const corpo = await aplicarDono({ numero_id: dav.id, telefone: tel, contact_id: it.contact_id || null, texto: semTravessao(it.texto) }); await FN('whatsapp-send', corpo); console.log('ENVIADO', it.nome || tel, corpo.numero_id ? '' : '(pela conversa do número dono)'); } catch (e) { console.log('ERRO', it.nome || tel, String(e).slice(0, 160)); }
      if (k < lista.length - 1) await new Promise(r => setTimeout(r, (60 + Math.random() * 60) * 1000)); }
    process.exit(0); }
  if (flag('--crm-post')) { const i = process.argv.indexOf('--crm-post'); try { await token(); const corpo = JSON.parse(fs.readFileSync(process.argv[i + 2], 'utf8')).map(x => ({ user_id: sessao.user_id, ...x })); await POST(process.argv[i + 1], corpo, process.argv[i + 3] || 'resolution=ignore-duplicates,return=minimal'); console.log('ok', corpo.length); } catch (e) { console.log('ERRO', String(e)); } process.exit(0); } // inserção manual no CRM a partir de um arquivo JSON (padrão: não sobrescreve)
  if (flag('--crm-patch')) { const i = process.argv.indexOf('--crm-patch'); try { await PATCH(process.argv[i + 1], JSON.parse(process.argv[i + 2])); console.log('ok'); } catch (e) { console.log('ERRO', String(e)); } process.exit(0); } // ajuste manual no CRM (ex.: mover etapa a pedido do David)
  if (flag('--crm-get')) { const pth = process.argv[process.argv.indexOf('--crm-get') + 1]; try { const dados = await GETTodos(pth); const sai = arg('--saida', ''); if (sai) { fs.writeFileSync(sai, JSON.stringify(dados)); console.log(`${dados.length} linhas em ${sai}`); } else console.log(JSON.stringify(dados, null, 1).slice(0, 6000)); } catch (e) { console.log('ERRO', String(e).slice(0, 300)); } return; } // diagnóstico: só leitura
  if (flag('--status-conversas')) { const l = await GETTodos(`whatsapp_conversas?select=status,aguardando_resposta_desde&ultima_mensagem_em=gte.${new Date(Date.now() - 13 * 864e5).toISOString()}`); const c = {}; for (const x of l) { const k = `${x.status} · ${x.aguardando_resposta_desde ? 'aguardando nós' : 'sem pendência'}`; c[k] = (c[k] || 0) + 1; } console.log(c); return; }
  if (flag('--apagar-reuniao')) { // node oraculo.mjs --apagar-reuniao <atividade_id>: apaga a reunião no CRM e o evento na Google Agenda do responsável
    const id = process.argv[process.argv.indexOf('--apagar-reuniao') + 1]; const [atv] = await GET(`activities?select=id,title,type,date_time,responsible,google_event_id&id=eq.${id}`);
    if (!atv || atv.type !== 'meeting') { console.log('reunião não encontrada'); return; }
    if (atv.google_event_id) { const cl = await carregarClosers(), u = cl.todos.find(x => normNome(x.name) === normNome(atv.responsible)); try { if (u?.email) { await FN('google-calendar-sync', { action: 'delete', responsibleEmail: u.email, externalEventId: atv.google_event_id }); console.log('evento da Google Agenda apagado'); } } catch (e) { console.log('Google Agenda:', String(e).slice(0, 120)); } }
    const r = await fetch(`${CFG.url}/rest/v1/activities?id=eq.${id}`, { method: 'DELETE', headers: { ...(await hdr()), Prefer: 'return=representation' } });
    const j = await r.json().catch(() => []); console.log(r.ok && j.length ? `apagada: ${atv.title} (${atv.date_time})` : `não apagou: ${r.status} ${JSON.stringify(j).slice(0, 200)}`); log({ ev: 'reuniao_apagada', atividade: id, titulo: atv.title }); return; }
  if (flag('--perdidos-previa')) { await campanhaPerdidosDavid(5); return; }
  if (flag('--giovanna-previa')) { await campanhaGiovanna(+arg('--giovanna-previa', 3) || 3); const l = await alvosGiovanna(); const c = {}; for (const x of l) c[x.tipo] = (c[x.tipo] || 0) + 1; console.log('\nalvos (antes dos filtros de HAD, conversa ativa e telefone):', c); return; }
  if (flag('--remarcar-previa')) { await remarcarPerdidas(true); let f = []; try { f = JSON.parse(fs.readFileSync(REMARCAR_ARQ, 'utf8')); } catch { } const c = {}; for (const x of f) c[x.estado] = (c[x.estado] || 0) + 1; console.log('fila:', c); return; }
  if (flag('--pesos-closers')) { const r = await calcularPesosClosers(true); for (const d of Object.values(r.det)) console.log(`${d.nome}: ${d.porVenda ? d.porVenda.toFixed(1) + ' reuniões por venda' : 'sem histórico'} · meta ${d.feito ?? '?'} de ${d.meta ?? '?'} · peso ${d.peso}`); return; }
  if (flag('--mutirao-previa')) { await mutiraoAgenda(3); return; }
  if (flag('--participacao-reconstruir')) { console.log(await reconstruirParticipacao()); return; }
  if (flag('--cases-oficiais')) { const r = await sincronizarCasesOficiais(true); console.log(`${r.k} cases oficiais absorvidos`); r.alertas.forEach(a => console.log('⚠', a)); return; }
  if (flag('--cadencia')) { const i = process.argv.indexOf('--cadencia'), dias = +process.argv[i + 1] || 60; const { A, texto } = await analisarCadencia(dias); console.log(texto); if (flag('--planilha')) { await planilhaCadencia(A); console.log('\naba CADÊNCIA D0–D12 atualizada'); } return; }
  if (flag('--planilha-ofertas')) { await planilhaOfertas(true); console.log('planilha atualizada:', (estado.ofertas_sugeridas || []).length, 'sugestões'); return; }
  if (flag('--jogadas')) { const nome = process.argv[process.argv.indexOf('--jogadas') + 1], dv = await dadosDoVendedor(nome), jog = await jogadasDoDia(dv, { registrar: flag('--enviar'), origem: 'enviado à mão' }); // jogadas estratégicas sob demanda (--enviar manda ao vendedor)
    const txt = `🧭 ${String(dv.nome).split(' ')[0]}, separei ideias pra fazer teus clientes avançarem:\n\n${jog}\n\nQual dessas tu topa testar hoje? Me conta aqui que a gente monta junto.\n\nAbrir no CRM: ${CFG.url}`;
    console.log(txt); if (flag('--enviar') && jog) { const tel = foneDoTime(dv.nome); const ok = tel ? await alertar(txt, [tel]) : null; log({ ev: 'jogadas_enviadas', vendedor: dv.nome, enviado: !!ok }); console.log('enviado:', !!ok); } return; }
  if (flag('--closer-previa')) { await campanhaCloser(+process.argv[process.argv.indexOf('--closer-previa') + 1] || 6); return; }
  if (flag('--bx-disparo-previa')) { await bxDisparo(+process.argv[process.argv.indexOf('--bx-disparo-previa') + 1] || 8); return; }
  if (flag('--bx-previa')) { console.log('arte:', bxAtiva() ? arteBlackXmas() : '(Black Christmas desligada)'); if (bxAtiva()) { console.log('arte valor:', arteValorBX()); console.log('legenda 1 Giovanna:', legendaValorBX('Robson Areco', 'gio')); console.log('legenda 2:', legendaBX('Robson Areco', 'gio')); console.log('legenda David:', legendaBX('Vinícius', 'dav')); console.log('prompt:', blocoBlackXmas().slice(0, 900)); await bxSemResposta(true); } return; }
  if (flag('--redesenhar-carrosseis')) { console.log('redesenhados:', await redesenharCarrosseis()); return; }
  if (flag('--carrosseis')) { const fws = fs.readdirSync(path.join(CONH, 'digest')).filter(f => /^fw.*\.md$/.test(f)); for (const fw of fws) { try { const l = await imagensCarrossel(fw, flag('--forcar')); console.log(fw, '→', l.length, 'imagens'); } catch (e) { console.log(fw, 'ERRO', String(e).slice(0, 120)); } } return; } // gera os carrosséis de todos os frameworks (pula os prontos; --forcar refaz)
  if (flag('--carrossel')) { const fw = arg('--carrossel', ''); console.log((await imagensCarrossel(fw.endsWith('.md') ? fw : fw + '.md', true)).join('\n')); return; }
  if (flag('--discord-confirmacoes')) { await discordConfirmacoes(true); return; } // node oraculo.mjs --discord-confirmacoes [--so-mostrar]
  if (flag('--mentor')) { const alvo = arg('--mentor', ''); const id = /^[0-9a-f-]{36}$/.test(alvo) ? alvo : (await GET(`deals?select=id&title=ilike.*${encodeURIComponent(alvo)}*&status=eq.open&limit=1`))[0]?.id; if (!id) { console.log('negócio não encontrado'); return; } await mentorDoNegocio(id, { enviar: flag('--enviar'), nota: flag('--enviar'), forcar: true }); return; } // teste: node oraculo.mjs --mentor <deal_id|nome> [--so-mostrar] [--enviar]
  if (flag('--resumo-vendedor')) { await resumosVendedores(arg('--resumo-vendedor', 'Ricardo Gomes')); return; } // teste: monta (e envia, sem --so-mostrar) o resumo de um vendedor agora
  if (flag('--audio-teste')) { // node oraculo.mjs --audio-teste "texto"  → gera na sua voz e manda pro ALERTA_TELEFONE
    const texto = arg('--audio-teste', 'Oi, aqui é o David. Esse é um teste da minha voz gerada pelo Oráculo, pra você ver se ficou natural.');
    const [c] = await GET(`whatsapp_conversas?select=id,telefone&telefone=eq.${CFG.alerta}&order=ultima_mensagem_em.desc&limit=1`);
    if (!c) throw new Error('não achei conversa com o número de alerta');
    CFG.audio = true; const ok = await enviarAudio({ id: c.id, telefone: c.telefone }, texto); console.log(ok ? '✓ áudio enviado' : '✗ não enviado (veja o log)'); return;
  }
  if (flag('--boasvindas-teste')) { // simula a frente de boas-vindas com os leads novos das últimas N horas
    const horas = +arg('--boasvindas-teste', 6); estado.boasvindas_desde = new Date(Date.now() - horas * 3600_000).toISOString(); // só simula: não grava estado nem envia
    await boasVindas(); return;
  }
  if (flag('--repasse')) { // node oraculo.mjs --repasse → todo lead com reunião marcada vai para "Reunião Confirmada: Pronto para Repasse"
    for (const [cid, ag] of Object.entries(estado.agendados)) {
      try {
        const [conv] = await GET(`whatsapp_conversas?select=id,telefone,nome_contato,contact_id&id=eq.${cid}`); if (!conv) continue;
        const ctx = await contextoLead(conv); const dealId = await garantirNegocio(conv, ctx);
        await PATCH(`deals?id=eq.${dealId}`, { stage_id: CRM.etapaReuniao, status: 'open' });
        await POST('custom_field_values?on_conflict=entity_id,field_id', [{ user_id: sessao.user_id, entity: 'deal', entity_id: dealId, field_id: CRM.campos.status_reuniao, value: 'Confirmada' }], 'resolution=merge-duplicates,return=minimal');
        console.log(`✓ ${conv.nome_contato || conv.telefone} → Reunião Confirmada (${ag}) · negócio ${dealId.slice(0, 8)}`);
      } catch (e) { console.log('✗', cid.slice(0, 8), String(e).slice(0, 120)); }
    }
    return;
  }
  if (flag('--lembretes-teste')) { await sinaisDeRisco().catch(() => null); await lembretes(); return; } // só simula (SIMULAR + MODO_MANUAL): mostra os lembretes que sairiam, não envia e não grava estado
  if (flag('--fila40k')) { console.log('fila 40k+:', await montarFila40k(), 'leads →', FILA40K); return; }
  if (flag('--fila40k-teste')) { await abordagem40k(+arg('--fila40k-teste', 2)); return; }
  if (flag('--enviar-texto')) { const i = process.argv.indexOf('--enviar-texto'); const [cid, texto] = process.argv.slice(i + 1, i + 3); const [conv] = await GET(`whatsapp_conversas?select=id,telefone,numero_id,nome_contato,contact_id&id=eq.${cid}`); try { await enviar(conv, [semTravessao(texto)]); } catch (e) { const n = await numeroEnvio(); const res = await crm({ numero_id: n.id, telefone: conv.telefone, contact_id: conv.contact_id || null, texto: semTravessao(texto) }); if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; console.log('(enviado pelo número ativo', n.nome, 'porque o da conversa falhou)'); } console.log('✓ enviado para', conv.nome_contato || conv.telefone); return; }
  if (flag('--cancelar')) { // node oraculo.mjs --cancelar <atividade_id> "motivo"  → cancela no CRM e no Google e avisa o vendedor; o serviço tira do estado na rodada seguinte
    const i = process.argv.indexOf('--cancelar'); const [atvId, motivo] = process.argv.slice(i + 1, i + 3);
    const [atv] = await GET(`activities?select=id,title,responsible,date_time,contact_id,google_event_id&id=eq.${atvId}`); if (!atv) throw new Error('atividade não encontrada');
    const cl = await carregarClosers(); const u = cl.todos.find(x => x.name === atv.responsible);
    try { if (atv.google_event_id && u?.email) await FN('google-calendar-sync', { action: 'delete', responsibleEmail: u.email, externalEventId: atv.google_event_id }); } catch {}
    await PATCH(`activities?id=eq.${atvId}`, { status: 'done', result: 'Cancelada', notes: 'CANCELADA: ' + (motivo || 'cancelada') });
    if (Date.parse(atv.date_time) > Date.now()) await avisarVendedor(atv.responsible, 'perdeu', await refDaAtividade(atv), { motivo: motivo || 'cancelada' });
    console.log('✓ cancelada:', atv.title, '(', atv.responsible, ')'); return;
  }
  if (flag('--reunioes-tsv')) { const { cabecalho, linhas } = await linhasReunioes(); console.log([cabecalho, ...linhas].map(l => l.join('\t')).join('\n')); return; }
  if (flag('--audio-closer')) { // node oraculo.mjs --audio-closer arquivo.ogg "Nome do closer": manda um áudio já gerado para o WhatsApp do closer (nº de CLOSERS_TELEFONES)
    const i = process.argv.indexOf('--audio-closer'), [arq, nome] = process.argv.slice(i + 1, i + 3), tel = CFG.closerFones[normNome(nome || '')];
    if (!tel || !arq || !fs.existsSync(arq)) { console.log('✗ closer sem telefone ou arquivo inexistente'); return; }
    const midia = { base64: `data:audio/ogg;base64,${fs.readFileSync(arq).toString('base64')}`, nome: path.basename(arq), tipo: 'audio', mime: 'audio/ogg' };
    const [c] = await GET(`whatsapp_conversas?select=id,numero_id&telefone=in.(${variantesTel(tel).join(',')})&order=ultima_mensagem_em.desc&limit=1`);
    const n = await numeroEnvio(); const res = await crm(c ? { conversa_id: c.id, texto: '', midia } : { numero_id: n.id, telefone: tel, contact_id: null, texto: '', midia });
    if (res?.wa_id) estado.meus_wa[res.wa_id] = 1; console.log('✓ áudio enviado para ' + nome); return;
  }
  if (flag('--card-agenda-teste')) { // manda um card de agenda de exemplo ao ALERTA_TELEFONE
    const [c] = await GET(`whatsapp_conversas?select=id,telefone,numero_id,nome_contato&telefone=eq.${CFG.alerta}&order=ultima_mensagem_em.desc&limit=1`); if (!c) { console.log('✗ sem conversa com o seu número'); return; }
    const q = new Date(Date.now() + 26 * 3600_000); await enviarCardAgenda({ conv: c, t: Date.now(), d: { nome: 'David', quando: q, closer: 'Luis Fernando', canal: 'Mercado Livre', antiga: flag('--novo') ? new Date(q.getTime() - 24 * 3600_000) : null } }); console.log('✓ card enviado ao seu WhatsApp'); return;
  }
  if (flag('--imagem-teste')) { // node oraculo.mjs --imagem-teste anuncio "descrição" → gera, põe a marca d'água e manda para o ALERTA_TELEFONE
    const i = process.argv.indexOf('--imagem-teste'), tipo = ESTILO_IMAGEM[process.argv[i + 1]] ? process.argv[i + 1] : 'anuncio', pedido = process.argv[i + 2] || 'Organizador de cozinha em bambu, em uma bancada clara, luz natural';
    if (!CFG.openaiKey) { console.log('✗ falta OPENAI_API_KEY no .env'); return; }
    const arq = await gerarImagemIA(tipo, pedido); if (!arq) { console.log('✗ não gerou (veja o log: erro_imagem_ia)'); return; }
    console.log('✓ imagem gerada: ' + arq);
    const [c] = await GET(`whatsapp_conversas?select=id&telefone=eq.${CFG.alerta}&order=ultima_mensagem_em.desc&limit=1`);
    if (c) { await enviarMidia(c.id, arq, 'Teste de imagem IA com a marca d\'água Place2u'); console.log('✓ enviada ao seu WhatsApp'); } return;
  }
  if (flag('--closers')) { // só leitura: usuários do CRM e o que dá para saber da agenda conectada
    const u = await FN('list-users', {}), arr = Array.isArray(u) ? u : (u.users || u.data || []);
    console.log('campos de um usuário: ' + Object.keys(arr[0] || {}).join(', '));
    for (const x of arr.filter(x => x.active)) console.log(`${x.name} · ${x.email} · ` + Object.entries(x).filter(([k]) => /google|calend|agenda|token|sync/i.test(k)).map(([k, v]) => `${k}=${typeof v === 'string' && v.length > 20 ? '<oculto>' : v}`).join(' '));
    return;
  }
  if (flag('--sonda')) { // só leitura: quais tabelas existem (nomes separados por vírgula) e as colunas delas, sem valores
    for (const t of String(arg('--sonda', '')).split(',').filter(Boolean)) { try { const r = await fetch(`${CFG.url}/rest/v1/${t}?select=*&limit=1`, { headers: await hdr() }); const j = r.ok ? await r.json() : null; console.log(`${t}: ${r.status}${j ? ' · colunas: ' + Object.keys(j[0] || {}).join(', ') + ' · linhas amostra: ' + j.length : ''}`); } catch (e) { console.log(t + ': erro ' + String(e).slice(0, 80)); } }
    return;
  }
  if (flag('--links-reuniao')) { // só leitura: onde está o link da call? (não imprime o link, só mostra de onde ele vem)
    const acts = await GET(`activities?select=id,title,date_time,responsible,notes,google_event_id,google_synced&type=eq.meeting&status=eq.pending&date_time=gte.${new Date().toISOString()}&order=date_time.asc&limit=12`);
    for (const a of acts) { const m = String(a.notes || '').match(/https?:\/\/\S+/g) || []; console.log(`${new Date(a.date_time).toLocaleString('pt-BR', { timeZone: TZ })} · ${a.responsible} · google=${a.google_synced ? 'sim' : 'nao'} · links nas notas: ${m.map(u => new URL(u).host).join(', ') || 'nenhum'}`); }
    return;
  }
  if (flag('--sonda-logs')) { // só leitura: formato dos logs de integração de uma reunião (não imprime links nem valores sensíveis)
    const [a] = await GET(`activities?select=id&type=eq.meeting&status=eq.pending&google_synced=eq.true&date_time=gte.${new Date().toISOString()}&order=date_time.asc&limit=1`);
    let ls = await GET(`integration_logs?select=integration,action,entity_type,entity_id,status,http_status,details,response,created_at&entity_id=eq.${a?.id}&order=created_at.desc&limit=10`); if (!ls.length) ls = await GET('integration_logs?select=integration,action,entity_type,entity_id,status,http_status,details,response,created_at&order=created_at.desc&limit=12');
    const forma = v => v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'string' ? (/meet\.google|zoom|https?:/.test(x) ? '<link>' : x.slice(0, 30)) : forma(x)])) : v;
    console.log('atividade', a?.id, '· logs:', ls.length); for (const l of ls) console.log(JSON.stringify({ integ: l.integration, acao: l.action, tipo: l.entity_type, st: l.status, http: l.http_status, details: forma(l.details), response: forma(l.response) }).slice(0, 500));
    return;
  }
  if (flag('--dores-export')) { // só leitura: junta dores, objeções e o que os leads disseram (45 dias) para a análise de frameworks; sem telefone nem e-mail
    const campo = (id) => GETTodos(`custom_field_values?select=entity_id,value&field_id=eq.${id}&value=not.is.null`);
    const dores = (await campo(CRM.campos.dor)).map(v => String(v.value).slice(0, 400)).filter(x => x.length > 8), obj = (await campo(CRM.campos.objetivos)).map(v => String(v.value).slice(0, 300)).filter(x => x.length > 8);
    const desde = new Date(Date.now() - 45 * 864e5).toISOString(), msgs = await GETTodos(`whatsapp_mensagens?select=conversa_id,direcao,tipo,conteudo&direcao=eq.entrada&tipo=eq.texto&enviada_em=gte.${desde}&order=enviada_em.desc&limit=6000`);
    const lead = msgs.map(m => String(m.conteudo || '').replace(/\+?\d[\d\s().-]{8,}\d/g, '[tel]').replace(/\S+@\S+/g, '[email]').trim()).filter(t => t.length > 25).slice(0, 2500);
    fs.mkdirSync(path.join(HERE, 'scratch'), { recursive: true }); fs.writeFileSync(path.join(HERE, 'scratch', 'dores.json'), JSON.stringify({ dores, objetivos: obj, falas_de_leads: lead }, null, 1));
    console.log(`dores ${dores.length} · objetivos ${obj.length} · falas ${lead.length}`); return;
  }
  if (flag('--etapas')) { // só leitura: funis e etapas do CRM
    const fs_ = await GET('funnels?select=id,name'), et = await GET('funnel_stages?select=id,name,funnel_id');
    for (const f of fs_) console.log(f.name + ': ' + et.filter(e => e.funnel_id === f.id).map(e => e.name.trim()).join(' > '));
    return;
  }
  if (flag('--sonda-google')) { // só leitura: tenta ações inofensivas da função de calendário para achar uma que diga se a agenda do usuário está conectada
    const email = arg('--sonda-google', 'luis.fernando@place2u.com.br');
    for (const action of ['status', 'check', 'connection-status', 'is-connected', 'list']) { try { const r = await FN('google-calendar-sync', { action, responsibleEmail: email }); console.log(action + ': ' + JSON.stringify(r).replace(/[A-Za-z0-9_-]{40,}/g, '<oculto>').slice(0, 200)); } catch (e) { console.log(action + ': ' + String(e).slice(0, 160)); } }
    return;
  }
  if (flag('--audio-confirmar-todos')) { if (flag('--previa')) { await audioConfirmarTodos(true, false, 'perguntar', { todos: true }); return; } fs.mkdirSync(path.dirname(PEDIDO_AUDIO_CONF), { recursive: true }); fs.writeFileSync(PEDIDO_AUDIO_CONF, new Date().toISOString()); console.log('✓ pedido gravado: o serviço gera os áudios e envia na próxima rodada, no ritmo anti-queda'); return; }
  if (flag('--funil-novas-previa')) { await funilSemConversa(true); return; }
  if (flag('--impacto-previa')) { const { todos } = await montarFunil(); const x = todos.find(i => i.conv && (estado.funil[i.deal.id]?.n || 0) >= 1) || todos.find(i => i.conv); if (!x) { console.log('nenhum lead'); return; } const p = await pecaDeImpacto(x, await msgsFunil(x.conv.id), await contextoLead(x.conv)); console.log(x.nome, '·', x.etapa, '\n', JSON.stringify(p, null, 1)); console.log('SDR do lead no CRM:', await sdrDoLead(x.deal.id) || '(rodízio)'); return; }
  if (flag('--abas-previa')) { // só leitura: o que iria para as abas AGENDA · PONTO ZERO e MULTICALENDÁRIO
    const l = await dadosDaAgenda(), pz = abaPontoZero(l), mc = abaMulticalendario(l); const por = {}; for (const r of l.filter(r => Date.parse(r.criada) >= Date.parse(PONTO_ZERO))) por[r.classe] = (por[r.classe] || 0) + 1;
    console.log(`reuniões lidas: ${l.length} · marcadas desde 13/11 por classe: ${JSON.stringify(por)} · linhas ponto zero: ${pz.valores.length} · linhas multicalendário: ${mc.valores.length}`);
    for (const r of l.filter(r => Date.parse(r.criada) >= Date.parse(PONTO_ZERO)).slice(0, 4)) console.log(`  ${r.lead} | ${r.closer} | ${r.classe} (${r.quem}) | ${r.etapa} | ${r.prob}% | ${r.produto}`);
    console.log(mc.valores.slice(0, 8).map(x => x.map(c => String(c).split('\n')[0].slice(0, 28)).join(' | ')).join('\n')); return;
  }
  if (flag('--email-teste')) { // node oraculo.mjs --email-teste seu@email.com [sdr|closer|negociacao|reativacao]: cria o contato no AC com texto da IA e aplica a tag da régua (aciona a automação para esse e-mail)
    const i = process.argv.indexOf('--email-teste'), email = process.argv[i + 1], chave = process.argv[i + 2] || 'sdr', regua = AC_REGUAS[chave];
    if (!AC_URL || !AC_KEY || !EMAIL_RE.test(email || '') || !regua) { console.log('uso: --email-teste email [sdr|closer|negociacao|reativacao] (e a chave do AC no .env)'); return; }
    const ct = { name: 'David do Valle (teste)', email, phone: '' }, conv = { id: null, telefone: '', nome_contato: ct.name, contact_id: null };
    const r = await textoDoEmail(regua, ct, { ...conv, nicho: 'marketplace' }); console.log('texto IA (' + r.texto.split(/\s+/).length + ' palavras): ' + r.texto + '\nfonte: ' + (r.fonte || '-') + ' · case: ' + (r.case || '-'));
    const acId = await acSync(ct, { NICHO: 'Utilidades domésticas', MARKETPLACE: 'Mercado Livre', FATURAMENTO: 'R$ 7 Mil a R$40 Mil', ETAPA: 'Teste', PIPELINE: 'Teste', EMPRESA: 'Place2u (teste)', CASE_PROVA: r.case, TEXTO_IA: r.texto });
    await acTag(acId, regua.tag); console.log('✓ contato ' + acId + ' no AC com a tag ' + regua.tag + ': a ' + regua.nome + ' foi acionada para esse e-mail'); return;
  }
  if (flag('--email-previa')) { console.log('E-mail marketing: quem entraria em cada régua (nada é enviado)'); await emailMarketing(true); return; }
  if (flag('--nutricao-previa')) { console.log('Acompanhamento em áudio (negociação): quem receberia agora (nada é enviado)'); await nutricaoNegociacao(true); return; }
  if (flag('--corrigir-previa')) { // só leitura: o que a correção de agenda faria agora (nada é alterado nem enviado)
    const agora = Date.now(), daOrdem = new Set(CFG.ordem.flat());
    const acts = (await GET(`activities?select=id,title,date_time,responsible,contact_id,google_synced,created_at&type=eq.meeting&status=eq.pending&date_time=gte.${new Date(agora + 45 * 60_000).toISOString()}&date_time=lte.${new Date(agora + 36 * 3600_000).toISOString()}&order=date_time.asc&limit=150`)).filter(a => daOrdem.has(normNome(a.responsible)));
    const conf = agruparConflitos(acts); console.log(`Reuniões nas próximas 36h: ${acts.length} · conflitos de horário: ${conf.length} · sem agenda Google: ${acts.filter(a => !a.google_synced).length}`);
    for (const a of conf) console.log(`  conflito: ${a.title} · ${quandoTxt(a.date_time)} · ${a.responsible}`);
    for (const a of acts.filter(a => !a.google_synced)) console.log(`  sem Google: ${a.title} · ${quandoTxt(a.date_time)} · ${a.responsible}`);
    for (const a of acts.filter(a => precisaAprovacao(new Date(a.date_time)))) console.log(`  fora do expediente: ${a.title} · ${quandoTxt(a.date_time)} · ${a.responsible} · lead quente: ${a.contact_id && await leadQuenteDoContato(a.contact_id) ? 'sim (pediria OK ao closer)' : 'não (nada a fazer)'}`);
    return;
  }
  if (flag('--numeros')) { for (const n of await GET('whatsapp_numeros?select=id,nome,telefone,ativo,estado&order=nome.asc')) console.log(`${n.nome} · ${String(n.telefone || '').replace(/^(\d{4})\d+(\d{2})$/, '$1…$2')} · ${n.estado} · ${n.ativo ? 'ativo' : 'inativo'}`); return; }
  if (flag('--dbg-convs')) { for (const q of ['status=eq.aberta', 'status=eq.aberta&aguardando_resposta_desde=is.null', 'aguardando_resposta_desde=is.null', '']) { const r = await GET(`whatsapp_conversas?select=id,status,aguardando_resposta_desde&${q}&limit=1000`); console.log(q || '(todas)', r.length, JSON.stringify([...new Set(r.map(x => x.status))])); } return; }
  if (flag('--imagens-frameworks')) { for (const a of Object.keys(IMG_FW)) { try { console.log(a, '→', await imagemDoFramework(a)); } catch (e) { console.log(a, 'ERRO', String(e).slice(0, 120)); } } return; }
  if (flag('--feedback-previa')) { console.log('Pergunta de como foi a reunião: quem receberia (nada é enviado):'); await feedbackReuniao(true); return; }
  if (flag('--ensino-amostra')) { console.log('Cadência de ensino: mensagens geradas para os 3 primeiros (nada é enviado):'); await ensinoCadencia('amostra'); return; }
  if (flag('--ensino-previa')) { console.log('Cadência de ensino: quem receberia agora (nada é enviado):'); await ensinoCadencia(true); return; }
  if (flag('--pos-reuniao-previa')) { console.log('Acompanhamentos pós-reunião que sairiam agora (nada é enviado):'); await posReuniao(true); return; }
  if (flag('--confirmacoes-previa')) { console.log('Confirmações que sairiam agora (nada é enviado):'); await confirmarReunioesDoDia(true); return; }
  if (flag('--sincronizar-agenda')) { await sincronizarAgenda(true); console.log('✓ aba REUNIÕES AGENDADAS enviada à planilha'); return; }
  if (flag('--clientes')) { // só leitura: quantos clientes ativos (lista do HAD) o Oráculo bloqueia e quais conversas abertas seriam puladas
    await atualizarClientes(true);
    console.log(`Lista: ${CLIENTES.emails.size} e-mails, ${CLIENTES.nomes.size} empresas → ${CLIENTES.contatos.size} contatos, ${CLIENTES.fones.size} telefones, ${CLIENTES.convs.size} conversas bloqueadas no CRM`);
    const abertas = await GET(`whatsapp_conversas?select=id,telefone,nome_contato,contact_id&status=eq.aberta&limit=1000`);
    const cli = abertas.filter(c => ehCliente({ conversa_id: c.id, contact_id: c.contact_id, telefone: c.telefone }));
    console.log(`Conversas abertas de clientes (o Oráculo não responde): ${cli.length}`); for (const c of cli.slice(0, 30)) console.log('  -', c.nome_contato || c.telefone);
    process.exit(0);
  }
  if (flag('--agenda-david-previa')) { { const i = process.argv.indexOf('--agenda-david-previa'); await campanhaAgendaDavid(+process.argv[i + 1] || 5, process.argv[i + 2] && !process.argv[i + 2].startsWith('--') ? process.argv[i + 2] : null); } return; }
  if (flag('--agenda-humano-previa')) { const id = process.argv[process.argv.indexOf('--agenda-humano-previa') + 1]; const [conv] = await GET(`whatsapp_conversas?select=id,telefone,nome_contato,contact_id,numero_id&id=eq.${id}`); const msgs = (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${id}&order=enviada_em.desc&limit=40`)).reverse(); const ate = process.argv.includes('--ate') ? process.argv[process.argv.indexOf('--ate') + 1] : null; await transcrever(msgs); await agendaCombinadaPeloHumano(conv, ate ? msgs.filter(m => m.id.startsWith(ate) || Date.parse(m.enviada_em) < Date.parse(msgs.find(x => x.id.startsWith(ate)).enviada_em)) : msgs, true); return; }
  if (flag('--agenda')) { // só leitura: regra em vigor, reuniões por vendedor, conflitos e próximos horários livres
    const oc = await agendaOcupada(true), cl = await carregarClosers(), ind = indisponiveis();
    console.log(`ordem: ${CFG.ordem.map(n => n.join(' + ')).join(' > ')} · bloqueio de ${CFG.bloqueioMin} min · fora do horário comercial: ${CFG.closersFora.join(', ')}`);
    if (ind.length) console.log('indisponíveis: ' + ind.map(x => `${x.nome} ${x.de}${x.ate !== x.de ? ' a ' + x.ate : ''}`).join(', '));
    const faltam = CFG.ordem.flat().filter(n => !cl.todos.some(x => x.active && normNome(x.name) === n)); if (faltam.length) console.log('⚠️ está na ordem mas não está ativo no CRM com esse nome: ' + faltam.join(', '));
    const semFone = cl.comercial.filter(n => !CFG.closerFones[normNome(n)]); if (semFone.length) console.log('⚠️ sem telefone em CLOSERS_TELEFONES (não recebe aviso): ' + semFone.join(', '));
    for (const [n, l] of Object.entries(oc)) { const s = [...l].sort((a, b) => a - b); console.log(n + ': ' + s.map(t => chaveSlot(new Date(t))).join(', '));
      s.forEach((t, k) => { if (k && t - s[k - 1] < CFG.bloqueioMin * 60_000) console.log(`  ⚠️ conflito: ${chaveSlot(new Date(s[k - 1]))} e ${chaveSlot(new Date(t))} (menos de ${CFG.bloqueioMin} min)`); }); }
    const pr = prioridades(); if (pr.length) console.log('prioridade: ' + pr.map(x => `${x.nome} ${x.dia || (x.dias.length === 7 ? 'todos os dias' : 'dias ' + x.dias.map(d => ['dom','seg','ter','qua','qui','sex','sab'][d]).join(','))} ${String(x.ini / 60 | 0).padStart(2, '0')}:${String(x.ini % 60).padStart(2, '0')}–${String(x.fim / 60 | 0).padStart(2, '0')}:${String(x.fim % 60).padStart(2, '0')}`).join(', '));
    if (flag('--quem')) for (const q of process.argv.slice(process.argv.indexOf('--quem') + 1).filter(x => /^\d{4}-\d{2}-\d{2}T/.test(x))) { const d = new Date(q + ':00-03:00'); let r; try { r = (await closersDisponiveis(d, { oc })).map(c => c.name).join(' > '); } catch (e) { r = 'ninguém livre'; } console.log(`  ${q}: ${r}${precisaAprovacao(d) ? ' (pede OK)' : ''}`); }
    console.log('livres:', (await proximosSlotsLivres(6)).map(x => x.texto).join(' | ')); console.log('amplo:', (await proximosSlotsLivres(14, new Date(), false)).map(x => x.texto).join(' | ')); return;
  }
  if (flag('--indisponivel')) { // node oraculo.mjs --indisponivel "Nome" AAAA-MM-DD [AAAA-MM-DD] [--aplicar]  → sem --aplicar só mostra o plano
    const i = process.argv.indexOf('--indisponivel'); const [nomeArg, de, ate0] = process.argv.slice(i + 1, i + 4); const eDia = d => /^\d{4}-\d{2}-\d{2}$/.test(d || ''), ate = eDia(ate0) ? ate0 : de;
    if (!nomeArg || !eDia(de) || ate < de) throw new Error('uso: node oraculo.mjs --indisponivel "Nome" AAAA-MM-DD [AAAA-MM-DD] [--aplicar]');
    const cl = await carregarClosers(); const quem = cl.todos.find(x => normNome(x.name) === normNome(nomeArg)); if (!quem) throw new Error('vendedor não encontrado no CRM: ' + nomeArg);
    const ini = new Date(Math.max(Date.now(), Date.parse(de + 'T00:00:00-03:00'))), fim = new Date(ate + 'T23:59:59-03:00');
    const acts = await GET(`activities?select=id,title,type,notes,responsible,date_time,contact_id,google_event_id&type=eq.meeting&status=eq.pending&responsible=eq.${encodeURIComponent(quem.name)}&date_time=gte.${ini.toISOString()}&date_time=lte.${fim.toISOString()}&order=date_time.asc`);
    const { plano, remarcar } = planoRedistribuicao(acts, quem.name, await agendaOcupada(true), t => niveisDoHorario(t, cl), regraAgenda());
    const linha = a => `${chaveSlot(new Date(a.date_time))} · ${(a.title || '').replace(/^Reunião Place2u & /, '')}`;
    console.log(`${quem.name} fora de ${de}${ate !== de ? ' a ' + ate : ''}: ${acts.length} reunião(ões) pendente(s) no período.`);
    for (const p of plano) console.log(`  ${linha(p.a)} → ${p.para}`);
    for (const a of remarcar) console.log(`  ${linha(a)} → PRECISA REMARCAR (ninguém livre nesse horário)`);
    if (!flag('--aplicar')) { console.log('\nIsto é só o plano: nada foi alterado. Para aplicar, repita o comando com --aplicar.'); return; }
    for (const p of plano) { try { console.log(await reatribuirAtividade(p.a, cl.todos.find(x => x.name === p.para))); } catch (e) { console.log('✗', linha(p.a), String(e.message || e).slice(0, 160)); remarcar.push(p.a); } }
    if (remarcar.length) await alertar(`⚠️ ${quem.name} está fora de ${de}${ate !== de ? ' a ' + ate : ''} e ${remarcar.length} reunião(ões) não têm outro vendedor livre. Precisa remarcar com o lead:\n\n${remarcar.map(linha).join('\n')}\n\n${CFG.url}/inbox`);
    console.log(`\nFeito: ${plano.length} no plano, ${remarcar.length} para remarcar${remarcar.length ? ' (lista enviada ao David)' : ''}.\nPara o Oráculo não marcar reunião nova com ${quem.name} nesse período, ponha no .env: CLOSERS_INDISPONIVEIS=${quem.name}:${de}${ate !== de ? '..' + ate : ''}`); return;
  }
  if (flag('--funil-lista')) { await funilLista(); return; } // só leitura
  if (flag('--funil-simular')) { await funilSimular(+arg('--funil-simular', 3) || 3); return; } // gera e imprime; não envia nem grava
  if (flag('--funil-retomar')) { if (!estado.funil_pausado) { console.log('a retomada do funil não está pausada: nada foi gravado'); return; } fs.mkdirSync(path.dirname(FUNIL_LIBERAR), { recursive: true }); fs.writeFileSync(FUNIL_LIBERAR, new Date().toISOString()); console.log('pedido gravado: o serviço libera a retomada do funil na próxima rodada (' + estado.funil_pausado + ')'); return; }
  if (flag('--campanha-retomar')) { if (estado.campanha) { delete estado.campanha.pausado; salvar(); } console.log('campanha retomada'); return; }
  if (flag('--campanha-montar')) { const r = await montarCampanha(); console.log(JSON.stringify(r)); return; } // node oraculo.mjs --campanha-montar  (só monta a fila; não envia)
  if (flag('--risco')) { await sinaisDeRisco().catch(() => null); console.log(await diagnosticoRisco(false)); return; }
  if (flag('--saude')) { const sn = await sinaisDeRisco(); console.log(JSON.stringify({ risco: estado.risco, abordagemPausada: abordagemPausada(), ...sn }, null, 1)); return; }
  if (flag('--qualificar')) { // node oraculo.mjs --qualificar <conversa_id> | hoje  → preenche negócio/campos no CRM a partir da conversa, sem enviar nada
    const alvo = arg('--qualificar', '');
    let convs = alvo === 'hoje' ? await GET(`whatsapp_conversas?select=id,telefone,nome_contato,contact_id,status,aguardando_resposta_desde&id=in.(${Object.keys(estado.respondidas).join(',')})`) : await GET(`whatsapp_conversas?select=id,telefone,nome_contato,contact_id,status,aguardando_resposta_desde&id=eq.${alvo}`);
    for (const conv of convs) {
      const msgs = (await GET(`whatsapp_mensagens?select=id,wa_id,direcao,tipo,conteudo,enviado_por,enviada_em&conversa_id=eq.${conv.id}&order=enviada_em.desc&limit=60`)).reverse();
      if (!msgs.some(m => m.direcao === 'entrada')) continue;
      await transcrever(msgs); const ctx = await contextoLead(conv);
      const { organization_id, negocio_id, campos_raw, ...ctxPrompt } = ctx;
      const r = gerar(montarPrompt(conv, ctxPrompt, msgs, 'MODO QUALIFICAÇÃO: NÃO escreva mensagem (mensagens = []). Apenas preencha classificacao, crm (todos os campos que a conversa revela) e resumo. Se já houve reunião confirmada na conversa, preencha agendamento com a data/hora.'));
      if (estado.agendados[conv.id] && r.agendamento) r.agendamento = { ...r.agendamento, data: estado.agendados[conv.id].split(' ')[0], hora: estado.agendados[conv.id].split(' ')[1] };
      await atualizarCRM(conv, ctx, r);
      console.log(`✓ ${conv.nome_contato}: ${r.classificacao} · produto ${r.crm?.produto_ideal} · dor: ${(r.crm?.dor || '').slice(0, 80)}`);
    }
    return;
  }
  if (flag('--disparo-inscritos-simular')) { await simularInscritos(arg('--dia', diaSP())); return; } // node oraculo.mjs --disparo-inscritos-simular [--dia AAAA-MM-DD]
  if (flag('--disparar')) { await disparar(+arg('--disparar', 1)); return; } // node oraculo.mjs --disparar 3 [--simular]
  if (flag('--falas')) { const r = await falasQueFuncionam(true); console.log(falasTxt || '(sem falas com resposta ainda)'); console.log('variantes:', JSON.stringify(r.varSt)); return; }
  if (flag('--aprender')) { await aprender(); console.log(aprendizadosTxt); return; }
  if (flag('--enviar-midia')) { // node oraculo.mjs --enviar-midia <conversa_id> arquivo.png "legenda"
    const i = process.argv.indexOf('--enviar-midia'); const [cid, arq, legenda] = process.argv.slice(i + 1, i + 4);
    console.log(JSON.stringify(await enviarMidia(cid, arq, legenda || '')).slice(0, 400)); return;
  }
  if (flag('--plano-carteira')) { // node oraculo.mjs --plano-carteira "Amanda Augusto" [--aplicar] → tarefas de retomada no CRM (Luis, Ricardo, Gabi, David) com roteiro SPIN por motivo de perda
    const i = process.argv.indexOf('--plano-carteira'), de = process.argv[i + 1], aplicar = flag('--aplicar');
    const LR = Object.fromEntries((await GET('loss_reasons?select=id,name')).map(r => [r.id, r.name.replace(/^❌\s*PERDA:\s*/, '')]));
    const ds = await GETTodos(`deals?select=id,title,status,value,contact_id,loss_reason_id,loss_notes,updated_at&responsible=eq.${encodeURIComponent(de)}&status=eq.lost`);
    const abertos = new Set((await GETTodos('deals?select=contact_id&status=eq.open&contact_id=not.is.null')).map(d => d.contact_id)), ganhos = new Set((await GETTodos('deals?select=contact_id&status=eq.won&contact_id=not.is.null')).map(d => d.contact_id));
    const cf = {}; for (const lote of chunks(ds.map(d => d.id), 70)) for (const v of await GET(`custom_field_values?select=entity_id,value,custom_fields(name)&entity_id=in.(${lote.join(',')})`).catch(() => [])) (cf[v.entity_id] ||= {})[v.custom_fields?.name] = String(v.value || '');
    const SEG = {
      'Sumiu após proposta': { peso: 3, dono: 'time', titulo: 'Retomar proposta', spin: 'S: retome a proposta que ele recebeu (sem cobrar). P: "o que pesou pra não seguir naquela hora?" I: "nesse tempo, quanto ficou na mesa sem o ajuste?" N: "se a gente ajustasse escopo ou forma de pagamento, fazia sentido começar ainda em dezembro?" Se for caixa: condição Place Parcela (20% de entrada + 7x no Pix, sem cartão).' },
      'Timing': { peso: 2, dono: 'time', titulo: 'Timing: agora é a hora?', spin: 'S: "naquela época não era o momento; como está hoje?" P: o que travou na Black. I: entrar em janeiro sem planejamento = repetir o ano. N: planejamento sazonal jan–mar pronto. Próximo passo: reunião de diagnóstico esta semana.' },
      'Orçamento': { peso: 2, dono: 'david', titulo: 'Sem grana → Place Parcela', spin: 'SPIN primeiro (como foi a Black, o que travou, quanto fica na mesa). Depois: Consultoria PlacePrime com 20% de entrada + 7x no Pix sem cartão (Place Parcela: https://sdria.playtodigital.com.br/parcela).' },
      'Não vê valor na assessoria': { peso: 1, dono: 'time', titulo: 'Mostrar valor com case', spin: 'P: "o que tu esperava ver e não viu?" Leve UM case do mesmo nicho/canal com número. Ofereça Consultoria (ele executa com direção) em vez de assessoria.' },
      'Optou por estruturar internamente': { peso: 1, dono: 'time', titulo: 'Como está a estrutura interna?', spin: 'S: "como está andando a estrutura interna?" P: onde travou (Ads, catálogo, margem). N: Consultoria como direção pro time dele, 2 encontros por mês.' },
    };
    const fat = t => /300|milh/i.test(t) ? 4 : /100/.test(t) ? 3 : /40/.test(t) ? 2.5 : /7 ?mil|7mil/i.test(t) && !/at[eé]/i.test(t) ? 2 : 1;
    const alvos = [];
    for (const d of ds) {
      const seg = LR[d.loss_reason_id]; const g = SEG[seg]; if (!g || !d.contact_id || abertos.has(d.contact_id) || ganhos.has(d.contact_id) || MOTIVO_NAO.test(d.loss_notes || '')) continue;
      const [ct] = await GET(`contacts?select=id,name,phone,email&id=eq.${d.contact_id}`).catch(() => []); if (!ct) continue;
      const tel = normTel(ct.phone || ''); if (tel && (ignorado(tel) || await numeroNosso(tel) || optOutado(tel))) continue; if (ehCliente({ contact_id: ct.id, telefone: tel, email: ct.email })) continue;
      const c = cf[d.id] || {}, dias = (Date.now() - Date.parse(d.updated_at)) / 864e5;
      alvos.push({ d, ct, seg, g, c, score: g.peso * 2 + fat(c['Faturamento mensal?'] || '') + (dias < 60 ? 2 : dias < 120 ? 1 : 0) + Math.min(+d.value || 0, 20000) / 10000 });
    }
    alvos.sort((a, b) => b.score - a.score);
    const time = ['Luis Fernando', 'Ricardo Gomes', 'Gabriela Rezende'], carga = Object.fromEntries([...time, 'David do valle'].map(n => [n, 0]));
    const SLOTS = ['10:00', '14:00', '16:30'], diasUteis = []; for (let k = agoraSP().getHours() >= 15 ? 1 : 0, t = Date.now(); diasUteis.length < 5; k++) { const dd = new Date(t + k * 864e5); const iso = dd.toLocaleDateString('en-CA', { timeZone: TZ }); const wd = new Date(iso + 'T12:00:00-03:00').getDay(); if (wd >= 1 && wd <= 5) diasUteis.push(iso); }
    const oc = await agendaOcupada(true), regra = regraAgenda(), usados = {}, HORAS = ['09:30', '10:00', '10:30', '11:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00'];
    const proximoHorario = quem => { for (const dia of diasUteis) { const doDia = (usados[quem] ||= {})[dia] ||= []; if (doDia.length >= 3) continue; for (const h of HORAS) { if (doDia.some(x => Math.abs(HORAS.indexOf(x) - HORAS.indexOf(h)) < 3)) continue; const t = new Date(`${dia}T${h}:00-03:00`); if (t < Date.now() + 30 * 60_000 || ocupado(quem, t.toISOString(), oc, regra)) continue; doDia.push(h); return t; } } return null; };
    let rr = 0; const plano = [], paraOraculo = [], cap = { 'David do valle': 10 }, capTime = SLOTS.length * diasUteis.length;
    for (const a of alvos) {
      if (fat(a.c['Faturamento mensal?'] || '') <= 1) { paraOraculo.push(a); continue; } // até 7 mil (11% de fechamento): retomada automática do Oráculo + Place Parcela, sem gastar horário de closer
      let resp = a.g.dono === 'david' && carga['David do valle'] < cap['David do valle'] ? 'David do valle' : null;
      if (!resp) { for (let k = 0; k < time.length && !resp; k++) { const c = time[(rr + k) % time.length]; if (carga[c] < capTime) resp = c; } rr++; }
      if (!resp) { paraOraculo.push(a); continue; }
      carga[resp]++; const quando = proximoHorario(resp); if (!quando) { carga[resp]--; paraOraculo.push(a); continue; }
      plano.push({ ...a, resp, quando });
    }
    for (const p of plano) console.log(`${p.resp.padEnd(16)} ${p.quando.toLocaleString('pt-BR', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' })} · ${p.seg.padEnd(26)} · ${(p.c['Faturamento mensal?'] || '?').slice(0, 18).padEnd(18)} · ${p.d.title.slice(0, 40)}`);
    console.log(`\nPara o Oráculo (retomada automática, até R$ 7 mil ou sem vaga): ${paraOraculo.length}`);
    fs.writeFileSync(path.join(HERE, 'pedidos', 'retomada-carteira.json'), JSON.stringify(paraOraculo.map(a => ({ contact_id: a.ct.id, deal: a.d.id, nome: a.ct.name, motivo: a.seg })), null, 1));
    console.log(`\n${plano.length} retomadas · ${Object.entries(carga).map(([k, v]) => `${k}: ${v}`).join(' · ')}${aplicar ? '' : ' (prévia; use --aplicar)'}`);
    if (!aplicar) return;
    let ok = 0;
    for (const p of plano) {
      const notas = `🎯 RETOMADA DA CARTEIRA DA AMANDA (plano do David, 01/12)\nMotivo da perda: ${p.seg}${p.d.loss_notes ? ' · nota: ' + p.d.loss_notes : ''}\nFaturamento: ${p.c['Faturamento mensal?'] || '?'} · Canal: ${p.c['Marketplace escolhido'] || p.c['Já vende nos marketplaces? Se sim, quais?'] || '?'} · Nicho: ${p.c['Nicho em que atua'] || '?'}${p.c.DOR ? '\nDor: ' + p.c.DOR : ''}${p.c['Objeção'] ? '\nObjeção: ' + p.c['Objeção'] : ''}${+p.d.value ? '\nÚltima proposta: R$ ' + brl(+p.d.value) : ''}\n\nROTEIRO SPIN: ${p.g.spin}\n\nRegra: ligar ou chamar no WhatsApp; se reabrir, criar NOVO negócio (não reabrir o perdido). Registrar o resultado aqui.`;
      try { await POST('activities', { user_id: sessao.user_id, type: 'call', title: `${p.g.titulo}: ${p.ct.name || p.d.title}`, date_time: p.quando.toISOString(), responsible: p.resp, status: 'pending', contact_id: p.ct.id, deal_id: p.d.id, notes: notas }); ok++; } catch (e) { console.log('✗', p.d.title, String(e).slice(0, 120)); }
    }
    log({ ev: 'plano_carteira', de, tarefas: ok, carga }); console.log(`criadas ${ok} tarefas no CRM`);
    return;
  }
  if (flag('--transferir-carteira')) { // node oraculo.mjs --transferir-carteira "De Fulano" "Para Ciclano" [--aplicar] → negócios abertos (trava responsável manual) + tarefas pendentes (não reunião)
    const i = process.argv.indexOf('--transferir-carteira'), [de, para] = process.argv.slice(i + 1, i + 3), aplicar = flag('--aplicar');
    const ds = await GETTodos(`deals?select=id,title,responsible,responsavel_manual&status=eq.open&responsible=eq.${encodeURIComponent(de)}`);
    const as = (await GETTodos(`activities?select=id,title,type,date_time,responsible&status=eq.pending&responsible=eq.${encodeURIComponent(de)}`)).filter(a => a.type !== 'meeting');
    console.log(`${ds.length} negócio(s) aberto(s) e ${as.length} tarefa(s) pendente(s) de ${de} → ${para}${aplicar ? '' : ' (prévia; use --aplicar)'}`);
    if (!aplicar) return;
    let ok = 0, falha = 0;
    for (const d of ds) { try { await PATCH(`deals?id=eq.${d.id}`, { responsible: para, responsavel_manual: true }); await POST('interactions', { user_id: sessao.user_id, deal_id: d.id, type: 'note', content: escHtml(`🔁 Carteira transferida de ${de} para ${para} (saída da ${primeiroNome(de)}), a pedido do David.`) }).catch(() => {}); ok++; } catch (e) { falha++; console.log('✗ negócio', d.title, String(e).slice(0, 120)); } }
    for (const a of as) { try { await PATCH(`activities?id=eq.${a.id}`, { responsible: para }); ok++; } catch (e) { falha++; console.log('✗ tarefa', a.title, String(e).slice(0, 120)); } }
    log({ ev: 'carteira_transferida', de, para, negocios: ds.length, tarefas: as.length, falha }); console.log(`feito: ${ok} ok, ${falha} falha(s)`);
    return;
  }
  if (flag('--reatribuir')) { // node oraculo.mjs --reatribuir <atividade_id> "Luis Fernando" [--forcar]  → recusa se o novo vendedor está ocupado no horário
    const i = process.argv.indexOf('--reatribuir'); const [atvId, nomeNovo] = process.argv.slice(i + 1, i + 3);
    const [atv] = await GET(`activities?select=*&id=eq.${atvId}`); if (!atv) throw new Error('atividade não encontrada');
    const para = (await carregarClosers()).todos.find(x => normNome(x.name) === normNome(nomeNovo)); if (!para) throw new Error('closer não encontrado: ' + nomeNovo);
    try { console.log(await reatribuirAtividade(atv, para, { forcar: flag('--forcar') })); } catch (e) { console.log('✗ ' + (e.message || e)); process.exitCode = 1; }
    return;
  }
  if (flag('--agendar')) { // uso manual: node oraculo.mjs --agendar <conversa_id> 2026-11-17 15:00 "terça 17/11 às 15h" [--resumo "..."]
    // não marca daqui: grava o pedido e o serviço executa na rodada seguinte (assim a reunião entra no estado, tem lembretes e passa pela mesma regra de conflito)
    const i = process.argv.indexOf('--agendar'); const [id, data, hora, texto] = process.argv.slice(i + 1, i + 5);
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(data || '') || !/^\d{2}:\d{2}$/.test(hora || '')) throw new Error('uso: node oraculo.mjs --agendar <conversa_id> AAAA-MM-DD HH:MM "texto combinado"');
    const [conv] = await GET(`whatsapp_conversas?select=id,nome_contato,telefone&id=eq.${id}`); if (!conv) throw new Error('conversa não encontrada');
    const dir = path.join(HERE, 'pedidos'); fs.mkdirSync(dir, { recursive: true }); const arq = path.join(dir, `agendar-${id}.json`);
    fs.writeFileSync(arq, JSON.stringify({ conversa: id, data, hora, texto: texto && !texto.startsWith('--') ? texto : `${data} ${hora}`, resumo: arg('--resumo', '') }, null, 1));
    console.log(`✓ pedido gravado para ${conv.nome_contato || conv.telefone}: ${arq}\nO serviço do Oráculo marca na próxima rodada e deixa o resultado em agendar-${id}.feito.json (se não houver vendedor livre, nada é marcado e o David é avisado).`); return;
  }
  log({ ev: 'oraculo_iniciado', remetente: CFG.remetente, simular: SIMULAR, user: sessao?.user_id });
  if (SIMULAR || SO_UMA) { await prepararSemantica().catch(() => {}); await rodada(); return; }
  prepararSemantica().catch(e => log({ ev: 'erro_semantica', erro: String(e).slice(0, 150) })); // em segundo plano: até ficar pronta, vale a regra por palavra
  for (;;) { try { await rodada(); } catch (e) { log({ ev: 'erro_rodada', erro: String(e) }); } await new Promise(r => setTimeout(r, CFG.intervaloS * 1000)); }
})().catch(e => { console.error(e); process.exit(1); });
