// Tela /objecoes — Contorno de objeções. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import { TIPOS_OBJECAO, fichasObjecoes, lerConhecimento, secao, contagemOraculo, contagemCrm } from '../lib/telas/conhecimento.mjs';

const BASE = '/objecoes';

export async function tela(ctx) {
  const blocos = fichasObjecoes(lerConhecimento('banco-de-objecoes.md'));
  const fichas = blocos.flatMap(b => b.fichas);
  const ficha = fichas.find(f => f.id === ctx.query.ficha) || fichas[0] || null;

  // Cartões por tag: Oráculo (log dos últimos 30 dias) e CRM. Se o CRM cair, o cartão mostra "—" e um aviso; o resto segue.
  const cartoes = await ui.bloco('contagem das objeções', async () => {
    const r = await contagemOraculo();
    let c = null, avisoCrm = false;
    try { c = await contagemCrm(); } catch (e) { avisoCrm = true; console.error('[objecoes] CRM:', e.message); }
    const cards = TIPOS_OBJECAO.map(t => {
      const x = r[t.tag], n = fichas.filter(f => f.tag === t.tag).length;
      return ui.h`<section class="cartao objecao-card" id="${t.tag}">
        <div class="cartao-topo"><div><h2>${t.rotulo}</h2><p class="sub">${t.desc}</p></div>${ui.selo(t.tag, 'tag')}</div>
        <div class="objecao-numeros">
          ${ui.numero({ valor: ui.num(x.conversas), rotulo: 'conversas no Oráculo', sub: `${ui.num(x.reunioes)} viraram reunião` })}
          ${ui.numero({ valor: c ? ui.num(c[t.tag]) : '—', rotulo: 'registros no CRM' })}
          ${ui.numero({ valor: ui.num(n), rotulo: 'fichas ligadas' })}
        </div>
        ${ui.comoContamos(`conversas em que o Oráculo marcou esta objeção nos últimos 30 dias (${ui.num(x.usos)} usos no log). "Viraram reunião": dessas, as que têm reunião marcada. "Registros no CRM": campo Objeção do CRM com o rótulo desta tag (rótulos agrupados em conhecimento.mjs), sem filtro de data.`)}
      </section>`;
    });
    return ui.h`${avisoCrm ? ui.aviso('CRM fora do ar agora: a contagem do CRM está em "—". A do Oráculo segue.', 'alerta') : ''}${ui.grade(3, cards)}`;
  });

  const persona = oraculo.persona();
  const regras = ['Objeção: valide', 'Preço \\(regra']
    .map(p => secao(persona, new RegExp('^' + p)))
    .filter(Boolean);
  const matriz = secao(lerConhecimento('copy-gatilhos-whatsapp.md'), /^7\. Matriz de objeções/);

  const apoio = ui.grade(2, [
    ui.cartao('Regras invioláveis', regras.length
      ? ui.h`${regras.map(s => ui.h`<h3>${s.titulo}</h3>${ui.cru(ui.md(s.texto))}`)}<p class="sub">Fonte: oraculo/persona.md</p>`
      : ui.vazio('Não achei as regras de objeção em oraculo/persona.md.')),
    ui.cartao('Apoio: matriz de objeções', matriz
      ? ui.h`${ui.cru(ui.md(matriz.texto))}<p class="sub">Fonte: oraculo/conhecimento/copy-gatilhos-whatsapp.md</p>`
      : ui.vazio('Não achei a matriz de objeções no playbook de copy.')),
  ]);

  const lista = blocos.length ? ui.h`<nav class="obj-lista">${blocos.map(b => ui.h`<h3>${b.letra}. ${b.titulo}</h3>${b.fichas.map(f => ui.h`<a class="${ficha && f.id === ficha.id ? 'ativa' : ''}" href="${ui.url(BASE, ctx.query, { ficha: f.id })}"><b>${f.id}</b> ${f.titulo}</a>`)}`)}</nav>`
    : ui.vazio('Não achei o banco de objeções em oraculo/conhecimento/banco-de-objecoes.md.');

  const detalhe = ficha ? ui.cartao(`${ficha.id}. ${ficha.titulo}`, ui.h`
      <dl class="ficha">
        <div><dt>Tipo</dt><dd>${ficha.campos['Tipo'] || '—'}</dd></div>
        <div><dt>Por baixo</dt><dd>${ficha.campos['Por baixo'] || '—'}</dd></div>
      </dl>
      <h3>P.O.N.T.E., letra a letra</h3>
      <ol class="obj-ponte">${ficha.ponte.map(p => ui.h`<li><b>${p.letra}</b> ${p.texto}</li>`)}</ol>
      <dl class="ficha">
        <div><dt>Pergunta que move</dt><dd>${ficha.campos['Pergunta que move'] || '—'}</dd></div>
        <div><dt>Não faça</dt><dd>${ficha.campos['Não faça'] || '—'}</dd></div>
        <div><dt>Tag e régua</dt><dd>${ficha.tag ? ui.selo(ficha.tag, 'tag') : ''} ${(ficha.campos['Tag'] || '—').replace(/`/g, '')}</dd></div>
      </dl>
      <p class="sub">Fonte: oraculo/conhecimento/banco-de-objecoes.md (método em metodo-ponte.md)</p>`, { sub: ficha.blocoTitulo })
    : ui.vazio('Escolha uma ficha à esquerda.');

  return {
    titulo: 'Objeções',
    html: ui.h`${ui.cabecalho({ titulo: 'Contorno de objeções', sub: 'Método P.O.N.T.E.: as objeções que apareceram nas conversas e a ficha de cada uma. Contagem dos últimos 30 dias.' })}
      ${cartoes}
      ${apoio}
      <div class="obj-duas">${lista}<div>${detalhe}</div></div>`,
  };
}
