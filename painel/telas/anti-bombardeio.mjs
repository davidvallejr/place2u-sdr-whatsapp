// Tela /anti-bombardeio — Política anti-bombardeio. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Política: seção 5 do plano (oraculo/docs). Medição: mensagens de saída do chat do CRM, últimos 7 dias.
import * as ui from '../lib/ui.mjs';
import * as d from '../lib/telas/direcao.mjs';
import * as ab from '../lib/telas/anti-bombardeio.mjs';

const TITULO = 'Anti-bombardeio';
const LIMITE_LINHAS = 200;

export async function tela(ctx) {
  const cab = ui.cabecalho({ titulo: TITULO, sub: 'Quantos toques proativos cada pessoa recebeu nos últimos 7 dias, pelo chat do CRM, e a política que vale para todos os módulos.' });
  const texto = d.textoPlano();

  // Medição real
  let medida = null, erroCrm = null;
  try { medida = await ab.medicao(); } catch (e) { erroCrm = e; console.error('[anti-bombardeio] CRM:', e.message); }
  const f = ctx.query.f === 'acima' ? 'acima' : '';

  let corpoMedicao;
  if (erroCrm) corpoMedicao = ui.aviso('O CRM não respondeu agora. A medição dos últimos 7 dias volta quando o CRM responder. A política abaixo não depende do CRM.', 'erro');
  else {
    const p = medida.pessoas;
    const lista = f ? p.filter(x => x.acima) : p;
    corpoMedicao = ui.h`
      <div class="grade g4">${[
        ui.kpi({ rotulo: 'Pessoas tocadas', valor: ui.num(medida.pessoasTocadas), icone: 'pessoas', como: `pessoas com pelo menos 1 toque proativo de ${ui.fmtData(medida.janela.de)} a ${ui.fmtData(medida.janela.ate)} (7 dias corridos)` }),
        ui.kpi({ rotulo: 'Toques proativos', valor: ui.num(medida.toquesTotal), icone: 'chat', como: 'blocos de mensagens nossas (até 30 min entre elas) que não vêm logo depois de uma mensagem do lead; respostas a lead não contam' }),
        ui.kpi({ rotulo: 'Acima do teto', valor: ui.num(medida.acimaTeto), icone: 'alerta', destaque: medida.acimaTeto > 0, como: 'toques de 7 dias acima do teto da situação (quente 4, em andamento 3, base fria 1)' }),
        ui.kpi({ rotulo: 'Saídas no chat', valor: ui.num(medida.saidasTotal), icone: 'enviar', como: 'todas as mensagens de saída da janela, incluindo respostas e as enviadas pelo time' }),
      ]}</div>
      ${ui.filtros('/anti-bombardeio', ctx.query, [{ id: '', rotulo: 'Todas', n: p.length }, { id: 'acima', rotulo: 'Passaram do teto', n: medida.acimaTeto }])}
      ${ui.tabela([
        { rotulo: 'Pessoa', valor: x => x.nome },
        { rotulo: 'Situação (estimada)', valor: x => ui.selo(ab.ROTULO_SITUACAO[x.situacao], x.situacao === 'quente' ? 'quente' : x.situacao === 'andamento' ? 'morno' : 'frio') },
        { rotulo: 'Toques em 7 dias', valor: x => ui.num(x.toques) },
        { rotulo: 'Teto', valor: x => ui.num(x.teto) },
        { rotulo: 'Situação do teto', valor: x => x.acima ? ui.selo('Passou do teto', 'erro') : ui.selo('Dentro do teto', 'ok') },
        { rotulo: 'Saídas no chat (7 dias)', valor: x => ui.num(x.saidas) },
      ], lista.slice(0, LIMITE_LINHAS), { vazio: f ? 'Ninguém passou do teto nos últimos 7 dias.' : 'Nenhum toque proativo nos últimos 7 dias.' })}
      ${lista.length > LIMITE_LINHAS ? ui.aviso(`Mostrando os primeiros ${LIMITE_LINHAS} de ${ui.num(lista.length)}.`, 'info') : ''}
      ${ui.comoContamos(`lidas ${ui.num(medida.conversasLidas)} conversas do chat com mensagem nos últimos 8 dias. Ficam de fora os números do próprio time (números de WhatsApp do CRM e telefones de alerta do Oráculo) e os contatos com "teste" no nome. Vários envios seguidos (ex.: 2 ou 3 mensagens de uma resposta) contam como 1 toque. A situação é estimada pelo CRM: reunião nos últimos 7 dias ou negócio em Negociação, Aceite ou Pagamento = quente; outro negócio aberto = em andamento; o resto = base fria. Cliente ativo não aparece separado. Mensagens de serviço (reunião e pagamento) entram na conta, então o número pode passar do teto sem ser bombardeio.`)}`;
  }

  // Política (seção 5 do plano)
  const secao5 = d.secao(texto, /^5\./) || d.secao(texto, /anti-bombardeio/i);
  let politica;
  if (!texto) politica = d.avisoArquivo();
  else if (!secao5) politica = d.avisoSecao('5. Política anti-bombardeio', texto);
  else {
    const subs = d.subsecoes(secao5.texto);
    politica = ui.h`<details class="cartao politica"><summary><b>Política completa</b> · seção 5 do plano</summary>
      ${ui.md(secao5.texto.split(/^### /m)[0])}
      ${ui.grade(2, subs.map(s => ui.cartao(s.titulo, ui.md(s.texto), { classe: 'politica-item' })))}
      </details>`;
  }

  return {
    titulo: TITULO,
    html: ui.h`${cab}${corpoMedicao}${politica}`,
  };
}
