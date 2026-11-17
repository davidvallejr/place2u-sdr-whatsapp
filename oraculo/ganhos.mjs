#!/usr/bin/env node
// ganhos.mjs — lê os negócios ganhos (e os perdidos, para comparar) do CRM, SÓ GET, e regrava:
//   conhecimento/crm/ganhos.json           um registro por ganho, sem dado pessoal (INTERNO)
//   conhecimento/crm/ganhos-padroes.md     quem compra, o que, quanto tempo, de onde, dores, objeções, sinais (INTERNO)
//   conhecimento/crm/ganhos-por-perfil.md  um bloco por canal × faixa com 5+ ganhos (INTERNO)
// Rodar: node oraculo/ganhos.mjs        Autoteste: node oraculo/ganhos.mjs --teste
// Não importa oraculo.mjs (ele sobe o serviço). Login próprio por senha: não usa nem renova a sessão do Oráculo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SAIDA = path.join(HERE, 'conhecimento', 'crm');
const CASES_TSV = path.join(HERE, 'conhecimento', 'cases.tsv');
const HOJE = new Date().toISOString().slice(0, 10);

// ---------- normalizadores (puros, cobertos pelo --teste) ----------
const norm = s => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const FAIXAS = ['Até 7 mil', '7 a 40 mil', '40 a 100 mil', '100 a 300 mil', '300 mil a 1 mi', 'Acima de 1 mi'];
function faixa(v) {
  const n = norm(v).replace(/\s/g, ''); if (!n) return null;
  if (n.startsWith('ate')) return FAIXAS[0];
  if (n.startsWith('acima')) return FAIXAS[5];
  const m = n.match(/(\d+)/); if (!m) return null;
  return { 7: FAIXAS[1], 40: FAIXAS[2], 100: FAIXAS[3], 300: FAIXAS[4] }[+m[1]] || null;
}
const CANAIS = [['Mercado Livre', /mercado ?livre|meli|\bml\b/], ['Shopee', /shopee/], ['Amazon', /amazon/], ['TikTok Shop', /tik ?tok/], ['Magalu', /magalu|magazine/]];
function canais(v) { const n = norm(v); if (!n || /ainda nao|^nao$|^nao /.test(n)) return []; return CANAIS.filter(([, re]) => re.test(n)).map(([c]) => c); }
const canalPerfil = l => l.length === 0 ? null : l.length === 1 ? l[0] : 'Multicanal';
function vende(v) { const n = norm(v); if (!n) return null; if (/ainda nao|^nao\b/.test(n)) return 'não vende'; return canais(v).length || /sim|outros|olist|americanas/.test(n) ? 'já vende' : null; }
function prazoMeses(v) { const m = norm(v).match(/(\d+)\s*mes/); return m ? +m[1] : null; }
// mesma régua de setor de cases/montar-cases.py (primeira que casar vence), para casar perfil com o banco de cases
const SETORES = [
  ['Pet', ['pet', 'cachorro', 'gato', 'racao', 'tapete higi']], ['Sexshop', ['sex']],
  ['Brinquedos & Infantil', ['brinqued', 'infantil', 'bebe', 'escolar', 'livro', 'jogos']],
  ['Moda & Acessórios', ['moda', 'roupa', 'vestu', 'confec', 'camiset', 'jeans', 'fitness', 'plus size', 'intima', 'bikini', 'biquini', 'praia', 'pijama', 'lingerie', 'fantasia', 'uniforme', 'bolsa', 'calcad', 'sapato', 'tenis', 'meia', 'acessorios femin', 'bijuter', 'semijoia', 'oculos', 'estamp', 'textil', 'malha']],
  ['Beleza & Cosméticos', ['cosm', 'beleza', 'capilar', 'perfum', 'maquiagem', 'estetic', 'barba']],
  ['Saúde & Suplementos', ['suplement', 'encapsul', 'vitamin', 'hospital', 'farm', 'cirurg', 'saude', 'fisiot', 'ortop']],
  ['Automotivo', ['auto', 'peca', 'pecas', 'motosserra', 'rocadeira', 'moto', 'caminhao', 'pneu', 'bike', 'bicicleta', 'som ']],
  ['Ferramentas, Construção & Elétrica', ['ferrament', 'eletric', 'construc', 'tinta', 'impermeab', 'concertina', 'solda', 'maquina', 'equipament', 'industrial', 'fertiliz', 'agro', 'jardim', 'metalurg']],
  ['Eletrônicos & Informática', ['eletron', 'smartwatch', 'celular', 'cartucho', 'informat', 'gamer', 'tecnolog', '3d']],
  ['Alimentos & Bebidas', ['aliment', 'cafe', 'tempero', 'molho', 'doce', 'bala', 'pimenta', 'cha', 'bebida', 'food']],
  ['Limpeza & Embalagens', ['limpeza', 'higien', 'descart', 'embalag', 'papelao']],
  ['Casa, Decoração & Utilidades', ['cama', 'mesa', 'banho', 'toalha', 'utilidad', 'cozinha', 'churrasc', 'decora', 'vaso', 'movel', 'moveis', 'casa', 'papel de parede', 'organiza', 'ilumina', 'lumin', 'persiana', 'cortina', 'tapete']],
  ['MDF, Artesanato & Personalizados', ['mdf', 'acril', 'personaliz', 'convite', 'artesan', 'laser', 'papelaria', 'quadro', 'festa', 'aviament', 'armarinho', 'costura']],
]; // ponytail: 'cha' casa "chaveiro" também; é a régua do montar-cases.py, mudar lá e aqui juntos
function setor(v) { const n = norm(v); if (!n) return null; for (const [s, ks] of SETORES) if (ks.some(k => n.includes(k))) return s; return 'Multinicho / Outros'; }
function tipoProduto(nome) {
  const n = norm(nome);
  if (/assessoria ads/.test(n)) return 'Assessoria ADS';
  if (/assessoria full/.test(n)) return 'Assessoria Full';
  if (/assessoria/.test(n)) return 'Assessoria Performance';
  if (/consultor/.test(n)) return 'Consultoria';
  return 'Outros (ERP, pesquisa, serviços)';
}
// temas de dor/objetivo (palavras registradas pelo time, não interpretação)
const TEMAS = [
  ['falta de conhecimento / não sabe operar', /conhecimento|nao sabe|aprender|entender|dificuldade|duvida/],
  ['começar do zero / primeiras vendas', /do zero|comecar|iniciar|inicio|primeiras vendas|nao vende|ainda nao possui vendas/],
  ['crescer / escalar faturamento', /escal|cresc|aument|expandir|alavanc|impulsion|faturar mais/],
  ['vendas paradas, em queda ou estagnadas', /queda|caiu|caindo|parad|estagn|baixo|baixas|recuperar/],
  ['falta de tempo / equipe, quer terceirizar', /tempo|mao de obra|equipe|sozinh|terceiriz|cuide da operacao|responsabilidades/],
  ['anúncios, SEO e catálogo', /anunci|cadastr|palavras-chave|seo|catalogo|sku|ranque/],
  ['Ads / tráfego pago', /\bads\b|trafego pago|anuncios pagos|acos|roas|campanha/],
  ['margem e lucro', /margem|lucro|rentab|vermelho/],
  ['insatisfeito com assessoria anterior', /assessoria atual|saida da|troca da assessoria|parceria anterior|insatisfeit/],
  ['integração / ERP', /integra|bling|erp/],
  ['depende de um canal só', /dependencia|depende/],
];
const temas = t => { const n = norm(t); return n ? TEMAS.filter(([, re]) => re.test(n)).map(([k]) => k) : []; };
// tira o que pode identificar alguém; nomes do próprio negócio/contato/empresa viram [cliente]
function limpar(t, nomes = [], max = 160) {
  let s = String(t ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/\S+@\S+/g, '[e-mail]').replace(/https?:\/\/\S+|www\.\S+/g, '[link]').replace(/@\w+/g, '[perfil]')
    .replace(/\d{2,3}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g, '[doc]').replace(/\d{3}\.\d{3}\.\d{3}-\d{2}/g, '[doc]')
    .replace(/\+?\(?\d{2,3}\)?[\s-]?9?\d{4}[\s-]?\d{4}/g, '[tel]')
    .replace(/\b(empresa|loja|marca|cliente)\s+[A-ZÀ-Ú][\wÀ-ú]*(\s[A-ZÀ-Ú][\wÀ-ú]*)*/g, '$1 [cliente]');
  for (const nm of nomes) for (const p of String(nm || '').split(/\s+|&|-|\//).filter(p => p.length >= 4 && !/^(ltda|eireli|comercio|loja|store|place2u)$/i.test(p)))
    s = s.replace(new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[cliente]');
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}
const mediana = a => { const v = a.filter(x => x != null && !isNaN(x)).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const dias = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
const fragil = n => n < 30 ? ' (frágil)' : '';
const brl = v => v == null ? '—' : 'R$ ' + Math.round(v).toLocaleString('pt-BR');
function contar(lista, chave) { const c = {}; for (const x of lista) for (const k of [].concat(chave(x) ?? [])) if (k != null && k !== '') c[k] = (c[k] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]); }
// taxa de ganho por valor de uma dimensão: ganhos / (ganhos + perdidos), só onde o campo foi preenchido
function taxas(ganhos, perdidos, chave, min = 5) {
  const g = Object.fromEntries(contar(ganhos, chave)), p = Object.fromEntries(contar(perdidos, chave));
  return [...new Set([...Object.keys(g), ...Object.keys(p)])].map(k => ({ k, g: g[k] || 0, p: p[k] || 0, n: (g[k] || 0) + (p[k] || 0), taxa: pct(g[k] || 0, (g[k] || 0) + (p[k] || 0)) }))
    .filter(x => x.n >= min).sort((a, b) => b.taxa - a.taxa || b.n - a.n);
}

// ---------- autoteste ----------
if (process.argv.includes('--teste')) {
  const ok = (c, m) => { if (!c) { console.error('FALHOU:', m); process.exit(1); } };
  const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  eq(faixa('R$7mil a R$40mil'), '7 a 40 mil', 'faixa 7'); eq(faixa('R$ 40 Mil a R$ 100 Mil'), '40 a 100 mil', 'faixa 40');
  eq(faixa('Até R$ 7.000'), 'Até 7 mil', 'faixa até'); eq(faixa('Acima de R$1 milhão'), 'Acima de 1 mi', 'faixa acima'); eq(faixa('R$300mil a R$1 milhão'), '300 mil a 1 mi', 'faixa 300'); eq(faixa(''), null, 'faixa vazia');
  eq(canais('Mercado Livre, Amazon, Shopee'), ['Mercado Livre', 'Shopee', 'Amazon'], 'canais'); eq(canais('Ainda não vendo nos marketplaces'), [], 'não vende');
  eq(canalPerfil(['Shopee']), 'Shopee', 'perfil 1'); eq(canalPerfil(['Shopee', 'Amazon']), 'Multicanal', 'perfil multi');
  eq(vende('Ainda não vendo nos marketplaces'), 'não vende', 'vende não'); eq(vende('SIM, MERCADO LIVRE'), 'já vende', 'vende sim'); eq(vende('Não'), 'não vende', 'vende Não');
  eq(prazoMeses('3 Meses (trës)'), 3, 'prazo'); eq(prazoMeses('12 meses (doze)'), 12, 'prazo 12');
  eq(setor('Moda íntima'), 'Moda & Acessórios', 'setor moda'); eq(setor('Impressão 3d'), 'Eletrônicos & Informática', 'setor 3d'); eq(setor('xyz'), 'Multinicho / Outros', 'setor outros');
  eq(tipoProduto('Assessoria ADS Shopee'), 'Assessoria ADS', 'tipo ads'); eq(tipoProduto('Consultoria Mercado Livre'), 'Consultoria', 'tipo consult');
  ok(temas('Falta de tempo e conhecimento').length === 2, 'temas 2');
  const l = limpar('Fale com Joana Silva em joana@x.com ou (11) 98765-4321, CNPJ 12.345.678/0001-90 da Move3D. A empresa Vallue Tech vende', ['Joana Silva', 'Move3D']);
  ok(!/joana|move3d|@x|98765|345\.678|vallue/i.test(l), 'limpar: ' + l);
  eq(mediana([5, 1, 3]), 3, 'mediana ímpar'); eq(mediana([1, 2, 3, 4]), 2.5, 'mediana par'); eq(mediana([null]), null, 'mediana vazia');
  const t = taxas([{ f: 'A' }, { f: 'A' }, { f: 'B' }], [{ f: 'A' }, { f: 'B' }, { f: 'B' }, { f: 'B' }], x => x.f, 1);
  eq(t.map(x => [x.k, x.taxa]), [['A', 67], ['B', 25]], 'taxas');
  console.log('autoteste ok'); process.exit(0);
}

// ---------- CRM (só GET) ----------
const env = {};
for (const f of ['.env.example', '.env']) {
  const p = path.join(HERE, f); if (!fs.existsSync(p)) continue;
  for (const l of fs.readFileSync(p, 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !l.trim().startsWith('#')) env[m[1]] = m[2]; }
}
const URL_CRM = env.CRM_URL || 'https://crm.place2u.com.br';
let anon, tk;
async function entrar() {
  if (!env.CRM_EMAIL || !env.CRM_PASSWORD) throw new Error('Preencha CRM_EMAIL e CRM_PASSWORD em oraculo/.env');
  const html = await (await fetch(URL_CRM + '/')).text();
  const js = await (await fetch(URL_CRM + html.match(/\/assets\/index-[^"]+\.js/)[0])).text();
  anon = js.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)[0];
  const r = await fetch(`${URL_CRM}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: env.CRM_EMAIL, password: env.CRM_PASSWORD }) });
  if (!r.ok) throw new Error('Login no CRM falhou: ' + r.status);
  tk = (await r.json()).access_token;
}
async function GET(p) {
  const r = await fetch(`${URL_CRM}/rest/v1/${p}`, { headers: { apikey: anon, Authorization: 'Bearer ' + tk } });
  if (!r.ok) throw new Error(`GET ${p.split('?')[0]} → ${r.status} ${(await r.text()).slice(0, 150)}`);
  return r.json();
}
async function tudo(p) { const o = []; for (let off = 0; ; off += 1000) { const j = await GET(`${p}&order=id&limit=1000&offset=${off}`); o.push(...j); if (j.length < 1000) return o; } }
async function emLotes(ids, fn, n = 80) { const o = []; for (let i = 0; i < ids.length; i += n) o.push(...await fn(ids.slice(i, i + n).join(','))); return o; }

async function coletar() {
  await entrar();
  const [funis, etapas, origens, campos, produtos, variacoes, motivos, desfechos] = await Promise.all([
    GET('funnels?select=id,name'), GET('funnel_stages?select=id,name,funnel_id,order&limit=2000'), GET('deal_origins?select=id,name'),
    GET('custom_fields?select=id,name&entity=eq.deal'), GET('products?select=id,name&limit=1000'), GET('product_variations?select=id,name&limit=2000'),
    GET('loss_reasons?select=id,name&limit=200'), GET('meeting_outcomes?select=id,name').catch(() => [])]);
  const deals = await tudo('deals?select=id,title,contact_id,organization_id,stage_id,value,status,won_at,created_at,updated_at,responsible,origin_id,loss_reason_id&status=in.(won,lost)');
  const cfv = await tudo('custom_field_values?select=entity_id,field_id,value&entity=eq.deal');
  const ganhos = deals.filter(d => d.status === 'won'), gIds = ganhos.map(d => d.id);
  const dp = await emLotes(gIds, ids => GET(`deal_products?select=deal_id,product_id,variation_id,quantity,unit_value,final_value&deal_id=in.(${ids})&limit=1000`));
  const inter = await emLotes(gIds, ids => tudo(`interactions?select=deal_id,type,content,created_at&type=in.(stage_change,funnel_transfer,note)&deal_id=in.(${ids})`), 40);
  const ativ = await tudo('activities?select=deal_id,type,status,date_time,created_at,result,meeting_outcome_id&deal_id=not.is.null');
  const cIds = [...new Set(ganhos.map(d => d.contact_id).filter(Boolean))], oIds = [...new Set(ganhos.map(d => d.organization_id).filter(Boolean))];
  const contatos = await emLotes(cIds, ids => GET(`contacts?select=id,name&id=in.(${ids})`));
  const orgs = await emLotes(oIds, ids => GET(`organizations?select=id,name&id=in.(${ids})`)).catch(() => []);
  const conversas = await emLotes(cIds, ids => GET(`whatsapp_conversas?select=id,contact_id&contact_id=in.(${ids})&limit=1000`));
  const msgs = await emLotes(conversas.map(c => c.id), ids => tudo(`whatsapp_mensagens?select=conversa_id,direcao,enviada_em&conversa_id=in.(${ids})`), 30);
  const msgsInicio = (await GET('whatsapp_mensagens?select=enviada_em&order=enviada_em.asc&limit=1'))[0]?.enviada_em?.slice(0, 10) || null;
  return { msgsInicio, funis, etapas, origens, campos, produtos, variacoes, motivos, desfechos, deals, cfv, dp, inter, ativ, contatos, orgs, conversas, msgs };
}

// ---------- montagem dos registros ----------
let R_MSG_INICIO = null;
const NOSHOW = /no.?show|faltou|nao compareceu|nao apareceu|nao entrou/;
function montar(R) {
  const by = (l, k = 'id') => Object.fromEntries(l.map(x => [x[k], x]));
  const etapa = by(R.etapas), funil = by(R.funis), origem = by(R.origens), produto = by(R.produtos), variacao = by(R.variacoes), motivo = by(R.motivos), desfecho = by(R.desfechos);
  const contato = by(R.contatos), org = by(R.orgs);
  const campoNome = Object.fromEntries(R.campos.map(c => [c.id, c.name]));
  const cf = {}; for (const v of R.cfv) { const n = campoNome[v.field_id]; if (n && v.value != null && v.value !== '') (cf[v.entity_id] ??= {})[n] = v.value; }
  const grupo = (l, k) => { const o = {}; for (const x of l) (o[x[k]] ??= []).push(x); return o; };
  const dpPor = grupo(R.dp, 'deal_id'), intPor = grupo(R.inter, 'deal_id'), atvPor = grupo(R.ativ, 'deal_id');
  const convPor = grupo(R.conversas, 'contact_id'), msgPor = grupo(R.msgs, 'conversa_id');
  const C = (id, ...nomes) => { for (const n of nomes) if (cf[id]?.[n]) return cf[id][n]; return null; };

  const base = d => {
    const f = cf[d.id] || {};
    const mk = canais(C(d.id, 'Marketplace escolhido')), jv = C(d.id, 'Já vende nos marketplaces? Se sim, quais?');
    const atv = atvPor[d.id] || [], fim = d.status === 'won' ? d.won_at : d.updated_at;
    const reunioes = atv.filter(a => a.type === 'meeting' && a.status === 'done' && (a.date_time || a.created_at) <= fim);
    const faltas = atv.filter(a => a.type === 'meeting' && NOSHOW.test(norm(a.result))).length + (norm(f['Status Confirmação da reunião']) === 'no-show' ? 1 : 0);
    return {
      funil: funil[etapa[d.stage_id]?.funnel_id]?.name || null,
      faixa: faixa(f['Faturamento mensal?']), nicho: f['Nicho em que atua'] ? limpar(f['Nicho em que atua'], [d.title], 50) : null, setor: setor(f['Nicho em que atua']),
      marketplace: mk, canal_perfil: canalPerfil(mk), ja_vende: vende(jv), ja_vende_em: canais(jv),
      origem: origem[d.origin_id]?.name || (f['Origem do lead'] ? limpar(f['Origem do lead'], [d.title], 40) : null),
      funcionarios: f['Quantos funcionários tem na empresa?'] ? norm(f['Quantos funcionários tem na empresa?']) : null,
      objecao: f['Objeção'] || null, status_reuniao: f['Status Confirmação da reunião'] || null,
      reunioes: reunioes.length, faltas, propostas: atv.filter(a => a.type === 'proposal' && a.status === 'done').length,
      desfecho_reuniao: [...new Set(atv.map(a => desfecho[a.meeting_outcome_id]?.name).filter(Boolean))],
      dor_temas: temas(f.DOR), objetivo_temas: temas(f.Objetivos),
    };
  };
  const registros = [], perdidos = [];
  for (const d of R.deals) {
    const b = base(d);
    if (d.status === 'lost') { perdidos.push({ id: d.id, ...b, motivo_perda: motivo[d.loss_reason_id]?.name?.replace(/^❌\s*PERDA:\s*/, '') || null }); continue; }
    const f = cf[d.id] || {}, nomes = [d.title, contato[d.contact_id]?.name, org[d.organization_id]?.name];
    const prods = (dpPor[d.id] || []).map(x => ({ nome: produto[x.product_id]?.name?.trim() || null, tipo: tipoProduto(produto[x.product_id]?.name), variacao: variacao[x.variation_id]?.name || null, valor: +(x.final_value ?? x.unit_value * (x.quantity || 1)) || 0 }));
    const valor = +d.value || prods.reduce((s, p) => s + p.valor, 0) || null;
    const prazo = prazoMeses(f['Prazo do contrato']) ?? prods.map(p => prazoMeses(p.variacao)).find(Boolean) ?? null;
    const ints = (intPor[d.id] || []).sort((a, b) => a.created_at < b.created_at ? -1 : 1);
    const caminho = [];
    for (const i of ints) {
      let nome = null;
      try { const c = JSON.parse(i.content); nome = i.type === 'funnel_transfer' ? `${c.toFunnelName}: ${c.toStageName}` : i.type === 'stage_change' ? (etapa[c.to] ? `${funil[etapa[c.to].funnel_id]?.name}: ${etapa[c.to].name}` : null) : null; } catch { }
      if (nome && caminho.at(-1) !== nome) caminho.push(nome);
    }
    const inicio = [d.created_at, ...ints.map(i => i.created_at), ...(atvPor[d.id] || []).map(a => a.created_at)].filter(Boolean).sort()[0];
    const ciclo = d.won_at >= inicio ? dias(inicio, d.won_at) : null;
    const ms = (convPor[d.contact_id] || []).flatMap(c => msgPor[c.id] || []).filter(m => m.enviada_em <= d.won_at);
    const canalProd = [...new Set(prods.flatMap(p => canais(p.nome)))];
    registros.push({
      id: d.id, mes_ganho: d.won_at.slice(0, 7), funil: b.funil,
      produtos: prods.map(p => ({ nome: p.nome, tipo: p.tipo, variacao: p.variacao, valor: p.valor })),
      tipo_produto: [...new Set(prods.map(p => p.tipo))], valor, prazo_meses: prazo, ticket_mensal: !valor ? null : prods.some(p => /recorr/i.test(p.variacao)) ? Math.round(valor) : prazo ? Math.round(valor / prazo) : null, // variação Recorrência já é o valor do mês
      forma_pagamento: f['Forma de pagamento'] || null,
      faixa: b.faixa, nicho: b.nicho, setor: b.setor, marketplace: b.marketplace, canal_perfil: canalPerfil(b.marketplace.length ? b.marketplace : canalProd), canal_produto: canalProd,
      ja_vende: b.ja_vende, ja_vende_em: b.ja_vende_em, funcionarios: b.funcionarios, origem: b.origem,
      ciclo_dias: ciclo, reunioes_ate_fechar: b.reunioes, faltas: b.faltas, propostas: b.propostas, status_reuniao: b.status_reuniao, desfecho_reuniao: b.desfecho_reuniao,
      etapas: caminho, notas: ints.filter(i => i.type === 'note').length,
      whatsapp: ms.length ? { msgs_lead: ms.filter(m => m.direcao === 'entrada').length, msgs_time: ms.filter(m => m.direcao !== 'entrada').length } : null,
      objecao: b.objecao, dor: f.DOR ? limpar(f.DOR, nomes) : null, objetivo: f.Objetivos ? limpar(f.Objetivos, nomes) : null,
      dor_temas: b.dor_temas, objetivo_temas: b.objetivo_temas, produto_ideal: f['Produto Ideal'] ? limpar(f['Produto Ideal'], nomes, 60) : null,
      ofereceu_ultima_cacada: f['Ofereceu a última caçada ?'] || null, closer: d.responsible || null,
    });
  }
  registros.sort((a, b) => a.mes_ganho < b.mes_ganho ? 1 : -1);
  return { registros, perdidos };
}

// ---------- cases locais (vitórias pós-venda) ----------
function lerCases() {
  if (!fs.existsSync(CASES_TSV)) return [];
  return fs.readFileSync(CASES_TSV, 'utf8').split('\n').filter(Boolean).map(l => l.split('\t')).map(c => ({ setor: c[2], canal: canais(c[4])[0] || null, produto: /consult/i.test(c[7]) ? 'Consultoria' : /assess/i.test(c[7]) ? 'Assessoria' : null }));
}

// ---------- relatórios ----------
const linhaTaxa = x => `${x.k}: ${x.taxa}% (${x.g} de ${x.n})${fragil(x.n)}`;
function padroes(G, P, cases) {
  const N = G.filter(r => r.funil !== 'Growth'), GR = G.filter(r => r.funil === 'Growth');
  const PN = P.filter(r => r.funil !== 'Growth');
  const L = [];
  const med = (l, k) => mediana(l.map(r => r[k]));
  L.push(`# Ganhos do CRM — padrões para o SDR`, '', `Gerado por oraculo/ganhos.mjs em ${HOJE}. **INTERNO**: números para o raciocínio do SDR. Ao lead, nunca citar valores, nomes de clientes, closers nem taxas. Base menor que 30 = frágil. Correlação, não causa.`, '');
  L.push(`**Base:** ${G.length} ganhos (${N.length} venda nova nos funis Closer/SDR, ${GR.length} Growth = renovação/expansão da base) contra ${PN.length} perdidos de venda nova. Taxa de ganho = ganhos ÷ (ganhos + perdidos) onde o campo foi preenchido.`, '');
  L.push('## Quem compra (venda nova)');
  const preench = k => N.filter(r => r[k] != null && (!Array.isArray(r[k]) || r[k].length)).length;
  L.push(`- **Faixa de faturamento** (preenchida em ${preench('faixa')} de ${N.length}): ` + taxas(N, PN, r => r.faixa).map(linhaTaxa).join(' · '));
  L.push(`- **Canal escolhido**: ` + taxas(N, PN, r => canalPerfil(r.marketplace)).map(linhaTaxa).join(' · '));
  L.push(`- **Já vende?** ` + taxas(N, PN, r => r.ja_vende).map(linhaTaxa).join(' · '));
  L.push(`- **Funcionários**: ` + taxas(N, PN, r => r.funcionarios).map(linhaTaxa).join(' · '));
  L.push(`- **Setor** (5+ negócios): ` + taxas(N, PN, r => r.nicho || r.setor !== 'Multinicho / Outros' ? r.setor : null, 8).slice(0, 8).map(linhaTaxa).join(' · '), '');
  L.push('## O que compra e por quanto');
  const tiposN = contar(N, r => r.tipo_produto);
  for (const [t, n] of tiposN.slice(0, 5)) {
    const l = N.filter(r => r.tipo_produto.includes(t));
    L.push(`- **${t}**: ${n} ganhos${fragil(n)} · valor mediano ${brl(med(l, 'valor'))} · ticket mensal mediano ${brl(med(l, 'ticket_mensal'))} · prazo mais comum ${contar(l, r => r.prazo_meses ? r.prazo_meses + ' meses' : null)[0]?.[0] || '—'}`);
  }
  L.push(`- Ticket por faixa (venda nova, valor mediano do negócio): ` + FAIXAS.map(f => { const l = N.filter(r => r.faixa === f); return l.length ? `${f} ${brl(med(l, 'valor'))} (n=${l.length})` : null; }).filter(Boolean).join(' · '));
  L.push(`- Prazo (onde registrado, n=${N.filter(r => r.prazo_meses).length}): ` + contar(N, r => r.prazo_meses ? r.prazo_meses + 'm' : null).slice(0, 5).map(([k, n]) => `${k} ${n}`).join(' · ') + ` · pagamento: ` + contar(N, r => r.forma_pagamento).map(([k, n]) => `${k} ${n}`).join(' · '));
  L.push(`- Growth (base): ${GR.length} ganhos, valor mediano ${brl(med(GR, 'valor'))}; produtos: ` + contar(GR, r => r.tipo_produto).slice(0, 3).map(([k, n]) => `${k} ${n}`).join(' · '), '');
  L.push('## Quanto tempo leva');
  const cic = N.filter(r => r.ciclo_dias != null);
  L.push(`- Ciclo (primeiro registro do negócio até o ganho, n=${cic.length}${fragil(cic.length)}): mediana ${med(cic, 'ciclo_dias')} dias; ${pct(cic.filter(r => r.ciclo_dias <= 7).length, cic.length)}% fecham em até 7 dias, ${pct(cic.filter(r => r.ciclo_dias <= 30).length, cic.length)}% em até 30. Ciclo 0 costuma ser negócio lançado no dia do fechamento.`);
  L.push(`- Reuniões feitas até fechar: ` + contar(N, r => String(Math.min(r.reunioes_ate_fechar, 3)).replace('3', '3+')).map(([k, n]) => `${k}: ${n} (${pct(n, N.length)}%)`).join(' · ') + ` · com falta registrada: ${N.filter(r => r.faltas).length}`);
  L.push(`- Por faixa (mediana de dias): ` + FAIXAS.map(f => { const l = cic.filter(r => r.faixa === f); return l.length >= 5 ? `${f} ${med(l, 'ciclo_dias')}d (n=${l.length})` : null; }).filter(Boolean).join(' · '), '');
  L.push('## De onde vem');
  L.push(`- Ganhos por origem: ` + contar(N, r => r.origem).slice(0, 7).map(([k, n]) => `${k} ${n}`).join(' · '));
  L.push(`- Taxa por origem: ` + taxas(N, PN, r => r.origem, 10).slice(0, 7).map(linhaTaxa).join(' · '), '');
  L.push('## Dores e objetivos nos ganhos (temas das palavras registradas)');
  const comDor = N.filter(r => r.dor_temas.length), comDorP = PN.filter(r => r.dor_temas.length), comObj = N.filter(r => r.objetivo_temas.length);
  L.push(`- Dor (ganhos com DOR preenchida: ${comDor.length}${fragil(comDor.length)}; perdidos: ${comDorP.length}): ` + contar(comDor, r => r.dor_temas).slice(0, 6).map(([k, n]) => `${k} ${pct(n, comDor.length)}% (perdidos ${pct(comDorP.filter(r => r.dor_temas.includes(k)).length, comDorP.length)}%)`).join(' · '));
  L.push(`- Objetivo (n=${comObj.length}${fragil(comObj.length)}): ` + contar(comObj, r => r.objetivo_temas).slice(0, 5).map(([k, n]) => `${k} ${pct(n, comObj.length)}%`).join(' · '));
  const ex = N.filter(r => r.dor && r.dor.length > 25).slice(0, 4).map(r => `"${r.dor.slice(0, 110)}"`);
  if (ex.length) L.push(`- Como aparece escrito: ` + ex.join(' · '));
  L.push('');
  L.push('## Objeções vencidas');
  const objG = N.filter(r => r.objecao), objP = PN.filter(r => r.objecao);
  L.push(`- Registradas em ${objG.length} ganhos${fragil(objG.length)} e ${objP.length} perdidos: ` + taxas(N, PN, r => r.objecao, 3).map(linhaTaxa).join(' · '));
  L.push(`- Principais motivos de perda (venda nova): ` + contar(PN, r => r.motivo_perda).slice(0, 6).map(([k, n]) => `${k} ${pct(n, PN.length)}%`).join(' · '), '');
  L.push('## Sinais: fecha × não fecha');
  const sinal = (rot, fn) => { const g = N.filter(fn).length, p = PN.filter(fn).length; return `${rot}: ${pct(g, g + p)}% de ganho (${g} de ${g + p})${fragil(g + p)}`; };
  L.push(`- ` + [sinal('reunião feita (1+)', r => r.reunioes >= 1 || r.reunioes_ate_fechar >= 1), sinal('nenhuma reunião registrada', r => !(r.reunioes || r.reunioes_ate_fechar)), sinal('reunião com status Confirmada', r => r.status_reuniao === 'Confirmada'), sinal('falta (no-show) registrada', r => r.faltas > 0), sinal('proposta registrada como atividade', r => r.propostas > 0)].join('\n- '));
  L.push(`- Desfecho da reunião (campo do closer): ` + taxas(N, PN, r => r.desfecho_reuniao, 3).map(linhaTaxa).join(' · '));
  const wa = N.filter(r => r.whatsapp);
  L.push(wa.length ? `- WhatsApp antes do ganho (n=${wa.length}${fragil(wa.length)}): mediana de ${mediana(wa.map(r => r.whatsapp.msgs_lead))} mensagens do lead e ${mediana(wa.map(r => r.whatsapp.msgs_time))} do time.` : `- WhatsApp: nenhum ganho tem conversa no CRM anterior à data do ganho (as mensagens do CRM começam em ${R_MSG_INICIO || 'data desconhecida'}); sem base para medir ritmo de conversa.`, '');
  L.push('## Vitórias registradas (pós-venda, conhecimento/cases.tsv)');
  L.push(`- ${cases.length} vitórias. Canal: ` + contar(cases, c => c.canal).map(([k, n]) => `${k} ${n}`).join(' · ') + `. Produto: ` + contar(cases, c => c.produto).map(([k, n]) => `${k} ${n}`).join(' · ') + `. Setores: ` + contar(cases, c => c.setor).slice(0, 6).map(([k, n]) => `${k} ${n}`).join(' · ') + '. Escolha o case pelo banco-de-cases.md (mesmo canal, setor mais próximo).', '');
  L.push(...regras(N, PN));
  return L.join('\n');
}

function regras(N, PN) {
  const R = ['## O que o SDR faz com isso', ''];
  const tf = taxas(N, PN, r => r.faixa), tv = taxas(N, PN, r => r.ja_vende), to = taxas(N, PN, r => r.origem, 10), tob = taxas(N, PN, r => r.objecao, 3);
  const cic = N.filter(r => r.ciclo_dias != null), m = mediana(cic.map(r => r.ciclo_dias));
  const reun = (fn) => { const g = N.filter(fn).length, p = PN.filter(fn).length; return { g, n: g + p, t: pct(g, g + p) }; };
  const comR = reun(r => r.reunioes >= 1 || r.reunioes_ate_fechar >= 1), semR = reun(r => !(r.reunioes || r.reunioes_ate_fechar)), conf = reun(r => r.status_reuniao === 'Confirmada');
  const tipos = contar(N, r => r.tipo_produto), comDor = N.filter(r => r.dor_temas.length), dTop = contar(comDor, r => r.dor_temas)[0];
  const ate7 = tf.find(x => x.k === FAIXAS[0]), top = tf[0], b = tf.at(-1);
  const n1 = N.filter(r => r.reunioes_ate_fechar <= 1).length;
  const add = t => R.push(`${R.length - 1}. ${t}`);
  if (top) add(`**Priorize a faixa que mais fecha.** ${linhaTaxa(top)}; a que menos fecha é ${linhaTaxa(b)}. Pergunte o faturamento cedo, sem soar como triagem.`);
  if (ate7) { const l = N.filter(r => r.faixa === FAIXAS[0]); add(`**Até 7 mil não é descarte, mas é a faixa que menos fecha** (${ate7.taxa}%, ${ate7.g} de ${ate7.n}). Mesmo assim gerou ${l.length} ganhos: ${contar(l, r => r.tipo_produto).map(([k, n]) => `${k} ${n}`).join(', ')}. Qualifique rápido e ofereça a conversa certa, sem gastar a agenda do especialista com quem não decide.`); }
  if (tv.length) add(`**Pergunte se já vende e onde.** ${tv.map(linhaTaxa).join(' · ')}. A resposta define o case e o produto.`);
  add(`**Leve para a reunião de 15 minutos.** ${pct(N.length - semR.g, N.length)}% dos ganhos tiveram reunião registrada antes de fechar. Taxa com reunião feita: ${comR.t}% (${comR.g} de ${comR.n}); sem reunião registrada: ${semR.t}% (${semR.g} de ${semR.n}). A diferença é pequena porque muitas perdas também tiveram reunião: a reunião é necessária, não suficiente.`);
  const ns = reun(r => r.faltas > 0);
  add(`**Confirme a reunião e evite a falta.** Status Confirmada: ${conf.t}% de ganho (${conf.g} de ${conf.n})${fragil(conf.n)}; com falta (no-show) registrada: ${ns.t}% (${ns.g} de ${ns.n})${fragil(ns.n)}. Confirmar no dia e remarcar na hora quem faltou é trabalho do SDR.`);
  add(`**Uma reunião costuma bastar.** ${pct(n1, N.length)}% dos ganhos tiveram no máximo 1 reunião registrada (n=${N.length}). Não empurre o lead para "mais uma conversa" antes da primeira.`);
  if (m != null) add(`**Velocidade importa.** Ciclo mediano de ${m} dias (n=${cic.length}); ${pct(cic.filter(r => r.ciclo_dias <= 7).length, cic.length)}% fecham em até 7 dias e ${pct(cic.filter(r => r.ciclo_dias <= 30).length, cic.length)}% em até 30. Lead que passou de 30 dias sem avançar já está fora do padrão dos ganhos: retome com motivo novo (case, data do canal), não com cobrança.`);
  const vol = contar(N, r => r.origem)[0], tv0 = vol && to.find(x => x.k === vol[0]);
  if (to.length) add(`**Origem calibra a prioridade.** Maior taxa: ${linhaTaxa(to[0])}; menor: ${linhaTaxa(to.at(-1))}.${tv0 ? ` O volume vem de ${vol[0]} (${vol[1]} ganhos, taxa ${tv0.taxa}%).` : ''} Lead que chega por indicação ou da base passa na frente da fila; pergunte sempre "como chegou até a gente?" e registre.`);
  if (dTop) add(`**Fale a dor nas palavras dele.** Nos ganhos com dor registrada, o tema mais comum é "${dTop[0]}" (${pct(dTop[1], comDor.length)}%, n=${comDor.length}${fragil(comDor.length)}). Devolva a dor com as palavras do lead antes de convidar.`);
  if (tob.length) add(`**Objeção não encerra.** ${tob.slice(0, 3).map(linhaTaxa).join(' · ')}. Reconheça, traga um case do mesmo canal e volte ao convite; preço só para lead quente.`);
  if (tipos.length) add(`**Não venda produto, venda a conversa.** Os ganhos se dividem em ${tipos.slice(0, 3).map(([k, n]) => `${k} ${n}`).join(', ')}; quem define o produto é o especialista na reunião. Nunca prometa resultado nem prazo.`);
  add(`**Registre os campos.** Dor preenchida em só ${comDor.length} de ${N.length} ganhos e objeção em ${N.filter(r => r.objecao).length}: cada conversa do SDR deve gravar faturamento, canal, já vende, dor e objeção no CRM, senão estes números não melhoram.`);
  return R;
}

const PERGUNTAS = {
  ja_vende: 'Você já vende em algum marketplace hoje? Em qual, e há quanto tempo?',
  funcionarios: 'Quantas pessoas cuidam da operação de marketplace hoje, incluindo você?',
  dor: 'O que mais trava as vendas hoje: anúncio, Ads, tempo ou não saber por onde começar?',
  status: 'Qual o melhor horário para os 15 minutos com o especialista? Posso te confirmar no dia?',
};
function porPerfil(N, PN) {
  const L = ['# Ganhos por perfil (canal × faixa de faturamento)', '', `Gerado por oraculo/ganhos.mjs em ${HOJE}. **INTERNO.** Venda nova (sem Growth). Só combinações com 5+ ganhos; menos de 30 = frágil. Entregue ao SDR apenas o bloco do perfil do lead. Valores são referência interna: ao lead, preço só quando estiver quente.`, ''];
  const chave = r => r.canal_perfil && r.faixa ? `${r.canal_perfil} | ${r.faixa}` : null;
  const blocos = contar(N, chave).filter(([, n]) => n >= 5);
  for (const [k, n] of blocos) {
    const [canal, fx] = k.split(' | '), g = N.filter(r => chave(r) === k), p = PN.filter(r => chave(r) === k);
    const comDor = g.filter(r => r.dor_temas.length), comObj = g.filter(r => r.objetivo_temas.length), cic = g.filter(r => r.ciclo_dias != null);
    // pergunta: a dimensão que mais separa ganho de perda dentro do perfil (base 5+); senão, a dor
    let perg = PERGUNTAS.dor, porque = 'dor é o que mais se registra nos ganhos';
    const cands = [['ja_vende', taxas(g, p, r => r.ja_vende, 5)], ['funcionarios', taxas(g, p, r => r.funcionarios, 5)]].filter(([, t]) => t.length >= 2).map(([d, t]) => [d, t, t[0].taxa - t.at(-1).taxa]).sort((a, b) => b[2] - a[2]);
    if (cands[0] && cands[0][2] >= 10) { const [d, t] = cands[0]; perg = PERGUNTAS[d]; porque = `${linhaTaxa(t[0])} contra ${linhaTaxa(t.at(-1))}`; }
    L.push(`## ${canal} · ${fx}`, '');
    const gm = g.filter(r => r.marketplace.length).length; // taxa só com canal declarado pelo lead (perdidos não têm canal do produto)
    L.push(`- **Base:** ${n} ganhos${fragil(n)}; taxa de ganho do perfil ${pct(gm, gm + p.length)}% (${gm} de ${gm + p.length}${fragil(gm + p.length)}).`);
    L.push(`- **Comprou:** ` + contar(g, r => r.tipo_produto).map(([t, c]) => `${t} ${c}`).join(' · ') + `. Valor mediano ${brl(mediana(g.map(r => r.valor)))}, ticket mensal mediano ${brl(mediana(g.map(r => r.ticket_mensal)))}, prazo mais comum ${contar(g, r => r.prazo_meses ? r.prazo_meses + ' meses' : null)[0]?.[0] || 'não registrado'}.`);
    L.push(`- **Ciclo:** mediana ${mediana(cic.map(r => r.ciclo_dias)) ?? '—'} dias (n=${cic.length}); reuniões até fechar: mediana ${mediana(g.map(r => r.reunioes_ate_fechar))}.`);
    L.push(`- **Já vende:** ` + (contar(g, r => r.ja_vende).map(([t, c]) => `${t} ${c}`).join(' · ') || 'não registrado') + `. Origem mais comum: ` + (contar(g, r => r.origem).slice(0, 2).map(([t, c]) => `${t} ${c}`).join(' · ') || '—') + '.');
    L.push(`- **Dores:** ` + (comDor.length ? contar(comDor, r => r.dor_temas).slice(0, 3).map(([t, c]) => `${t} (${c})`).join(' · ') + ` (n=${comDor.length}, frágil)` : 'nenhuma registrada'));
    L.push(`- **Objetivos:** ` + (comObj.length ? contar(comObj, r => r.objetivo_temas).slice(0, 3).map(([t, c]) => `${t} (${c})`).join(' · ') + ` (n=${comObj.length}, frágil)` : 'nenhum registrado'));
    L.push(`- **Setores:** ` + contar(g.filter(r => r.nicho), r => r.setor).slice(0, 3).map(([t, c]) => `${t} ${c}`).join(' · '));
    L.push(`- **Pergunta que mais ajuda:** "${perg}" — ${porque}.`, '');
  }
  if (!blocos.length) L.push('Nenhuma combinação com 5+ ganhos.');
  return L.join('\n');
}

// ---------- main ----------
const R = await coletar();
const { registros, perdidos } = montar(R);
fs.mkdirSync(SAIDA, { recursive: true });
fs.writeFileSync(path.join(SAIDA, 'ganhos.json'), JSON.stringify({ gerado_em: HOJE, classificacao: 'interno', fonte: 'CRM Place2u (deals won), sem nome/telefone/e-mail/razão social', total: registros.length, ganhos: registros }, null, 1));
const N = registros.filter(r => r.funil !== 'Growth'), PN = perdidos.filter(r => r.funil !== 'Growth');
R_MSG_INICIO = R.msgsInicio;
const md = padroes(registros, perdidos, lerCases());
fs.writeFileSync(path.join(SAIDA, 'ganhos-padroes.md'), md);
fs.writeFileSync(path.join(SAIDA, 'ganhos-por-perfil.md'), porPerfil(N, PN));
console.log(`ganhos ${registros.length} (venda nova ${N.length}) · perdidos ${perdidos.length} · padroes.md ${md.length} caracteres${md.length > 9000 ? ' — ACIMA de 9000' : ''}`);
