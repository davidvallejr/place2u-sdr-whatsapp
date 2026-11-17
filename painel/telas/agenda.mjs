// Tela /agenda — Agendamentos. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Reuniões vêm do CRM (activities tipo meeting) por lib/telas/sala-de-guerra.mjs. Só leitura.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as dados from '../lib/dados.mjs';
import { URL_CRM } from '../lib/crm.mjs';
import * as S from '../lib/telas/sala-de-guerra.mjs';
import * as V from '../lib/telas/agenda-vendedor.mjs';

const ABAS = [{ id: 'geral', rotulo: 'Geral' }, { id: 'vendedor', rotulo: 'Por vendedor' }];

const J = (...partes) => ui.h`${partes}`;
const DIA = 864e5;
const curto = (t, n = 40) => (String(t || '').length > n ? String(t).slice(0, n - 1) + '…' : String(t || ''));
const ROTULO_CONF = { Confirmada: 'Confirmada', 'Aguardando confirmação': 'Aguardando', 'No-show': 'No-show', Reagendada: 'Reagendada' };

/** Closers do horário comercial, pela configuração do Oráculo (CLOSERS_COMERCIAL). Se faltar, valem os vendedores do Oráculo. */
function closersComercial() {
  const lista = String(oraculo.config().valores.CLOSERS_COMERCIAL || '').split(',').map(s => s.trim()).filter(Boolean);
  return lista.length ? lista : dados.closersDoOraculo();
}

/** Próximos `n` dias úteis a partir de hoje (Brasília). Se hoje for fim de semana, começa na segunda. */
function diasUteis(agora, n = 5) {
  const saida = []; let t = new Date(oraculo.diaSP(agora) + 'T12:00:00-03:00').getTime();
  while (saida.length < n) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) saida.push({ chave: oraculo.diaSP(new Date(t)), rotulo: new Date(t).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }) });
    t += DIA;
  }
  return saida;
}

const horaBr = d => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

async function kpis(r, agora, cl) {
  const futuras = r.futuras, google = futuras.filter(x => x.google).length;
  const feitas = r.todas.filter(x => x.status === 'done').length;
  const semResultado = r.todas.filter(x => x.status === 'pending' && new Date(x.quando).getTime() < agora).length;
  const carga = cl.map(c => ({ nome: c, n: futuras.filter(x => x.closer === c).length }));
  return ui.grade(4, [
    ui.kpi({ rotulo: 'Por acontecer', valor: ui.num(futuras.length), sub: futuras[0] ? `próxima: ${ui.fmtDataHora(futuras[0].quando)}` : 'nenhuma marcada', como: 'reuniões futuras com status pendente no CRM (activities de reunião)', icone: 'calendario', destaque: true }),
    ui.kpi({ rotulo: 'Já aconteceram', valor: ui.num(feitas), sub: `${ui.num(semResultado)} sem resultado no CRM`, como: 'reuniões com status feito, nos últimos 45 dias; "sem resultado" = data passou e o desfecho não foi registrado', icone: 'check' }),
    ui.kpi({ rotulo: 'No Google Agenda', valor: `${ui.num(google)} de ${ui.num(futuras.length)}`, como: 'reuniões futuras que já têm evento no Google Agenda, de todas as futuras', icone: 'calendario' }),
    ui.kpi({ rotulo: 'Carga por closer', valor: ui.grade(Math.min(4, carga.length), carga.map(c => ui.numero({ valor: ui.num(c.n), rotulo: c.nome }))), como: 'reuniões futuras de cada vendedor: os da ordem do Oráculo (CLOSERS_ORDEM) e quem mais tiver reunião por acontecer no CRM', icone: 'pessoas' }),
  ], 'agenda-kpis');
}

