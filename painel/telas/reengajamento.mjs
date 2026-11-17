// Tela /reengajamento — Reengajamento e perdidos. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// CRM só leitura (GET, via lib/telas/canais.mjs, com cache de 5 min) e arquivos do Oráculo (plano diretor, seção 6). Nada grava nem envia.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as dados from '../lib/dados.mjs';
import * as C from '../lib/telas/canais.mjs';
import * as crm from '../lib/crm.mjs';
import * as K from '../lib/telas/campanha.mjs';

const ABAS = [
  { id: 'perdidos', rotulo: 'Perdidos' },
  { id: 'ofertas', rotulo: 'Oferta e sequência' },
  { id: 'reativacao', rotulo: 'Reativação' },
  { id: 'campanha', rotulo: 'Campanha' },
];

export async function tela(ctx) {
  const atual = ui.abaAtual(ctx.query, ABAS);
  const cabecalho = ui.cabecalho({
    titulo: 'Reengajamento e perdidos',
    sub: 'Quem foi perdido, por quê, há quanto tempo, e o que oferecer para cada grupo. A oferta nunca sai por e-mail com preço; o preço só aparece na conversa, com lead quente.',
  });

  let lista = null, erroCRM = null;
  // a aba Campanha lê o estado do Oráculo: não espera a lista de perdidos (10 s a frio) e abre mesmo sem o CRM
  if (atual !== 'campanha') try { lista = await C.perdidosCRM(); } catch (e) { erroCRM = e; console.error('[reengajamento] CRM:', e); }
  if (erroCRM) {
    return { titulo: 'Reengajamento', html: ui.h`${cabecalho}${ui.aviso('O CRM não respondeu agora, então esta tela não tem os perdidos. Ela tenta de novo sozinha quando a próxima consulta rodar. Veja o terminal do painel para o erro.', 'erro')}` };
  }

  const abas = ABAS.map(a => ({ ...a, n: a.id === 'perdidos' && lista ? lista.length : undefined }));
  let corpo;
  if (atual === 'perdidos') corpo = await abaPerdidos(lista);
  else if (atual === 'ofertas') corpo = await abaOfertas(lista);
  else if (atual === 'campanha') corpo = await abaCampanha(ctx.agora || new Date());
  else corpo = await abaReativacao();

  return { titulo: 'Reengajamento', html: ui.h`${cabecalho}${ui.abas('/reengajamento', abas, atual)}${corpo}` };
}

// ---------- campanha de reengajar (estado.campanha do Oráculo; a conta e o HTML ficam em lib/telas/campanha.mjs) ----------
async function abaCampanha(agora) {
  const camp = oraculo.estado().campanha || null; // lido do estado.json a cada abertura (só relê o arquivo quando ele muda): a fila bate com o Oráculo na hora
  // quem respondeu depois do envio: uma consulta ao CRM (GET) pelas conversas dos enviados. Se falhar, vale o número que o Oráculo gravou na leva.
  const enviados = (camp?.levas || []).flatMap(l => l.itens || []).filter(i => i.status === 'enviado' && i.conversa_id && i.enviado_em);
  let respondeu = null;
  if (enviados.length) try {
    const desde = enviados.map(i => i.enviado_em).sort()[0];
    // ponytail: uma página por lote de conversas; se a campanha passar de centenas de respostas por lote, paginar
    const msgs = await crm.porIds('whatsapp_mensagens', 'conversa_id,enviada_em', 'conversa_id', [...new Set(enviados.map(i => i.conversa_id))], { ttl: 30, extra: `&direcao=eq.entrada&enviada_em=gt.${encodeURIComponent(desde)}` });
    respondeu = new Set(enviados.filter(i => msgs.some(m => m.conversa_id === i.conversa_id && m.enviada_em > i.enviado_em)).map(i => i.conversa_id));
  } catch (e) { console.error('[reengajamento] respostas da campanha:', e); }
  else respondeu = new Set();
  return K.html(K.resumo(camp, K.cfgDoOraculo(agora), agora, respondeu));
}

