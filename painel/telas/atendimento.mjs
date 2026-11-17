// Tela /atendimento — Atendimento 24/7. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
import * as ui from '../lib/ui.mjs';
import * as dados from '../lib/dados.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as crm from '../lib/crm.mjs';
import * as aux from '../lib/telas/atendimento-icp.mjs';

const BASE = '/atendimento', POR_PAGINA = 25;
const { h } = ui;

const ROTULO_ACAO = { responder: 'Respondeu', aguardar: 'Aguardou', humano: 'Passou para humano' };
const TOM_ACAO = { responder: 'ok', aguardar: 'neutro', humano: 'destaque' };
const EVENTO = {
  crm_atualizado: 'CRM atualizado', agendado_crm: 'Reunião marcada no CRM', negocio_criado: 'Negócio criado no CRM',
  lembrete: 'Lembrete enviado', followup: 'Follow-up enviado', boasvindas: 'Boas-vindas enviadas', pedido_venda: 'Pedido de venda',
  venda_link_enviado: 'Link de pagamento enviado', venda_paga: 'Venda paga', lead_convertido: 'Lead convertido',
  midia_ok: 'Áudio ou imagem tratado', midia_tentativa: 'Tentativa com áudio ou imagem', confirmacao_enviada: 'Confirmação de reunião enviada',
};
const rotuloEvento = ev => EVENTO[ev] || (ev.startsWith('erro_') ? 'Erro: ' + ev.slice(5).replace(/_/g, ' ') : ev.replace(/_/g, ' '));
const semValor = v => (v === 'None' || v === 'null' || v == null || v === '' ? '' : String(v));
const corte = (t, n) => (String(t || '').length > n ? String(t).slice(0, n) + '…' : String(t || ''));

export async function tela(ctx) {
  const q = ctx.query || {};
  const est = dados.estadoOraculo();
  let lista = null, erroLista = null;
  try { lista = await aux.conversas(); } catch (e) { erroLista = e; }
  const abordagens = aux.abordagem({ dias: 30 });
  const itens = [
    { id: 'conversas', rotulo: 'Conversas', n: lista ? lista.length : undefined },
    { id: 'abordagem', rotulo: 'Abordagem ativa', n: abordagens.length },
    { id: 'regras', rotulo: 'Regras e guardas' },
  ];
  const aba = ui.abaAtual(q, itens);
  const avisoOraculo = est.tom === 'erro' || est.tom === 'morno'
    ? ui.aviso(`Oráculo: ${est.rotulo}. ${est.detalhe}`, est.tom === 'erro' ? 'erro' : 'alerta') : '';

  let corpo;
  if (aba === 'conversas') corpo = await abaConversas(q, lista, erroLista);
  else if (aba === 'abordagem') corpo = await ui.bloco('Abordagem ativa', async () => abaAbordagem(abordagens));
  else corpo = await ui.bloco('Regras e guardas', async () => abaRegras(est));

  return {
    titulo: 'Atendimento 24/7',
    html: h`${ui.cabecalho({
      titulo: 'Atendimento 24/7',
      sub: 'Quem respondeu agora, quem pede humano e a conversa completa de cada lead no chat do CRM.',
      acoes: ui.botao('Abrir inbox do CRM', crm.URL_CRM + '/inbox', { externo: true, icone: 'externo' }),
    })}${avisoOraculo}${ui.abas(BASE, itens, aba)}${corpo}`,
  };
}

