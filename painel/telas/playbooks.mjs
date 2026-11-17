// Tela /playbooks — Playbooks e produtos. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import { lerConhecimento, secao, CASE } from '../lib/telas/conhecimento.mjs';

const BASE = '/playbooks';
const ABAS = [
  { id: 'produtos', rotulo: 'Produtos e empresa' },
  { id: 'ferramentas', rotulo: 'Ferramentas estratégicas' },
  { id: 'base', rotulo: 'Base de conhecimento' },
  { id: 'cases', rotulo: 'Banco de cases' },
];
const PERSONA = '__persona__';
const LIMITE_CASES = 300;

// Cada seção vem do arquivo; se o título mudar no arquivo, a seção some e a tela avisa.
const cartaoDeSecao = (s, arquivo) => s
  ? ui.cartao(s.titulo, ui.h`${ui.cru(ui.md(s.texto))}<p class="sub">Fonte: ${arquivo}</p>`)
  : ui.vazio(`Não achei esta seção em ${arquivo}.`);

function produtos() {
  const persona = oraculo.persona(), socios = lerConhecimento('historia-e-socios.md');
  return ui.grade(2, [
    cartaoDeSecao(secao(persona, /^Catálogo/), 'oraculo/persona.md'),
    cartaoDeSecao(secao(persona, /^Produtos/), 'oraculo/persona.md'),
    cartaoDeSecao(secao(persona, /^Consultoria direta/), 'oraculo/persona.md'),
    cartaoDeSecao(secao(persona, /^Assessoria/), 'oraculo/persona.md'),
    cartaoDeSecao(secao(socios, /^Os sócios/), 'oraculo/conhecimento/historia-e-socios.md'),
  ], 'pb-cartoes');
}

function ferramentas() {
  const persona = oraculo.persona(), cg = lerConhecimento('copy-gatilhos-whatsapp.md');
  return ui.grade(2, [
    cartaoDeSecao(secao(persona, /^Método da conversa/), 'oraculo/persona.md'),
    cartaoDeSecao(secao(cg, /^3\. Arsenal/), 'oraculo/conhecimento/copy-gatilhos-whatsapp.md'),
    cartaoDeSecao(secao(cg, /^4\. A cachoeira/), 'oraculo/conhecimento/copy-gatilhos-whatsapp.md'),
    cartaoDeSecao(secao(cg, /^5\. Ensinar/), 'oraculo/conhecimento/copy-gatilhos-whatsapp.md'),
  ], 'pb-cartoes');
}

function base(ctx) {
  const arquivos = oraculo.conhecimento();
  const itens = [{ arquivo: PERSONA, titulo: 'Persona e regras (persona.md)' }, ...arquivos.map(a => ({ arquivo: a.arquivo, titulo: a.titulo || a.arquivo, bytes: a.bytes, modificado: a.modificado }))];
  const atual = itens.find(i => i.arquivo === ctx.query.arq) || itens[0];
  let texto = '', erro = '';
  try { texto = atual.arquivo === PERSONA ? oraculo.persona() : oraculo.conhecimentoTexto(atual.arquivo); } catch (e) { erro = e.message; }
  const corpo = erro ? ui.aviso('Não consegui abrir este arquivo.', 'erro')
    : !texto ? ui.vazio('Arquivo vazio ou sem texto.')
    : /\.json$/.test(atual.arquivo) ? ui.h`<pre class="pb-json">${texto}</pre>`
    : ui.cru(ui.md(texto));
  return ui.h`${ui.comoContamos(`${ui.num(arquivos.length)} arquivos em oraculo/conhecimento, mais a persona (oraculo/persona.md). Clique num arquivo para abrir o texto ao lado.`)}
    <div class="pb-duas">
      <nav class="pb-lista">${itens.map(i => ui.h`<a class="${i.arquivo === atual.arquivo ? 'ativa' : ''}" href="${ui.url(BASE, ctx.query, { arq: i.arquivo, aba: 'base' })}"><b>${i.titulo}</b><small>${i.arquivo === PERSONA ? 'oraculo/persona.md' : i.arquivo}${i.modificado ? ' · ' + ui.fmtData(i.modificado) : ''}</small></a>`)}</nav>
      <article class="cartao pb-texto"><h2>${atual.titulo || atual.arquivo}</h2>${corpo}</article>
    </div>`;
}

function cases(ctx) {
  const linhas = oraculo.cases().filter(l => l.length >= 9);
  const contagem = {};
  for (const l of linhas) { const c = l[CASE.canal] || 'Sem canal'; contagem[c] = (contagem[c] || 0) + 1; }
  const canais = Object.entries(contagem).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const filtro = ctx.query.f || '';
  const escolhidas = filtro ? linhas.filter(l => (l[CASE.canal] || 'Sem canal') === filtro) : linhas;
  const mostradas = escolhidas.slice(0, LIMITE_CASES);
  const seletor = secao(lerConhecimento('banco-de-cases.md'), /^Seletor/);
  return ui.h`${seletor ? ui.cartao('Qual case usar em cada objeção', ui.cru(ui.md(seletor.texto)), { sub: 'Seletor de casos do banco (fonte: oraculo/conhecimento/banco-de-cases.md)' }) : ''}
    ${ui.filtros(BASE, { ...ctx.query }, [{ id: '', rotulo: 'Todos os canais', n: linhas.length }, ...canais.map(([c, n]) => ({ id: c, rotulo: c, n }))])}
    ${ui.tabela([
      { rotulo: 'Data', valor: l => l[CASE.data] },
      { rotulo: 'Cliente', valor: l => l[CASE.cliente] },
      { rotulo: 'Canal', valor: l => l[CASE.canal] },
      { rotulo: 'Tempo de parceria', valor: l => l[CASE.tempo] },
      { rotulo: 'Resultado', valor: l => (l[CASE.resultado] || '').slice(0, 240) + ((l[CASE.resultado] || '').length > 240 ? '…' : '') },
      { rotulo: 'Serviço', valor: l => l[CASE.servico] },
    ], mostradas, { vazio: 'Nenhum case para este canal.' })}
    ${ui.comoContamos(`${ui.num(escolhidas.length)} cases${filtro ? ` do canal ${filtro}` : ''} em oraculo/conhecimento/cases.tsv (uma linha por case, sem cabeçalho, canal na 5ª coluna). Mostra os primeiros ${ui.num(LIMITE_CASES)}.`)}`;
}

export async function tela(ctx) {
  const aba = ui.abaAtual(ctx.query, ABAS);
  const conteudo = {
    produtos: () => ui.bloco('produtos e empresa', async () => produtos()),
    ferramentas: () => ui.bloco('ferramentas estratégicas', async () => ferramentas()),
    base: () => ui.bloco('base de conhecimento', async () => base(ctx)),
    cases: () => ui.bloco('banco de cases', async () => cases(ctx)),
  }[aba];
  return {
    titulo: 'Playbooks e produtos',
    html: ui.h`${ui.cabecalho({ titulo: 'Playbooks e produtos', sub: 'Produtos, ferramentas, base de conhecimento e cases que o SDR David usa. Tudo vem dos arquivos do Oráculo; nada é digitado aqui.' })}
      ${ui.abas(BASE, ABAS, aba)}
      ${await conteudo()}`,
  };
}
