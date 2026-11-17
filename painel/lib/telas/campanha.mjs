// Campanha de reengajar (aba "Campanha" de /reengajamento). Só leitura: lê estado.campanha do Oráculo e as chaves CAMPANHA_* do .env.
// A conta (resumo) é pura e a tela (html) recebe tudo pronto, para o teste montar um caso à mão.
import * as ui from '../ui.mjs';
import * as oraculo from '../oraculo.mjs';

const TZ = 'America/Sao_Paulo', DIA = 864e5;
export const TIERS = [{ id: 1, rotulo: 'Quente', tom: 'quente' }, { id: 2, rotulo: 'Morno', tom: 'morno' }, { id: 3, rotulo: 'Frio', tom: 'frio' }];
const tier = t => TIERS.find(x => x.id === +t) || { rotulo: 'Sem temperatura', tom: 'neutro' };
const MOTIVOS = { opt_out: 'pediu para não receber', ganhou: 'já virou cliente', reuniao: 'tem reunião marcada', respondeu_recente: 'falou com o David nos últimos 7 dias', erro_4xx: 'número sem WhatsApp' };
const motivo = m => MOTIVOS[m] || m || 'sem motivo anotado';
const curto = (t, n = 60) => (String(t || '').length > n ? String(t).slice(0, n - 1) + '…' : String(t || ''));
const fimDeSemana = dia => { const d = new Date(dia + 'T12:00:00-03:00').getUTCDay(); return d === 0 || d === 6; };
/** Regra de dia e hora da campanha, igual à do Oráculo: seg a sex 9h às 18h; sábado e domingo só com CAMPANHA_FDS=sim, das 9h até HORA_FIM_FDS (20h se vazio). */
export const regraJanela = (fds, fimFds) => fds ? `Segunda a sexta, das 9h às 18h; sábado e domingo, das 9h às ${fimFds}h (CAMPANHA_FDS=sim, fim em HORA_FIM_FDS).` : 'Segunda a sexta, das 9h às 18h. Sábado e domingo ela não roda (CAMPANHA_FDS não está como "sim").';
export const SEM_NUMERO = 'Número frio desconectado: a campanha espera a reconexão no CRM';
const horaSP = agora => +new Date(agora).toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }) % 24;

/** Configuração e travas da campanha lidas do Oráculo agora: .env (chaves não sensíveis), arquivos de pausa e o aviso de número frio do log de hoje (só vale se for dos últimos 5 minutos). */
export function cfgDoOraculo(agora = new Date()) {
  const v = oraculo.config().valores, p = oraculo.pausas();
  let semNumeroFrio = false;
  try { const t = oraculo.logHoje({ ev: 'campanha_sem_numero_frio' }).at(-1)?.t; if (t && +new Date(agora) - +new Date(t) < 5 * 60_000) semNumeroFrio = t; } catch (e) { console.error('[campanha] log do Oráculo:', e.message); }
  const pausaOraculo = p.pausado ? 'O Oráculo inteiro está pausado.' : p.pausadoRisco ? 'O Oráculo está em pausa por risco no número. A campanha não anda enquanto o risco não baixar.' : '';
  return { ativa: v.CAMPANHA_ATIVA === 'sim', levasDia: +v.CAMPANHA_LEVAS_DIA || 2, pausaOraculo, fds: v.CAMPANHA_FDS === 'sim', fimFds: +v.HORA_FIM_FDS || 20, semNumeroFrio };
}

/** Telefone com o meio escondido: 5513•••••2291. */
export const mascararTel = t => { const d = String(t || '').replace(/\D/g, ''); return d.length < 9 ? '•••' : d.slice(0, 4) + '•'.repeat(d.length - 8) + d.slice(-4); };

/**
 * Números da campanha. `C` = estado.campanha; `cfg` = { ativa, levasDia, pausaOraculo, fds, fimFds, semNumeroFrio }; `respondeu` = Set de conversa_id que respondeu
 * depois do envio (do CRM) ou null se o CRM não foi consultado (aí vale o `respostas` que o Oráculo gravou na leva).
 */
