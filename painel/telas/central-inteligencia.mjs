// Tela /central/inteligencia — retroalimentação do SDR IA: custo, diagnóstico com números (Place Sprints),
// o que gera reunião e venda (aprendizados), teste A/B das aberturas e saúde do sistema (vigia).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as C from '../lib/telas/central.mjs';
import * as V from '../lib/telas/central-ui.mjs';

const usd = n => 'US$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const linhaAprendizado = (o = {}) => Object.entries(o).map(([nome, v]) => ({ nome, ...v })).sort((a, b) => (b.vendas || 0) * 10 + b.reunioes * 3 + b.respostas - ((a.vendas || 0) * 10 + a.reunioes * 3 + a.respostas));
const tabAprendizado = (linhas, rotulo, vazio = 'Ainda sem dados.') => ui.tabela([
  { rotulo, valor: x => ui.h`<b>${x.nome}</b>${x.usos < 20 ? ui.h` <small class="mudo">amostra pequena</small>` : ''}` },
  { rotulo: 'Conversas', valor: x => ui.num(x.usos), classe: 'direita' },
  { rotulo: 'Responderam', valor: x => `${ui.num(x.respostas)} (${ui.pct(x.respostas, x.usos)})`, classe: 'direita' },
  { rotulo: 'Reunião', valor: x => `${ui.num(x.reunioes)} (${ui.pct(x.reunioes, x.usos)})`, classe: 'direita' },
  { rotulo: 'Venda', valor: x => x.vendas ? `${ui.num(x.vendas)} · ${ui.brl(x.valor)}` : '—', classe: 'direita' },
], linhas, { vazio });

