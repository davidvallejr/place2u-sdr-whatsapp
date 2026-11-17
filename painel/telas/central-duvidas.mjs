// Tela /central/duvidas — perguntas de lead que a base não respondia. O time responde uma vez; a resposta entra no prompt do Oráculo.
import path from 'node:path';
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as TF from '../lib/telas/time-feedback.mjs';

export async function tela(ctx) {
  if (ctx.metodo === 'POST') {
    const c = ctx.corpo || {};
    if (c.pergunta && c.resposta && String(c.resposta).trim()) TF.gravar(TF.ARQ.respostas, { pergunta: TF.limpar(c.pergunta, 300), resposta: TF.limpar(c.resposta, 1200) });
    return { redirecionar: '/central/duvidas' };
  }
  const pend = TF.ler(path.join(oraculo.ORACULO_DIR, 'conhecimento-pendente.jsonl')).reverse(), resp = TF.ler(TF.ARQ.respostas), respondida = new Map(resp.map(r => [r.pergunta, r]));
  const abertas = pend.filter(p => !respondida.has(p.pergunta)), feitas = resp.slice().reverse();
  return { titulo: 'Dúvidas sem resposta', html: ui.h`${ui.cabecalho({ titulo: 'Dúvidas sem resposta', sub: 'Perguntas de leads que a base de conhecimento não cobria (o Oráculo respondeu de forma genérica). Responda uma vez: a resposta passa a valer para todos os leads.' })}
    ${ui.grade(2, [ui.kpi({ rotulo: 'Esperando resposta do time', valor: ui.num(abertas.length), icone: 'alerta', destaque: !!abertas.length, como: 'perguntas que o Oráculo marcou como fora da base (campo duvida_sem_base) e que ainda não foram respondidas aqui.' }), ui.kpi({ rotulo: 'Já respondidas', valor: ui.num(resp.length), icone: 'check', como: 'respostas do time em painel/dados/respostas-conhecimento.jsonl; as 40 mais recentes entram no prompt do Oráculo.' })])}
    ${abertas.length ? abertas.slice(0, 30).map(p => ui.cartao(p.pergunta, ui.h`<p class="mudo pequeno">${p.nome || 'Lead'} · ${ui.fmtDataHora(p.t)}</p>
      <form class="formulario" method="post" action="/central/duvidas"><input type="hidden" name="pergunta" value="${p.pergunta}">
      <label class="campo"><span>Resposta do time (curta e verdadeira; vira regra para o Oráculo)</span><textarea name="resposta" rows="3" required></textarea></label>
      <button class="botao botao-primario" type="submit">Salvar resposta</button></form>`)) : ui.vazio('Nenhuma dúvida esperando. 🎉')}
    ${feitas.length ? ui.cartao('Respondidas', ui.tabela([{ rotulo: 'Pergunta', valor: r => r.pergunta }, { rotulo: 'Resposta do time', valor: r => r.resposta }, { rotulo: 'Quando', valor: r => ui.fmtDataHora(r.t) }], feitas.slice(0, 40))) : ''}` };
}
