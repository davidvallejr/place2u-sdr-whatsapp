// Tela / — Central de comando (dados da planilha). Hoje, semana, horários livres, alertas e funil num lugar só.
import * as ui from '../lib/ui.mjs';
import * as C from '../lib/telas/central.mjs';
import * as V from '../lib/telas/central-ui.mjs';
import * as VR from '../lib/telas/vendas-oraculo.mjs';

export async function tela(ctx) {
  const D = await C.carregar(ctx.agora), hoje = C.diaSP(ctx.agora), agora = ctx.agora;
  const rHoje = D.reunioes.filter(r => r.dia === hoje && r.status !== 'cancelada');
  const semana = C.noPeriodo(D.reunioes, 'semana', agora).filter(r => r.status !== 'cancelada');
  const futuras = D.reunioes.filter(r => r.quando > agora && r.status === 'pendente');
  const amanha = C.diasAgenda(new Date(agora.getTime() + 864e5), 1)[0];
  const naoConf = futuras.filter(r => r.dia === amanha && r.confirmacao?.naoConfirmada);
  const remarcar = futuras.filter(r => r.confirmacao?.remarcacao);
  const conflitos = Object.entries(D.grade.celulas).filter(([, c]) => c.estado === 'conflito');
  const ult30 = C.totais(C.noPeriodo(D.reunioes, '30', agora).filter(r => r.quando <= agora), agora);
  const ia = D.reunioes.filter(r => r.origem === 'ia');
  const livresHoje = D.grade.livres.filter(l => l.dia === hoje).length, livres5 = D.grade.livres.length;
  const porCloserHoje = D.pessoas.map(p => ({ p, rs: rHoje.filter(r => C.norm(r.closer) === C.norm(p)).sort((a, b) => a.quando - b.quando) })).filter(x => x.rs.length);
  return {
    titulo: 'Central de comando',
    html: ui.h`${ui.cabecalho({ titulo: 'Central de comando', sub: `${ui.fmtExtenso(agora)} · reuniões, agenda dos closers, etapas do CRM e resultados do SDR David`, acoes: ui.h`${ui.botao('Agenda dos closers', '/central/agenda', { primario: true, icone: 'calendario' })} ${ui.botao('Reuniões', '/central/reunioes', { icone: 'lista' })}` })}
    ${V.fonte(D)}
    ${await ui.bloco('Resultado do SDR IA (CRM ao vivo)', async () => ui.cartao('Resultado do SDR IA em R$', V.kpisResultadoIA(await VR.carregar(), { compacto: true }), { sub: 'CRM ao vivo', acao: ui.botao('Detalhes', '/central/david') }))}
    ${ui.grade(4, [
      ui.kpi({ rotulo: 'Reuniões hoje', valor: ui.num(rHoje.length), como: 'reuniões com data de hoje na planilha, sem as canceladas (pendentes, realizadas e não compareceu).', icone: 'calendario', destaque: true, sub: `${rHoje.filter(r => r.status === 'realizada').length} realizadas · ${rHoje.filter(r => r.status === 'pendente').length} pendentes` }),
      ui.kpi({ rotulo: 'Próximos 5 dias úteis', valor: ui.num(semana.length), como: 'reuniões não canceladas de hoje até o 5º dia útil.', icone: 'relogio', sub: `${futuras.length} pendentes no futuro` }),
      ui.kpi({ rotulo: 'Horários livres', valor: ui.num(livres5), como: `horários de ${C.CFG.slotMin} min, das ${C.CFG.horaIni}h às ${C.CFG.horaFim}h, em que pelo menos um closer (${C.CFG.closersAgenda.join(', ')}) está sem reunião, nos próximos ${C.CFG.dias} dias úteis.`, icone: 'check', sub: `${livresHoje} ainda hoje` }),
      ui.kpi({ rotulo: 'Comparecimento (30 dias)', valor: V.pct(ult30.comparecimento), como: 'reuniões realizadas ÷ (realizadas + não compareceu), reuniões que já passaram nos últimos 30 dias.', icone: 'pessoas', sub: `${ult30.realizadas} realizadas · ${ult30.noShow} não compareceram` }),
    ])}
    ${(naoConf.length || remarcar.length || conflitos.length) ? ui.cartao('Atenção agora', ui.h`<ul class="alertas-central">
      ${naoConf.length ? ui.h`<li>⏳ <b>${naoConf.length}</b> reunião(ões) de amanhã ainda <b>não confirmadas</b>: ${naoConf.map(r => `${r.lead} (${r.hora}, ${r.closer})`).join(' · ')}</li>` : ''}
      ${remarcar.length ? ui.h`<li>🟠 <b>${remarcar.length}</b> lead(s) pediram <b>remarcação</b>: ${remarcar.map(r => `${r.lead} (${V.quando(r)}, ${r.closer})`).join(' · ')}</li>` : ''}
      ${conflitos.length ? ui.h`<li>⚠️ <b>${conflitos.length}</b> horário(s) com <b>duas reuniões</b> para o mesmo closer: ${conflitos.map(([k, c]) => `${k.split('|').slice(1).join(' ')} ${ui.fmtDia(new Date(k.split('|')[0] + 'T12:00:00-03:00'))}: ${c.reunioes.map(r => r.lead).join(' + ')}`).join(' · ')}</li>` : ''}
    </ul>`) : ''}
    <div class="grade g2">
      ${ui.cartao('Agenda de hoje por closer', porCloserHoje.length ? ui.h`<div class="hoje-central">${porCloserHoje.map(x => ui.h`<div><h3>${x.p} <span class="mudo pequeno">${x.rs.length}</span></h3>${x.rs.map(V.chip)}</div>`)}</div>` : ui.vazio('Nenhuma reunião hoje.'), { acao: ui.botao('Ver semana', '/central/agenda') })}
      ${ui.cartao('Próximos horários livres', D.grade.livres.length ? ui.tabela([
        { rotulo: 'Quando', valor: l => ui.h`<b class="nowrap">${l.dia === hoje ? 'Hoje' : ui.fmtExtenso(l.quando).split(',')[0]} ${ui.fmtDia(l.quando)} · ${l.hora}</b>` },
        { rotulo: 'Closers livres', valor: l => l.closers.join(', ') },
      ], D.grade.livres.slice(0, 10)) : ui.vazio('Sem horário livre nos próximos dias.'), { sub: 'para oferecer ao lead agora', acao: ui.botao('Todos', '/central/agenda?aba=livres') })}
    </div>
    <div class="grade g2">
      ${ui.cartao('Funil: em que etapa estão os leads com reunião', ui.h`${ui.barras(D.funil.etapas.map(e => ({ rotulo: e.etapa, valor: e.leads.length, destino: C.AVANCOU.has(e.etapa) })), { vazio: 'Sem etapa registrada.' })}${ui.comoContamos('etapa do CRM na última reunião de cada lead (um por telefone), aba AGENDA · PONTO ZERO, reuniões marcadas desde 13/11. Laranja = já está com o closer em negociação ou além.')}`, { acao: ui.botao('Funil completo', '/central/funil') })}
      ${ui.cartao('SDR David (IA)', ui.h`${ui.grade(3, [
        ui.numero({ valor: ui.num(ia.length), rotulo: 'reuniões marcadas' }),
        ui.numero({ valor: ui.num(ia.filter(r => r.status === 'realizada').length), rotulo: 'realizadas' }),
        ui.numero({ valor: ui.num(ia.filter(r => C.AVANCOU.has(r.etapa)).length), rotulo: 'em negociação ou além' }),
      ])}${ui.comoContamos('reuniões em que "Quem agendou" é o SDR David (IA) ou "Oráculo IA (David via WhatsApp)". Manual do David no CRM não entra aqui.')}`, { acao: ui.botao('Resultados do David', '/central/david') })}
    </div>`,
  };
}
