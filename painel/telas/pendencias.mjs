// Tela /pendencias — O que depende do David. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Fonte: seção 11 do plano (oraculo/docs) e a configuração do Oráculo (só se está preenchido, nunca o valor).
import * as ui from '../lib/ui.mjs';
import * as d from '../lib/telas/direcao.mjs';
import * as oraculo from '../lib/oraculo.mjs';

const TITULO = 'O que depende do David';

// O que cada pendência destrava. Casa pelo título do item; sem casamento, usa a própria frase do plano.
const DESTRAVA = [
  [/Chaves do ActiveCampaign/i, 'todo e-mail: Black Friday, réguas de base fria e lead novo'],
  [/Acesso para olhar/i, 'ligar qualquer régua nova sem risco de e-mail em dobro'],
  [/Mercado Pago/i, 'cobrança de verdade da consultoria direta'],
  [/Números de WhatsApp/i, 'saber qual é o número frio e se pode disparar hoje'],
  [/Infraestrutura/i, 'manter o Oráculo, o n8n e o disco funcionando'],
  [/condição da Black Friday/i, 'o texto dos e-mails e do SDR David na janela até 27/11'],
  [/Aprovar os textos/i, 'envio dos e-mails e das mensagens do SDR David'],
  [/automações de lead novo/i, 'lead novo sem primeiro contato duplicado'],
  [/Divisão do número frio/i, 'quanto do teto de 10 por dia vai para inscritos e para o plano'],
  [/links já pagos/i, 'baixa correta de R$ 25 mil em links pagos'],
  [/Tetos da seção 5/i, 'o porteiro: limite por pessoa e definição de número frio'],
  [/Piloto da consultoria direta/i, 'metade dos leads até R$ 7 mil vai para o SDR David por 30 dias'],
  [/Carteiras e papéis/i, 'redistribuir carteiras e definir o papel dos SDRs humanos e do discador'],
  [/Campos obrigatórios/i, 'motivo, objeção e mês de retorno na perda; prazo e data de fim no ganho'],
  [/Grupo de comparação/i, 'medir se a régua trouxe ganho (10% da base fria fica sem contato por 60 dias)'],
  [/Baixa da Reativação/i, 'baixar a fila da Reativação sem travar o motor'],
  [/Incentivo de indicação/i, 'pedido de indicação aos 30 dias de contrato'],
  [/ADS/, 'venda de ADS para a base'],
  [/valor do negócio/i, 'ler o valor do negócio como receita sem erro'],
  [/Conferência de conformidade/i, 'primeiro lote para perdidos e descartados'],
  [/Metas sugeridas/i, 'as metas dos indicadores e a revisão em 60 dias'],
];
const destrava = (titulo, texto) => (DESTRAVA.find(([re]) => re.test(titulo)) || [null, d.semNegrito(texto)])[1];

const limpaTexto = t => d.semNegrito(t).replace(/^[,.:;—-]\s*/, '').replace(/\.$/, '');

// Itens da seção 11: "N. **Título** texto", agrupados pelos subtítulos "###".
export function itensPlano(texto) {
  const sec = d.secao(texto, /^11\./) || d.secao(texto, /depende do David/i);
  if (!sec) return { achou: false };
  const grupos = d.subsecoes(sec.texto).map(g => {
    const itens = g.texto.split('\n').map(l => l.match(/^(\d+)\.\s+\*\*(.+?)\*\*\s*(.*)$/)).filter(Boolean)
      .map(m => ({ n: m[1], titulo: m[2], texto: limpaTexto(m[3]) }));
    return { titulo: g.titulo, itens };
  }).filter(g => g.itens.length);
  // Itens fora de subtítulo (se o plano mudar a estrutura)
  if (!grupos.length) {
    const itens = sec.texto.split('\n').map(l => l.match(/^(\d+)\.\s+\*\*(.+?)\*\*\s*(.*)$/)).filter(Boolean)
      .map(m => ({ n: m[1], titulo: m[2], texto: limpaTexto(m[3]) }));
    return { achou: true, grupos: itens.length ? [{ titulo: 'Pendências', itens }] : [] };
  }
  return { achou: true, grupos };
}

