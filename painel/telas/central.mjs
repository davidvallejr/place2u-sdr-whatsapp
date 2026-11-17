// Tela / — Início. Simples: cinco números que importam (cada um abre o detalhe), o que precisa de atenção agora,
// a agenda de hoje e os próximos horários livres. Todo o resto fica em "Aprofundar" no menu.
import * as ui from '../lib/ui.mjs';
import * as C from '../lib/telas/central.mjs';
import * as V from '../lib/telas/central-ui.mjs';
import * as VR from '../lib/telas/vendas-oraculo.mjs';

export async function tela(ctx) {
  const D = await C.carregar(ctx.agora), agora = ctx.agora, hoje = C.diaSP(agora);
  const rHoje = D.reunioes.filter(r => r.dia === hoje && r.status !== 'cancelada');
  const ia7 = D.reunioes.filter(r => r.origem === 'ia' && r.marcadaEm && r.marcadaEm.getTime() > agora.getTime() - 7 * 864e5);
  const ult30 = C.totais(C.noPeriodo(D.reunioes, '30', agora).filter(r => r.quando <= agora), agora);
  const futuras = D.reunioes.filter(r => r.quando > agora && r.status === 'pendente');
  const amanha = C.diasAgenda(new Date(agora.getTime() + 864e5), 1)[0];
  const naoConf = futuras.filter(r => r.dia === amanha && r.confirmacao?.naoConfirmada), remarcar = futuras.filter(r => r.confirmacao?.remarcacao);
  const conflitos = Object.entries(D.grade.celulas).filter(([, c]) => c.estado === 'conflito');
  const reais = n => 'R$ ' + Math.round(n || 0).toLocaleString('pt-BR'); const lista = (rs, f) => rs.slice(0, 4).map(f).join(' · ') + (rs.length > 4 ? ` e mais ${rs.length - 4}` : '');
  let A = null; try { A = await VR.carregar(); } catch { /* CRM fora: o número de R$ some, o resto da tela segue */ }
  const porCloserHoje = D.pessoas.map(p => ({ p, rs: rHoje.filter(r => C.norm(r.closer) === C.norm(p)).sort((a, b) => a.quando - b.quando) })).filter(x => x.rs.length);
  const atencao = [
    naoConf.length && ui.h`<li>⏳ <b>${naoConf.length}</b> reunião(ões) de amanhã sem confirmação: ${lista(naoConf, r => `${r.lead} (${r.hora})`)}</li>`,
    remarcar.length && ui.h`<li>🟠 <b>${remarcar.length}</b> pediram para remarcar: ${lista(remarcar, r => `${r.lead} (${V.quando(r)})`)}</li>`,
    conflitos.length && ui.h`<li>⚠️ <b>${conflitos.length}</b> horário(s) com duas reuniões para o mesmo closer.</li>`,
  ].filter(Boolean);
  return {
    titulo: 'Início',
    html: ui.h`${ui.cabecalho({ titulo: 'Início', sub: `${ui.fmtExtenso(agora)} · o que importa hoje. Clique em qualquer número para aprofundar.` })}
    ${ui.grade(5, [
      ui.kpi({ rotulo: 'Reuniões hoje', valor: ui.num(rHoje.length), href: '/central/agenda', icone: 'calendario', sub: `${rHoje.filter(r => r.status === 'realizada').length} feitas · ${rHoje.filter(r => r.status === 'pendente').length} a fazer`, como: 'reuniões de hoje na planilha, sem as canceladas.' }),
      ui.kpi({ rotulo: 'Horários livres', valor: ui.num(D.grade.livres.length), href: '/central/agenda?aba=livres', icone: 'check', sub: `${D.grade.livres.filter(l => l.dia === hoje).length} ainda hoje`, como: `horários de 1 h nos próximos ${C.CFG.dias} dias úteis com pelo menos um closer sem reunião e sem compromisso no Google Agenda.` }),
      ui.kpi({ rotulo: 'Marcadas pelo Oráculo', valor: ui.num(ia7.length), href: '/central/david', icone: 'raio', destaque: true, sub: `últimos 7 dias · ${futuras.filter(r => r.origem === 'ia').length} por vir`, como: 'reuniões que o Oráculo marcou sozinho nos últimos 7 dias, pela data em que foram marcadas.' }),
      ui.kpi({ rotulo: 'Comparecimento', valor: V.pct(ult30.comparecimento), href: '/central/reunioes?aba=agendou', icone: 'pessoas', sub: `30 dias · ${ult30.noShow} faltaram`, como: 'realizadas ÷ (realizadas + não compareceu), reuniões dos últimos 30 dias que já passaram.' }),
      ui.kpi({ rotulo: 'Faturamento previsto', valor: A ? reais(A.totais.estimado) : '—', href: '/central/david', icone: 'dinheiro', sub: A ? `${reais(A.totais.valor)} já ganhos` : 'CRM sem resposta agora', como: 'ganhos que vieram do Oráculo + negócios dele em aberto ponderados pela probabilidade do CRM.' }),
    ])}
    ${atencao.length ? ui.cartao('Atenção agora', ui.h`<ul class="alertas-central">${atencao}</ul>`) : ''}
    <div class="grade g2">
      ${ui.cartao('Hoje por closer', porCloserHoje.length ? ui.h`<div class="hoje-central">${porCloserHoje.map(x => ui.h`<div><h3>${x.p} <span class="mudo pequeno">${x.rs.length}</span></h3>${x.rs.map(V.chip)}</div>`)}</div>` : ui.vazio('Nenhuma reunião hoje.'), { acao: ui.botao('Semana', '/central/agenda') })}
      ${ui.cartao('Próximos horários livres', D.grade.livres.length ? ui.tabela([
        { rotulo: 'Quando', valor: l => ui.h`<b class="nowrap">${l.dia === hoje ? 'Hoje' : ui.fmtExtenso(l.quando).split(',')[0]} ${ui.fmtDia(l.quando)} · ${l.hora}</b>` },
        { rotulo: 'Quem está livre', valor: l => l.closers.join(', ') },
      ], D.grade.livres.slice(0, 6)) : ui.vazio('Sem horário livre nos próximos dias.'), { acao: ui.botao('Todos', '/central/agenda?aba=livres') })}
    </div>
    ${V.fonte(D)}`,
  };
}
