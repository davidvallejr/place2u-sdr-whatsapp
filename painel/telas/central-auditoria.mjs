// Tela /central/auditoria — respostas reais do Oráculo para o time avaliar. "Ruim + por quê" volta para o prompt como correção.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as TF from '../lib/telas/time-feedback.mjs';

export async function tela(ctx) {
  if (ctx.metodo === 'POST') {
    const c = ctx.corpo || {}, nota = c.nota === 'boa' || c.nota === 'ruim' ? c.nota : null;
    if (nota && c.chave) TF.gravar(TF.ARQ.auditoria, { chave: TF.limpar(c.chave, 80), conversa: TF.limpar(c.conversa, 60), nome: TF.limpar(c.nome, 80), mensagem: TF.limpar(c.mensagem, 1500), framework: TF.limpar(c.framework, 60), nota, comentario: TF.limpar(c.comentario, 500) });
    return { redirecionar: '/central/auditoria' + (c.f ? '?f=' + encodeURIComponent(c.f) : '') };
  }
  const notas = new Map(TF.ler(TF.ARQ.auditoria).map(x => [x.chave, x]));
  const dec = oraculo.log(3, { ev: 'decisao' }).filter(d => !d.simulado && d.acao === 'responder' && d.mensagens?.length && !String(d.conversa || '').startsWith('teste-')).reverse();
  const itens = dec.map(d => ({ ...d, chave: d.t + '|' + d.conversa, nota: notas.get(d.t + '|' + d.conversa) }));
  const f = ['', 'sem', 'boa', 'ruim'].includes(ctx.query.f) ? ctx.query.f : 'sem';
  const lista = itens.filter(x => f === '' || (f === 'sem' ? !x.nota : x.nota?.nota === f)).slice(0, 40);
  const cont = k => itens.filter(x => k === 'sem' ? !x.nota : x.nota?.nota === k).length;
  return { titulo: 'Auditoria das conversas', html: ui.h`${ui.cabecalho({ titulo: 'Auditoria das conversas', sub: 'Respostas reais do Oráculo nos últimos 3 dias. Marque boa ou ruim; o "ruim" com o motivo vira correção no prompt do Oráculo (ele para de repetir o erro).' })}
    ${ui.filtros('/central/auditoria', ctx.query, [{ id: 'sem', rotulo: 'Sem avaliação', n: cont('sem') }, { id: 'ruim', rotulo: 'Ruins', n: cont('ruim') }, { id: 'boa', rotulo: 'Boas', n: cont('boa') }, { id: '', rotulo: 'Todas', n: itens.length }])}
    ${lista.length ? lista.map(d => ui.cartao(`${d.nome || 'Lead'} · ${ui.fmtDataHora(d.t)}`, ui.h`
      <p class="mudo pequeno">${d.classificacao || ''}${d.framework ? ' · framework: ' + d.framework.replace(/\.md$/, '') + (d.framework_fonte ? ` (${d.framework_fonte})` : '') : ''}${d.ligacao ? ' · 📞 pediu ligação' : ''}${d.grupo ? ' · grupo ' + d.grupo : ''}</p>
      <div class="balao-auditoria">${d.mensagens.join('\n')}</div>
      <p class="mudo pequeno mt">Por que respondeu assim: ${d.motivo || '—'}</p>
      ${d.nota ? ui.aviso(`Avaliada como ${d.nota.nota.toUpperCase()}${d.nota.comentario ? ': ' + d.nota.comentario : ''}`, d.nota.nota === 'boa' ? 'ok' : 'alerta') : ui.h`<form class="formulario auditoria-form" method="post" action="/central/auditoria">
        ${['chave', 'conversa', 'nome', 'framework'].map(k => ui.h`<input type="hidden" name="${k}" value="${d[k] || ''}">`)}<input type="hidden" name="mensagem" value="${d.mensagens.join('\n')}"><input type="hidden" name="f" value="${f}">
        <label class="campo"><span>O que estava errado? (obrigatório se for ruim)</span><input type="text" name="comentario" placeholder="ex.: prometeu prazo, foi longo demais, ignorou a pergunta dele"></label>
        <div class="linha"><button class="botao" type="submit" name="nota" value="boa">👍 Boa</button><button class="botao" type="submit" name="nota" value="ruim">👎 Ruim</button></div></form>`}`)) : ui.vazio('Nada nesta lista.')}
    ${ui.comoContamos('decisões de resposta do Oráculo registradas no log dos últimos 3 dias (sem simulações e sem a bateria de testes). As avaliações ficam em painel/dados/auditoria.jsonl; as 15 últimas "ruins" com motivo entram no prompt do Oráculo.')}` };
}
