// Números da tela Indicadores: o que dá para medir no CRM (só leitura, com cache) e o que ainda não dá (dito como "a medir").
// Cada indicador: { nome, base, meta, como, valor } . valor = texto pronto, ou null quando é "a medir".
import * as ui from '../ui.mjs';
import * as crm from '../crm.mjs';
import * as dados from '../dados.mjs';
import * as oraculo from '../oraculo.mjs';
import { tetoFrioDoDia } from './canais.mjs';
import * as L from './pipeline-vendas.mjs';

const DIA = 864e5;
const FEITAS = new Set(['feita', 'qualificado', 'parcial', 'desqualificado']);
const pct = x => (x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const hojeSP = () => oraculo.diaSP();
const ontemSP = () => oraculo.diaSP(Date.now() - DIA);
const inicioMes = () => new Date(hojeSP().slice(0, 8) + '01T00:00:00-03:00').toISOString();
const soma = ds => ds.reduce((s, d) => s + Number(d.value || 0), 0);

// Leads da caixa sem nenhuma atividade concluída (entre os ids dados).
async function semContato(ids) {
  if (!ids.length) return { sem: 0, total: 0 };
  const feitas = await crm.porIds('activities', 'lead_inbox_id', 'lead_inbox_id', ids, { ttl: 120, extra: '&status=eq.done' });
  const com = new Set(feitas.map(a => a.lead_inbox_id));
  return { sem: ids.filter(id => !com.has(id)).length, total: ids.length };
}

// Reuniões dos últimos 7 dias por closer (marcadas = criadas nos 7 dias; feitas e faltas = com data nos 7 dias).
export async function reunioesSemana(agora = Date.now()) {
  const r = await dados.reunioes({ diasAtras: 8 });
  const de = agora - 7 * DIA;
  const porCloser = {};
  const ficha = c => (porCloser[c || 'Sem responsável'] ||= { closer: c || 'Sem responsável', marcadas: 0, feitas: 0, faltas: 0 });
  for (const x of r.todas) {
    if (new Date(x.marcadaEm).getTime() >= de) ficha(x.closer).marcadas++;
    const q = new Date(x.quando).getTime();
    if (q >= de && q <= agora) {
      if (x.resultado.tipo === 'no_show') ficha(x.closer).faltas++;
      else if (FEITAS.has(x.resultado.tipo)) ficha(x.closer).feitas++;
    }
  }
  const closers = Object.values(porCloser).sort((a, b) => a.closer.localeCompare(b.closer, 'pt-BR'));
  const tot = closers.reduce((t, c) => ({ marcadas: t.marcadas + c.marcadas, feitas: t.feitas + c.feitas, faltas: t.faltas + c.faltas }), { marcadas: 0, feitas: 0, faltas: 0 });
  const vendedores = await dados.closers(), trioM = vendedores.map(n => porCloser[n]?.marcadas || 0);
  return { closers, tot, vendedores, diferencaTrio: Math.max(...trioM) - Math.min(...trioM) };
}

async function medir(spec) {
  if (!spec.fn) return { ...spec, valor: null };
  try { const r = await spec.fn(); return { ...spec, valor: r.valor, como: r.como || spec.como }; }
  catch (e) { console.error('[indicadores]', spec.nome + ':', e.message); return { ...spec, valor: null, como: 'O CRM não respondeu agora. Recarregue a página em instantes.' }; }
}
const aMedir = (nome, base, meta, motivo, como = '') => ({ nome, base, meta, como: motivo, fn: null, aMedir: true });

export async function indicadores(agora = Date.now()) {
  const frio = tetoFrioDoDia();
  const semana = await reunioesSemana(agora).catch(e => { console.error('[indicadores] reuniões:', e.message); return null; });

  // Vendas ganhas desde o começo do mês (ou 7 dias, se for mais)
  const desdeGanhos = new Date(Math.min(Date.parse(inicioMes()), Date.parse(dados.corte(7)))).toISOString();
  const ganhosBase = () => crm.get(`deals?select=id,value,won_at&status=eq.won&won_at=gte.${desdeGanhos}`, { ttl: 120, todas: true, max: 20000 });

  const dia = [
    { nome: 'Leads com mais de 24 h sem contato', base: '—', meta: 'zero', como: 'leads da caixa com status novo, criados antes de hoje (Brasília), sem atividade concluída', fn: async () => {
      const ids = (await crm.get(`lead_inbox?select=id&status=eq.new&created_at=lt.${dados.corte(0)}`, { ttl: 120, todas: true, max: 20000 })).map(l => l.id);
      return { valor: ui.num((await semContato(ids)).sem) };
    } },
    { nome: 'Reuniões de hoje com confirmação enviada pelo Oráculo', base: '—', meta: 'todas confirmadas', como: 'reuniões pendentes marcadas para hoje. "Confirmada" = o Oráculo já mandou a confirmação (estado do Oráculo); a confirmação salva no CRM não é lida aqui', fn: async () => {
      const h = (await dados.reunioes({ diasAtras: 1 })).todas.filter(x => x.status === 'pending' && oraculo.diaSP(x.quando) === hojeSP());
      const conf = h.filter(x => Object.keys(x.confirmacoes || {}).length).length;
      return { valor: `${ui.num(conf)} de ${ui.num(h.length)}` };
    } },
    { nome: 'Faltas de ontem', base: '—', meta: '100% remarcadas', como: 'reuniões de ontem com resultado de falta no CRM. Remarcação enviada não é lida aqui ainda', fn: async () => {
      const f = (await dados.reunioes({ diasAtras: 2 })).todas.filter(x => x.resultado.tipo === 'no_show' && oraculo.diaSP(x.quando) === ontemSP());
      return { valor: ui.num(f.length) };
    } },
    { nome: 'Negócios em Negociação sem próximo passo', base: '—', meta: 'zero', como: 'negócios abertos na etapa Negociação sem atividade pendente com data de hoje em diante. O 7º dia não é medido (falta o histórico de etapa)', fn: async () => {
      const ids = (await dados.negociosAbertos()).filter(n => n.etapa === 'Negociação').map(n => n.id);
      const pend = ids.length ? await crm.porIds('activities', 'deal_id,date_time', 'deal_id', ids, { ttl: 120, extra: '&status=eq.pending' }) : [];
      const comPasso = new Set(pend.filter(a => oraculo.diaSP(a.date_time) >= hojeSP()).map(a => a.deal_id));
      return { valor: ui.num(ids.filter(id => !comPasso.has(id)).length) };
    } },
    { nome: 'Links de pagamento a vencer em 7 dias', base: '—', meta: 'vencer com contato feito', como: 'links de pagamento pendentes que vencem nos próximos 7 dias', fn: async () => {
      return { valor: ui.num(await crm.contar(`deal_payment_links?select=id&status=eq.pending&expires_at=gte.${dados.corte(0)}&expires_at=lt.${dados.corte(-7)}`, { ttl: 120 })) };
    } },
    { nome: 'Pagamentos confirmados com negócio ainda aberto', base: '—', meta: 'zero', como: 'links pagos cujo negócio continua aberto no CRM (baixa pendente)', fn: async () => {
      const pagos = await crm.get('deal_payment_links?select=deal_id&status=eq.paid', { ttl: 120, todas: true, max: 20000 });
      const ids = [...new Set(pagos.map(p => p.deal_id).filter(Boolean))];
      const negs = ids.length ? await crm.porIds('deals', 'id,status', 'id', ids, { ttl: 120 }) : [];
      return { valor: ui.num(negs.filter(n => n.status === 'open').length) };
    } },
    { nome: 'Uso do teto frio hoje', base: '—', meta: `até ${frio.teto}; 5 se o número estiver em risco`, como: 'primeiros contatos de hoje (Brasília), sem os pulados: disparos, boas-vindas e campanha de reengajar, lidos do estado do Oráculo. É a mesma conta da tela Abordagem ativa. O teto do dia vem do oraculo/.env', fn: async () => {
      return { valor: `${ui.num(frio.usados)} de ${ui.num(frio.teto)}` };
    } },
    { nome: 'Situação do número do Oráculo', base: '—', meta: 'rodando', como: 'arquivos de pausa do Oráculo neste momento. Estado de cada número: tela Saúde do Oráculo', fn: async () => {
      const p = oraculo.pausas();
      return { valor: p.pausadoRisco ? 'Pausa por risco' : p.pausado ? 'Parado à mão' : p.pausadoAbordagem ? 'Abordagem fria pausada' : 'Rodando' };
    } },
  ];

  const semanaSpec = [
    { nome: 'Reuniões marcadas, feitas e faltas (7 dias)', base: '—', meta: '—', como: 'reuniões criadas nos últimos 7 dias; feitas e faltas são as com data nesses 7 dias. Quadro por closer abaixo', fn: async () => {
      if (!semana) throw new Error('reuniões indisponíveis');
      return { valor: `${ui.num(semana.tot.marcadas)} marcadas · ${ui.num(semana.tot.feitas)} feitas · ${ui.num(semana.tot.faltas)} faltas` };
    } },
    { nome: 'Taxa de falta (7 dias)', base: '31%', meta: '25% ou menos', como: 'faltas ÷ (feitas + faltas), das reuniões com data nos últimos 7 dias. Reunião sem resultado não entra', fn: async () => {
      if (!semana) throw new Error('reuniões indisponíveis');
      const den = semana.tot.feitas + semana.tot.faltas;
      return { valor: den ? pct(semana.tot.faltas / den) : '—' };
    } },
    { nome: 'Vendas e receita da semana (7 dias)', base: 'cerca de 10 negócios e R$ 52 mil', meta: '—', como: 'negócios ganhos com data de ganho nos últimos 7 dias; receita é a soma do campo valor, que mistura mensalidade e contrato total', fn: async () => {
      const g = (await ganhosBase()).filter(d => new Date(d.won_at).getTime() >= Date.now() - 7 * DIA);
      return { valor: `${ui.num(g.length)} · ${ui.brl(soma(g))}` };
    } },
    { nome: 'Contratos a 45 dias do fim com negócio aberto', base: '—', meta: '100%', como: '', fn: async () => {
      const B = await L.base(), { linhas, semData } = L.renovacoes(B, hojeSP());
      const perto = linhas.filter(r => r.dd >= 0 && r.dd <= 45), com = perto.filter(r => r.contatoId && (B.openPorContato[r.contatoId] || []).length);
      return { valor: `${ui.num(com.length)} de ${ui.num(perto.length)}`, como: `contratos ganhos cuja data de fim do ciclo cai de hoje a 45 dias (data do CRM ou, sem ela, fechamento mais o prazo do contrato); "com negócio aberto" = o mesmo contato tem um negócio aberto no CRM. ${ui.num(semData)} negócios ganhos sem data ficam de fora. A lista está na tela Base de clientes` };
    } },
    aMedir('Indicações recebidas', '6,5 por mês', '10 a 12 por mês', 'a origem "Indicação de Cliente" existe no CRM, mas o painel ainda não lê as origens'),
  ];

  const mesSpec = [
    { nome: 'Vendas novas no mês', base: '22 a 36 por mês', meta: '32 a 36', como: 'negócios ganhos com data de ganho no mês atual (Brasília)', fn: async () => {
      const g = (await ganhosBase()).filter(d => new Date(d.won_at).getTime() >= Date.parse(inicioMes()));
      return { valor: ui.num(g.length) };
    } },
    { nome: 'Receita no mês', base: 'R$ 226 mil por mês', meta: 'R$ 240 mil a R$ 270 mil', como: 'soma do campo valor dos negócios ganhos no mês; mistura mensalidade e contrato total, então não é receita exata', fn: async () => {
      const g = (await ganhosBase()).filter(d => new Date(d.won_at).getTime() >= Date.parse(inicioMes()));
      return { valor: ui.brl(soma(g)) };
    } },
    { nome: 'Ganho em até 30 dias sobre criados', base: '7,5% a 11,7%', meta: '10% ou mais', como: 'negócios criados entre 60 e 30 dias atrás (30 dias para ganhar); ganho = fechado como ganho até 30 dias depois da criação', fn: async () => {
      const cohort = await crm.get(`deals?select=id,status,created_at,won_at&and=(created_at.gte.${dados.corte(60)},created_at.lt.${dados.corte(30)})`, { ttl: 300, todas: true, max: 20000 });
      const ganhos = cohort.filter(d => d.status === 'won' && d.won_at && new Date(d.won_at) - new Date(d.created_at) <= 30 * DIA).length;
      return { valor: cohort.length ? pct(ganhos / cohort.length) : '—', como: `${ui.num(ganhos)} ganhos de ${ui.num(cohort.length)} criados entre 60 e 30 dias atrás` };
    } },
    { nome: 'Leads nunca contatados (30 dias)', base: '6,1%', meta: '2% ou menos', como: 'leads criados nos últimos 30 dias sem nenhuma atividade concluída', fn: async () => {
      const ids = (await crm.get(`lead_inbox?select=id&created_at=gte.${dados.corte(30)}`, { ttl: 120, todas: true, max: 20000 })).map(l => l.id);
      const { sem, total } = await semContato(ids);
      return { valor: total ? pct(sem / total) : '—', como: `${ui.num(sem)} sem contato de ${ui.num(total)} leads criados nos últimos 30 dias` };
    } },
    aMedir('Primeiro contato em 24 horas', '63,8%', '85%', 'precisa da data da primeira atividade de cada lead; o painel ainda não lê'),
    aMedir('Negociação para Aceite verbal', '26% a 33%', '2 pontos acima da linha de base', 'precisa do histórico de mudança de etapa; o painel ainda não lê'),
    { nome: 'Objeção preenchida nos perdidos (30 dias)', base: '12%', meta: '80% ou mais', como: 'negócios perdidos com alteração nos últimos 30 dias e o campo Objeção preenchido', fn: async () => {
      const perdidos = await crm.get(`deals?select=id&status=eq.lost&updated_at=gte.${dados.corte(30)}`, { ttl: 120, todas: true, max: 20000 });
      const ids = perdidos.map(p => p.id);
      const campos = ids.length ? await crm.porIds('custom_field_values', 'entity_id,value', 'entity_id', ids, { ttl: 120, extra: `&field_id=eq.${dados.CRM_IDS.campos.objecao}` }) : [];
      const com = new Set(campos.filter(c => String(c.value || '').trim()).map(c => c.entity_id));
      return { valor: ids.length ? pct(com.size / ids.length) : '—', como: `${ui.num(com.size)} com objeção preenchida de ${ui.num(ids.length)} perdidos com alteração nos últimos 30 dias` };
    } },
    aMedir('Renovações ganhas sobre decididas', '53,6%', 'manter, com mais contratos trabalhados', 'a renovação ainda não tem negócio padrão no CRM'),
    aMedir('Prazo de contrato nos ganhos', '39%', '100%', 'o painel ainda não lê o campo de prazo do contrato'),
    aMedir('Taxa de recuperação por régua (contra grupo de comparação)', 'não existe', 'primeira medida em fevereiro de 2027', 'a régua ainda não tem grupo de comparação'),
  ];

  const [d, s, m] = await Promise.all([
    Promise.all(dia.map(medir)),
    Promise.all(semanaSpec.map(medir)),
    Promise.all(mesSpec.map(medir)),
  ]);
  return { dia: d, semana: s, mes: m, closers: semana?.closers || [], diferencaTrio: semana?.diferencaTrio ?? null, vendedores: semana?.vendedores || [], geradoEm: new Date(agora) };
}