// ---------- aba Conversas ----------
async function abaConversas(q, lista, erro) {
  if (erro) return ui.erroCartao('Não deu para carregar as conversas do CRM', erro);
  const filtro = q.f || '';
  const itensFiltro = aux.FILTROS_CONVERSAS.map(f => ({ ...f, n: lista.filter(r => aux.passa(r, f.id)).length }));
  const filtradas = lista.filter(r => aux.passa(r, filtro));
  const totalPag = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
  const pagina = Math.min(Math.max(1, parseInt(q.pag, 10) || 1), totalPag);
  const naPagina = filtradas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  const sel = lista.find(r => r.id === q.c) || naPagina[0] || null;
  const semPaginacao = { ...q }; delete semPaginacao.pag; delete semPaginacao.c;

  const linhas = naPagina.length
    ? h`<ul class="at-itens">${naPagina.map(r => linhaConversa(r, q, sel?.id))}</ul>`
    : ui.vazio(filtro ? 'Nenhuma conversa neste filtro nos últimos 30 dias.' : 'Nenhuma conversa com movimento nos últimos 30 dias.');
  const paginacao = totalPag > 1 ? h`<nav class="at-pag">${pagina > 1 ? ui.botao('Anterior', ui.url(BASE, q, { pag: pagina - 1 })) : h`<span class="sub">Anterior</span>`}<span class="sub">Página ${pagina} de ${totalPag}</span>${pagina < totalPag ? ui.botao('Próxima', ui.url(BASE, q, { pag: pagina + 1 })) : h`<span class="sub">Próxima</span>`}</nav>` : '';

  const lado = sel ? await ui.bloco('conversa do lead', async () => painelConversa(sel, await aux.detalhe(sel.id))) : ui.vazio('Escolha uma conversa na lista.');

  return h`<div class="duas at-tela">
    <section class="cartao at-lista">
      <div class="cartao-topo"><div><h2>Conversas (${ui.num(lista.length)})</h2><p class="sub">Chat do CRM, últimos 30 dias, mais recente primeiro</p></div></div>
      ${ui.filtros(BASE, semPaginacao, itensFiltro)}
      ${linhas}
      ${paginacao}
      ${ui.comoContamos(`cada conversa com mensagem nos últimos 30 dias, no chat do CRM. "Quentes", "Pedem humano" e temperatura vêm do log do Oráculo. "Com reunião" é reunião futura no Oráculo ou no CRM. "Sem resposta" é a última mensagem ser do lead (fila W1 do Pipeline Review).`)}
    </section>
    <div class="at-lado-direito">${lado}</div>
  </div>`;
}

function linhaConversa(r, q, selId) {
  const selos = h`${r.oraculo ? ui.seloTemperatura(r.temperatura || 'indefinido') : ui.selo('Sem decisão do Oráculo', 'neutro')}${r.pediuHumano ? ui.selo('humano', 'tag') : ''}${r.temReuniao ? ui.selo('reunião', 'info') : ''}${r.semResposta ? ui.selo('sem resposta', 'erro') : ''}`;
  return h`<li><a class="at-item${r.id === selId ? ' ativo' : ''}" href="${ui.url(BASE, q, { c: r.id })}"><span class="at-item-topo"><b>${r.nome || r.telefone || '(sem nome)'}</b><small>${ui.haQuanto(r.ultimaMensagemEm)}</small></span><span class="at-selos">${selos}</span>${r.motivo ? h`<span class="at-trecho">${corte(r.motivo, 140)}</span>` : ''}</a></li>`;
}

function acaoSugerida(r, q) {
  if (r.pediuHumano) return 'Passar para o humano, que responde pelo chat.';
  if (r.semResposta) return 'Responder agora: o lead escreveu e ninguém voltou.';
  if (r.temReuniao) return 'Confirmar a reunião marcada.';
  if (q?.icp) return `${q.icp.nome}: ${q.icp.acao}.`;
  return 'Sem ação sugerida: o Oráculo ainda não atendeu esta conversa.';
}

function painelConversa(r, d) {
  const q = d.q;
  const topo = h`<section class="cartao at-topo">
    <div class="cartao-topo"><div><h2>${r.nome || r.telefone || '(sem nome)'}</h2><p class="sub">${r.telefone ? h`${r.telefone} · ` : ''}última mensagem ${ui.haQuanto(r.ultimaMensagemEm)}</p></div>${q?.icp ? ui.anel(q.icp.score, { rotulo: 'ICP' }) : ''}</div>
    <div class="at-selos">${r.oraculo ? ui.seloTemperatura(r.temperatura || 'indefinido') : ui.selo('Sem decisão do Oráculo', 'neutro')}${q?.icp ? ui.seloIcp(q.icp.faixa, q.icp.score) : ''}${r.objecoes.map(o => ui.selo(o, 'tag'))}</div>
    <p class="at-acao"><b>Próxima ação:</b> ${acaoSugerida(r, q)}</p>
    <div class="at-acoes-lead">${ui.botao('Abrir conversa no CRM', crm.URL_CRM + '/inbox', { externo: true, icone: 'externo' })}<span class="sub">No CRM, procure pelo nome ou pelo telefone.</span></div>
  </section>`;

  return h`${topo}<div class="at-detalhe">${cartaoConversa(d.msgs)}<div class="at-lado">${cartaoDecisoes(d)}${cartaoEventos(d.eventos)}${cartaoBriefing(q)}${cartaoCampos(q)}${cartaoIcp(q)}</div></div>`;
}