function semana(r, agora, cl) {
  const dias = diasUteis(agora, 5), futuras = r.futuras;
  const colunas = dias.map(d => {
    const do_dia = futuras.filter(x => oraculo.diaSP(x.quando) === d.chave).sort((a, b) => new Date(a.quando) - new Date(b.quando));
    return ui.h`<section class="dia"><h3>${d.rotulo}</h3><small class="sub">${do_dia.length ? `${do_dia.length} ${do_dia.length > 1 ? 'reuniões' : 'reunião'}` : 'livre'}</small>${do_dia.length
      ? ui.h`<ul class="lista-dia">${do_dia.map(x => ui.h`<li><b>${horaBr(x.quando)}</b> <span>${curto(x.nome, 26)}</span><small>${x.closer || 'sem closer'}</small></li>`)}</ul>`
      : ui.h`<p class="dia-livre">Sem reunião marcada.</p>`}</section>`;
  });
  return ui.cartao('Próximos dias úteis', J(ui.h`<div class="semana">${colunas}</div>`,
    ui.comoContamos(`reuniões futuras do CRM por dia (Brasília). Janela de agenda 09:12 às 18:00, de segunda a sexta. Vendedores: ${cl.join(', ')}.`)), { sub: 'cinco dias úteis a partir de hoje' });
}

async function tabela(r, query) {
  const f = query?.f || '', agora = Date.now();
  const sem = x => x.status === 'pending' && new Date(x.quando).getTime() < agora;
  const filtros = [
    { id: '', rotulo: 'Todas', n: r.todas.length }, { id: 'futuras', rotulo: 'Por acontecer', n: r.futuras.length },
    { id: 'feitas', rotulo: 'Já aconteceram', n: r.todas.filter(x => x.status === 'done').length }, { id: 'sem-resultado', rotulo: 'Sem resultado', n: r.todas.filter(sem).length },
  ];
  const lista = r.todas.filter(x => f === 'futuras' ? r.futuras.includes(x) : f === 'feitas' ? x.status === 'done' : f === 'sem-resultado' ? sem(x) : true)
    .sort((a, b) => new Date(b.quando) - new Date(a.quando)).slice(0, 150);
  const conf = await S.confirmacaoDos(lista.map(x => x.negocioId));
  const temp = await S.temperaturaDos(lista.map(x => x.contatoId));
  const TOM = { quente: 'quente', morno: 'morno', frio: 'frio', desqualificado: 'neutro', indefinido: 'neutro' };
  const corpo = ui.tabela([
    { rotulo: 'Quando', valor: x => ui.fmtDataHora(x.quando) },
    { rotulo: 'Lead', valor: x => curto(x.nome, 36) },
    { rotulo: 'Closer', valor: x => x.closer || '—' },
    { rotulo: 'Agenda', valor: x => x.google ? ui.selo('Google ok', 'ok') : ui.selo('Sem Google', 'neutro') },
    { rotulo: 'Confirmação', valor: x => { const c = conf[x.negocioId]; return c ? ui.selo(ROTULO_CONF[c] || c, c === 'Confirmada' ? 'ok' : c === 'No-show' ? 'erro' : 'morno') : '—'; } },
    { rotulo: 'Temperatura', valor: x => { const t = temp[x.contatoId]; return t ? ui.selo(t.charAt(0).toUpperCase() + t.slice(1), TOM[t] || 'neutro') : '—'; } },
    { rotulo: 'Resultado', valor: x => x.resultado.rotulo, classe: 'sub' },
  ], lista, { vazio: 'Nenhuma reunião nesse filtro.' });
  return ui.cartao('Todas as reuniões', J(ui.filtros('/agenda', query, filtros),
    ui.h`<p class="sub">Mostrando ${ui.num(lista.length)} de ${ui.num(r.todas.length)} reuniões dos últimos 45 dias e futuras, da mais recente para a mais antiga.</p>`,
    corpo, ui.comoContamos('reuniões do CRM (activities de reunião) desde 45 dias atrás. Confirmação = campo Status da reunião no negócio. Temperatura = última do Oráculo para o contato.')));
}