// ---------- grupos por motivo (mesma conta nas duas abas) ----------
function grupos(lista) {
  const m = new Map();
  for (const p of lista) {
    const rot = p.tipo === 'ipc' ? `Descarte: ${p.motivo}` : (p.motivo || 'Sem motivo registrado');
    const chave = `${rot}|${p.linhaPlano || ''}`;
    if (!m.has(chave)) m.set(chave, { rotulo: rot, linhaPlano: p.linhaPlano, total: 0, contato: 0, recencia: Object.fromEntries(C.RECENCIA.map(r => [r.id, 0])), itens: [] });
    const g = m.get(chave);
    g.total++; if (p.contatoDepois) g.contato++; g.recencia[p.recencia]++; g.itens.push(p);
  }
  const gs = [...m.values()].sort((a, b) => b.total - a.total);
  // o mesmo motivo pode cair em mais de uma linha do plano (por funil ou por etapa): quando repete, o rótulo diz qual é
  const vezes = {}; for (const g of gs) vezes[g.rotulo] = (vezes[g.rotulo] || 0) + 1;
  for (const g of gs) if (vezes[g.rotulo] > 1) g.rotulo += ' · ' + (/aceite ou no pagamento/.test(g.linhaPlano || '') ? 'depois do aceite ou no pagamento' : 'funil ' + [...new Set(g.itens.map(p => p.funil))].sort().reverse().join(' e '));
  return gs;
}

async function abaPerdidos(lista) {
  const gs = grupos(lista), total = lista.length;
  const contato = lista.filter(p => p.contatoDepois).length, semMotivo = lista.filter(p => !p.motivo).length;
  const porRecencia = C.RECENCIA.map(r => ({ r, n: lista.filter(p => p.recencia === r.id).length, c: lista.filter(p => p.recencia === r.id && p.contatoDepois).length }));
  const porFaixa = C.FAIXAS.map(f => ({ f, n: lista.filter(p => p.faixa === f.id).length, c: lista.filter(p => p.faixa === f.id && p.contatoDepois).length }));

  const kpis = ui.grade(4, [
    ui.kpi({ rotulo: 'Negócios perdidos', valor: ui.num(total), destaque: true, icone: 'voltar', como: 'negócios com status perdido no CRM, sem filtro de data (o histórico tem cerca de 6 meses). Cada negócio conta uma vez.' }),
    ui.kpi({ rotulo: 'Com contato depois da perda', valor: ui.num(contato), icone: 'chat', como: `conversa de WhatsApp ou atividade concluída com o mesmo contato, com data depois da última atualização do negócio perdido (${ui.pct(contato, total)} do total). Aproximação.` }),
    ui.kpi({ rotulo: 'Sem motivo registrado', valor: ui.num(semMotivo), icone: 'alerta', como: 'negócio perdido sem motivo de perda nem motivo de descarte (loss_reason_id e ipc_reason_id vazios).' }),
    ui.kpi({ rotulo: 'Perdidos há até 30 dias', valor: ui.num(porRecencia[0].n), icone: 'relogio', como: 'dias desde a última atualização do negócio perdido, em Brasília. Perda recente entra antes na régua.' }),
  ], 'kpis');

  const tabMotivo = ui.tabela([
    { rotulo: 'Motivo', valor: g => ui.h`<b>${g.rotulo}</b>` },
    { rotulo: 'Perdidos', valor: g => ui.num(g.total) },
    ...C.RECENCIA.map(r => ({ rotulo: r.rotulo, valor: g => ui.num(g.recencia[r.id]) })),
    { rotulo: 'Com contato depois', valor: g => `${ui.num(g.contato)} (${ui.pct(g.contato, g.total)})` },
    { rotulo: 'Linha do plano diretor', valor: g => g.linhaPlano || ui.selo('sem linha no plano', 'neutro') },
  ], gs, { vazio: 'Nenhum perdido no CRM.' });

  const tabRecencia = ui.tabela([
    { rotulo: 'Perdido há', valor: r => r.r.rotulo },
    { rotulo: 'Perdidos', valor: r => ui.num(r.n) },
    { rotulo: 'Com contato depois', valor: r => `${ui.num(r.c)} (${ui.pct(r.c, r.n)})` },
  ], porRecencia, { vazio: 'Sem dados.' });

  const tabFaixa = ui.tabela([
    { rotulo: 'Faturamento', valor: f => f.f.rotulo },
    { rotulo: 'Perdidos', valor: f => ui.num(f.n) },
    { rotulo: 'Com contato depois', valor: f => `${ui.num(f.c)} (${ui.pct(f.c, f.n)})` },
  ], porFaixa, { vazio: 'Sem dados.' });

  return ui.h`${kpis}
    ${ui.cartao('Perdidos por motivo e recência', ui.h`${tabMotivo}${ui.comoContamos(`motivo de perda do CRM (loss_reason_id); descartes de ICP entram como "Descarte". Motivo que aparece em mais de uma linha traz o funil ou a etapa em que o negócio foi perdido. Recência = dias desde a última atualização do negócio perdido. A linha do plano liga o motivo à sequência da seção 6.3, do plano diretor. Total de ${ui.num(total)} negócios: as colunas de recência somam o total de cada linha.`)}`, { sub: 'Clique em "Oferta e sequência" para ver o que o plano manda para cada grupo' })}
    ${ui.grade(2, [
      ui.cartao('Recência', ui.h`${tabRecencia}${ui.comoContamos('dias desde a última atualização do negócio perdido, contados em Brasília.')}`),
      ui.cartao('Faixa de faturamento', ui.h`${tabFaixa}${ui.comoContamos('faturamento do negócio no CRM (campo personalizado). Sem faixa padrão vai para "Sem faturamento preenchido". As faixas são as da seção 6.2 do plano.')}`),
    ])}`;
}

