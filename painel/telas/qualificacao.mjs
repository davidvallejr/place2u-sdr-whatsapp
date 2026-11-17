// Tela /qualificacao — Qualificação (ICP). Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
import * as ui from '../lib/ui.mjs';
import * as dados from '../lib/dados.mjs';
import * as crm from '../lib/crm.mjs';
import * as aux from '../lib/telas/atendimento-icp.mjs';

const BASE = '/qualificacao', POR_PAGINA = 100;
const { h } = ui;
const FILTROS = [{ id: '', rotulo: 'Todos' }, { id: 'A', rotulo: 'A' }, { id: 'B', rotulo: 'B' }, { id: 'C', rotulo: 'C' }, { id: 'D', rotulo: 'D' }];
const COMO_PONTUA = {
  Faturamento: 'até R$ 7 mil 0; R$ 7 a 40 mil 12; R$ 40 a 100 mil 25; acima de R$ 100 mil 30',
  'Origem do produto': 'fabrica, importa ou distribui 20; revende 10; não aparece 0',
  'Operação ativa': 'já vende em marketplace, ou fatura R$ 40 mil ou mais: 15',
  'Dor clara': 'dor registrada no CRM: 15',
  'Objetivo claro': 'objetivo registrado no CRM: 10',
  Time: '1 a 5 pessoas 4; 6 a 10 pessoas 8; mais de 10 pessoas 10',
};
const FORA_DO_ICP = [
  'Caça-preço.', 'Iniciante, sem produto nem investimento.', 'Quer só rodar anúncios (Ads).', 'Afiliado ou revendedor sem estoque.',
  'Pede um serviço que a Place2u não faz.', 'Vende menos de R$ 30 mil por mês online (ou R$ 50 mil no físico) sem caixa para escalar.',
  'Ticket abaixo de R$ 30 sem estratégia de kit.',
];

// Faturamento sempre com a mesma grafia (a da lista de faixas); fora das 6 faixas, mostra o que está no CRM.
const faixa = v => { const i = dados.faixaFaturamento(v); return i == null ? (ui.valorCampo(v) || '—') : dados.FAIXAS_FATURAMENTO[i]; };

export async function tela(ctx) {
  const q = ctx.query || {};
  let linhas = null, erroConversas = null;
  try { linhas = await dados.qualificacao({ dias: 30 }); } catch (e) { erroConversas = e; }
  let perdidosLista = null;
  try { perdidosLista = await aux.perdidos(); } catch (e) { perdidosLista = null; }
  const itens = [
    { id: 'conversas', rotulo: 'Conversas do David', n: linhas ? linhas.length : undefined },
    { id: 'perdidos', rotulo: 'Base de perdidos', n: perdidosLista ? perdidosLista.length : undefined },
    { id: 'criterios', rotulo: 'Critérios do ICP' },
  ];
  const aba = ui.abaAtual(q, itens);
  let corpo;
  if (aba === 'conversas') corpo = erroConversas ? ui.erroCartao('Não deu para carregar as conversas', erroConversas) : abaConversas(q, linhas);
  else if (aba === 'perdidos') corpo = perdidosLista ? abaPerdidos(q, perdidosLista) : ui.erroCartao('Não deu para carregar a base de perdidos', 'CRM fora do ar ou sem resposta. Tente de novo em instantes.');
  else corpo = abaCriterios();

  return {
    titulo: 'Qualificação (ICP)',
    html: h`${ui.cabecalho({ titulo: 'Qualificação (ICP)', sub: 'Score de 0 a 100 pelos critérios da Place2u, com a ação de cada faixa.' })}
      ${cartoesFaixas(linhas)}${ui.abas(BASE, itens, aba)}${corpo}`,
  };
}

function cartoesFaixas(linhas) {
  const faixas = dados.FAIXAS_ICP;
  const cards = faixas.map((f, i) => {
    const n = linhas ? linhas.filter(r => r.icp.faixa === f.faixa).length : undefined;
    const max = i === 0 ? 100 : faixas[i - 1].min - 1;
    return ui.kpi({
      rotulo: `${f.faixa} · ${f.nome}`, valor: n == null ? '–' : ui.num(n), icone: 'alvo', destaque: f.faixa === 'A',
      sub: `score ${f.min}–${max} · ${f.acao}`,
      como: 'conversas em que o SDR David decidiu algo nos últimos 30 dias, nesta faixa do ICP (score de dados.mjs)',
    });
  });
  return ui.grade(4, cards, 'at-faixas');
}

