// Teste mínimo do painel. Rodar: node teste.mjs            (tudo)
//                               node teste.mjs /pipeline   (só as checagens de página daquela rota)
// Sobe o servidor numa porta livre, abre as rotas e falha (código 1) se alguma não devolver 200 ou trouxer erro.
import http from 'node:http';
import assert from 'node:assert/strict';
import { iniciar } from './server.mjs';
import { ROTAS, GRUPOS } from './lib/rotas.mjs';
import * as ui from './lib/ui.mjs';
import * as crm from './lib/crm.mjs';
import * as oraculo from './lib/oraculo.mjs';
import * as dados from './lib/dados.mjs';
import * as canais from './lib/telas/canais.mjs';
import * as campanha from './lib/telas/campanha.mjs';
import * as agendaVend from './lib/telas/agenda-vendedor.mjs';
import * as pipe from './lib/telas/pipeline-vendas.mjs';
import * as direcao from './lib/telas/direcao.mjs';

const soRota = process.argv[2] || null;
let falhas = 0, feitos = 0;
async function caso(nome, fn) { feitos++; try { await fn(); console.log('  ok   ' + nome); } catch (e) { falhas++; console.log('  FALHOU ' + nome + '\n         ' + String(e.message || e).split('\n')[0]); } }
const cru = (porta, metodo, caminho, { cabecalhos = {}, corpo = null } = {}) => new Promise((ok, falha) => { // http puro: o fetch "arruma" caminhos com ../
  const req = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: cabecalhos }, res => { const p = []; res.on('data', x => p.push(x)); res.on('end', () => ok({ status: res.statusCode, cabecalhos: res.headers, texto: Buffer.concat(p).toString('utf8') })); });
  req.on('error', e => (e.code === 'ECONNRESET' || e.code === 'EPIPE') ? ok({ status: 0, cabecalhos: {}, texto: '' }) : falha(e)); if (corpo) req.write(corpo); req.end();
});

const servidor = await iniciar({ porta: 0, host: '127.0.0.1', senha: '' });
const porta = servidor.address().port, base = `http://127.0.0.1:${porta}`;
console.log(`Servidor de teste em ${base}`);

// Pipeline, Vendas e Clientes não esperam mais o CRM: sem a base carregada mostram "carregando". Confere isso a frio e depois carrega, para as rotas serem testadas com dado.
if (!soRota) await caso('pipeline a frio mostra o aviso de carregando em menos de 3 s, sem travar', async () => {
  const t0 = Date.now(), res = await fetch(base + '/pipeline'), html = await res.text();
  assert.equal(res.status, 200); assert.ok(Date.now() - t0 < 3000, `levou ${Date.now() - t0} ms`);
  assert.ok(html.includes('Carregando os dados do CRM, atualize em instantes.') && !html.includes('data-erro="1"'));
});
{ const t0 = Date.now(); await pipe.base().then(() => console.log(`Base do CRM carregada em ${((Date.now() - t0) / 1000).toFixed(1)} s`), e => console.log('Base do CRM não carregou: ' + String(e.message || e).slice(0, 120))); }
if (!soRota) await caso('pipeline com a base aquecida abre em menos de 3 s e uma carga por vez', async () => {
  const t0 = Date.now(), html = await (await fetch(base + '/pipeline')).text();
  assert.ok(Date.now() - t0 < 3000, `levou ${Date.now() - t0} ms`); assert.ok(html.includes('Filas de ação ao vivo'), 'não veio a tela com dado');
  assert.equal(await pipe.base(), await pipe.base(), 'duas chamadas seguidas têm que devolver a mesma carga');
});

