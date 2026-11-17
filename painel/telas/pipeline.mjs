// Tela /pipeline — Pipeline Review. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Abas Como SDR e Como closer; foto do funil, filas de ação ao vivo do CRM e a análise escrita do Oráculo.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as L from '../lib/telas/pipeline-vendas.mjs';

const ABAS = [{ id: 'sdr', rotulo: 'Como SDR', funil: 'SDR' }, { id: 'closer', rotulo: 'Como closer', funil: 'Closer' }];
const ANALISES = { sdr: ['pipeline-review-sdr.md', 'Análise escrita: Pipeline Review do SDR'], closer: ['pipeline-review-closer.md', 'Análise escrita: Pipeline Review do closer'] };

function tabelaFotoFunil(foto) {
  return ui.tabela([
    { rotulo: 'Etapa', valor: r => r.etapa },
    { rotulo: 'Negócios', valor: r => ui.num(r.n) },
    { rotulo: 'Valor', valor: r => ui.brl(r.valor) },
    { rotulo: 'Idade mediana', valor: r => r.idade == null ? '—' : `${r.idade} d` },
    { rotulo: 'Dias sem atividade (mediana)', valor: r => r.parado == null ? '—' : `${r.parado} d` },
  ], foto.etapas, { vazio: 'Nenhuma etapa deste funil tem negócio aberto.' });
}

function tabelaFila(linhas) {
  return ui.tabela([
    { rotulo: 'Negócio ou conversa', valor: l => l.link ? ui.h`<a href="${l.link}" target="_blank" rel="noopener noreferrer">${l.titulo}</a>` : l.titulo },
    { rotulo: 'Etapa', valor: l => l.etapa },
    { rotulo: 'Dono', valor: l => l.dono },
    { rotulo: 'Dias parado', valor: l => l.dias == null ? '—' : `${l.dias} d` },
    { rotulo: 'Próxima atividade', valor: l => l.prox || '—' },
    { rotulo: 'Obs', valor: l => l.obs || '' },
  ], linhas.slice(0, L.LIMITE), { vazio: 'Nenhum item agora.' });
}

function cartaoFila(q, filtrado) {
  const n = q.linhas.length, de = filtrado && q.total !== n ? ` (de ${ui.num(q.total)} no total)` : '';
  const corpo = ui.h`${ui.comoContamos(q.regra)}<p><b>O que fazer:</b> ${q.oque}</p>${tabelaFila(q.linhas)}${n > L.LIMITE ? ui.aviso(`Mostrando ${L.LIMITE} de ${ui.num(n)}. A lista completa está no CRM.`) : ''}`;
  return ui.cartao(q.nome, corpo, { sub: `${ui.num(n)} na fila${de}`, classe: n ? '' : 'fila-vazia', id: q.id });
}

function analise(aba) {
  const [arq, titulo] = ANALISES[aba];
  const txt = oraculo.doc(arq);
  return txt ? ui.h`<details class="analise"><summary>${titulo} (oraculo/docs/${arq})</summary>${ui.cru(ui.md(txt))}</details>` : ui.aviso(`Não achei a análise ${arq} no Oráculo.`, 'alerta');
}

export async function tela(ctx) {
  const aba = ui.abaAtual(ctx.query, ABAS), atual = ABAS.find(a => a.id === aba);
  const dono = String(ctx.query?.r || '').slice(0, 60);
  const cabec = ui.cabecalho({ titulo: 'Pipeline Review', sub: 'Revisão do funil negócio a negócio, ao vivo do CRM: foto do funil e as filas de ação de cada lente.' });
  const cabecAbas = ui.h`${ui.abas('/pipeline', ABAS, aba)}`;
  let corpo;
  try {
    const B = await L.baseRapida();
    const foto = L.foto(B, atual.funil, dono), filas = L.filasDe(B, aba, dono);
    const comItem = filas.filter(q => q.linhas.length).length;
    const donosLista = L.donos(B);
    const filtro = ui.filtros('/pipeline', ctx.query, [{ id: '', rotulo: 'Todos os donos' }, ...donosLista.map(d => ({ id: d, rotulo: d }))], { nome: 'r' });
    const nomeFunil = atual.funil === 'SDR' ? 'do funil SDR' : 'do funil Closer';
    corpo = ui.h`${cabecAbas}${filtro}
      ${ui.grade(3, [
        ui.kpi({ rotulo: `Negócios abertos ${nomeFunil}`, valor: ui.num(foto.total.n), como: `negócios abertos agora no funil ${atual.funil}, com o dono${dono ? ' filtrado' : ' de todos'}. Lido do CRM (cache de 5 min; a hora da leitura está na foto do funil).`, icone: 'funil', destaque: true }),
        ui.kpi({ rotulo: 'Valor em aberto', valor: ui.brl(foto.total.valor), como: `soma do campo Valor dos negócios abertos ${nomeFunil}. Negócio com valor zero conta como zero.`, icone: 'dinheiro' }),
        ui.kpi({ rotulo: 'Filas com item', valor: `${ui.num(comItem)} de ${ui.num(filas.length)}`, como: `quantas das filas desta lente têm pelo menos um item agora${dono ? ' para ' + dono : ''}. Cada fila mostra a regra e a conta dela.`, icone: 'lista' }),
      ])}
      ${ui.cartao(`Foto do funil ${atual.funil}`, ui.h`${tabelaFotoFunil(foto)}${ui.comoContamos(`etapa a etapa, negócios abertos no funil ${atual.funil}. Idade = dias desde a criação do negócio (mediana). Dias sem atividade = dias desde a última atividade concluída do negócio (mediana); sem atividade concluída, vale a idade. Carregado às ${ui.fmtHora(new Date(B.agora))}.`)}`)}
      <h2 class="secao">Filas de ação ao vivo</h2>
      ${filas.map(q => cartaoFila(q, !!dono))}
      <h2 class="secao">Análise escrita</h2>
      ${analise(aba)}`;
  } catch (e) {
    if (e !== L.CARREGANDO) console.error('[pipeline] CRM:', e);
    corpo = e === L.CARREGANDO ? ui.h`${cabecAbas}${ui.aviso(e.message, 'info')}` : ui.h`${cabecAbas}${ui.aviso(`CRM fora do ar ou sem resposta agora. As filas e a foto do funil não estão disponíveis. Detalhe: ${String(e?.message || e).slice(0, 200)}`, 'erro')}<h2 class="secao">Análise escrita</h2>${analise(aba)}`;
  }
  return { titulo: 'Pipeline Review', html: ui.h`${cabec}${corpo}` };
}