async function abaOfertas(lista) {
  const gs = grupos(lista);
  const cartoesFaixa = C.FAIXAS.map(f => {
    const oferta = C.ofertaDaFaixa(f), n = lista.filter(p => p.faixa === f.id).length;
    return ui.cartao(f.rotulo, ui.h`${ui.ficha([
      ['Perdidos nesta faixa', ui.num(n)],
      ['Oferta (seção 6.2)', oferta?.oferta || 'sem linha no plano'],
      ['Quem fala o preço e quando', oferta?.quem || '—'],
      ['Papel do SDR David', 'Responde quem respondeu no WhatsApp. Preço só com lead quente.'],
      ['Papel do e-mail', 'Manda o contato sem preço. Quem responde vai para o SDR David.'],
    ])}${ui.comoContamos(`oferta e quem fala o preço vêm do plano diretor (seção 6.2), lidos do arquivo. Contagem: negócios perdidos desta faixa de faturamento no CRM. A regra "sem outro negócio" da primeira faixa não é conferida aqui.`)}`, { sub: `${ui.num(n)} perdidos` });
  });
  const cartoesMotivo = gs.map(g => {
    const seq = g.linhaPlano ? C.sequenciaDoPlano(g.linhaPlano) : null;
    return ui.cartao(g.rotulo, ui.h`${seq ? ui.ficha([
      ['Mensagem (sem preço)', seq.mensagem],
      ['Sequência de toques', seq.sequencia],
      ['Parada', seq.parada],
      ['Papel do SDR David', 'Entra quando a pessoa responde no WhatsApp; oferta de preço só com lead quente.'],
      ['Papel do e-mail', 'Faz os toques de e-mail da sequência. Sem envio hoje (ActiveCampaign sem chave).'],
    ]) : ui.aviso('Este motivo não tem linha própria na seção 6.3 do plano. Decisão do David antes de qualquer toque.', 'alerta')}${ui.comoContamos(`${ui.num(g.total)} perdidos com este motivo; ${ui.num(g.contato)} com contato depois da perda.`)}`, { sub: `${ui.num(g.total)} perdidos · ${ui.num(g.contato)} com contato depois` });
  });
  const filas = await C.cartaoFilas('Filas do Pipeline Review ligadas ao reengajamento', C.FILAS_REENGAJAMENTO, { nota: 'Em D3 e E3 a exclusão de quem já recebeu o e-mail de Black Friday não é conferida.' });
  return ui.h`${ui.grade(2, cartoesFaixa)}<h2 class="sub">Por motivo de perda</h2>${ui.grade(2, cartoesMotivo)}${filas}`;
}

