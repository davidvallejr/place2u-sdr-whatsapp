// Agenda por vendedor (aba "Por vendedor" de /agenda). Só leitura. A conta (montar) é pura; a tela (html) recebe tudo pronto.
import * as ui from '../ui.mjs';
import * as oraculo from '../oraculo.mjs';

const DIA = 864e5;
const chave = n => String(n || '').trim().toLowerCase();
const curto = (t, n = 24) => (String(t || '').length > n ? String(t).slice(0, n - 1) + '…' : String(t || ''));

/** "Nome:AAAA-MM-DD, Nome:AAAA-MM-DD..AAAA-MM-DD" -> [{ nome, de, ate }]. Mesmo formato que o Oráculo lê em CLOSERS_INDISPONIVEIS. */
export const lerIndisponiveis = txt => String(txt || '').split(',').map(x => x.match(/^\s*(.+?)\s*:\s*(\d{4}-\d{2}-\d{2})(?:\s*\.\.\s*(\d{4}-\d{2}-\d{2}))?\s*$/)).filter(Boolean).map(m => ({ nome: m[1], de: m[2], ate: m[3] || m[2] }));

/** Ids das reuniões em conflito: mesmo vendedor, a menos de `bloqueioMin` minutos uma da outra (regra do Oráculo: 10h00 e 10h20 batem, 10h00 e 10h40 não). */
export function conflitos(reunioes, bloqueioMin = 40) {
  const ids = new Set(), porVend = {};
  for (const r of reunioes) if (chave(r.closer)) (porVend[chave(r.closer)] ||= []).push(r);
  for (const l of Object.values(porVend)) {
    l.sort((a, b) => new Date(a.quando) - new Date(b.quando));
    for (let i = 1; i < l.length; i++) if (new Date(l[i].quando) - new Date(l[i - 1].quando) < bloqueioMin * 60_000) { ids.add(l[i].id); ids.add(l[i - 1].id); }
  }
  return ids;
}

/**
 * Grade dos próximos 7 dias. `reunioes` = lista de dados.reunioes().todas; `closers` = vendedores na ordem do Oráculo;
 * `nivel1` = os vendedores que dividem o primeiro nível (hoje Luis e Amanda); `indisp` = saída de lerIndisponiveis.
 */
export function montar(reunioes, { closers = [], nivel1 = [], bloqueioMin = 40, indisp = [], agora = new Date() } = {}) {
  const t0 = new Date(oraculo.diaSP(agora) + 'T12:00:00-03:00').getTime();
  const dias = Array.from({ length: 7 }, (_, i) => { const d = new Date(t0 + i * DIA); return { chave: oraculo.diaSP(d), rotulo: d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }) }; });
  const naJanela = reunioes.filter(r => r.status === 'pending' && dias.some(d => d.chave === oraculo.diaSP(r.quando))).sort((a, b) => new Date(a.quando) - new Date(b.quando));
  const emConflito = conflitos(naJanela, bloqueioMin);
  const fora = (nome, dia) => indisp.some(x => chave(x.nome) === chave(nome) && dia >= x.de && dia <= x.ate);
  const nomes = [...closers]; // ordem do Oráculo primeiro; depois quem mais tiver reunião
  for (const r of naJanela) { const n = r.closer || 'Sem vendedor'; if (!nomes.some(x => chave(x) === chave(n))) nomes.push(n); }
  const vendedores = nomes.map(nome => {
    const minhas = naJanela.filter(r => chave(r.closer || 'Sem vendedor') === chave(nome));
    const porDia = dias.map(d => ({ dia: d.chave, fora: fora(nome, d.chave), reunioes: minhas.filter(r => oraculo.diaSP(r.quando) === d.chave).map(r => ({ ...r, conflito: emConflito.has(r.id) })) }));
    return { nome, porDia, hoje: porDia[0].reunioes.length, amanha: porDia[1].reunioes.length, semana: minhas.length, conflitos: minhas.filter(r => emConflito.has(r.id)).length, folgas: porDia.filter(p => p.fora).length };
  });
  const [a, b] = nivel1.map(n => vendedores.find(v => chave(v.nome) === chave(n))).filter(Boolean);
  const desequilibrio = a && b ? { a: a.nome, b: b.nome, hoje: a.hoje - b.hoje, amanha: a.amanha - b.amanha, semana: a.semana - b.semana } : null;
  return { dias, vendedores, bloqueioMin, total: naJanela.length, conflitos: emConflito.size, desequilibrio, indisp: indisp.filter(x => x.ate >= dias[0].chave) };
}

const horaBr = d => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const diferenca = (n, d) => n === 0 ? 'igual' : `${n > 0 ? d.a : d.b} com ${Math.abs(n)} a mais`;