function balaoMensagem(m) {
  const texto = (m.conteudo || `[${m.tipo || 'mensagem'}]`) + (m.transcricao ? `\n[transcrição] ${m.transcricao}` : '');
  const quem = m.direcao === 'saida' ? (m.doOraculo ? 'SDR David' : 'Humano no CRM') : 'Lead';
  return ui.balao({ texto, lado: m.direcao === 'saida' ? 'saida' : 'entrada', rodape: `${quem} · ${ui.fmtDataHora(m.enviadaEm)}` });
}

function cartaoConversa(msgs) {
  const corpo = msgs.length
    ? h`<div class="at-chat">${msgs.map(balaoMensagem)}</div>${ui.comoContamos(`as ${msgs.length} mensagens mais recentes do chat do CRM (limite de 200). Lead à esquerda; nossa mensagem à direita, com quem enviou.`)}`
    : ui.vazio('Nenhuma mensagem no chat do CRM para esta conversa.');
  return ui.cartao('Conversa completa', corpo, { sub: 'Chat de WhatsApp do CRM, em ordem' });
}

function cartaoDecisoes(d) {
  if (!d.decisoes.length) return ui.cartao('O que o SDR David decidiu', ui.vazio('O SDR David ainda não decidiu nada nesta conversa nos últimos 30 dias.'), { sub: 'Log do Oráculo' });
  const enviadas = d.decisoes.reduce((s, e) => s + (e.mensagens || []).length, 0);
  const itens = d.decisoes.map(e => {
    const caso = semValor(e.case), obj = semValor(e.objecao), temp = semValor(e.classificacao);
    return h`<div class="at-decisao">
      <div class="at-selos">${ui.selo(ROTULO_ACAO[e.acao] || e.acao || 'Decisão', TOM_ACAO[e.acao] || 'neutro')}${temp ? ui.seloTemperatura(temp) : ''}${obj ? ui.selo(obj, 'tag') : ''}${caso ? ui.selo(caso, 'info') : ''}<small class="sub">${ui.fmtDataHora(e.t)}</small></div>
      ${e.motivo ? h`<p class="sub at-motivo">${corte(e.motivo, 300)}</p>` : ''}
      ${(e.mensagens || []).map(t => ui.balao({ texto: t, lado: 'saida', rodape: `SDR David · ${ui.fmtDataHora(e.t)}${caso ? ' · ' + caso : ''}` }))}
    </div>`;
  });
  return ui.cartao('O que o SDR David decidiu', h`${itens}${ui.comoContamos(`${d.decisoes.length} decisões e ${enviadas} mensagens enviadas nesta conversa, nos últimos 30 dias (log do Oráculo). Decisões de teste não entram.`)}`, { sub: 'Log do Oráculo' });
}

function cartaoEventos(eventos) {
  if (!eventos.length) return '';
  const linhas = eventos.map(e => h`<li><small>${ui.fmtDataHora(e.t)}</small> ${rotuloEvento(e.ev)}${semValor(e.erro) ? h`<span class="sub"> · ${corte(ui.semHtml(e.erro), 140)}</span>` : ''}</li>`);
  return ui.cartao('Eventos da conversa', h`<ul class="at-lista-simples">${linhas}</ul>${ui.comoContamos('últimos 12 eventos do Oráculo nesta conversa, nos últimos 30 dias.')}`);
}

function cartaoBriefing(q) {
  const corpo = q?.resumo
    ? h`<p class="at-texto">${q.resumo}</p>${ui.comoContamos('resumo da última decisão do Oráculo nesta conversa.')}`
    : ui.vazio('Sem briefing: o Oráculo ainda não escreveu resumo para esta conversa.');
  return ui.cartao('Briefing para o closer', corpo);
}