export function resumo(C, { ativa = false, levasDia = 2, pausaOraculo = '', fds = false, fimFds = 20, semNumeroFrio = false } = {}, agora = new Date(), respondeu = null) {
  const roda = dia => fds || !fimDeSemana(dia), fimDoDia = dia => fimDeSemana(dia) ? fimFds : 18; // dia em que a campanha anda e a hora em que ela fecha
  const fila = C?.fila || [], levas = C?.levas || [], hoje = oraculo.diaSP(agora);
  const itens = levas.flatMap(l => (l.itens || []).map(i => ({ ...i, leva: l.n })));
  const conta = (lista, st) => lista.filter(i => i.status === st).length;
  const resp = lista => respondeu ? lista.filter(i => i.status === 'enviado' && respondeu.has(i.conversa_id)).length : null;
  const porLeva = levas.map(l => {
    const li = l.itens || [], pulados = {};
    for (const i of li.filter(x => x.status === 'pulado')) pulados[motivo(i.motivo)] = (pulados[motivo(i.motivo)] || 0) + 1;
    return { n: l.n, inicio: l.inicio, fim: l.fim, tamanho: li.length, enviados: conta(li, 'enviado'), pendentes: conta(li, 'pendente') + conta(li, 'enviando'), erros: conta(li, 'erro'), pulados, respostas: resp(li) ?? l.respostas ?? null };
  });
  const porTier = TIERS.map(t => { const li = itens.filter(i => +i.tier === t.id); return { ...t, fila: fila.filter(f => +f.tier === t.id).length, enviados: conta(li, 'enviado'), pulados: conta(li, 'pulado'), respostas: resp(li) }; });
  const porDia = {}; // ritmo real: enviados em cada dia (Brasília)
  for (const i of itens) if (i.status === 'enviado' && i.enviado_em) porDia[oraculo.diaSP(i.enviado_em)] = (porDia[oraculo.diaSP(i.enviado_em)] || 0) + 1;
  const pendentes = conta(itens, 'pendente'), restantes = fila.length + pendentes, tratados = itens.length - pendentes;
  // ritmo real só com dia completo (leva aberta antes de hoje): o dia em curso, pela metade, puxava a previsão para anos. Sem dia completo, vale o teórico.
  const antigas = levas.filter(l => oraculo.diaSP(l.inicio) < hoje), diasCompletos = new Set(antigas.map(l => oraculo.diaSP(l.inicio))).size;
  const tratadosCompletos = antigas.reduce((s, l) => s + (l.itens || []).filter(i => i.status !== 'pendente').length, 0);
  const ritmoReal = diasCompletos > 0 && tratadosCompletos > 0;
  const ritmo = ritmoReal ? tratadosCompletos / diasCompletos : levasDia * 7; // contatos tratados por dia de campanha
  // previsão: anda dia de campanha a dia de campanha até zerar. ponytail: não conhece feriado nem dia parado por risco ou por número desconectado
  let previsao = null;
  if (restantes && ritmo > 0) { let falta = Math.ceil(restantes / ritmo), t = new Date(hoje + 'T12:00:00-03:00').getTime(); if (!roda(hoje) || horaSP(agora) >= fimDoDia(hoje)) t += DIA; while (true) { const d = oraculo.diaSP(new Date(t)); if (roda(d) && --falta <= 0) { previsao = d; break; } t += DIA; } }
  const ultima = levas.at(-1), levasHoje = levas.filter(l => oraculo.diaSP(l.inicio) === hoje).length;
  const h = horaSP(agora);
  const situacao = !C ? { rotulo: 'Fila não montada', tom: 'neutro', porque: 'O Oráculo ainda não montou a fila da campanha.' }
    : !ativa ? { rotulo: 'Desligada', tom: 'neutro', porque: 'CAMPANHA_ATIVA não está como "sim" no .env do Oráculo.' }
    : C.pausado ? { rotulo: 'Pausada', tom: 'erro', porque: `O Oráculo parou a campanha: ${C.pausado}. Ela só volta quando o David mandar retomar.` }
    : pausaOraculo ? { rotulo: 'Parada pelo Oráculo', tom: 'erro', porque: pausaOraculo }
    : !restantes ? { rotulo: 'Terminou', tom: 'ok', porque: 'Não sobrou ninguém na fila.' }
    : !roda(hoje) || h < 9 || h >= fimDoDia(hoje) ? { rotulo: 'Ligada, fora do horário', tom: 'info', porque: `Regra da campanha: ${regraJanela(fds, fimFds)}` }
    : semNumeroFrio ? { rotulo: 'Parada, número frio desconectado', tom: 'erro', porque: SEM_NUMERO }
    : ultima?.fim && levasHoje >= levasDia ? { rotulo: 'Ligada, limite do dia', tom: 'info', porque: `Já abriu ${levasHoje} de ${levasDia} levas hoje. Volta no próximo dia de campanha.` }
    : { rotulo: 'Ligada e andando', tom: 'ok', porque: ultima && !ultima.fim ? `Leva ${ultima.n} em andamento.` : ultima ? 'Esperando a porta da próxima leva: 2 respostas ou 1h30.' : 'Nenhuma leva aberta ainda. A primeira abre na próxima rodada.' };
  return { situacao, ativa, levasDia, montadaEm: C?.montada_em || null, fila: fila.length, restantes, pendentes, porLeva, porTier, porDia, itens, ritmo, ritmoReal, diasCompletos, previsao, fds, fimFds, semNumeroFrio: semNumeroFrio || null,
    enviados: conta(itens, 'enviado'), pulados: conta(itens, 'pulado'), respostas: resp(itens) ?? (porLeva.some(l => l.respostas != null) ? porLeva.reduce((s, l) => s + (l.respostas || 0), 0) : null),
    proximoEnvio: C?.proximo_envio_em && C.proximo_envio_em > +new Date(agora) ? C.proximo_envio_em : null, proximos: fila.slice(0, 7), aoVivo: !!respondeu };
}

