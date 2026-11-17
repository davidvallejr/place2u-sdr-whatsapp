// Ajudantes das telas de Direção (plano, módulos, anti-bombardeio, réguas, indicadores, pendências).
// Lê oraculo/docs/plano-diretor-comercial.md por seção. Se uma seção mudar de nome, a tela avisa e mostra o que achou.
import * as ui from '../ui.mjs';
import * as oraculo from '../oraculo.mjs';
import * as K from './campanha.mjs';

export const ARQUIVO_PLANO = 'plano-diretor-comercial.md';
export const FONTE_PLANO = 'oraculo/docs/' + ARQUIVO_PLANO;

/** Texto do plano ('' se o arquivo não existe). */
export function textoPlano() {
  try { return oraculo.doc(ARQUIVO_PLANO) || ''; } catch { return ''; }
}
/** Seções de nível 2 (## ) com título. */
export const secoesPlano = texto => ui.secoesMd(texto, 2).filter(s => s.titulo);
/** Subseções de nível 3 (### ) com título. */
export const subsecoes = texto => ui.secoesMd(texto, 3).filter(s => s.titulo);
/** Acha a seção cujo título bate com `re`. Devolve null se não achar (a tela avisa). */
export const secao = (texto, re) => secoesPlano(texto).find(s => re.test(s.titulo)) || null;

/** Aviso de arquivo ausente. */
export const avisoArquivo = () => ui.aviso(`Não achei ${FONTE_PLANO}. Esta tela lê o plano desse arquivo.`, 'erro');
/** Aviso de seção que não foi achada: diz o que achou no arquivo. */
export function avisoSecao(nome, texto) {
  const achou = secoesPlano(texto).map(s => s.titulo).join(' · ') || 'nenhuma seção';
  return ui.aviso(`Não achei a seção "${nome}" em ${FONTE_PLANO}. Seções que achei: ${achou}.`, 'alerta');
}
/** Linha de origem dos números do plano. */
export const comoPlano = (extra = '') => ui.comoContamos(`texto do plano em ${FONTE_PLANO}, lido ao abrir a tela. Os números são a leitura do CRM feita pelo plano em 15/11/2026; esta tela não recalcula. ${extra}`.trim());

/** Limpa marcação simples para mostrar dentro de ficha (sem **). */
export const semNegrito = s => String(s || '').replace(/\*\*/g, '').trim();

/** Janela de dias para o log do Oráculo (Brasília). */
export const DIA = 864e5;

/**
 * Frentes que o Oráculo já roda e que o plano ainda não marca como prontas: a campanha de reengajar e o motor de agenda.
 * Tudo lido agora do estado.json, do oraculo/.env (chaves não sensíveis) e do log dos últimos 7 dias. Não mexe no texto do plano.
 * Cada linha: { id, frente, modulo, selo: { rotulo, tom }, env, estado, plano, n, erros, link }.
 */
export function frentesAtivas(agora = new Date()) {
  const v = oraculo.config().valores, desde = +new Date(agora) - 7 * DIA;
  const evs = oraculo.log(7, { ev: ['campanha_pausada', 'agendado_crm', 'reagendado', 'closer_pool', 'aviso_vendedor', 'aviso_vendedor_falhou', 'aviso_vendedor_sem_telefone', 'erro_agendar_crm'] }).filter(e => !e.simulado);
  const conta = (...nomes) => evs.filter(e => nomes.includes(e.ev)).length;
  const r = K.resumo(oraculo.estado().campanha || null, K.cfgDoOraculo(agora), agora);
  const usoAgenda = conta('agendado_crm', 'reagendado', 'closer_pool'), ultima = evs.filter(e => e.ev === 'agendado_crm').at(-1)?.t;
  return [
    { id: 'campanha', frente: 'Campanha de reengajar (perdidos e parados)', modulo: 'M8 e M9', selo: { rotulo: r.situacao.rotulo, tom: r.situacao.tom }, link: '/reengajamento?aba=campanha',
      env: `CAMPANHA_ATIVA: ${v.CAMPANHA_ATIVA ?? 'não definido'}; ${r.levasDia} levas de 7 por dia; ${K.regraJanela(r.fds, r.fimFds)}`,
      estado: `${ui.num(r.restantes)} na fila, ${ui.num(r.porLeva.length)} leva(s) aberta(s), ${ui.num(r.enviados)} enviados e ${ui.num(r.pulados)} pulados desde o começo. ${r.situacao.porque}`,
      plano: 'perdidos por motivo (M8) e reativação por data de retorno (M9)',
      n: r.itens.filter(i => i.status === 'enviado' && +new Date(i.enviado_em) >= desde).length, erros: conta('campanha_pausada') },
    { id: 'agenda', frente: 'Motor de agenda (ordem de vendedores, bloqueio e aviso ao vendedor)', modulo: 'M14', selo: usoAgenda ? { rotulo: 'Ativa', tom: 'ok' } : { rotulo: 'Sem uso em 7 dias', tom: 'neutro' }, link: '/agenda?aba=vendedor',
      env: `ordem: ${v.CLOSERS_ORDEM || 'padrão do Oráculo'}; bloqueio de ${v.REUNIAO_BLOQUEIO_MIN || 40} min entre reuniões do mesmo vendedor; fora no dia: ${v.CLOSERS_INDISPONIVEIS || 'ninguém'}`,
      estado: `${ui.num(conta('agendado_crm'))} reunião(ões) marcada(s) no CRM e ${ui.num(conta('reagendado'))} remarcada(s) em 7 dias; aviso ao vendedor: ${ui.num(conta('aviso_vendedor'))} enviado(s), ${ui.num(conta('aviso_vendedor_falhou', 'aviso_vendedor_sem_telefone'))} que não saíram.${ultima ? ` Última marcada em ${ui.fmtDataHora(ultima)}.` : ''}`,
      plano: 'agenda dos closers e carteiras paradas (M14)',
      n: conta('agendado_crm', 'reagendado'), erros: conta('erro_agendar_crm') },
  ];
}