console.log('Rotas');
for (const r of ROTAS.filter(x => !soRota || x.rota === soRota)) {
  await caso(`${r.rota} (${r.titulo})`, async () => {
    const res = await fetch(base + r.rota), html = await res.text();
    assert.equal(res.status, 200, `devolveu ${res.status}`);
    assert.match(html, /<title>Oráculo · Place2u/, 'sem o título do painel');
    assert.ok(html.includes('class="topo"') && html.includes('aria-current="page"'), 'sem a barra do topo com o item ativo');
    assert.ok(!html.includes('data-erro="1"'), 'tem cartão de erro na página');
    assert.ok(!/&lt;(section|div|table) class=/.test(html), 'tem HTML aparecendo como texto (um .join(\'\') tirou a marca de seguro)');
    assert.ok(!/\n\s+at .+:\d+:\d+\)?|at file:\/\/|node:internal/.test(html), 'tem rastro de erro (stack) na página');
    assert.ok(!html.includes('data-falta-como'), 'tem número sem a linha "Como contamos"');
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'tem <script> embutido (a política de segurança bloqueia; use public/telas/<nome>.js)');
    assert.ok(!/<[^>]+\son[a-z]+\s*=/i.test(html), 'tem atributo onclick/onchange etc. (a política de segurança bloqueia)');
    assert.ok(!/<style[\s>]/i.test(html), 'tem <style> embutido (use public/telas/<nome>.css)');
    assert.ok(!/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.test(html), 'tem algo com cara de token na página');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);
  });
}