function comoAgenda(cl) {
  const cfg = oraculo.config().valores;
  const fora = String(cfg.CLOSERS_FORA || '').trim();
  return ui.cartao('Como o David agenda', ui.ficha([
    ['Reunião', '15 minutos, por videochamada'],
    ['Dias e horas', 'segunda a sexta, 09:12 às 18:00'],
    ['Closers no horário comercial', closersComercial().join(', ')],
    ['Todos os vendedores', cl.join(', ')],
    ['Fora do horário comercial', fora || 'sem closer de plantão configurado'],
  ]));
}

function checklist() {
  const t = oraculo.conhecimentoTexto('playbooks.md') || '';
  const i = t.indexOf('Jogada 7');
  if (i < 0) return ui.cartao('Checklist do repasse (Jogada 7)', ui.vazio('Não achei a Jogada 7 na base de conhecimento do Oráculo.'));
  const resto = t.slice(i), fim = resto.search(/\n#{2,3}\s/);
  const trecho = resto.slice(0, fim > 0 && fim < 2500 ? fim : 1800);
  return ui.cartao('Checklist do repasse (Jogada 7)', J(ui.md(trecho), ui.comoContamos('texto da Jogada 7 em conhecimento/playbooks.md do Oráculo; é a regra, não um contador.')));
}

function ultimos() {
  const linhas = oraculo.agendamentos().split('\n').filter(Boolean).slice(-8).reverse();
  if (!linhas.length) return ui.cartao('Últimos agendamentos do Oráculo', ui.vazio('O Oráculo ainda não registrou agendamentos.'));
  const sem = linhas.map(l => l.replace(/\(\d{10,14}\)/g, '(—)'));
  return ui.cartao('Últimos agendamentos do Oráculo', J(ui.h`<ul class="lista">${sem.map(l => ui.h`<li class="mono">${l}</li>`)}</ul>`, ui.comoContamos('últimas 8 linhas de agendamentos.md do Oráculo (mais recente primeiro). Telefones escondidos nesta tela.')));
}

export async function tela(ctx) {
  const agora = ctx.agora || new Date(), cl = await dados.closers();
  const r = await S.reunioes();
  const atual = ui.abaAtual(ctx.query, ABAS), cabe = ui.cabecalho({ titulo: "Agendamentos", sub: "Reuniões marcadas no CRM, as que vêm e as que já aconteceram, com o closer e a confirmação.", acoes: ui.botao("Atividades no CRM", URL_CRM + "/", { externo: true }) });
  if (atual === 'vendedor') {
    const c = oraculo.config(), cfg = c.valores;
    // primeiro nível da ordem do Oráculo ("A+B > C > D"): a dupla que divide as reuniões
    const nivel1 = String(cfg.CLOSERS_ORDEM || '').split('>')[0].split('+').map(s => s.trim()).filter(Boolean);
    const g = V.montar(r.todas, { closers: cl, nivel1: nivel1.length === 2 ? nivel1 : dados.closersDoOraculo().slice(0, 2), bloqueioMin: +cfg.REUNIAO_BLOQUEIO_MIN || 40, indisp: V.lerIndisponiveis(cfg.CLOSERS_INDISPONIVEIS), agora });
    return { titulo: "Agendamentos", html: ui.h`${cabe}${ui.abas('/agenda', ABAS, atual)}${V.html(g, { temChave: 'CLOSERS_INDISPONIVEIS' in c.definidas })}` };
  }
  const [k, sem, tab, como, lista, ultimosOraculo] = await Promise.all([
    ui.bloco("Agenda: números", async () => kpis(r, agora.getTime(), cl)),
    ui.bloco("Próximos dias úteis", async () => semana(r, agora, cl)),
    ui.bloco("Tabela de reuniões", () => tabela(r, ctx.query)),
    ui.bloco("Como o David agenda", async () => comoAgenda(cl)),
    ui.bloco("Checklist do repasse", async () => checklist()),
    ui.bloco("Últimos agendamentos do Oráculo", async () => ultimos()),
  ]);
  return {
    titulo: "Agendamentos",
    html: ui.h`${cabe}${ui.abas('/agenda', ABAS, atual)}${k}${sem}<div class="grade g2">${como}${lista}</div>${ultimosOraculo}${tab}`,
  };
}