export async function tela(ctx) {
  const e = oraculo.estado() || {}, ap = oraculo.aprendizados() || {}, agora = ctx.agora;
  let merov = null; try { merov = JSON.parse(fs.readFileSync(path.join(oraculo.ORACULO_DIR, 'merovingio.json'), 'utf8')); } catch { }
  const NIVEL = { anedota: ['anedota', 'neutro'], ruido: ['ruído', 'neutro'], correlacao: ['correlação', 'info'], causal: ['causal', 'ok'] };
  const merovItens = merov ? Object.values(merov.dimensoes || {}).flatMap(d => d.itens.map(i => ({ ...i, dim: d.rotulo }))).filter(i => i.n > 0).sort((a, b) => ({ causal: 0, correlacao: 1, ruido: 2, anedota: 3 })[a.nivel] - ({ causal: 0, correlacao: 1, ruido: 2, anedota: 3 })[b.nivel] || b.n - a.n) : [];
  const custos = e.custos || {}, dia = oraculo.diaSP(agora);
  const somaDias = n => Object.entries(custos).filter(([d]) => Date.parse(d + 'T12:00:00-03:00') > agora.getTime() - n * 864e5).reduce((t, [, c]) => ({ usd: t.usd + c.usd, chamadas: t.chamadas + c.chamadas }), { usd: 0, chamadas: 0 });
  const c7 = somaDias(7), c30 = somaDias(30);
  let reunioesIA7 = 0; try { const D = await C.carregar(agora); reunioesIA7 = D.reunioes.filter(r => r.origem === 'ia' && r.marcadaEm && r.marcadaEm.getTime() > agora.getTime() - 7 * 864e5).length; } catch { }

  // diagnóstico com números: leads com contas e dinheiro na mesa
  let CICLOS = null; try { CICLOS = await import(pathToFileURL(path.join(oraculo.ORACULO_DIR, 'ciclos.mjs')).href); } catch { }
  const nomes = {}; for (const ev of oraculo.log(30, { ev: 'ciclos_calculo' })) if (ev.conversa) nomes[ev.conversa] = ev.nome || nomes[ev.conversa];
  const reuniaoDe = Object.fromEntries(Object.entries(e.reunioes || {}).map(([cid, r]) => [cid, r]));
  const diag = CICLOS ? Object.entries(e.numeros || {}).map(([cid, n]) => { const c = CICLOS.calcular(n); return { cid, nome: nomes[cid] || reuniaoDe[cid]?.nome || '(lead)', c, urg: CICLOS.urgencia(c), reuniao: !!(e.agendados || {})[cid] }; }).filter(x => x.c.chaves.length) : [];
  diag.sort((a, b) => (b.urg?.risco || 0) - (a.urg?.risco || 0));
  const comConta = oraculo.log(30, { ev: 'ciclos_resposta_com_conta' }).length;

  let bateria = null; try { bateria = JSON.parse(fs.readFileSync(path.join(oraculo.ORACULO_DIR, 'bateria-resultado.json'), 'utf8')); } catch { }
  let vigia = null; try { vigia = JSON.parse(fs.readFileSync('/var/lib/place2u-vigia.json', 'utf8')); } catch { }
  return {
    titulo: 'Inteligência do SDR IA',
    html: ui.h`${ui.cabecalho({ titulo: 'Inteligência e retroalimentação', sub: 'O que o SDR IA está aprendendo: custo, diagnósticos com números, o que gera reunião e venda, teste A/B e saúde do sistema.' })}
    ${ui.grade(4, [
      ui.kpi({ rotulo: 'Custo de IA hoje', valor: usd(custos[dia]?.usd), como: 'soma do custo informado pela API do Claude em todas as chamadas do Oráculo hoje (respostas, lembretes, ensino, e-mail, pós-reunião). Imagens da OpenAI não entram.', icone: 'dinheiro', sub: `${ui.num(custos[dia]?.chamadas || 0)} chamada(s)` }),
      ui.kpi({ rotulo: 'Custo de IA (7 dias)', valor: usd(c7.usd), como: 'mesma soma, últimos 7 dias. A contagem começou em 17/11/2026.', icone: 'grafico', sub: `30 dias: ${usd(c30.usd)}` }),
      ui.kpi({ rotulo: 'Custo por reunião (7 dias)', valor: reunioesIA7 ? usd(c7.usd / reunioesIA7) : '—', como: 'custo de IA dos últimos 7 dias ÷ reuniões marcadas pelo SDR IA nesse período (planilha AGENDA · PONTO ZERO, pela data em que foi marcada).', icone: 'alvo', destaque: true, sub: `${ui.num(reunioesIA7)} reunião(ões) do SDR IA` }),
      ui.kpi({ rotulo: 'Diagnósticos com números', valor: ui.num(diag.length), como: 'leads que mandaram números do produto (vendas, estoque, custo, preço…) e para quem o sistema calculou estoque, margem, ROAS ou caixa (método Place Sprints).', icone: 'raio', sub: `${ui.num(comConta)} resposta(s) com a conta citada (30 dias)` }),
    ])}
    ${ui.cartao('Dinheiro na mesa dos leads (contas do Place Sprints)', ui.h`${ui.tabela([
      { rotulo: 'Lead', valor: x => ui.h`<b>${x.nome}</b>${x.reuniao ? ui.h` ${ui.selo('reunião marcada', 'ok')}` : ''}` },
      { rotulo: 'Venda em risco', valor: x => x.c.estoque?.risco ? ui.brl(x.c.estoque.risco) : '—', classe: 'direita' },
      { rotulo: 'Estoque', valor: x => x.c.estoque ? `${x.c.estoque.cobertura} dias${x.c.estoque.pedirAgora ? ' · pedir já' : ''}` : '—' },
      { rotulo: 'Margem', valor: x => x.c.margem ? (x.c.margem.semMargem ? 'sem margem' : `${x.c.margem.margemPct}% · ROAS mín. ${x.c.margem.roasEquilibrio}`) : '—' },
      { rotulo: 'Ads hoje', valor: x => x.c.margem?.situacaoAds ? ({ prejuizo: '🔴 prejuízo', lucro_abaixo_do_alvo: '🟠 abaixo do alvo', lucro: '🟢 lucro', no_alvo: '🟢 no alvo' })[x.c.margem.situacaoAds] : '—' },
      { rotulo: 'Falta perguntar', valor: x => ui.h`<small>${x.c.faltam.slice(0, 2).join('; ') || '—'}</small>` },
    ], diag.slice(0, 30), { vazio: 'Nenhum lead mandou números ainda. O David oferece a conta grátis do produto campeão quando a conversa permite.' })}
    ${ui.comoContamos('números que o próprio lead disse na conversa; as contas são feitas pelo código (oraculo/ciclos.mjs), nunca pela IA. Prazo do fornecedor ausente usa a premissa de 21 dias, sempre avisada ao lead.')}`)}
    ${ui.cartao('Bateria de testes (toda madrugada)', bateria ? ui.h`${ui.aviso(`${bateria.ok} de ${bateria.total} conversas passaram nas regras da casa · rodou ${ui.haQuanto(bateria.t)}`, bateria.falhas ? 'alerta' : 'ok')}${ui.tabela([{ rotulo: 'Conversa', valor: x => ui.h`<b>${x.cenario}</b>` }, { rotulo: 'Resultado', valor: x => ui.selo(x.ok ? 'passou' : 'falhou', x.ok ? 'ok' : 'erro') }, { rotulo: 'Framework', valor: x => (x.framework || '—').replace(/\.md$/, '') }, { rotulo: 'O que falhou', valor: x => x.falhas.join('; ') || '—' }], bateria.resultado)}` : ui.vazio('A bateria ainda não rodou.'), { sub: 'conversas típicas em simulação: preço, "vou pensar", agência, ocupado, números, ligação, robô' })}
    ${ui.cartao('Merovíngio: o que faz o Oráculo evoluir', ui.h`${ui.tabela([
      { rotulo: 'Escolha do Oráculo', valor: i => ui.h`<b>${i.nome}</b><br><small class="mudo">${i.dim}</small>` },
      { rotulo: 'Casos', valor: i => ui.num(i.n), classe: 'direita' },
      { rotulo: 'Reunião', valor: i => `${Math.round(i.taxa * 100)}% vs ${Math.round(i.controle * 100)}%`, classe: 'direita' },
      { rotulo: 'Evidência', valor: i => ui.selo(...(NIVEL[i.nivel] || [i.nivel, 'neutro'])) },
      { rotulo: 'Fator', valor: i => ui.h`<b class="${i.fator > 1 ? 'laranja' : ''}">${String(i.fator).replace('.', ',')}</b>`, classe: 'direita' },
    ], merovItens.slice(0, 20), { vazio: 'O Merovíngio ainda não avaliou: roda junto com o aprendizado, a cada hora.' })}
    ${ui.comoContamos(`cada escolha do Oráculo (case, abertura, diagnóstico com números, hora) é comparada com o controle. Anedota = menos de 8 casos; ruído = dentro do intervalo de Wilson do controle; correlação = diferente, mas o lead escolheu o grupo (pista, não prova); causal = diferente num teste sorteado (A/B). O fator (0,70 a 1,35) muda a escolha dos cases e, com evidência causal, manda 80% dos leads para a abertura vencedora. Avaliado ${merov?.avaliado ? ui.haQuanto(merov.avaliado) : '—'}.`)}`, { sub: 'escada de evidência: anedota → ruído → correlação → causal' })}
    <div class="grade g2">
      ${ui.cartao('Diagnóstico com números × sem conta', tabAprendizado(linhaAprendizado(ap.contas), 'Conversa'), { sub: 'mede se oferecer a conta grátis gera mais reunião e venda' })}
      ${ui.cartao('Teste A/B da abertura', tabAprendizado(linhaAprendizado(ap.variantes), 'Variante', 'Sem conversas com variante ainda.'), { sub: 'A = convite com 2 horários · B = pergunta de diagnóstico · decidir com 40+ por variante' })}
    </div>
    <div class="grade g2">
      ${ui.cartao('Cases que mais geram reunião e venda', tabAprendizado(linhaAprendizado(ap.cases).slice(0, 10), 'Case'))}
      ${ui.cartao('Por faixa de faturamento', tabAprendizado(linhaAprendizado(ap.faixas), 'Faixa'))}
    </div>
    <div class="grade g2">
      ${ui.cartao('Objeções', tabAprendizado(linhaAprendizado(ap.objecoes).slice(0, 8), 'Objeção', 'Nenhuma objeção registrada.'))}
      ${ui.cartao('Saúde do sistema (vigia)', vigia ? ui.h`<p>Última checagem: <b>${ui.haQuanto(vigia.ultimo)}</b> (a cada 15 min).</p>${(vigia.problemas || []).length ? ui.h`<ul class="alertas-central">${vigia.problemas.map(p => ui.h`<li>${p}</li>`)}</ul>` : ui.aviso('Tudo certo: Oráculo, painel, planilha, Google Agenda e backup funcionando.', 'ok')}<p class="mudo pequeno mt">Quando algo quebra, o vigia avisa no WhatsApp do ALERTA_TELEFONE e avisa de novo quando normaliza.</p>` : ui.vazio('O vigia ainda não rodou.'))}
    </div>
    ${ui.comoContamos(`aprendizados do Oráculo (oraculo/aprendizados.json), últimos 30 dias, ${ui.num(ap.conversas || 0)} conversas conduzidas, atualizado ${ap.atualizado ? ui.haQuanto(ap.atualizado) : '—'}. Venda = negócio ganho do mesmo contato depois da primeira mensagem do Oráculo. Esses números voltam para o prompt do David a cada hora (o que gera venda e reunião vira preferência).`)}`,
  };
}
