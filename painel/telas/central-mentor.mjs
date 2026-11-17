// Tela /central/mentor — planos do Mentor de negociação (o que mandar, áudio, vídeo bolinha, gatilhos) e pedido de plano na hora.
// O pedido vai para painel/dados/mentor-pedidos.jsonl; o Oráculo gera na próxima rodada (até 3 por rodada) e grava em estado.mentor.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as TF from '../lib/telas/time-feedback.mjs';
import path from 'node:path';

const ARQ = path.join(oraculo.DADOS_DIR, 'mentor-pedidos.jsonl');
const TEMP = { quente: ['🔥 quente', 'quente'], morno: ['🟠 morno', 'morno'], frio: ['🧊 frio', 'frio'], perdendo: ['⚠️ perdendo', 'erro'] };
export async function tela(ctx) {
  if (ctx.metodo === 'POST') {
    const id = String(ctx.corpo?.deal || '').match(/[0-9a-f-]{36}/)?.[0];
    if (id) TF.gravar(ARQ, { deal: id, enviar: ctx.corpo?.enviar === 'sim' });
    return { redirecionar: '/central/mentor?pedido=1' };
  }
  const planos = Object.entries(oraculo.estado()?.mentor || {}).map(([deal, m]) => ({ deal, ...m })).sort((a, b) => b.t - a.t);
  const vendedores = [...new Set(planos.map(p => p.vendedor).filter(Boolean))].sort();
  const v = vendedores.includes(ctx.query.v) ? ctx.query.v : '', lista = planos.filter(p => !v || p.vendedor === v);
  const P = p => p.plano || {};
  return { titulo: 'Mentor de negociação', html: ui.h`${ui.cabecalho({ titulo: 'Mentor de negociação', sub: 'Para cada negócio perto de fechar: a leitura do que trava, o próximo passo, a mensagem pronta, o roteiro de áudio e de vídeo bolinha e os gatilhos certos. O vendedor recebe no WhatsApp às 9h (3 negócios por vendedor) e o plano fica como nota no negócio do CRM.' })}
    ${ctx.query.pedido ? ui.aviso('Pedido registrado: o Oráculo gera o plano em até 1 minuto. Atualize a página.', 'ok') : ''}
    ${ui.cartao('Gerar plano agora', ui.h`<form class="formulario" method="post" action="/central/mentor"><label class="campo"><span>Link ou código do negócio no CRM</span><input type="text" name="deal" placeholder="https://crm.place2u.com.br/deal/..." required></label>
      <label class="campo"><span>Enviar também no WhatsApp do vendedor?</span><select name="enviar"><option value="nao">Não, só gerar</option><option value="sim">Sim, enviar</option></select></label><button class="botao botao-primario" type="submit">Gerar plano</button></form>`)}
    ${ui.filtros('/central/mentor', ctx.query, [{ id: '', rotulo: 'Todos', n: planos.length }, ...vendedores.map(x => ({ id: x, rotulo: x.split(' ')[0], n: planos.filter(p => p.vendedor === x).length }))], { nome: 'v' })}
    ${lista.length ? lista.slice(0, 30).map(p => ui.cartao(p.titulo || 'Negócio', ui.h`
      <p class="linha">${ui.selo(...(TEMP[P(p).temperatura] || [P(p).temperatura || '—', 'neutro']))} <span class="mudo pequeno">${p.etapa} · ${p.vendedor} · ${p.valor ? ui.brl(p.valor) : 'sem valor'} · parado há ${p.diasParado} dia(s) · plano ${ui.haQuanto(p.t)}</span></p>
      <p class="mt"><b>Leitura:</b> ${P(p).leitura}</p><p class="mt"><b>Próximo passo (${P(p).quando}):</b> ${P(p).proximo_passo}</p>
      <div class="grade g3 mt">${[['💬 Mensagem pronta', P(p).mensagem_whatsapp], ['🎙️ Áudio (30–45 s)', P(p).audio_roteiro], ['🎥 Vídeo bolinha', `${P(p).video_bolinha?.roteiro || ''}\n\nMostrar: ${P(p).video_bolinha?.mostrar || ''}`]].map(([t, x]) => ui.h`<div><h3>${t}</h3><div class="balao-auditoria">${x || '—'}</div></div>`)}</div>
      ${P(p).material ? ui.h`<p class="mt"><b>📎 Material:</b> ${P(p).material}</p>` : ''}
      <p class="mt"><b>🧠 Gatilhos:</b></p><ul>${(P(p).gatilhos || []).map(g => ui.h`<li>${g}</li>`)}</ul>
      <p><b>❓ Pergunta de fechamento:</b> ${P(p).pergunta_fechamento}</p><p class="mt"><b>⚠️ Cuidado:</b> ${P(p).cuidado}</p>`, { acao: ui.botao('Abrir no CRM', `https://crm.place2u.com.br/deal/${p.deal}`, { externo: true }) })) : ui.vazio('Nenhum plano ainda. Os planos saem às 9h (seg–sex) ou quando você pede acima.')}` };
}
