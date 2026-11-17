// Tela /central/reunioes — todas as reuniões, por closer e por quem agendou, com filtros.
import * as ui from '../lib/ui.mjs';
import * as C from '../lib/telas/central.mjs';
import * as V from '../lib/telas/central-ui.mjs';

const ABAS = [{ id: 'closer', rotulo: 'Por closer' }, { id: 'agendou', rotulo: 'Por quem agendou' }, { id: 'lista', rotulo: 'Lista' }];

export async function tela(ctx) {
  const D = await C.carregar(ctx.agora), q = ctx.query, aba = ui.abaAtual(q, ABAS);
  const periodo = V.PERIODOS.some(p => p.id === q.p) ? q.p : '30';
  let rs = C.noPeriodo(D.reunioes, periodo, ctx.agora);
  const closers = [...new Set(rs.map(r => r.closer).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  if (q.closer) rs = rs.filter(r => r.closer === q.closer);
  if (q.origem) rs = rs.filter(r => r.origem === q.origem);
  if (q.status) rs = rs.filter(r => r.status === q.status);
  const T = C.totais(rs, ctx.agora);
  const sel = (nome, rot, opcoes) => ui.h`<label class="sel-central">${rot} <select name="${nome}"><option value="">Todos</option>${opcoes.map(([v, t]) => ui.h`<option value="${v}" ${q[nome] === v ? ui.cru('selected') : ''}>${t}</option>`)}</select></label>`;
  const form = ui.h`<form method="get" action="/central/reunioes" class="linha form-central"><input type="hidden" name="aba" value="${aba}"><input type="hidden" name="p" value="${periodo}">
    ${sel('closer', 'Closer', closers.map(c => [c, c]))}${sel('origem', 'Origem', Object.entries(C.ORIGEM_ROTULO))}${sel('status', 'Status', Object.entries(C.STATUS_ROTULO))}<button type="submit" class="botao">Filtrar</button></form>`;
  let corpo;
  if (aba === 'closer') corpo = ui.cartao('Por closer', ui.h`${V.tabelaPessoas(C.porChave(rs, r => r.closer, ctx.agora), 'Closer')}${ui.comoContamos('closer = responsável pela reunião no CRM. Qualificadas = resultado começa com "Qualificado" ou "Parcialmente qualificado". Comparecimento = realizadas ÷ (realizadas + não compareceu).')}`);
  else if (aba === 'agendou') corpo = ui.h`${ui.cartao('Por origem', V.tabelaPessoas(C.porChave(rs, r => C.ORIGEM_ROTULO[r.origem], ctx.agora), 'Origem'))}${ui.cartao('Por quem agendou', ui.h`${V.tabelaPessoas(C.porChave(rs, r => r.agendadoPor || '(sem registro)', ctx.agora), 'Quem agendou')}${ui.comoContamos('coluna "Agendado por" do CRM (aba REUNIÕES AGENDADAS) e "Quem agendou" da aba AGENDA · PONTO ZERO.')}`)}`;
  else corpo = ui.cartao('Reuniões', V.tabelaReunioes([...rs].sort((a, b) => b.quando - a.quando).slice(0, 300)), { sub: `${ui.num(rs.length)} no filtro${rs.length > 300 ? ' (mostrando as 300 mais recentes)' : ''}` });
  return { titulo: 'Reuniões', html: ui.h`${ui.cabecalho({ titulo: 'Reuniões', sub: 'Cada reunião com closer, horário, quem agendou, status, etapa do CRM e resultado.' })}${V.fonte(D)}
    ${ui.filtros('/central/reunioes', q, V.PERIODOS.map(p => ({ ...p, id: p.id || 'tudo' })), { nome: 'p' })}${form}
    ${ui.grade(5, [
      ui.kpi({ rotulo: 'Marcadas', valor: ui.num(T.marcadas), como: 'reuniões no período e filtros escolhidos, pela data da reunião.', icone: 'calendario', destaque: true }),
      ui.kpi({ rotulo: 'Realizadas', valor: ui.num(T.realizadas), como: 'status realizada no CRM e sem marca de não comparecimento no resultado.', icone: 'check' }),
      ui.kpi({ rotulo: 'Não compareceu', valor: ui.num(T.noShow), como: 'resultado começa com "[No Show]", "NO SHOW" ou "não compareceu".', icone: 'alerta' }),
      ui.kpi({ rotulo: 'Comparecimento', valor: V.pct(T.comparecimento), como: 'realizadas ÷ (realizadas + não compareceu).', icone: 'pessoas' }),
      ui.kpi({ rotulo: 'Pendentes futuras', valor: ui.num(T.futuras), como: 'reuniões pendentes com data depois de agora.', icone: 'relogio' }),
    ])}
    ${ui.abas('/central/reunioes', ABAS, aba)}${corpo}` };
}