// Configuração do Oráculo que depende de decisão ou de conta do David. Mostra só se está preenchido; o valor nunca sai.
function pendenciasOraculo() {
  let cfg = { valores: {}, definidas: {} }, emailChaves = null, pausa = null;
  try { cfg = oraculo.config(); } catch { /* segue sem */ }
  try { emailChaves = oraculo.emailBf().chaves || {}; } catch { emailChaves = null; }
  try { pausa = oraculo.pausas(); } catch { pausa = null; }
  const def = k => cfg.definidas?.[k] === true;
  const ativo = k => String(cfg.valores?.[k] ?? '').toLowerCase();
  const acChaves = emailChaves ? ['AC_URL', 'AC_API_KEY', 'AC_FROM_EMAIL', 'AC_FROM_NAME'].filter(k => emailChaves[k] === true).length : null;
  return [
    { item: 'Chaves do ActiveCampaign', fonte: 'email-bf (AC_URL, AC_API_KEY, AC_FROM_EMAIL, AC_FROM_NAME)',
      estado: acChaves == null ? null : acChaves === 4 ? 'ok' : 'falta',
      texto: acChaves == null ? 'Não consegui ler a configuração do e-mail.' : `${acChaves} de 4 preenchidas`,
      destrava: 'todo e-mail: Black Friday, réguas de base fria e lead novo' },
    { item: 'Mercado Pago em produção', fonte: 'oraculo/.env: MP_PRODUCAO', estado: ativo('MP_PRODUCAO') === 'sim' ? 'ok' : 'falta',
      texto: ativo('MP_PRODUCAO') === 'sim' ? 'ligado: o Oráculo manda o link de pagamento ao lead. O modo do Mercado Pago dentro do CRM não é lido aqui' : 'desligado: o Oráculo só avisa o David da venda, sem mandar o link', destrava: 'cobrança de verdade da consultoria direta' },
    { item: 'Planilha da Black Friday (URL do webhook)', fonte: 'oraculo/.env: SHEET_WEBHOOK_BF', estado: def('SHEET_WEBHOOK_BF') ? 'ok' : 'falta',
      texto: def('SHEET_WEBHOOK_BF') ? 'preenchida' : 'vazia: os eventos ficam em planilha-pendente.jsonl', destrava: 'registro dos eventos do Oráculo na planilha' },
    { item: 'Número de alerta do David', fonte: 'oraculo/.env: ALERTA_TELEFONE', estado: def('ALERTA_TELEFONE') ? 'ok' : 'falta',
      texto: def('ALERTA_TELEFONE') ? 'preenchido' : 'vazio: sem alerta de agendamento e de humano', destrava: 'alerta de lead quente e de pagamento' },
    { item: 'Número frio', fonte: 'oraculo/.env: NUMERO_FRIO', estado: def('NUMERO_FRIO') ? 'ok' : 'falta',
      texto: def('NUMERO_FRIO') ? 'definido' : 'não definido', destrava: 'abordagem fria (o teto de 10 por dia depende dele)' },
    { item: 'Oráculo pausado por risco do número', fonte: 'oraculo/PAUSADO-RISCO', estado: pausa ? (pausa.pausadoRisco ? 'falta' : 'ok') : null,
      texto: pausa ? (pausa.pausadoRisco ? 'pausa ativa; retoma sozinho ou com rm' : 'sem pausa agora') : 'não consegui ler',
      destrava: 'volta do envio no número com risco' },
  ];
}

