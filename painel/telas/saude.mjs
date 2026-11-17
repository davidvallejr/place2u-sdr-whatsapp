// Tela /saude — Saúde do Oráculo. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Só lê arquivos do Oráculo e a lista de processos desta máquina. Não reinicia nem mexe em nada.
// Cada seção vem embrulhada em ui.bloco: uma falha não derruba as outras.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as dados from '../lib/dados.mjs';
import * as X from '../lib/telas/crm-saude.mjs';

const { h } = ui;

async function secaoTopo() {
  const { p, r, risco, nivel } = X.estadoAgora();
  const procs = await X.processos();
  const erros = X.errosRecentes();
  const sinal = r.ultimoSinal;
  const cards = ui.grade(4, [
    ui.kpi({ rotulo: 'Estado do Oráculo', valor: r.rotulo, icone: 'pulso', destaque: r.tom !== 'ok',
      como: 'calculado pelos arquivos do Oráculo (PAUSADO, estado.json e log do dia); não consulta o CRM' }),
    ui.kpi({ rotulo: 'Processo do Oráculo', valor: !procs.ok ? 'Sem leitura' : procs.lista.length ? 'Rodando' : 'Não achei',
      sub: procs.lista.length ? `${ui.num(procs.lista.length)} processo(s)` : '', icone: 'check',
      como: 'processos desta máquina cujo comando termina em oraculo.mjs, lidos a cada 20 s' }),
    ui.kpi({ rotulo: 'Último sinal de vida', valor: sinal ? ui.haQuanto(sinal) : 'nenhum', icone: 'relogio',
      como: 'a data de modificação mais nova entre estado.json, o log do dia e stdout.log' }),
    ui.kpi({ rotulo: 'Erros nas últimas 48 h', valor: ui.num(erros.total), icone: 'alerta', destaque: erros.total > 0,
      como: 'linhas do log de hoje e de ontem (Brasília) cujo evento começa com "erro"' }),
  ]);
  const estado = ui.cartao('Estado', ui.ficha([
    ['Oráculo', ui.selo(r.rotulo, r.tom)],
    ['Detalhe', r.detalhe],
    ['Pausa manual (arquivo PAUSADO)', p.pausado ? 'sim: nenhuma rodada acontece' : 'não'],
    ['Pausa por risco', p.pausadoRisco ? `sim${p.textoRisco ? ' · ' + p.textoRisco : ''}` : 'não'],
    ['Abordagem fria', p.pausadoAbordagem ? `pausada${p.abordagemAte ? ' até ' + p.abordagemAte : ''}` : 'ativa'],
    ['Nível de risco', nivel + (risco.motivo ? ' · ' + risco.motivo : '')],
    ['Risco desde', X.dataHora(risco.desde)],
    ['Fora da janela de envio', r.foraDaJanela ? 'sim: só observa' : 'não'],
  ]), { sub: 'Pausas e risco agora' });
  return h`${cards}${estado}`;
}

async function secaoServico() {
  const procs = await X.processos();
  const inicios = oraculo.log(2, { ev: 'oraculo_iniciado' });
  const ultimoInicio = inicios.length ? inicios[inicios.length - 1].t : null;
  const erroRodada = oraculo.log(2, { ev: 'erro_rodada' }).length;
  const sinal = dados.estadoOraculo().ultimoSinal;
  const pids = procs.lista.map(x => x.pid).join(', ');
  return ui.cartao('Serviço', h`${ui.ficha([
    ['Processo', !procs.ok ? 'não consegui listar os processos desta máquina' : procs.lista.length ? `rodando (pid ${pids})` : 'não encontrado nesta máquina'],
    ['Início do processo', procs.lista[0] ? X.dataHora(procs.lista[0].inicio) : '—'],
    ['Último início gravado no log', X.dataHora(ultimoInicio)],
    ['Última atividade do Oráculo', X.dataHora(sinal)],
    ['Última rodada concluída', 'o Oráculo não grava evento de rodada concluída; a última atividade é a aproximação'],
    ['Erros de rodada nas últimas 48 h', ui.num(erroRodada)],
  ])}${ui.comoContamos('processo lido da lista do sistema (cache de 20 s). "Erros de rodada" são eventos erro_rodada do log de hoje e de ontem.')}`,
  { sub: 'Processo, início e última rodada' });
}

function secaoErros() {
  const e = X.errosRecentes();
  const tab = ui.tabela([
    { rotulo: 'Tipo', valor: g => ui.selo(g.ev, 'erro') },
    { rotulo: 'Mensagem', valor: g => g.msg },
    { rotulo: 'Vezes', valor: g => ui.num(g.n), classe: 'nowrap' },
    { rotulo: 'Última vez', valor: g => X.dataHora(g.ultima), classe: 'nowrap' },
  ], e.grupos, { vazio: 'Nenhum erro nas últimas 48 horas.' });
  return ui.cartao('Erros recentes (48 h)', h`${tab}${ui.comoContamos('linhas do log de hoje e de ontem com evento que começa com "erro". Agrupadas por tipo e mensagem; números viram # para juntar casos iguais. Mais frequentes primeiro.')}`,
    { sub: `${ui.num(e.total)} erro(s) em ${ui.num(e.grupos.length)} tipo(s)` });
}

