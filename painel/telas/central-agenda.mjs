// Tela /central/agenda — agenda de todos os closers lado a lado, com os horários livres para agendar.
import * as ui from '../lib/ui.mjs';
import * as C from '../lib/telas/central.mjs';
import * as V from '../lib/telas/central-ui.mjs';

const ABAS = [{ id: 'semana', rotulo: 'Semana (grade)' }, { id: 'livres', rotulo: 'Horários livres' }, { id: 'ocupacao', rotulo: 'Ocupação por closer' }];

export async function tela(ctx) {
  const D = await C.carregar(ctx.agora), G = D.grade, hoje = C.diaSP(ctx.agora);
  const aba = ui.abaAtual(ctx.query, ABAS);
  const diaSel = G.dias.includes(ctx.query.dia) ? ctx.query.dia : null;
  const nomeDia = d => { const x = new Date(d + 'T12:00:00-03:00'); return `${d === hoje ? 'Hoje · ' : ''}${ui.fmtExtenso(x)}`; };
  const agendaveis = new Set(C.CFG.closersAgenda.map(C.norm));
  let corpo;
  if (aba === 'semana') {
    const dias = diaSel ? [diaSel] : G.dias;
    corpo = ui.h`${ui.filtros('/central/agenda', ctx.query, [{ id: '', rotulo: 'Todos os dias' }, ...G.dias.map(d => ({ id: d, rotulo: d === hoje ? 'Hoje' : ui.fmtDia(new Date(d + 'T12:00:00-03:00')) }))], { nome: 'dia' })}
    ${V.legenda()}
    ${dias.map(d => ui.cartao(nomeDia(d), ui.h`<div class="tabela-rolar"><table class="agenda-central"><thead><tr><th>Hora</th>${G.pessoas.map(p => ui.h`<th class="${agendaveis.has(C.norm(p)) ? 'agendavel' : ''}">${p}</th>`)}</tr></thead><tbody>
      ${G.horarios.map(h => ui.h`<tr><th>${h}</th>${G.pessoas.map(p => { const c = G.celulas[`${d}|${h}|${p}`]; return ui.h`<td class="cel-${c.estado}">${c.reunioes.length ? c.reunioes.map(V.chip) : (c.continua || []).length ? ui.h`<small class="mudo">↳ ${c.continua.map(r => r.lead).join(', ')} (até ${c.continua.map(r => ui.fmtHora(new Date(r.quando.getTime() + C.CFG.duracaoMin * 6e4))).join(', ')})</small>` : c.estado === 'google' ? ui.h`<small class="google">🔒 compromisso no Google</small>` : c.estado === 'livre' ? (agendaveis.has(C.norm(p)) ? ui.h`<span class="livre">livre</span>` : '') : ''}</td>`; })}</tr>`)}
    </tbody></table></div>`, { sub: `${G.livres.filter(l => l.dia === d).length} horário(s) com closer livre` }))}
    ${ui.comoContamos(`cada linha é um horário de ${C.CFG.slotMin} min (sem ${C.CFG.semHora.map(x => x + 'h').join(', ')}, como no Oráculo). Cada reunião dura ${C.CFG.duracaoMin} min, sem intervalo: a das 13:20 aparece na linha das 13:00 e também ocupa a das 14:00. "livre" só aparece para quem recebe reunião nova (${C.CFG.closersAgenda.join(', ')}); as outras colunas vêm do MULTICALENDÁRIO da planilha. Canceladas não ocupam. 🔒 = compromisso no Google Agenda do closer (lido pelo Oráculo, sem o título). Cinza = horário que já passou. Vermelho = duas reuniões no mesmo horário.`)}`;
  } else if (aba === 'livres') {
    const porDia = G.dias.map(d => ({ d, ls: G.livres.filter(l => l.dia === d) }));
    corpo = ui.h`<div class="grade g3">${porDia.map(x => ui.cartao(nomeDia(x.d), x.ls.length ? ui.h`<ul class="livres-central">${x.ls.map(l => ui.h`<li><b>${l.hora}</b> <span>${l.closers.join(', ')}</span></li>`)}</ul>` : ui.vazio('Sem horário livre.'), { sub: `${x.ls.length} horário(s)` }))}</div>
    ${ui.comoContamos(`horários futuros, de ${C.CFG.horaIni}h às ${C.CFG.horaFim}h, em que pelo menos um de ${C.CFG.closersAgenda.join(', ')} está sem reunião. Ao lado, quem está livre.`)}`;
  } else {
    const linhas = G.pessoas.map(p => ({ p, dias: G.dias.map(d => G.ocupacao[p]?.[d] || { ocupados: 0, livres: 0 }) }));
    corpo = ui.h`${ui.cartao('Reuniões e horários livres por dia', ui.tabela([
      { rotulo: 'Closer', valor: l => ui.h`<b>${l.p}</b>` },
      ...G.dias.map((d, i) => ({ rotulo: d === hoje ? 'Hoje' : ui.fmtDia(new Date(d + 'T12:00:00-03:00')), valor: l => ui.h`<span class="ocup"><b>${l.dias[i].ocupados}</b> reun.${l.dias[i].google ? ui.h` · 🔒 ${l.dias[i].google}` : ''}${agendaveis.has(C.norm(l.p)) ? ui.h` · <span class="livre">${l.dias[i].livres} livres</span>` : ''}</span>` })),
      { rotulo: 'Total', valor: l => ui.h`<b>${l.dias.reduce((s, x) => s + x.ocupados, 0)}</b>`, classe: 'direita' },
    ], linhas))}${ui.comoContamos('reuniões não canceladas por closer e dia; livres = horários futuros sem reunião (só para quem recebe reunião nova).')}`;
  }
  return { titulo: 'Agenda dos closers', html: ui.h`${ui.cabecalho({ titulo: 'Agenda dos closers', sub: `Todos os closers lado a lado nos próximos ${C.CFG.dias} dias úteis, com os horários livres para agendar.` })}${V.fonte(D)}${D.google.t ? ui.h`<p class="mudo pequeno">Google Agenda lido ${ui.haQuanto(D.google.t)}: ${Object.entries(D.google.status).map(([n, st]) => `${n} ${st === 'ok' ? '✓' : st === 'nao_conectado' ? '(não conectou o Google no CRM)' : '(erro)'}`).join(' · ')}</p>` : ''}${ui.abas('/central/agenda', ABAS, aba)}${corpo}` };
}