function cartaoCampos(q) {
  if (!q?.negocio) return ui.cartao('Negócio e campos no CRM', ui.vazio('Nenhum negócio ligado a este contato no CRM.'));
  const n = q.negocio;
  const campos = Object.entries(q.campos || {}).map(([k, v]) => [dados.ROTULOS_SPIN[k] || k, ui.valorCampo(v)]);
  const corpo = h`${ui.ficha([['Negócio', n.titulo], ['Etapa', n.etapa], ['Funil', n.funil], ['Dono', n.dono], ['Valor', n.valor ? ui.brl(n.valor) : '']])}
    ${campos.length ? ui.ficha(campos) : ui.aviso('Nenhum campo SPIN preenchido no CRM ainda.', 'alerta')}
    ${ui.comoContamos('negócio aberto ou mais recente deste contato e os campos SPIN preenchidos no CRM (do negócio e da organização).')}`;
  return ui.cartao('Negócio e campos no CRM', corpo);
}

function cartaoIcp(q) {
  if (!q?.icp) return ui.cartao('ICP', ui.vazio('Sem ICP: a conversa ainda não tem decisão do Oráculo para pontuar.'));
  const icp = q.icp;
  const criterios = icp.criterios.map(c => h`<li><b>${c.nome}</b> ${c.pontos} de ${c.max} <span class="sub">· ${c.motivo}</span></li>`);
  const corpo = h`<div class="at-icp">${ui.anel(icp.score, { rotulo: 'ICP' })}<div><p><b>${icp.nome}</b> · faixa ${icp.faixa}</p><p class="sub">${icp.acao}</p></div></div>
    <ul class="at-lista-simples">${criterios}</ul>
    ${icp.falta.length ? h`<p class="sub"><b>Falta descobrir:</b> ${icp.falta.join(', ')}</p>` : ''}
    ${ui.comoContamos('score de 0 a 100 pelas regras da casa (lib/dados.mjs). Origem do produto vem do texto da última decisão e dos campos do CRM.')}`;
  return ui.cartao('ICP', corpo);
}

// ---------- aba Abordagem ativa ----------
function abaAbordagem(linhas) {
  const enviados = linhas.filter(l => l.enviado).length, falhas = linhas.length - enviados;
  const tabela = ui.tabela([
    { rotulo: 'Quando', valor: l => ui.fmtDataHora(l.quando) },
    { rotulo: 'Lead', valor: l => h`<b>${l.nome || '(sem nome)'}</b><br><small class="sub">${l.telefone}</small>` },
    { rotulo: 'Fila', valor: l => l.fila },
    { rotulo: 'Case', valor: l => l.caso || '—' },
    { rotulo: 'Mensagem', valor: l => corte(l.mensagem, 160) || '—' },
    { rotulo: 'Status', valor: l => l.enviado ? ui.selo('enviado', 'ok') : h`${ui.selo('falhou', 'erro')}<br><small class="sub">${corte(ui.semHtml(l.erro), 120)}</small>` },
  ], linhas.slice(0, 200), { vazio: 'Nenhuma abordagem ativa nos últimos 30 dias.' });
  return h`<div class="grade g2">${ui.kpi({ rotulo: 'Enviados', valor: ui.num(enviados), como: 'mensagens de abordagem ativa enviadas nos últimos 30 dias (log do Oráculo, sem as simuladas)', icone: 'enviar', destaque: true })}${ui.kpi({ rotulo: 'Falharam', valor: ui.num(falhas), como: 'tentativas de abordagem que o WhatsApp recusou nos últimos 30 dias (erro registrado no log)', icone: 'alerta' })}</div>
    ${ui.cartao('Abordagem ativa', h`${tabela}${ui.comoContamos(`mostra até 200 envios, o mais recente primeiro. Fila "Inscritos" é o disparo diário de inscritos; "Fila 40k" é a fila de perdidos. Mensagem aparece quando o log guardou o texto.`)}`, { sub: 'Disparos do Oráculo' })}`;
}