console.log('Barra, tema e selo');
for (const r of ROTAS.filter(x => !soRota || x.rota === soRota)) {
  await caso(`${r.rota}: barra lateral, tema, selo e arquivos da tela`, async () => {
    const html = await (await fetch(base + r.rota)).text();
    assert.equal((html.match(/class="lat-item/g) || []).length, ROTAS.length, 'a barra lateral não tem todas as telas');
    assert.equal((html.match(/class="lat-grupo"/g) || []).length, GRUPOS.length - 1, 'o menu Aprofundar não tem todos os grupos (o Principal fica no topo, sem cabeçalho)');
    assert.equal((html.match(/class="lat-item[^"]*"[^>]*aria-current/g) || []).length, 1, 'mais de um item marcado como atual');
    assert.ok(html.includes('Oráculo SDR') && html.includes('<span class="marca-nome">Place<b>2</b>u</span>'), 'marca da barra');
    assert.ok(html.includes('<html lang="pt-BR">'), 'tema claro é o padrão do servidor');
    assert.ok(html.includes('data-tema'), 'sem botão de alternar tema');
    assert.ok(html.includes('class="lat-estado"'), 'sem selo de estado do Oráculo na barra');
    for (const m of html.matchAll(/(?:href|src)="(\/telas\/[^"]+\.(?:css|js))"/g)) { const x = await fetch(base + m[1]); assert.equal(x.status, 200, m[1]); assert.match(x.headers.get('content-type') || '', /css|javascript/, m[1]); }
  });
  await caso(`${r.rota}: todas as abas e filtros abrem sem erro`, async () => {
    const html = await (await fetch(base + r.rota)).text();
    const links = [...new Set([...html.matchAll(/href="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&')).filter(u => u.startsWith(r.rota + '?') && /[?&](aba|f|r|c|ficha|arq|pag|auto|tipo)=/.test(u)))];
    for (const u of links.slice(0, 60)) {
      const x = await fetch(base + u), t = await x.text();
      assert.equal(x.status, 200, u + ' devolveu ' + x.status);
      assert.ok(!t.includes('data-erro="1"'), u + ' tem cartão de erro');
      assert.ok(!t.includes('data-falta-como'), u + ' tem número sem Como contamos');
    }
  });
}

if (!soRota) {
  console.log('Servidor');
  await caso('rotas na tabela, sem repetição', () => { assert.equal(ROTAS.length, 31); assert.equal(new Set(ROTAS.map(r => r.rota)).size, ROTAS.length); assert.equal(new Set(ROTAS.map(r => r.arquivo)).size, ROTAS.length); });
  await caso('rota que não existe devolve 404 com o painel em volta', async () => { const r = await fetch(base + '/nao-existe'); assert.equal(r.status, 404); assert.match(await r.text(), /class="topo"/); });
  await caso('arquivos estáticos: app.css e app.js', async () => { for (const a of ['/app.css', '/app.js']) { const r = await fetch(base + a); assert.equal(r.status, 200, a); assert.ok((await r.text()).length > 500, a); } });
  await caso('nada fora de public/ é servido', async () => {
    for (const c of ['/../server.mjs', '/%2e%2e/server.mjs', '/..%2fserver.mjs', '/telas/../../lib/crm.mjs', '/%2e%2e%2f%2e%2e%2foraculo%2f.env', '/..%5c..%5coraculo%5c.env', '/app.css/../../server.mjs', '/.gitignore', '/server.mjs']) {
      const r = await cru(porta, 'GET', c); assert.notEqual(r.status, 200, c + ' devolveu 200'); assert.ok(!/CRM_PASSWORD|createServer|pedirToken/.test(r.texto), c + ' vazou arquivo');
    }
  });
  await caso('POST só na tela Alimentar', async () => {
    const f = { 'Content-Type': 'application/x-www-form-urlencoded' };
    assert.equal((await cru(porta, 'POST', '/agenda', { cabecalhos: f, corpo: 'a=1' })).status, 405);
    assert.equal((await cru(porta, 'POST', '/app.css', { cabecalhos: f, corpo: 'a=1' })).status, 404);
    assert.equal((await cru(porta, 'PUT', '/alimentar', { cabecalhos: f, corpo: 'a=1' })).status, 405);
    assert.equal((await cru(porta, 'DELETE', '/', {})).status, 405);
    assert.equal((await cru(porta, 'POST', '/alimentar', { cabecalhos: { 'Content-Type': 'application/json' }, corpo: '{}' })).status, 415);
    assert.equal((await cru(porta, 'POST', '/alimentar', { cabecalhos: { ...f, Origin: 'http://outro-site.example' }, corpo: 'a=1' })).status, 403);
    assert.ok([200, 303].includes((await cru(porta, 'POST', '/alimentar?aba=metas', { cabecalhos: { ...f, Origin: base }, corpo: '_teste=1' })).status), 'POST válido não passou');
  });
  await caso('corpo acima de 200 KB é recusado', async () => { const r = await cru(porta, 'POST', '/alimentar', { cabecalhos: { 'Content-Type': 'application/x-www-form-urlencoded' }, corpo: 'a=' + 'x'.repeat(210 * 1024) }); assert.ok(r.status === 413 || r.status === 0, 'devolveu ' + r.status); });
  await caso('pedido com outro nome de host é recusado (painel local)', async () => { assert.equal((await cru(porta, 'GET', '/', { cabecalhos: { Host: 'site-malicioso.example' } })).status, 403); });
  await caso('host de rede sem senha não sobe', () => { assert.throws(() => iniciar({ porta: 0, host: '0.0.0.0', senha: '' }), /PAINEL_SENHA/); });
  await caso('com senha: 401 sem credencial ou com senha errada, 200 com a certa', async () => {
    const s = await iniciar({ porta: 0, host: '127.0.0.1', senha: 'senha-de-teste' }), p = s.address().port;
    try {
      assert.equal((await cru(p, 'GET', '/saude')).status, 401);
      assert.equal((await cru(p, 'GET', '/saude', { cabecalhos: { Authorization: 'Basic ' + Buffer.from('david:errada').toString('base64') } })).status, 401);
      assert.equal((await cru(p, 'GET', '/saude', { cabecalhos: { Authorization: 'Basic ' + Buffer.from('david:senha-de-teste').toString('base64') } })).status, 200);
    } finally { s.close(); }
  });

  console.log('Escape de HTML');
  const veneno = `<script>alert('x')</script><img src=x onerror="alert(1)">`;
  await caso('esc e h escapam texto de fora', () => {
    assert.equal(ui.esc(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
    const s = String(ui.h`<p title="${veneno}">${veneno}${[veneno, null, false]}</p>`);
    assert.ok(!s.includes('<script>') && !s.includes('<img'), s);
    assert.equal(String(ui.h`${ui.h`<b>ok</b>`}`), '<b>ok</b>', 'HTML seguro deve passar direto');
  });
  await caso('componentes escapam o que recebem', () => {
    const tudo = [ui.selo(veneno), ui.cartao(veneno, ui.h`${veneno}`, { sub: veneno }), ui.kpi({ rotulo: veneno, valor: veneno, como: veneno }), ui.barra({ rotulo: veneno, valor: 1, total: 2 }), ui.tabela([{ rotulo: veneno, valor: () => veneno }], [{}]),
      ui.abas('/x', [{ id: veneno, rotulo: veneno }], ''), ui.filtros('/x', { f: veneno }, [{ id: veneno, rotulo: veneno }]), ui.pote({ rotulo: veneno, valor: 1, meta: 2 }), ui.anel(5, { rotulo: veneno }), ui.vazio(veneno), ui.erroCartao(veneno, veneno),
      ui.balao({ texto: veneno, rodape: veneno }), ui.ficha([[veneno, veneno]]), ui.campo({ nome: veneno, rotulo: veneno, valor: veneno, tipo: 'textarea' }), ui.campo({ nome: 'a', rotulo: 'a', tipo: 'select', opcoes: [veneno], valor: veneno }), ui.aviso(veneno), ui.cabecalho({ titulo: veneno, sub: veneno }), ui.botao(veneno, veneno),
      ui.md(`# ${veneno}\n\n- ${veneno}\n\n| ${veneno} | b |\n|---|---|\n| ${veneno} | **${veneno}** |\n\n\`${veneno}\`\n\n[x](javascript:alert(1)) ${veneno}\n\n\`\`\`\n${veneno}\n\`\`\``)].map(String).join('\n');
    assert.ok(!/<script>|<img|onerror="|href="javascript:/i.test(tudo), 'algum componente deixou HTML de fora passar');
  });
  await caso('layout escapa html que não veio de h`...`', () => { const p = ui.layout({ rota: '/', titulo: veneno, html: veneno }); assert.ok(!p.includes("<script>alert('x')") && !p.includes('<img src=x')); });
  await caso('Markdown: título, lista, tabela, negrito e código', () => { const m = String(ui.md('# A\n\n- um\n- **dois**\n\n| x | y |\n|---|---|\n| 1 | `2` |')); for (const t of ['<h2>A</h2>', '<li>um</li>', '<strong>dois</strong>', '<th>x</th>', '<code>2</code>']) assert.ok(m.includes(t), t); });

  console.log('Bibliotecas');
  await caso('crm.mjs não exporta função de escrita', () => { assert.deepEqual(Object.keys(crm).sort(), ['URL_CRM', 'contar', 'get', 'limparCache', 'medidas', 'porIds', 'quemSou', 'um']); assert.throws(() => crm.get('rpc/algo'), /caminho inválido/); assert.throws(() => crm.contar('../auth/v1/admin'), /caminho inválido/); });
  await caso('oraculo.mjs não devolve segredo', () => {
    const c = oraculo.config(), txt = JSON.stringify(c.valores);
    for (const k of ['CRM_PASSWORD', 'CRM_EMAIL', 'ALERTA_TELEFONE', 'ALERTA_PAGO_TELEFONES', 'SHEET_WEBHOOK_BF']) assert.ok(!(k in c.valores), k + ' apareceu em config().valores');
    assert.ok(!/eyJ[A-Za-z0-9_-]{20,}/.test(txt)); assert.ok(!('sessao' in oraculo.estado()), 'estado() devolveu a sessão');
    assert.throws(() => oraculo.conhecimentoTexto('../.env'), /fora da pasta/); assert.throws(() => oraculo.doc('../../oraculo/.env'), /fora da pasta/);
  });
  await caso('ICP: score e faixas pelas regras da casa', () => {
    const a = dados.icp({ faturamento: 'R$100 Mil a R$300 Mil', ja_vende: 'Mercado Livre', dor: 'x', objetivos: 'y', funcionarios: 'mais de 10', texto: 'fabrica móveis' });
    assert.equal(a.score, 100); assert.equal(a.faixa, 'A'); assert.equal(a.falta.length, 0);
    assert.equal(dados.icp({ faturamento: 'R$ 7 Mil a R$40 Mil', dor: 'x', objetivos: 'y', funcionarios: '1 à 5', texto: 'revende' }).score, 12 + 10 + 15 + 10 + 4);
    assert.equal(dados.icp({ faturamento: 'R$ 40 Mil a R$ 100 Mil' }).score, 25 + 15); assert.equal(dados.icp({}).faixa, 'D'); assert.equal(dados.icp({ ...{ faturamento: 'Acima de R$ 1 Milhão', dor: 'x', objetivos: 'y', texto: 'importa' }, desqualificado: true }).faixa, 'D');
  });
  await caso('resultado de reunião, períodos e metas', () => {
    assert.equal(dados.resultadoReuniao({ status: 'done', result: '[No Show] Cliente não compareceu' }).tipo, 'no_show');
    assert.deepEqual(dados.resultadoReuniao({ status: 'done', result: 'Parcialmente Qualificado Assessoria — x' }), { tipo: 'parcial', rotulo: 'Parcialmente qualificado', produto: 'Assessoria' });
    assert.equal(dados.resultadoReuniao({ status: 'pending', date_time: new Date(Date.now() + 1e6).toISOString() }).tipo, 'por_acontecer');
    const p = dados.periodos(new Date('2026-11-15T15:00:00-03:00')); // domingo
    assert.equal(p.hoje.de.toISOString(), '2026-11-15T03:00:00.000Z'); assert.equal(p.semana.de.toISOString(), '2026-11-09T03:00:00.000Z'); assert.equal(p.mes.ate.toISOString(), '2026-12-01T03:00:00.000Z');
    const m = dados.metas(); for (const k of ['dia', 'semana', 'mes', 'leadsDia']) assert.ok(Number.isInteger(m[k]) && m[k] > 0, k);
    assert.throws(() => dados.salvarMetas({ dia: 0, semana: 1, mes: 1, leadsDia: 1 }), /Meta inválida/);
  });
  await caso('teto frio: uma conta só, com a campanha de reengajar e sem contar telefone duas vezes', () => {
    const dia = '2026-11-15', t = dia + 'T15:00:00Z';
    const est = { disparos: { 5511999990001: { t }, 5511999990002: { t, pulado: 'x' }, 5511999990003: { t: '2026-11-14T15:00:00Z' } }, boasvindas: { a: { t }, b: { t, pulado: 'y' } },
      campanha: { levas: [{ itens: [{ tel: '5511999990001', status: 'enviado', enviado_em: t }, { tel: '5511999990009', status: 'enviado', enviado_em: t }, { tel: '5511999990008', status: 'pulado' }] }] },
      disparo_inscritos: { [dia]: { agenda: [{ status: 'pendente' }, { status: 'enviado' }] } } };
    assert.equal(canais.enviosFriosDoDia(est, dia), 3);
    const f = canais.tetoFrioDoDia(dia, est); assert.equal(f.usados, 3); assert.equal(f.reservados, 1); assert.equal(f.livre, Math.max(0, f.teto - 4));
  });
  await caso('abas novas abrem: Campanha em /reengajamento e Por vendedor em /agenda', async () => {
    for (const [u, textos] of [['/reengajamento?aba=campanha', ['Regras da campanha', 'Fila e resposta por temperatura', 'Previsão de término']], ['/modulos', ['Frentes que o Oráculo já roda', 'Motor de agenda']], ['/reguas', ['Campanha de reengajar', 'Motor de agenda']], ['/agenda?aba=vendedor', ['Grade dos próximos 7 dias', 'Carga por vendedor', 'Dias de indisponibilidade']]]) {
      const x = await fetch(base + u), h = await x.text();
      assert.equal(x.status, 200, u); assert.ok(!h.includes('data-erro="1"') && !h.includes('data-falta-como'), u + ' com erro ou sem Como contamos');
      for (const s of textos) assert.ok(h.includes(s), u + ' sem "' + s + '"');
      assert.ok(h.includes('Como contamos'), u); assert.ok(!/\b55\d{10,11}\b/.test(h), u + ' mostra telefone inteiro');
    }
  });
  await caso('campanha: contas por leva e temperatura, previsão, telefone mascarado e escape', () => {
    const agora = new Date('2026-11-16T10:00:00-03:00'), e = '2026-11-16T12:30:00.000Z'; // segunda, 10h em Brasília
    const C = { montada_em: e, seq: 7, proximo_envio_em: agora.getTime() + 30 * 60_000, fila: Array.from({ length: 21 }, (_, i) => ({ contact_id: 'c' + i, tel: '55139999900' + String(i).padStart(2, '0'), nome: i ? 'Lead ' + i : veneno, tier: 1 + i % 3, status: 'na_fila' })),
      levas: [{ n: 1, inicio: e, fim: e, respostas: 9, itens: [
        { nome: veneno, tel: '5513988887777', tier: 1, status: 'enviado', enviado_em: e, conversa_id: 'k1', texto: veneno }, { nome: 'B', tier: 1, status: 'enviado', enviado_em: e, conversa_id: 'k2', texto: 'oi' },
        { nome: 'C', tier: 2, status: 'enviado', enviado_em: e, conversa_id: 'k3', texto: 'oi' }, { nome: 'D', tier: 2, status: 'enviado', enviado_em: e, conversa_id: 'k4', texto: 'oi' },
        { nome: 'E', tier: 3, status: 'pulado', motivo: 'opt_out' }, { nome: 'F', tier: 3, status: 'pulado', motivo: veneno }, { nome: 'G', tier: 3, status: 'pendente' }] }] };
    const r = campanha.resumo(C, { ativa: true, levasDia: 2 }, agora, new Set(['k1', 'k3', 'k4']));
    assert.equal(r.enviados, 4); assert.equal(r.pulados, 2); assert.equal(r.respostas, 3); assert.equal(r.restantes, 22);
    assert.deepEqual(r.porTier.map(x => [x.fila, x.enviados, x.respostas]), [[7, 2, 1], [7, 2, 2], [7, 0, 0]]);
    assert.equal(r.porLeva[0].respostas, 3, 'com o CRM vale a resposta ao vivo, não a gravada'); assert.equal(r.porLeva[0].pulados['pediu para não receber'], 1);
    assert.equal(r.ritmo, 14); assert.equal(r.ritmoReal, false); assert.equal(r.previsao, '2026-11-17', 'sem dia completo vale o teórico: 22 que faltam a 14 por dia = 2 dias a partir de segunda');
    // dia em curso não entra no ritmo: sexta fechada tratou 6; hoje (segunda) só 1 até agora. Antes isso dava 3,5 por dia.
    const hojeCedo = { n: 2, inicio: '2026-11-16T12:50:00.000Z', fim: null, itens: [{ nome: 'H', tier: 1, status: 'enviado', enviado_em: '2026-11-16T12:55:00.000Z' }, { nome: 'I', tier: 1, status: 'pendente' }] };
    const C2 = { ...C, levas: [{ ...C.levas[0], inicio: '2026-11-13T13:00:00.000Z', fim: '2026-11-13T15:00:00.000Z' }, hojeCedo] }, r2 = campanha.resumo(C2, { ativa: true, levasDia: 2 }, agora);
    assert.equal(r2.ritmo, 6); assert.equal(r2.ritmoReal, true); assert.equal(r2.diasCompletos, 1); assert.equal(r2.restantes, 23); assert.equal(r2.previsao, '2026-11-19', '23 a 6 por dia = 4 dias úteis');
    assert.equal(campanha.resumo(C2, { ativa: true, levasDia: 2, fds: true }, new Date('2026-11-13T19:00:00-03:00')).previsao, '2026-11-15', 'com CAMPANHA_FDS=sim sábado e domingo contam: sexta depois das 18h, 23 a 14 por dia = domingo');
    // janela real e número frio
    const dom = new Date('2026-11-15T10:00:00-03:00');
    assert.equal(campanha.resumo(C, { ativa: true, fds: true, fimFds: 20 }, dom).situacao.rotulo, 'Ligada e andando', 'domingo às 10h com CAMPANHA_FDS=sim anda');
    assert.equal(campanha.resumo(C, { ativa: true, fds: true, fimFds: 20 }, new Date('2026-11-15T20:30:00-03:00')).situacao.rotulo, 'Ligada, fora do horário');
    assert.equal(campanha.resumo(C, { ativa: true, fds: true, fimFds: 20 }, new Date('2026-11-16T18:30:00-03:00')).situacao.rotulo, 'Ligada, fora do horário', 'na semana fecha às 18h');
    const semNum = campanha.resumo(C, { ativa: true, fds: true, semNumeroFrio: '2026-11-15T12:58:00.000Z' }, dom), hs = String(campanha.html(semNum));
    assert.equal(semNum.situacao.rotulo, 'Parada, número frio desconectado'); assert.ok(hs.includes('Número frio desconectado: a campanha espera a reconexão no CRM'));
    assert.ok(hs.includes('sábado e domingo, das 9h às 20h') && String(campanha.html(r)).includes('Sábado e domingo ela não roda'));
    assert.equal(r.situacao.rotulo, 'Ligada e andando'); assert.equal(campanha.resumo(C, { ativa: false }, agora).situacao.rotulo, 'Desligada');
    assert.equal(campanha.resumo({ ...C, pausado: veneno }, { ativa: true }, agora).situacao.rotulo, 'Pausada');
    assert.equal(campanha.resumo(C, { ativa: true }, new Date('2026-11-15T10:00:00-03:00')).situacao.rotulo, 'Ligada, fora do horário'); // domingo
    assert.equal(campanha.resumo(C, { ativa: true }, agora, null).porLeva[0].respostas, 9, 'sem o CRM vale o número gravado na leva');
    assert.equal(campanha.resumo(null, { ativa: true }, agora).situacao.rotulo, 'Fila não montada');
    assert.equal(campanha.mascararTel('5513999990012'), '5513•••••0012');
    const h = [r, campanha.resumo({ ...C, pausado: veneno }, { ativa: true }, agora), campanha.resumo(null, {}, agora)].map(x => String(campanha.html(x))).join('\n');
    assert.ok(!/<script>|<img|onerror="/i.test(h), 'a aba Campanha deixou HTML de fora passar');
    assert.ok(h.includes('5513•••••0000') && !/55139999900\d\d|5513988887777/.test(h), 'telefone tem que sair mascarado'); assert.ok(!h.includes('FALTA EXPLICAR'));
  });
  await caso('agenda por vendedor: conflito a menos de 40 min, carga, desequilíbrio, folga e escape', () => {
    const agora = new Date('2026-11-16T08:00:00-03:00'), R = (id, closer, h, dia = '2026-11-16', mais = {}) => ({ id, closer, nome: 'Lead ' + id, quando: new Date(`${dia}T${h}:00-03:00`).toISOString(), status: 'pending', doOraculo: id === 'a', ...mais });
    const rs = [R('a', 'Luis Fernando', '10:00'), R('b', 'luis fernando', '10:30'), R('c', 'Luis Fernando', '11:10'), R('d', 'Amanda Augusto', '10:10'), R('e', 'Amanda Augusto', '09:00', '2026-11-17', { nome: veneno }),
      R('f', veneno, '15:00', '2026-11-18'), R('g', 'Luis Fernando', '10:00', '2026-11-30'), R('h', 'Amanda Augusto', '10:20', '2026-11-16', { status: 'done' })];
    assert.deepEqual([...agendaVend.conflitos(rs.slice(0, 4), 40)].sort(), ['a', 'b'], '10h00 e 10h30 batem; 10h30 e 11h10 não; outro vendedor não conta');
    assert.equal(agendaVend.conflitos(rs.slice(0, 4), 20).size, 0); assert.equal(agendaVend.conflitos(rs.slice(0, 4), 41).size, 3);
    const ind = agendaVend.lerIndisponiveis('Amanda Augusto: 2026-11-17..2026-11-18, Luis Fernando:2026-11-01, lixo'); assert.equal(ind.length, 2);
    const g = agendaVend.montar(rs, { closers: ['Luis Fernando', 'Amanda Augusto', 'Ricardo Gomes'], nivel1: ['Luis Fernando', 'Amanda Augusto'], bloqueioMin: 40, indisp: ind, agora });
    assert.deepEqual(g.vendedores.map(v => [v.nome, v.hoje, v.amanha, v.semana, v.conflitos, v.folgas]), [['Luis Fernando', 3, 0, 3, 2, 0], ['Amanda Augusto', 1, 1, 2, 0, 2], ['Ricardo Gomes', 0, 0, 0, 0, 0], [veneno, 0, 0, 1, 0, 0]]);
    assert.equal(g.total, 6); assert.equal(g.conflitos, 2); assert.deepEqual(g.desequilibrio, { a: 'Luis Fernando', b: 'Amanda Augusto', hoje: 2, amanha: -1, semana: 1 }); assert.equal(g.indisp.length, 1);
    const h = String(agendaVend.html(g, { temChave: true }));
    assert.ok(!/<script>|<img|onerror="/i.test(h), 'a aba Por vendedor deixou HTML de fora passar');
    assert.equal((h.match(/class="conflito"/g) || []).length, 2); assert.ok(h.includes('no dia fora') && h.includes('Luis Fernando com 1 a mais') && !h.includes('FALTA EXPLICAR'));
    assert.ok(String(agendaVend.html(agendaVend.montar([], { agora }), {})).includes('não existe no .env'));
  });
  await caso('vendedores, números internos e textos limpos', () => {
    assert.ok(dados.closersDoOraculo().length >= 3);
    assert.equal(dados.ehInterno(new Set(['99990001']), { telefone: '+55 (11) 9999-90001', nome: 'Ana' }), true);
    assert.equal(dados.ehInterno(new Set(), { telefone: '5511988887777', nome: 'Gabriela teste' }), true);
    assert.equal(dados.ehInterno(new Set(), { telefone: '5511988887777', nome: 'Testemunha Silva' }), false);
    assert.equal(ui.semHtml('x → 502 <!DOCTYPE html><html><head><title>502: Bad gateway</title></head><body>oi</body>'), 'x → 502 (o servidor devolveu a página "502: Bad gateway")');
    assert.equal(ui.valorCampo('["Mercado Livre","Shopee"]'), 'Mercado Livre, Shopee'); assert.equal(ui.valorCampo('Shopee'), 'Shopee');
  });
  await caso('janela de envio lida do .env e frentes ativas (campanha e agenda) com o estado real', () => {
    const j = oraculo.janela({ HORA_INICIO: '7', HORA_FIM: '23', HORA_FIM_FDS: '20' });
    assert.deepEqual([j.ini, j.fim, j.fimFds], [7, 23, 20]); assert.equal(j.texto, '7h às 23h de segunda a sexta e 7h às 20h no sábado e domingo');
    assert.equal(oraculo.janela({}).texto, '8h às 21h, todos os dias');
    const real = oraculo.janela(), v = oraculo.config().valores; assert.equal(real.ini, +v.HORA_INICIO); assert.equal(real.fim, +v.HORA_FIM);
    const fr = direcao.frentesAtivas(), camp = oraculo.estado().campanha;
    assert.deepEqual(fr.map(f => f.id), ['campanha', 'agenda']); assert.ok(fr.every(f => f.selo.rotulo && f.env && f.estado && Number.isFinite(f.n)));
    if (camp) assert.ok(fr[0].estado.startsWith(ui.num((camp.fila || []).length + (camp.levas || []).flatMap(l => l.itens || []).filter(i => i.status === 'pendente').length) + ' na fila'), 'a fila da frente tem que bater com estado.campanha');
    assert.ok(!/\b55\d{10,11}\b/.test(JSON.stringify(fr)), 'frente ativa não mostra telefone');
  });
  await caso('estado do Oráculo tem rótulo e tom', () => { const e = dados.estadoOraculo(); assert.ok(e.rotulo && e.tom && typeof e.rodando === 'boolean'); });
}

servidor.close();
console.log(falhas ? `\n${falhas} de ${feitos} checagens FALHARAM` : `\nTudo certo: ${feitos} checagens passaram`);
process.exit(falhas ? 1 : 0);