async function abaReativacao() {
  let abertos = [];
  const f = await dados.funis();
  const reativacao = f.funis.filter(x => /reativ/i.test(x.nome));
  const idsFunil = new Set(reativacao.map(x => x.id));
  try { abertos = (await dados.negociosAbertos()).filter(n => idsFunil.has(n.funilId)); } catch (e) { console.error('[reengajamento] reativação:', e); return ui.aviso('Não consegui ler os negócios abertos da Reativação agora. Veja o terminal do painel.', 'erro'); }
  const porEtapa = new Map();
  for (const n of abertos) {
    if (!porEtapa.has(n.etapaId)) porEtapa.set(n.etapaId, { nome: n.etapa, ordem: n.ordem ?? 999, n: 0, valor: 0, parados: 0 });
    const e = porEtapa.get(n.etapaId); e.n++; e.valor += n.valor || 0; if ((n.diasParado ?? 0) >= 30) e.parados++;
  }
  const etapas = [...porEtapa.values()].sort((a, b) => a.ordem - b.ordem);
  const total = abertos.length, valor = abertos.reduce((s, n) => s + (n.valor || 0), 0);
  const plano = oraculo.doc('plano-diretor-comercial.md') || '';
  const paragrafo = (plano.match(/### 6\.5[^\n]*\n+([\s\S]*?)(?=\n---|\n##|$)/)?.[1] || '').trim();
  const kpis = ui.grade(3, [
    ui.kpi({ rotulo: 'Negócios abertos na Reativação', valor: ui.num(total), destaque: true, icone: 'ciclo', como: `negócios abertos em funil(s) cujo nome contém "Reativação" (${reativacao.map(x => x.nome).join(', ') || 'nenhum'}). Ao vivo do CRM, cache de 2 min.` }),
    ui.kpi({ rotulo: 'Valor somado', valor: ui.brl(valor), icone: 'dinheiro', como: 'soma do campo valor desses negócios. Valor de referência: não é previsão de receita.' }),
    ui.kpi({ rotulo: 'Parados há 30 dias ou mais', valor: ui.num(abertos.filter(n => (n.diasParado ?? 0) >= 30).length), icone: 'relogio', como: 'negócios sem alteração no CRM há 30 dias ou mais (updated_at).' }),
  ], 'kpis');
  const tab = ui.tabela([
    { rotulo: 'Etapa de retorno', valor: e => e.nome },
    { rotulo: 'Negócios', valor: e => ui.num(e.n) },
    { rotulo: 'Valor', valor: e => ui.brl(e.valor) },
    { rotulo: 'Parados há 30+ dias', valor: e => ui.num(e.parados) },
  ], etapas, { vazio: reativacao.length ? 'Nenhum negócio aberto na Reativação.' : 'Nenhum funil de Reativação no CRM.' });
  return ui.h`${kpis}
    ${ui.cartao('Reativação por etapa de retorno', ui.h`${tab}${ui.comoContamos('negócios abertos nos funis de Reativação, agrupados pela etapa atual, na ordem do funil. "Parados" conta negócios sem alteração há 30 dias ou mais.')}`, { sub: 'Mesmo público da seção 6.5 do plano' })}
    ${ui.cartao('Ordem e oferta (seção 6.5 do plano)', paragrafo ? ui.md(paragrafo) : ui.vazio('O plano diretor não tem a seção 6.5 neste arquivo.'), { sub: 'Lido do plano diretor, sem alteração' })}`;
}