const taxa = (r, env) => r == null ? 'a conferir' : `${ui.num(r)} de ${ui.num(env)} (${ui.pct(r, env)})`;

/** HTML da aba, a partir do resumo. Tudo que vem do estado (nome, motivo, texto) entra escapado. */
export function html(r) {
  const s = r.situacao, fonte = r.aoVivo ? 'resposta = mensagem de entrada na conversa depois do envio, lida do CRM agora' : 'resposta = o número que o Oráculo gravou ao fechar cada leva (o CRM não respondeu agora; a última leva pode estar sem número)';
  const kpis = ui.grade(4, [
    ui.kpi({ rotulo: 'Situação', valor: ui.selo(s.rotulo, s.tom), sub: s.porque, icone: 'ciclo', destaque: true, como: 'CAMPANHA_ATIVA e CAMPANHA_FDS do .env do Oráculo, pausa gravada em estado.campanha, pausa geral ou por risco do Oráculo, aviso de número frio desconectado no log do Oráculo (últimos 5 min), dia e hora de Brasília e levas já abertas hoje.' }),
    ui.kpi({ rotulo: 'Na fila', valor: ui.num(r.restantes), sub: r.montadaEm ? `fila montada em ${ui.fmtDataHora(r.montadaEm)}` : 'fila não montada', icone: 'pessoas', como: 'contatos em estado.campanha.fila mais os pendentes da leva aberta. Quem já entrou em leva não volta para a fila.' }),
    ui.kpi({ rotulo: 'Enviados e respostas', valor: `${ui.num(r.enviados)} enviados`, sub: `respostas: ${taxa(r.respostas, r.enviados)} · ${ui.num(r.pulados)} pulados`, icone: 'chat', como: `itens das levas com status enviado, desde o começo da campanha; ${fonte}.` }),
    ui.kpi({ rotulo: 'Previsão de término', valor: r.previsao ? ui.fmtData(r.previsao + 'T12:00:00-03:00') : r.restantes ? 'sem previsão' : 'terminou', sub: `ritmo: ${ui.num(Math.round(r.ritmo * 10) / 10)} contatos por dia${r.ritmoReal ? ` (${ui.num(r.diasCompletos)} dia${r.diasCompletos > 1 ? 's' : ''} completo${r.diasCompletos > 1 ? 's' : ''})` : ' (teórico)'}`, icone: 'calendario',
      como: `${r.ritmoReal ? 'fila que falta dividida pelo ritmo real: contatos enviados ou pulados nas levas abertas em dias já fechados, dividido por esses dias. O dia de hoje, ainda pela metade, não entra' : `ainda sem dia completo de campanha: usa o teto de ${ui.num(r.levasDia)} levas de 7 por dia`}. Anda ${r.fds ? 'todos os dias, sábado e domingo incluídos (CAMPANHA_FDS=sim)' : 'só de segunda a sexta'}. Não conta feriado nem dia parado por risco ou por número desconectado. É conta, não promessa.` }),
  ], 'kpis');

  const temperatura = ui.cartao('Fila e resposta por temperatura', ui.h`${ui.tabela([
    { rotulo: 'Temperatura', valor: t => ui.selo(t.rotulo, t.tom) },
    { rotulo: 'Na fila', valor: t => ui.num(t.fila) },
    { rotulo: 'Enviados', valor: t => ui.num(t.enviados) },
    { rotulo: 'Pulados', valor: t => ui.num(t.pulados) },
    { rotulo: 'Taxa de resposta', valor: t => t.enviados ? (t.respostas == null ? 'a conferir' : taxa(t.respostas, t.enviados)) : '—' },
  ], r.porTier)}${ui.comoContamos(`quente = já respondeu ao David ou está em proposta; morno = perdido há até 90 dias; frio = perdido há mais tempo. A fila sai nessa ordem. Taxa = quem respondeu depois do envio, dividido pelos enviados da temperatura; ${fonte}. Por temperatura só dá para contar com o CRM.`)}`);

  const levas = ui.cartao('Levas', ui.h`${ui.tabela([
    { rotulo: 'Leva', valor: l => ui.h`<b>${l.n}</b>` },
    { rotulo: 'Começou', valor: l => ui.fmtDataHora(l.inicio) },
    { rotulo: 'Terminou', valor: l => l.fim ? ui.fmtDataHora(l.fim) : ui.selo('em andamento', 'info') },
    { rotulo: 'Enviados', valor: l => `${ui.num(l.enviados)} de ${ui.num(l.tamanho)}` },
    { rotulo: 'Pulados (motivo)', valor: l => Object.entries(l.pulados).map(([m, n]) => `${n} ${m}`).join('; ') || '—', classe: 'sub' },
    { rotulo: 'Pendentes', valor: l => ui.num(l.pendentes) },
    { rotulo: 'Erro', valor: l => l.erros ? ui.selo(String(l.erros), 'erro') : '—' },
    { rotulo: 'Respostas', valor: l => l.enviados ? taxa(l.respostas, l.enviados) : '—' },
  ], [...r.porLeva].reverse(), { vazio: 'Nenhuma leva aberta até agora.' })}${ui.comoContamos(`cada linha é uma leva de estado.campanha.levas, a mais nova primeiro. Pulado = o Oráculo conferiu na hora do envio e não mandou. Taxa de resposta da leva = respostas dividido pelos enviados; ${fonte}.`)}`);

  const dias = Object.entries(r.porDia).sort().reverse();
  const ritmo = ui.cartao('Ritmo real por dia', ui.h`${ui.barras(dias.map(([d, n]) => ({ rotulo: ui.fmtDia(d + 'T12:00:00-03:00'), valor: n })), { vazio: 'Nenhum envio da campanha até agora.', mostraPct: false })}
    ${ui.ficha([['Próximo envio', r.proximoEnvio ? `${ui.fmtDataHora(r.proximoEnvio)} (${ui.emQuanto(r.proximoEnvio)})` : r.situacao.tom === 'ok' && r.restantes ? 'liberado: sai na próxima rodada do Oráculo' : 'sem envio marcado'], ['Teto por dia', `${ui.num(r.levasDia)} levas de 7 = até ${ui.num(r.levasDia * 7)} contatos`]])}
    ${ui.comoContamos('mensagens da campanha com status enviado, pelo dia do envio em Brasília. Próximo envio = proximo_envio_em gravado pelo Oráculo depois do último envio.')}`);

  const regras = ui.cartao('Regras da campanha', ui.h`<ul class="lista"><li>Levas de 7 contatos.</li><li>A próxima leva só abre com 2 respostas na anterior ou depois de 1h30 de espera.</li><li>${r.levasDia} levas por dia (CAMPANHA_LEVAS_DIA).</li><li>${regraJanela(r.fds, r.fimFds)}</li><li>Intervalo de 25 a 75 minutos entre um envio e outro.</li><li>Na hora de enviar o Oráculo confere de novo: quem pediu para sair, virou cliente, tem reunião ou falou com o David nos últimos 7 dias é pulado.</li><li>Erro de envio pausa a campanha até o David mandar retomar. Com risco no número, ela não anda.</li></ul>${ui.comoContamos('regras fixas no código do Oráculo; vêm do oraculo/.env o liga e desliga (CAMPANHA_ATIVA), as levas por dia (CAMPANHA_LEVAS_DIA), o sábado e domingo (CAMPANHA_FDS) e a hora em que o fim de semana fecha (HORA_FIM_FDS). É a regra, não um contador.')}`);

  const proximos = ui.cartao('Próxima leva (primeiros 7 da fila)', ui.h`${ui.tabela([
    { rotulo: 'Lead', valor: f => curto(f.nome, 40) || 'sem nome' },
    { rotulo: 'Temperatura', valor: f => ui.selo(tier(f.tier).rotulo, tier(f.tier).tom) },
    { rotulo: 'Telefone', valor: f => mascararTel(f.tel), classe: 'mono' },
  ], r.proximos, { vazio: 'Fila vazia.' })}${ui.comoContamos('os 7 primeiros de estado.campanha.fila, na ordem em que saem. Telefone com o meio escondido.')}`);

  const ultimos = [...r.itens].filter(i => i.status !== 'pendente').sort((a, b) => String(b.enviado_em || '').localeCompare(String(a.enviado_em || '')) || b.leva - a.leva).slice(0, 40);
  const TOM = { enviado: 'ok', pulado: 'neutro', erro: 'erro', enviando: 'info' };
  const itens = ui.cartao('Últimos contatos da campanha', ui.h`${ui.tabela([
    { rotulo: 'Leva', valor: i => i.leva },
    { rotulo: 'Lead', valor: i => curto(i.nome, 32) || 'sem nome' },
    { rotulo: 'Temperatura', valor: i => ui.selo(tier(i.tier).rotulo, tier(i.tier).tom) },
    { rotulo: 'Situação', valor: i => ui.h`${ui.selo(i.status || '—', TOM[i.status] || 'neutro')}${i.status === 'pulado' ? ui.h` <small class="sub">${motivo(i.motivo)}</small>` : ''}` },
    { rotulo: 'Enviado em', valor: i => i.enviado_em ? ui.fmtDataHora(i.enviado_em) : '—' },
    { rotulo: 'Mensagem', valor: i => curto(i.texto, 90), classe: 'sub' },
  ], ultimos, { vazio: 'Nenhum contato tratado até agora.' })}${ui.comoContamos('até 40 itens das levas que já foram enviados, pulados ou deram erro, do mais recente para o mais antigo. Sem telefone.')}`);

  const parada = r.semNumeroFrio ? ui.aviso(`${SEM_NUMERO}. Último aviso do Oráculo: ${ui.fmtDataHora(r.semNumeroFrio)}.`, 'erro') : '';
  return ui.h`${parada}${kpis}${ui.grade(2, [temperatura, ritmo])}${levas}${ui.grade(2, [regras, proximos])}${itens}`;
}
