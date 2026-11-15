// Tela /indicadores — Indicadores e rituais. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Indicadores: seção 10 do plano. Números: CRM, só leitura, com cache. O que não dá para medir aparece como "a medir".
import * as ui from '../lib/ui.mjs';
import * as ind from '../lib/telas/indicadores.mjs';

const TITULO = 'Indicadores';

function quadro(linhas) {
  return ui.tabela([
    { rotulo: 'Indicador', valor: l => ui.h`<b>${l.nome}</b>` },
    { rotulo: 'Hoje no CRM', valor: l => l.valor == null ? ui.selo('a medir', 'neutro') : l.valor, classe: 'num' },
    { rotulo: 'Linha de base', valor: l => l.base || '—' },
    { rotulo: 'Meta sugerida', valor: l => l.meta || '—' },
    { rotulo: 'Como contamos', valor: l => l.como || '—', classe: 'como-celula' },
  ], linhas, { vazio: 'Nenhum indicador neste ritual.' });
}

function quadroClosers(lista, diferenca, vendedores = []) {
  if (!lista.length) return ui.vazio('Nenhuma reunião nos últimos 7 dias.');
  return ui.h`${ui.tabela([
    { rotulo: 'Closer', valor: c => c.closer },
    { rotulo: 'Marcadas (7 dias)', valor: c => ui.num(c.marcadas), classe: 'num' },
    { rotulo: 'Feitas (7 dias)', valor: c => ui.num(c.feitas), classe: 'num' },
    { rotulo: 'Faltas (7 dias)', valor: c => ui.num(c.faltas), classe: 'num' },
  ], lista)}
  ${diferenca == null ? '' : ui.comoContamos(`diferença entre o closer que mais marcou e o que menos marcou, entre os vendedores (${vendedores.join(', ')}): ${ui.num(diferenca)} reuniões (meta do plano: até 2).`)}`;
}

export async function tela(ctx) {
  const cab = ui.cabecalho({ titulo: TITULO, sub: 'O que olhar todo dia, toda semana e todo mês, com o número atual do CRM ao lado de cada indicador que dá para medir.' });
  let n;
  try { n = await ind.indicadores(); }
  catch (e) {
    console.error('[indicadores] CRM:', e.message);
    return { titulo: TITULO, html: ui.h`${cab}${ui.aviso('O CRM não respondeu agora. Os números voltam quando ele responder. Os indicadores abaixo seguem como referência.', 'erro')}`, };
  }

  const cartaoSemana = ui.cartao('Toda semana', ui.h`${quadro(n.semana)}${quadroClosers(n.closers, n.diferencaTrio, n.vendedores)}`, {
    sub: '30 minutos, segunda-feira, David e os closers. Taxa de falta, reuniões por closer e receita da semana.',
  });

  return {
    titulo: TITULO,
    html: ui.h`${cab}
      ${ui.aviso('Taxa sobre decididos muda quando o time baixa estoque. Por isso a conta usa ganho sobre criados, em grupos com mais de 30 dias.', 'info')}
      ${ui.cartao('Todo dia', quadro(n.dia), { sub: 'Por aviso automático às 9h, 10 minutos. O número pessoal do David recebe um resumo e os alertas de lead quente e pagamento.' })}
      ${cartaoSemana}
      ${ui.cartao('Todo mês', quadro(n.mes), { sub: 'Primeiro dia útil. Mês atual, em Brasília. Metas são sugestões sobre seis meses de história.' })}
      ${ui.comoContamos(`números calculados agora, às ${ui.fmtHora(n.geradoEm)} (Brasília), com cache de 1 a 5 minutos. "A medir" = o indicador existe no plano, mas o painel ainda não lê o dado necessário; o motivo está na coluna Como contamos.`)}`,
  };
}