function secaoRisco() {
  const linhas = X.historicoRisco(20);
  const tab = ui.tabela([
    { rotulo: 'Quando', valor: l => l.quando, classe: 'nowrap' },
    { rotulo: 'O que aconteceu', valor: l => l.texto },
  ], linhas, { vazio: 'Nenhuma mudança de risco registrada em risco.md.' });
  return ui.cartao('Histórico de risco', h`${tab}${ui.comoContamos('as 20 linhas mais novas de risco.md (pausas, retomadas e diagnósticos do Oráculo), da mais nova para a mais antiga.')}`,
    { sub: 'Pausas, retomadas e diagnósticos' });
}

function secaoQuedas() {
  const q = X.quedas(10);
  const tab = ui.tabela([
    { rotulo: 'Quando', valor: x => X.dataHora(x.t), classe: 'nowrap' },
    { rotulo: 'Estado antes', valor: x => x.de || '—' },
    { rotulo: 'Estado depois', valor: x => x.para || '—' },
  ], q, { vazio: 'Nenhuma queda do número registrada.' });
  return ui.cartao('Quedas do número', h`${tab}${ui.comoContamos('últimas 10 quedas de conexão do número, do estado.json. Mostra só o estado, sem o número.')}`,
    { sub: 'Quando a conexão do número caiu e voltou' });
}

function secaoPlanilha() {
  const pend = oraculo.planilhaPendente();
  const webhook = oraculo.config().definidas.SHEET_WEBHOOK_BF;
  const aviso = pend.length
    ? ui.aviso(`Há ${ui.num(pend.length)} evento(s) esperando a planilha. Eles são reenviados a cada rodada quando o webhook existe.`, 'alerta')
    : ui.aviso('Nada pendente para a planilha.', 'ok');
  return ui.cartao('Planilha BF', h`${ui.grade(2, [
    ui.kpi({ rotulo: 'Eventos pendentes', valor: ui.num(pend.length), icone: 'lista', destaque: pend.length > 0,
      como: 'linhas de planilha-pendente.jsonl: eventos que ainda não chegaram à planilha da Black Friday' }),
    ui.kpi({ rotulo: 'Webhook da planilha', valor: webhook ? 'Configurado' : 'Não configurado', icone: 'externo',
      como: 'se a chave SHEET_WEBHOOK_BF está preenchida no .env do Oráculo (o valor não aparece aqui)' }),
  ])}${aviso}`, { sub: 'Eventos que esperam a planilha BF' });
}

function secaoGuardas() {
  const g = X.guardas();
  const tab = ui.tabela([
    { rotulo: 'Ajuste', valor: l => l.rotulo },
    { rotulo: 'Valor', valor: l => l.valor },
  ], [...g.linhas, ...g.defs], { vazio: 'Nenhuma guarda configurada.' });
  return ui.cartao('Guardas do atendimento', h`${tab}${ui.comoContamos(`valores lidos do .env do Oráculo, só os não sensíveis (limites, janelas e tetos). Chaves sensíveis aparecem só como definidas ou não. Chaves definidas no .env: ${ui.num(g.totalDefinidas)} de ${ui.num(g.totalChaves)}.`)}`,
    { sub: 'Limites e janelas que o Oráculo respeita' });
}

function secaoEmail() {
  const e = X.emailEstado();
  const faltaTexto = e.faltam.length ? e.faltam.join(', ') : (e.chavesConhecidas ? 'nenhuma' : 'não achei o arquivo de chaves (.env) da pasta do e-mail');
  return ui.cartao('E-mail marketing', h`${ui.ficha([
    ['Pasta do e-mail', e.existe ? 'encontrada' : 'não encontrada'],
    ['Recortes R1 a R6', ui.num(e.recortes)],
    ['Perdidos na fila de e-mail', ui.num(e.perdidos)],
    ['Prévias geradas', ui.num(e.previas)],
    ['Logs de envio', `${ui.num(e.logs)}${e.ultimoLog ? ' · último: ' + e.ultimoLog : ''}`],
    ['Chaves do ActiveCampaign que faltam', faltaTexto],
  ])}${e.faltam.length ? ui.aviso('Envio de e-mail parado: faltam as chaves do ActiveCampaign.', 'alerta') : ''}${ui.comoContamos('estado lido da pasta do e-mail. As chaves aparecem só pelo nome; nenhum valor é mostrado.')}`,
  { sub: 'O que existe e o que falta para enviar' });
}

export async function tela(ctx) {
  const titulo = 'Saúde do Oráculo';
  const [topo, servico, erros, risco, quedas, planilha, guardas, email] = await Promise.all([
    ui.bloco('Estado do Oráculo', () => secaoTopo()),
    ui.bloco('Serviço', () => secaoServico()),
    ui.bloco('Erros recentes', () => secaoErros()),
    ui.bloco('Histórico de risco', () => secaoRisco()),
    ui.bloco('Quedas do número', () => secaoQuedas()),
    ui.bloco('Planilha BF', () => secaoPlanilha()),
    ui.bloco('Guardas do atendimento', () => secaoGuardas()),
    ui.bloco('E-mail marketing', () => secaoEmail()),
  ]);
  const html = h`${ui.cabecalho({ titulo, sub: 'Se o Oráculo está rodando, pausado ou em risco, e os erros recentes. Só lê os arquivos do Oráculo; não mexe em nada.' })}
${topo}
${ui.grade(2, [servico, erros])}
${ui.grade(2, [risco, quedas])}
${ui.grade(2, [planilha, email])}
${guardas}`;
  return { titulo, html };
}
