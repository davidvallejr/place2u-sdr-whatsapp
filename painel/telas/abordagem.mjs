// Tela /abordagem — Abordagem ativa. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Lê arquivos do Oráculo (estado.json, fila.csv, fila-40k.csv) e, só para o tamanho das filas do Pipeline Review, o CRM (leitura). Nada aqui envia mensagem.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as C from '../lib/telas/canais.mjs';

const TOM_STATUS = { enviado: 'ok', pulado: 'neutro', erro: 'erro', pendente: 'info', enviando: 'morno' };
const ROTULO_STATUS = { enviado: 'enviado', pulado: 'pulado', erro: 'falhou', pendente: 'pendente', enviando: 'enviando' };
const telefoneFinal = t => (t ? '•••• ' + String(t).slice(-4) : '—');

export async function tela(ctx) {
  const agora = ctx.agora || new Date();
  const estado = oraculo.estado(), pausa = oraculo.pausas(), cfg = C.configFrio();
  const hoje = oraculo.diaSP(agora), dow = C.diaSemanaSP(agora);
  const fim = dow === 0 || dow === 6;
  const d = estado.disparo_inscritos?.[hoje] || null;
  const fila = oraculo.fila(), fila40k = oraculo.fila40k();
  const disparos = estado.disparos || {};
  const optout = Object.entries(estado.optout || {}).map(([tel, v]) => ({ tel, ...v })).sort((a, b) => String(b.t).localeCompare(String(a.t)));
  const agenda = d?.agenda || [];
  const enviados = agenda.filter(s => s.status === 'enviado').length, pulados = agenda.filter(s => s.status === 'pulado').length;
  const erros = agenda.filter(s => s.status === 'erro').length, pendentes = agenda.filter(s => s.status === 'pendente').length;
  const { usados, reservados, livre: restante } = C.tetoFrioDoDia(hoje, estado);

  // situação de cada perdido da fila e da fila 40k, pela memória do Oráculo (estado.disparos)
  const situacao = tel => {
    const x = disparos[C.telNorm(tel)];
    if (!x) return { chave: 'pendentes', texto: 'pendente', tom: 'info' };
    if (x.pulado) return { chave: 'pulados', texto: 'pulado: ' + String(x.pulado).slice(0, 80), tom: 'neutro' };
    return { chave: 'abordados', texto: 'abordado ' + ui.haQuanto(x.t, agora), tom: 'ok' };
  };
  const filaSit = fila.map(l => ({ ...l, sit: situacao(l.Telefone) }));
  const filaSit40k = fila40k.map(l => ({ ...l, sit: situacao(l.Telefone) }));
  const contaSit = (lista, k) => lista.filter(x => x.sit.chave === k).length;

  const abas = [
    { id: 'hoje', rotulo: 'Disparo de hoje' },
    { id: 'perdidos', rotulo: 'Fila de perdidos', n: fila.length },
    { id: 'quarenta', rotulo: 'Fila 40k', n: fila40k.length },
    { id: 'saida', rotulo: 'Pedidos de saída', n: optout.length },
  ];
  const atual = ui.abaAtual(ctx.query, abas);

  const avisos = [];
  if (fim) avisos.push(ui.aviso(`Hoje é ${ui.fmtExtenso(agora)}. O Oráculo só dispara de segunda a sexta, 9h às 18h (Brasília). Por isso o disparo de hoje não sai.`, 'info'));
  if (pausa.pausadoAbordagem) avisos.push(ui.aviso(`Abordagem fria pausada${pausa.abordagemAte ? ' até ' + ui.fmtDataHora(pausa.abordagemAte) : ''} (arquivo PAUSADO-ABORDAGEM na pasta do Oráculo).`, 'alerta'));
  if (d?.pausado) avisos.push(ui.aviso(`Disparo de hoje pausado: ${d.pausado}.`, 'alerta'));

  const cabecalho = ui.cabecalho({
    titulo: 'Abordagem ativa',
    sub: 'O contato frio do dia, dentro do teto, só pelo número frio. Nada sai daqui: a tela só mostra o que o Oráculo já fez e o que vai fazer.',
  });

  let corpo;
  if (atual === 'hoje') {
    const cardsHoje = [
      ui.kpi({ rotulo: 'Alvo do dia', valor: d ? ui.num(d.alvo) : '—', destaque: !!d, icone: 'alvo', como: d ? `sorteio entre ${cfg.inscMin} e ${cfg.inscMax} inscritos por dia (DISPARO_INSCRITOS_MIN e MAX); ${d.aquecendo ? 'número frio ainda aquecendo: o sorteio foi cortado pela metade do excedente' : 'número frio já aquecido: sem corte'}.` : `sai no plano do dia, na primeira rodada útil (DISPARO_INSCRITOS_MIN = ${cfg.inscMin}, MAX = ${cfg.inscMax}).` }),
      ui.kpi({ rotulo: 'Elegíveis', valor: d ? ui.num(d.disponiveis) : '—', icone: 'pessoas', como: 'inscritos da Caixa de Leads dos últimos ' + cfg.inscDias + ' dias, sem contato, sem negócio e sem conversa, na hora da montagem do plano.' }),
      ui.kpi({ rotulo: 'Enviados hoje', valor: ui.num(enviados), icone: 'enviar', destaque: enviados > 0, como: 'horários do plano de hoje com status enviado.' }),
      ui.kpi({ rotulo: 'Pulados hoje', valor: ui.num(pulados), icone: 'alerta', como: 'horários que a checagem do CRM ou a geração reprovou; o motivo está na tabela.' }),
    ];
    const cardsExtra = [
      ui.kpi({ rotulo: 'Pendentes hoje', valor: ui.num(pendentes), icone: 'relogio', como: 'horários que ainda não chegaram (contam como reservados do teto).' }),
      ui.kpi({ rotulo: 'Aquecimento', valor: d ? (d.aquecendo ? 'Sim' : 'Não') : '—', icone: 'relogio', como: 'número frio com menos de ' + cfg.aquecimentoDias + ' dias: alvo reduzido (WARMUP_DIAS). Lido do plano gravado hoje.' }),
      ui.kpi({ rotulo: 'Janela de envio', valor: '9h–18h', icone: 'relogio', como: 'seg a sex, Brasília; os horários saem espaçados entre ' + cfg.gapMin + ' e ' + cfg.gapMax + ' min.' }),
    ];
    const semPlano = !d ? ui.aviso(fim ? 'Sem plano: fim de semana. O plano do dia sai na primeira rodada de segunda a sexta, 9h.' : 'Ainda não há plano para hoje. O Oráculo monta o plano na primeira rodada do dia útil, às 9h, e grava aqui.', 'info') : '';
    const teto = ui.cartao('Teto frio do dia', ui.h`${ui.barras([
        { rotulo: 'Já usado (disparo, boas-vindas e campanha de reengajar, sem os pulados)', valor: usados },
        { rotulo: 'Reservado (horários pendentes de hoje)', valor: reservados },
        { rotulo: 'Ainda livre', valor: restante, destino: true },
      ], { vazio: 'Sem dados.' })}${ui.comoContamos(`teto = o menor entre DISPARO_MAX_DIA e DISPARO_INSCRITOS_MAX (aqui ${cfg.teto}). Usado = primeiros contatos de hoje, sem os pulados: disparo de inscritos, fila de perdidos, fila 40k, boas-vindas a lead novo e campanha de reengajar. Todos dividem esse mesmo teto; as boas-vindas saem mesmo com o teto cheio, por isso o usado pode passar do teto. Livre = teto − usado − reservado (nunca abaixo de zero). É a mesma conta da tela Indicadores.`)}`, { sub: 'Número frio, só celular, 5 a 10 por dia' });
    const tabelaAgenda = ui.tabela([
      { rotulo: 'Horário', valor: s => s.hora || '—' },
      { rotulo: 'Lead', valor: s => ui.h`<b>${s.lead?.nome || '—'}</b><br><span class="sub">${telefoneFinal(s.lead?.tel)}</span>` },
      { rotulo: 'Cadastro', valor: s => (s.lead?.cadastro ? ui.fmtData(s.lead.cadastro) : '—') },
      { rotulo: 'Status', valor: s => ui.selo(ROTULO_STATUS[s.status] || s.status || '—', TOM_STATUS[s.status] || 'neutro') },
      { rotulo: 'Motivo / erro', valor: s => s.motivo || (s.reposicao ? 'entrou da reserva' : '') },
    ], agenda.slice().sort((a, b) => String(a.hora).localeCompare(String(b.hora))), { vazio: d ? 'Plano de hoje sem horários.' : 'Sem plano para hoje.' });
    const hist = Array.from({ length: 7 }, (_, i) => C.diaAtras(i, agora)).map(dia => {
      const p = estado.disparo_inscritos?.[dia]; if (!p) return null;
      const ag = p.agenda || [];
      return { dia, alvo: p.alvo, disponiveis: p.disponiveis, enviados: ag.filter(s => s.status === 'enviado').length, pulados: ag.filter(s => s.status === 'pulado').length, erros: ag.filter(s => s.status === 'erro').length, pausado: p.pausado };
    }).filter(Boolean);
    const tabelaHist = ui.tabela([
      { rotulo: 'Dia', valor: h => ui.fmtData(h.dia + 'T12:00:00-03:00') },
      { rotulo: 'Alvo', valor: h => ui.num(h.alvo) },
      { rotulo: 'Elegíveis', valor: h => ui.num(h.disponiveis) },
      { rotulo: 'Enviados', valor: h => ui.num(h.enviados) },
      { rotulo: 'Pulados', valor: h => ui.num(h.pulados) },
      { rotulo: 'Falhas', valor: h => ui.num(h.erros) },
      { rotulo: 'Parado', valor: h => h.pausado || '—' },
    ], hist, { vazio: 'Nenhum plano gravado nos últimos 7 dias.' });
    corpo = ui.h`${semPlano}${ui.grade(4, cardsHoje, 'kpis')}${ui.grade(3, cardsExtra, 'kpis')}${teto}
      ${ui.cartao('Disparo de hoje, horário por horário', tabelaAgenda, { sub: 'Lead, cadastro, status e motivo do pulo' })}
      ${ui.cartao('Últimos 7 dias', ui.h`${tabelaHist}${ui.comoContamos('um dia aparece se o Oráculo gravou o plano dele. Enviados, pulados e falhas contam os horários com o status daquele dia; elegíveis é o número na hora da montagem.')}`)}`;
  } else if (atual === 'perdidos' || atual === 'quarenta') {
    const lista = atual === 'perdidos' ? filaSit : filaSit40k;
    const filtro = [
      { id: '', rotulo: 'Todos', n: lista.length },
      { id: 'pendentes', rotulo: 'Pendentes', n: contaSit(lista, 'pendentes') },
      { id: 'abordados', rotulo: 'Já abordados', n: contaSit(lista, 'abordados') },
      { id: 'pulados', rotulo: 'Pulados', n: contaSit(lista, 'pulados') },
    ];
    const f = (ctx.query?.f || '');
    const visiveis = f ? lista.filter(x => x.sit.chave === f) : lista;
    const base = atual === 'perdidos' ? ui.h`${ui.grade(4, [
        ui.kpi({ rotulo: 'Na fila de perdidos', valor: ui.num(fila.length), icone: 'lista', como: 'linhas do arquivo oraculo/fila.csv (perdidos com planilha da campanha de Black Friday).' }),
        ui.kpi({ rotulo: 'Já abordados', valor: ui.num(contaSit(filaSit, 'abordados')), icone: 'check', como: 'telefone com registro em estado.disparos (o Oráculo já mandou o primeiro contato), sem pulo.' }),
        ui.kpi({ rotulo: 'Pulados', valor: ui.num(contaSit(filaSit, 'pulados')), icone: 'alerta', como: 'telefone com registro de pulo (conversa aberta, erro de número ou outro motivo).' }),
        ui.kpi({ rotulo: 'Pendentes', valor: ui.num(contaSit(filaSit, 'pendentes')), icone: 'relogio', como: 'na fila e sem nenhum registro no Oráculo. Entram no teto frio na ordem do arquivo.' }),
      ], 'kpis')}`
      : ui.h`${ui.grade(4, [
        ui.kpi({ rotulo: 'Na fila 40k', valor: ui.num(fila40k.length), icone: 'lista', como: 'linhas de oraculo/fila-40k.csv: perdidos com faturamento acima de R$ 40 mil, sem negócio ganho.' }),
        ui.kpi({ rotulo: 'Já abordados', valor: ui.num(contaSit(filaSit40k, 'abordados')), icone: 'check', como: 'telefone com registro em estado.disparos.' }),
        ui.kpi({ rotulo: 'Lote por rodada', valor: ui.num(cfg.fila40kLote), icone: 'mais', como: `FILA40K_LOTE. Intervalo mínimo entre lotes: ${cfg.fila40kIntervalo} min. Só roda com o teto livre.` }),
        ui.kpi({ rotulo: 'Pendentes', valor: ui.num(contaSit(filaSit40k, 'pendentes')), icone: 'relogio', como: 'na fila e sem registro no Oráculo.' }),
      ], 'kpis')}`;
    const tabela = ui.tabela([
      { rotulo: 'Nome', valor: l => ui.h`<b>${l.Nome || '—'}</b>${l.Empresa ? ui.h`<br><span class="sub">${l.Empresa}</span>` : ''}` },
      { rotulo: 'Telefone', valor: l => telefoneFinal(l.Telefone) },
      { rotulo: atual === 'perdidos' ? 'Motivo da perda' : 'Status na planilha', valor: l => atual === 'perdidos' ? (l['Motivo da perda'] || '—') : (l.Status || '—') },
      { rotulo: 'Situação no Oráculo', valor: l => ui.selo(l.sit.texto, l.sit.tom) },
    ], visiveis.slice(0, 300), { vazio: f ? 'Nenhum lead com esse filtro.' : 'Lista vazia: o arquivo não existe ou não tem linhas.' });
    corpo = ui.h`${base}${ui.filtros('/abordagem', ctx.query, filtro)}${ui.cartao(atual === 'perdidos' ? 'Fila de perdidos' : 'Fila 40k', ui.h`${tabela}${ui.comoContamos(`situação lida de estado.disparos pelo telefone (55 + DDD + número). Mostra até 300 linhas de ${visiveis.length}. ${atual === 'perdidos' ? 'Ordem = ordem do arquivo oraculo/fila.csv.' : 'Ordem = ordem do arquivo oraculo/fila-40k.csv.'}`)}`, { sub: 'Telefone mascarado; o nome completo fica no arquivo' })}`;
  } else if (atual === 'saida') {
    corpo = ui.h`${ui.grade(2, [
        ui.kpi({ rotulo: 'Pedidos de saída', valor: ui.num(optout.length), icone: 'sair', destaque: optout.length > 0, como: 'telefones em estado.optout: pediram para parar. Nenhum envio proativo vai para eles.' }),
        ui.kpi({ rotulo: 'Último pedido', valor: optout[0] ? ui.haQuanto(optout[0].t, agora) : '—', icone: 'relogio', como: 'o registro mais recente de estado.optout.' }),
      ], 'kpis')}${ui.cartao('Quem pediu para sair', ui.h`${ui.tabela([
        { rotulo: 'Quando', valor: o => ui.fmtDataHora(o.t) },
        { rotulo: 'Telefone', valor: o => telefoneFinal(o.tel) },
        { rotulo: 'O que a pessoa escreveu', valor: o => o.texto || '—' },
      ], optout, { vazio: 'Ninguém pediu para sair até agora.' })}${ui.comoContamos('estado.optout guarda a data e o trecho da mensagem que disparou a parada. Para reativar um número por engano, o Oráculo exige tirar o telefone de optout no estado.json.')}`, { sub: 'Regra: nenhum envio proativo para estes números' })}`;
  }

  // filas do Pipeline Review ligadas a esta tela
  const filasPipe = atual === 'hoje' ? await C.cartaoFilas('Filas do Pipeline Review ligadas à abordagem', C.FILAS_ABORDAGEM, { sub: 'Quem: SDR David (WhatsApp) e, onde couber, e-mail' }) : '';

  const html = ui.h`${cabecalho}${avisos}${ui.abas('/abordagem', abas, atual)}${corpo}${filasPipe}`;
  return { titulo: 'Abordagem ativa', html };
}
