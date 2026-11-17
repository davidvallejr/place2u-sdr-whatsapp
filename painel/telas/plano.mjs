// Tela /plano — Plano diretor. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Fonte: oraculo/docs/plano-diretor-comercial.md, lido por seção a cada abertura.
import * as ui from '../lib/ui.mjs';
import * as d from '../lib/telas/direcao.mjs';

const TITULO = 'Plano diretor';

// Resumo: o texto antes das 5 ações, as 5 ações (linhas "1. **Título** texto") e o que vem depois.
function partesResumo(texto) {
  const linhas = texto.split('\n');
  const iAc = linhas.findIndex(l => /^\*\*As 5 ações/.test(l.trim()));
  if (iAc < 0) return { antes: texto, acoes: [], depois: '' };
  const iFim = linhas.findIndex((l, i) => i > iAc && /^\*\*Antes de tudo|^---/.test(l.trim()));
  const fim = iFim < 0 ? linhas.length : iFim;
  const acoes = linhas.slice(iAc + 1, fim)
    .map(l => l.match(/^(\d+)\.\s+\*\*(.+?)\*\*\s*(.*)$/)).filter(Boolean)
    .map(m => ({ n: m[1], titulo: m[2], texto: m[3] }));
  return { antes: linhas.slice(0, iAc).join('\n'), acoes, depois: linhas.slice(fim).join('\n') };
}

export async function tela(ctx) {
  const cab = ui.cabecalho({ titulo: TITULO, sub: 'Resumo, pilares, as 5 ações e o plano de 30, 60 e 90 dias. Texto lido do plano do Oráculo ao abrir a tela.' });
  const t = d.textoPlano();
  if (!t) return { titulo: TITULO, html: ui.h`${cab}${d.avisoArquivo()}` };

  const partes = [];
  const sec1 = d.secao(t, /^1\./) || d.secao(t, /Resumo/i);
  const sec3 = d.secao(t, /^3\./) || d.secao(t, /Pilares/i);
  const sec9 = d.secao(t, /^9\./) || d.secao(t, /Plano de 30/i);

  // 1. Resumo e as 5 ações
  if (!sec1) partes.push(d.avisoSecao('1. Resumo executivo', t));
  else {
    const r = partesResumo(sec1.texto);
    partes.push(ui.cartao('Resumo executivo', ui.h`${ui.md(r.antes)}${d.comoPlano()}`));
    if (r.acoes.length) {
      partes.push(ui.h`<h2 class="secao-titulo">As 5 ações, da mais perto do caixa para a mais longe</h2>`);
      partes.push(ui.grade(2, r.acoes.map(a => ui.cartao(a.titulo ? `${a.n}. ${a.titulo}` : `${a.n}.`, ui.md(a.texto), { classe: 'acao' }))));
    } else partes.push(ui.aviso('Não achei a lista das 5 ações dentro da seção de resumo. Veja o texto completo abaixo.', 'alerta'), ui.md(sec1.texto));
    if (r.depois.trim()) partes.push(ui.cartao(null, ui.md(r.depois)));
  }

  // 3. Pilares (inclui a estrutura comercial, que é uma subseção da seção 3)
  if (!sec3) partes.push(d.avisoSecao('3. Pilares', t));
  else {
    const subs = d.subsecoes(sec3.texto);
    partes.push(ui.h`<h2 class="secao-titulo">Pilares</h2>`);
    partes.push(subs.length
      ? ui.grade(2, subs.map(s => ui.cartao(s.titulo, ui.md(s.texto))))
      : ui.md(sec3.texto));
  }

  // 9. Plano de 30, 60 e 90 dias
  if (!sec9) partes.push(d.avisoSecao('9. Plano de 30, 60 e 90 dias', t));
  else {
    const subs = d.subsecoes(sec9.texto).filter(s => /dias/i.test(s.titulo));
    partes.push(ui.h`<h2 class="secao-titulo">Plano de 30, 60 e 90 dias</h2>`);
    partes.push(subs.length
      ? ui.h`${subs.map(s => ui.cartao(s.titulo, ui.md(s.texto)))}`
      : ui.md(sec9.texto));
  }

  return { titulo: TITULO, html: ui.h`${cab}${partes}` };
}