/** HTML da aba. Nome de lead e de vendedor vêm do CRM: entram escapados. `temChave` = CLOSERS_INDISPONIVEIS existe no .env do Oráculo. */
export function html(g, { temChave = false } = {}) {
  const d = g.desequilibrio;
  const kpis = ui.grade(3, [
    ui.kpi({ rotulo: 'Reuniões nos próximos 7 dias', valor: ui.num(g.total), icone: 'calendario', destaque: true, como: 'reuniões com status pendente no CRM (activities de reunião), de hoje até daqui a 6 dias, em Brasília. Entra a de hoje que já passou e ainda está sem resultado.' }),
    ui.kpi({ rotulo: 'Reuniões em conflito', valor: g.conflitos ? ui.selo(ui.num(g.conflitos), 'erro') : '0', sub: g.conflitos ? 'marcadas em vermelho na grade' : 'nenhuma encostada em outra', icone: 'alerta', como: `reuniões do mesmo vendedor a menos de ${g.bloqueioMin} minutos uma da outra (REUNIAO_BLOQUEIO_MIN do Oráculo; padrão 40). Cada reunião do par conta uma vez.` }),
    ui.kpi({ rotulo: d ? `${d.a} x ${d.b}` : 'Equilíbrio do primeiro nível', valor: d ? diferenca(d.semana, d) : 'sem dupla', sub: d ? `hoje: ${diferenca(d.hoje, d)} · amanhã: ${diferenca(d.amanha, d)}` : 'o primeiro nível da ordem do Oráculo não tem dois vendedores', icone: 'pessoas', como: 'diferença de reuniões pendentes entre os dois vendedores do primeiro nível de CLOSERS_ORDEM, hoje, amanhã e nos 7 dias. O valor grande é o da semana.' }),
  ], 'kpis');

  const carga = ui.cartao('Carga por vendedor', ui.h`${ui.tabela([
    { rotulo: 'Vendedor', valor: v => ui.h`<b>${v.nome}</b>` },
    { rotulo: 'Hoje', valor: v => ui.num(v.hoje) },
    { rotulo: 'Amanhã', valor: v => ui.num(v.amanha) },
    { rotulo: '7 dias', valor: v => ui.num(v.semana) },
    { rotulo: 'Em conflito', valor: v => v.conflitos ? ui.selo(ui.num(v.conflitos), 'erro') : '—' },
    { rotulo: 'Dias fora', valor: v => v.folgas ? ui.selo(ui.num(v.folgas), 'morno') : '—' },
  ], g.vendedores, { vazio: 'Nenhum vendedor configurado.' })}${ui.comoContamos('reuniões pendentes de cada vendedor (campo responsável da atividade), em Brasília. Ordem: a do Oráculo (CLOSERS_ORDEM), depois quem mais tiver reunião. "Dias fora" = dias de CLOSERS_INDISPONIVEIS dentro dos 7 dias.')}`);

  const celula = p => ui.h`${p.fora ? ui.selo('fora', 'morno') : ''}${p.reunioes.length ? ui.h`<ul class="lista-dia">${p.reunioes.map(r => ui.h`<li class="${r.conflito ? 'conflito' : ''}"><b>${horaBr(r.quando)}</b> <span>${curto(r.nome) || 'sem nome'}</span><small>${r.doOraculo ? ui.selo('oraculo', 'destaque') : ui.selo('time', 'neutro')}${r.conflito ? ui.selo('conflito', 'erro') : ''}${p.fora ? ui.selo('no dia fora', 'erro') : ''}</small></li>`)}</ul>` : p.fora ? '' : ui.h`<span class="sub">livre</span>`}`;
  const grade = ui.cartao('Grade dos próximos 7 dias', ui.h`${ui.tabela([
    { rotulo: 'Vendedor', valor: v => ui.h`<b>${v.nome}</b>` },
    ...g.dias.map((dia, i) => ({ rotulo: dia.rotulo, valor: v => celula(v.porDia[i]) })),
  ], g.vendedores, { vazio: 'Nenhum vendedor configurado.', classe: 'grade-vendedor' })}${ui.comoContamos(`cada célula traz as reuniões pendentes do vendedor no dia: hora, lead e origem. "oraculo" = marcada pelo SDR David; "time" = marcada por pessoa no CRM. "conflito" = outra reunião do mesmo vendedor a menos de ${g.bloqueioMin} minutos. "fora" = dia de indisponibilidade no .env do Oráculo.`)}`, { sub: 'hoje e os seis dias seguintes' });

  const folgas = ui.cartao('Dias de indisponibilidade', ui.h`${!temChave ? ui.vazio('A chave CLOSERS_INDISPONIVEIS não existe no .env do Oráculo. Sem ela, nenhum vendedor está marcado como fora.')
    : ui.tabela([{ rotulo: 'Vendedor', valor: x => x.nome }, { rotulo: 'De', valor: x => ui.fmtData(x.de + 'T12:00:00-03:00') }, { rotulo: 'Até', valor: x => ui.fmtData(x.ate + 'T12:00:00-03:00') }], g.indisp, { vazio: 'A chave existe, mas não tem nenhum dia de hoje em diante.' })}${ui.comoContamos('CLOSERS_INDISPONIVEIS do .env do Oráculo (formato Nome:AAAA-MM-DD ou Nome:AAAA-MM-DD..AAAA-MM-DD), só períodos que ainda não acabaram. Nesses dias o Oráculo não marca reunião nova com o vendedor.')}`);

  return ui.h`${kpis}${carga}${grade}${folgas}`;
}