function abaConversas(q, linhas) {
  const filtro = q.f || '';
  const itensFiltro = FILTROS.map(f => ({ ...f, n: linhas.filter(r => !f.id || r.icp.faixa === f.id).length }));
  const filtradas = linhas.filter(r => !filtro || r.icp.faixa === filtro);
  const colunas = [
    { rotulo: 'Lead', valor: r => ui.h`<a href="${ui.url('/atendimento', { aba: 'conversas', c: r.conversaId })}">${r.nome}</a>` },
    { rotulo: 'ICP', valor: r => ui.seloIcp(r.icp.faixa, r.icp.score) },
    { rotulo: 'Faturamento', valor: r => faixa(r.campos.faturamento) },
    { rotulo: 'Já vende', valor: r => ui.valorCampo(r.campos.ja_vende) || '—' },
    { rotulo: 'Produto', valor: r => r.campos.produto_ideal || '—' },
    { rotulo: 'Etapa CRM', valor: r => r.negocio?.etapa || 'sem negócio' },
    { rotulo: 'O que falta', valor: r => r.icp.falta.length ? r.icp.falta.join('; ') : 'nada' },
  ];
  return h`<section class="cartao">
    <div class="cartao-topo"><div><h2>Conversas do SDR David</h2><p class="sub">Leads que o Oráculo já atendeu, do maior score ao menor</p></div></div>
    ${ui.filtros(BASE, { aba: 'conversas', ...(q.f ? { f: q.f } : {}) }, itensFiltro)}
    ${ui.tabela(colunas, filtradas, { vazio: 'Nenhum lead nesta faixa nos últimos 30 dias.' })}
    ${ui.comoContamos('leads com decisão do Oráculo nos últimos 30 dias. Score de 0 a 100 pelas regras de lib/dados.mjs (função icp). "O que falta" lista o que ainda não está no CRM nem na conversa. Clique no nome para abrir a conversa.')}
  </section>`;
}

function abaPerdidos(q, perdidosLista) {
  const filtro = q.f || '';
  const itensFiltro = FILTROS.map(f => ({ ...f, n: perdidosLista.filter(r => !f.id || r.icp.faixa === f.id).length }));
  const filtradas = perdidosLista.filter(r => !filtro || r.icp.faixa === filtro);
  const colunas = [
    { rotulo: 'Lead', valor: r => r.lead },
    { rotulo: 'ICP', valor: r => ui.seloIcp(r.icp.faixa, r.icp.score) },
    { rotulo: 'Faturamento', valor: r => faixa(r.campos.faturamento) },
    { rotulo: 'Motivo da perda', valor: r => r.motivo },
    { rotulo: 'Perdido em', valor: r => ui.fmtData(r.perdidoEm) },
    { rotulo: 'Dono', valor: r => r.dono || '—' },
    { rotulo: 'Valor', valor: r => (r.valor ? ui.brl(r.valor) : '—') },
  ];
  const mostra = filtradas.slice(0, POR_PAGINA);
  return h`<section class="cartao">
    <div class="cartao-topo"><div><h2>Base de perdidos</h2><p class="sub">Negócios perdidos nos últimos 90 dias, com ICP pelos campos do CRM</p></div></div>
    ${ui.filtros(BASE, { aba: 'perdidos', ...(q.f ? { f: q.f } : {}) }, itensFiltro)}
    ${ui.tabela(colunas, mostra, { vazio: 'Nenhum perdido nesta faixa nos últimos 90 dias.' })}
    ${ui.comoContamos(`${ui.num(mostra.length)} de ${ui.num(filtradas.length)} perdidos nesta faixa (ordem: maior score primeiro, até ${POR_PAGINA}). Período: últimos 90 dias pela data da última alteração. ICP aqui não tem o texto da conversa, então a origem do produto só aparece se estiver nos campos do CRM.`)}
  </section>`;
}

function abaCriterios() {
  const exemplo = dados.icp({});
  const pontos = exemplo.criterios.map(c => ({ nome: c.nome, max: c.max, como: COMO_PONTUA[c.nome] || '' }));
  const total = pontos.reduce((s, p) => s + p.max, 0);
  const faixas = dados.FAIXAS_ICP.map((f, i, arr) => ({ ...f, faixaScore: i === 0 ? `${f.min} ou mais` : `${f.min} a ${arr[i - 1].min - 1}` }));
  return h`<div class="grade g2">
    ${ui.cartao('Pontos por critério', h`${ui.tabela([
      { rotulo: 'Critério', valor: p => h`<b>${p.nome}</b>` },
      { rotulo: 'Até', valor: p => `${p.max} pontos` },
      { rotulo: 'Como pontua', valor: p => p.como },
    ], pontos, { vazio: 'Sem critérios.' })}${ui.comoContamos(`os pontos máximos somam ${total}. Cada faixa de score está na tabela ao lado; a conta vem de lib/dados.mjs.`)}`, { sub: 'Score de 0 a 100' })}
    ${ui.cartao('Faixas do ICP', h`${ui.tabela([
      { rotulo: 'Faixa', valor: f => ui.seloIcp(f.faixa, null) },
      { rotulo: 'Nome', valor: f => f.nome },
      { rotulo: 'Score', valor: f => f.faixaScore },
      { rotulo: 'Ação', valor: f => f.acao },
    ], faixas, { vazio: 'Sem faixas.' })}`, { sub: 'O que fazer em cada faixa' })}
  </div>
  ${ui.cartao('Fora do ICP (vai para D)', h`<ul class="at-lista-simples">${FORA_DO_ICP.map(t => h`<li>${t}</li>`)}</ul>${ui.comoContamos('lista da referência do painel (regras comerciais do David). Não entra no score: quem cai aqui vai para a faixa D.')}`)}`;
}