// Situação de um item do plano, cruzada com o que dá para conferir no oraculo/.env e no email-bf/.env (só se está preenchido, nunca o valor).
// Devolve { tom, selo, nota }. Item sem como conferir fica "pendente no plano".
function situacaoReal(titulo) {
  let cfg = { valores: {}, definidas: {} }, ac = null;
  try { cfg = oraculo.config(); } catch { /* segue sem */ }
  try { const ch = oraculo.emailBf().chaves || {}; ac = ['AC_URL', 'AC_API_KEY', 'AC_FROM_EMAIL', 'AC_FROM_NAME'].filter(k => ch[k] === true).length; } catch { ac = null; }
  if (/Chaves do ActiveCampaign/i.test(titulo) && ac != null) return ac === 4 ? { tom: 'ok', selo: 'resolvido', nota: 'as 4 chaves estão preenchidas no e-mail' } : { tom: 'erro', selo: 'pendente', nota: `${ac} de 4 chaves preenchidas no e-mail` };
  if (/Mercado Pago/i.test(titulo)) return String(cfg.valores?.MP_PRODUCAO ?? '').toLowerCase() === 'sim'
    ? { tom: 'ok', selo: 'ligado no Oráculo', nota: 'MP_PRODUCAO = sim: o Oráculo já manda o link de pagamento ao lead. O texto do plano é de antes disso' }
    : { tom: 'erro', selo: 'pendente', nota: 'MP_PRODUCAO não está em sim: o Oráculo só avisa o David, sem mandar o link' };
  if (/Números de WhatsApp/i.test(titulo)) return cfg.definidas?.NUMERO_FRIO === true
    ? { tom: 'morno', selo: 'em parte', nota: 'o número frio já está definido no Oráculo; o resto do item segue aberto' }
    : { tom: 'erro', selo: 'pendente', nota: 'número frio ainda não definido no Oráculo' };
  return { tom: 'morno', selo: 'pendente no plano', nota: '' };
}

export async function tela(ctx) {
  const cab = ui.cabecalho({ titulo: TITULO, sub: 'Decisões e credenciais que o plano e o Oráculo pedem ao David, com o que cada uma destrava.' });
  const texto = d.textoPlano();
  if (!texto) return { titulo: TITULO, html: ui.h`${cab}${d.avisoArquivo()}` };

  const it = itensPlano(texto);
  const oraculoRows = pendenciasOraculo();
  const selo = e => e === 'ok' ? ui.selo('ok', 'ok') : e === 'falta' ? ui.selo('falta', 'erro') : e === 'conferir' ? ui.selo('conferir', 'morno') : ui.selo('não lido', 'neutro');

  const blocosPlano = !it.achou
    ? d.avisoSecao('11. O que depende do David', texto)
    : ui.h`${it.grupos.map(g => ui.cartao(g.titulo, ui.tabela([
        { rotulo: '#', valor: i => i.n, classe: 'num' },
        { rotulo: 'Pendência', valor: i => ui.h`<b>${i.titulo}</b>${i.texto ? ui.h` — ${i.texto}` : ''}` },
        { rotulo: 'O que destrava', valor: i => destrava(i.titulo, i.texto) },
        { rotulo: 'Situação', valor: i => { const s = situacaoReal(i.titulo); return ui.h`${ui.selo(s.selo, s.tom)}${s.nota ? ui.h`<br><small class="sub">${s.nota}</small>` : ''}`; } },
      ], g.itens, { vazio: 'Nada neste grupo.' })))}
      ${ui.comoContamos(`itens numerados da seção 11 de ${d.FONTE_PLANO}, na data do plano (15/11/2026). A situação é conferida na configuração do Oráculo e do e-mail onde dá (ActiveCampaign, Mercado Pago, número frio), sem mostrar valor de chave. Onde não dá, fica "pendente no plano": é o que o plano dizia naquela data, a tela não sabe se você já resolveu.`)}`;

  return {
    titulo: TITULO,
    html: ui.h`${cab}
      ${blocosPlano}
      ${ui.cartao('Configuração do Oráculo e do e-mail', ui.h`${ui.tabela([
        { rotulo: 'Item', valor: r => r.item },
        { rotulo: 'Situação', valor: r => selo(r.estado) },
        { rotulo: 'Detalhe', valor: r => r.texto },
        { rotulo: 'O que destrava', valor: r => r.destrava },
        { rotulo: 'Onde fica', valor: r => ui.h`<span class="mudo">${r.fonte}</span>` },
      ], oraculoRows)}
      ${ui.comoContamos('só o que está preenchido ou não. Valores de chave, token e senha nunca aparecem aqui. "não lido" = o arquivo não pôde ser lido agora.')}`)}`,
  };
}