// ---------- aba Regras e guardas ----------
function abaRegras(est) {
  const cfg = oraculo.config().valores;
  const v = (k, unidade = '') => (cfg[k] === undefined || cfg[k] === '' ? 'padrão do Oráculo' : `${cfg[k]}${unidade}`);
  const faixa = (a, b, unidade) => (cfg[a] !== undefined && cfg[b] !== undefined && cfg[a] !== '' && cfg[b] !== '' ? `${cfg[a]} a ${cfg[b]}${unidade}` : 'padrão do Oráculo');
  const guardas = [
    ['Espera antes de responder', faixa('ESPERA_MIN_S', 'ESPERA_MAX_S', ' s'), 'Dá tempo para o lead terminar de escrever antes do Oráculo responder.'],
    ['Intervalo entre envios', faixa('ENVIO_GAP_MIN_S', 'ENVIO_GAP_MAX_S', ' s'), 'Espaça as mensagens enviadas em seguida, para não parecer robô.'],
    ['Teto de mensagens por hora', v('MAX_POR_HORA'), 'Quantas mensagens o Oráculo envia no total numa hora.'],
    ['Teto por conversa no dia', v('MAX_POR_CONVERSA_DIA'), 'Quantas mensagens o Oráculo manda para o mesmo lead num dia.'],
    ['Humano ativo', v('HUMANO_MIN', ' min'), 'Se alguém da equipe respondeu a conversa há menos desse tempo, o Oráculo fica quieto.'],
    ['Janela de envio', oraculo.janela(cfg).texto, 'Fora dessa janela o Oráculo só observa e não envia. Lido de HORA_INICIO, HORA_FIM e HORA_FIM_FDS do oraculo/.env.'],
    ['Pausa por risco (frio)', v('RISCO_LIMITE_FRIO'), 'Nível de risco do número a partir do qual só o contato frio para.'],
    ['Pausa por risco (total)', v('RISCO_LIMITE_TOTAL'), 'Nível de risco a partir do qual nenhum envio sai.'],
    ['Tempo de espera depois da pausa', v('RISCO_COOLDOWN_MIN', ' min'), 'Tempo mínimo antes de voltar a enviar depois de uma pausa por risco.'],
  ];
  const tabelaGuardas = ui.tabela([
    { rotulo: 'Guarda', valor: g => h`<b>${g[0]}</b>` },
    { rotulo: 'Valor', valor: g => g[1] },
    { rotulo: 'O que faz', valor: g => g[2] },
  ], guardas, { vazio: 'Sem guardas para mostrar.' });
  const passos = [
    'Antes de tudo: se o número está em pausa por risco total, o Oráculo não envia nada.',
    'Espera o tempo mínimo desde a última mensagem do lead.',
    'Confere o ritmo: teto por hora e por conversa no dia.',
    'Se alguém da equipe respondeu a conversa há pouco, fica quieto.',
    'Confere a janela de horário de envio.',
    'Decide: responder, aguardar ou passar para humano. Registra a decisão no log.',
    'Envia com intervalo entre as mensagens e atualiza o CRM.',
  ];
  return h`<div class="grade g2">
    ${ui.cartao('Regra de ouro', h`<p class="at-texto">Preço só para lead quente. Nunca passar preço para quem não está quente. Nunca prometer resultado.</p>${ui.comoContamos('regra das conversas comerciais do David (ESCOPO.md). Vale para toda resposta do Oráculo.')}`)}
    ${ui.cartao('Estado agora', h`<div class="at-selos">${ui.selo(est.rotulo, est.tom === 'ok' ? 'ok' : est.tom === 'erro' ? 'erro' : est.tom === 'morno' ? 'morno' : 'info')}</div><p class="sub">${est.detalhe}</p>${ui.comoContamos('lido dos arquivos do Oráculo (estado.json e log), sem consultar o CRM.')}`)}
  </div>
  ${ui.cartao('Guardas', h`${tabelaGuardas}${ui.comoContamos('valores lidos do .env do Oráculo (só chaves que não são sensíveis). Quando a chave não está no .env, vale o padrão do código do Oráculo.')}`, { sub: 'Limites do Oráculo' })}
  <div class="grade g2">
    ${ui.cartao('Passa para humano quando', h`<ul class="at-lista-simples"><li>O lead pede uma pessoa: a decisão do Oráculo vira "humano".</li><li>Alguém da equipe já respondeu a conversa no chat dentro do prazo de humano ativo.</li></ul>`)}
    ${ui.cartao('Fluxo de cada mensagem', h`<ol class="at-fluxo">${passos.map(p => h`<li>${p}</li>`)}</ol>`, { sub: 'Ordem de checagem do Oráculo' })}
  </div>`;
}
