import { atribuir } from './lib/telas/vendas-oraculo.mjs';
const ag = Date.parse('2026-11-20T12:00:00Z');
const R = (o) => ({ doOraculo: true, closer: 'Amanda Augusto', resultado: { tipo: 'feita' }, marcadaEm: '2026-11-13T19:00:00Z', ...o });
const reunioes = [
  R({ id: 'a1', quando: '2026-11-14T14:00:00Z', negocioId: 'd1', contatoId: 'c1', nome: 'Matheus' }),               // ganho no próprio negócio
  R({ id: 'a2', quando: '2026-11-16T19:00:00Z', negocioId: 'd2', contatoId: 'c2', nome: 'Guilherme', closer: 'Ricardo Gomes' }), // closer abriu negócio novo d3 e ganhou
  R({ id: 'a3', quando: '2026-11-17T18:00:00Z', negocioId: null, contatoId: 'c4', nome: 'Fabio', resultado: { tipo: 'no_show' } }), // ganho antigo do contato: não conta
  R({ id: 'a4', quando: '2026-11-25T18:00:00Z', negocioId: 'd5', contatoId: 'c5', nome: 'Futuro', resultado: { tipo: 'por_acontecer' } }),
  R({ id: 'a5', quando: '2026-11-15T18:00:00Z', negocioId: 'd6', contatoId: 'c6', nome: 'Cancelado', resultado: { tipo: 'cancelada' } }),
  { id: 'a6', doOraculo: false, quando: '2026-11-15T18:00:00Z', negocioId: 'd7', contatoId: 'c7', closer: 'Luis', resultado: { tipo: 'feita' } },
];
const negocios = [
  { id: 'd1', title: 'Matheus Co', value: 3600, status: 'won', responsible: 'Amanda Augusto', contact_id: 'c1', created_at: '2026-11-13T19:00:00Z', won_at: '2026-11-15T12:00:00Z' },
  { id: 'd2', title: 'Guilherme SDR', value: 0, status: 'lost', responsible: 'David', contact_id: 'c2', created_at: '2026-11-13T18:00:00Z', updated_at: '2026-11-17T00:00:00Z' },
  { id: 'd3', title: 'Guilherme Assessoria', value: 18000, status: 'won', responsible: 'Ricardo Gomes', contact_id: 'c2', created_at: '2026-11-16T20:00:00Z', won_at: '2026-11-18T12:00:00Z' },
  { id: 'd4', title: 'Fabio antigo', value: 9999, status: 'won', responsible: 'X', contact_id: 'c4', created_at: '2026-01-01T00:00:00Z', won_at: '2026-02-01T00:00:00Z' },
  { id: 'd5', title: 'Futuro', value: 5000, probability: 60, status: 'open', responsible: 'Amanda Augusto', contact_id: 'c5', created_at: '2026-11-13T00:00:00Z' },
  { id: 'd6', title: 'Cancelado', value: 7000, status: 'won', responsible: 'Amanda Augusto', contact_id: 'c6', created_at: '2026-11-13T00:00:00Z', won_at: '2026-11-19T00:00:00Z' },
  { id: 'd7', title: 'Do time', value: 7000, status: 'won', responsible: 'Luis', contact_id: 'c7', created_at: '2026-11-13T00:00:00Z', won_at: '2026-11-19T00:00:00Z' },
];
const A = atribuir(reunioes, negocios, { d1: [{ nome: 'Consultoria', valor: 3600 }], d5: [{ nome: 'Assessoria', valor: 5000 }] }, ag);
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FALHA ') + m); if (!c) process.exitCode = 1; };
ok(A.vendas.map(v => v.negocioId).join() === 'd3,d1', 'vendas = d3 (negócio novo do contato) e d1; ignora ganho antigo, cancelada e reunião do time: ' + A.vendas.map(v => v.negocioId));
ok(A.totais.valor === 21600, 'valor 21600: ' + A.totais.valor);
ok(A.totais.reunioes === 4 && A.totais.realizadas === 2 && A.totais.noShow === 1 && A.totais.futuras === 1, 'contagem de reuniões ' + JSON.stringify(A.totais));
ok(A.totais.conversao === 1, 'conversão 2/2');
ok(A.abertas.length === 1 && A.perdidas.length === 1, 'aberta d5 e perdida d2');
const ric = A.porCloser.find(c => c.closer === 'Ricardo Gomes');
ok(ric.vendas === 1 && ric.valor === 18000 && ric.reunioes === 1, 'por closer Ricardo');
ok(A.vendas.find(v => v.negocioId === 'd1').diasAteVenda === 1, 'dias até a venda');
ok(A.totais.ponderado === 3000 && A.totais.estimado === 24600, 'estimado = ganhos 21600 + aberto ponderado 5000×60% = 24600: ' + A.totais.estimado);
ok(A.produtoTop?.nome === 'Consultoria' && A.produtoTop.fonte === 'ganhos', 'produto campeão vem dos ganhos: ' + JSON.stringify(A.produtoTop));

// participação: venda ganha de contato que o Oráculo tocou antes (sem reunião marcada por ele) entra à parte; tocou só depois do ganho, não
{
  const negs = [{ id: 'p1', title: 'Loja P', value: 2000, status: 'won', responsible: 'Amanda Augusto', contact_id: 'cP', created_at: '2026-11-01T10:00:00Z', won_at: '2026-11-10T10:00:00Z' },
    { id: 'p2', title: 'Loja Q', value: 900, status: 'won', responsible: 'Luis Fernando', contact_id: 'cQ', created_at: '2026-11-01T10:00:00Z', won_at: '2026-11-05T10:00:00Z' }];
  const part = { 'c:cP': { contact_id: 'cP', primeiro: '2026-11-03T10:00:00Z', tipos: { 'follow-up': 2, resposta: 1 } }, 'c:cQ': { contact_id: 'cQ', primeiro: '2026-11-20T10:00:00Z', tipos: { resposta: 1 } } };
  const B = atribuir([], negs, {}, Date.parse('2026-11-23T12:00:00Z'), part);
  ok(B.vendasParticipacao.length === 1 && B.vendasParticipacao[0].negocioId === 'p1' && B.totais.valorParticipacao === 2000 && /follow-up ×2/.test(B.vendasParticipacao[0].participacao.join(',')), 'participação conta a venda tocada antes do ganho (e não a tocada depois)');
}
