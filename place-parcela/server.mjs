// Place Parcela: página de vendas + checkout em carnê no Pix (VallePay da Place2u). Mesma ideia do Carnê Maré do Litoral:
// entrada hoje e o restante em Pix a cada 7, 10 ou 15 dias, o último até 7 dias antes do último encontro. Sem cartão de crédito.
// Pix gerado na hora em que o cliente abre o carnê: Mercado Pago (QR dinâmico, baixa automática pelo webhook) se MP_ACCESS_TOKEN existir;
// senão, BR Code estático da chave da Place2u + envio de comprovante (o David confere no /parcela/admin).
// Config: /etc/place-parcela.env. Roda atrás do painel (sdria.playtodigital.com.br/parcela). Teste: node server.mjs --autoteste
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { calendarioPix, br } from '../oraculo/black-christmas.mjs';
import { pixCopiaECola, corpoPix, criarPixMP, consultarMP, assinaturaOk } from './pix.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const CFG = {
  porta: +env.PORT || 4320, base: '/parcela', url: (env.PUBLIC_URL || 'https://sdria.playtodigital.com.br').replace(/\/$/, ''),
  total: +env.PP_TOTAL || 4800, entrada: +env.PP_ENTRADA || 0.2, pix: +env.PP_PIX || 8, meses: +env.PP_MESES || 4,
  ate: env.PP_ATE || '2026-11-30', atendeAte: env.PP_ATENDE_ATE || env.PP_ATE || '2026-11-30',
  chave: env.PP_PIX_CHAVE || '', nome: env.PP_PIX_NOME || 'PLACE2U', cidade: env.PP_PIX_CIDADE || 'SANTOS',
  mp: env.MP_ACCESS_TOKEN || '', whats: (env.PP_WHATS || '5513997559198').replace(/\D/g, ''), mpSegredo: env.MP_WEBHOOK_SECRET || '', senha: env.ADMIN_SENHA || '',
  dados: env.PP_DADOS || path.join(HERE, 'dados'), alertas: env.PP_ALERTAS || path.join(HERE, '..', 'oraculo', 'pedidos'),
};
fs.mkdirSync(path.join(CFG.dados, 'comprovantes'), { recursive: true });
const ARQ = path.join(CFG.dados, 'carnes.json');
let db = {}; try { db = JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch { }
const salvar = () => { const t = ARQ + '.tmp'; fs.writeFileSync(t, JSON.stringify(db, null, 1)); fs.renameSync(t, ARQ); };
const log = o => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
const reais = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ofertaAberta = (agora = Date.now()) => agora <= Date.parse(CFG.atendeAte + 'T23:59:59-03:00');
const hojeSP = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
function alertar(texto) { try { fs.mkdirSync(CFG.alertas, { recursive: true }); const a = path.join(CFG.alertas, `alerta-pp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.json`); fs.writeFileSync(a + '.tmp', JSON.stringify({ texto })); fs.renameSync(a + '.tmp', a); } catch (e) { log({ ev: 'erro_alerta', erro: String(e) }); } }

// ---------- regras ----------
export function plano(intervalo = 15, inicio = Date.now()) {
  const c = calendarioPix({ total: CFG.total, entrada: CFG.entrada, inicio, meses: CFG.meses, intervalo: [7, 10, 15].includes(+intervalo) ? +intervalo : 15, pix: CFG.pix });
  return { ...c, parcelas: c.datas.map(d => ({ n: d.n, vencimento: d.data, valor: d.valor, entrada: !!d.entrada, status: 'aberta' })) };
}
export function validar(b) {
  const erros = [];
  const nome = String(b.nome || '').trim().replace(/\s+/g, ' '); if (nome.split(' ').length < 2 || nome.length > 80) erros.push('Nome e sobrenome');
  const zap = String(b.whatsapp || '').replace(/\D/g, ''); if (zap.length < 10 || zap.length > 13) erros.push('WhatsApp com DDD');
  const email = String(b.email || '').trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) erros.push('E-mail');
  const doc = String(b.documento || '').replace(/\D/g, ''); if (doc && doc.length !== 11 && doc.length !== 14) erros.push('CPF ou CNPJ');
  return { erros, dados: { nome, whatsapp: zap.length <= 11 ? '55' + zap : zap, email, documento: doc, loja: String(b.loja || '').trim().slice(0, 80), intervalo: [7, 10, 15].includes(+b.intervalo) ? +b.intervalo : 15 } };
}
const proxima = c => c.parcelas.find(p => p.status === 'aberta' || p.status === 'em_analise');

async function pixDaParcela(c, p) {
  const ref = `${c.token}:${p.n}`;
  if (CFG.mp) {
    const v = p.pix; if (v?.prov === 'mp' && v.expira > Date.now() + 5 * 60_000 && v.copia_cola) return v;
    try {
      const expira = Date.now() + 24 * 3600_000;
      const r = await criarPixMP(CFG.mp, corpoPix({ valor: p.valor, descricao: `Place Parcela · Consultoria PlacePrime · ${p.entrada ? 'entrada' : 'parcela ' + (p.n - 1)}`, referencia: ref, email: c.email, nome: c.nome, documento: c.documento, notificacao: `${CFG.url}${CFG.base}/webhook/mp`, expiraMs: expira }), `${ref}-${Math.floor(Date.now() / 3600_000)}`);
      p.pix = { prov: 'mp', id: r.id, copia_cola: r.copia_cola, qr: r.qr_base64 ? 'data:image/png;base64,' + r.qr_base64 : await QRCode.toDataURL(r.copia_cola, { margin: 1, width: 320 }), expira }; salvar(); return p.pix;
    } catch (e) { log({ ev: 'erro_mp', token: c.token, n: p.n, erro: String(e).slice(0, 200) }); }
  }
  if (!CFG.chave) throw new Error('sem chave Pix configurada');
  const cc = pixCopiaECola({ chave: CFG.chave, nome: CFG.nome, cidade: CFG.cidade, valor: p.valor, txid: `PP${c.token.slice(0, 10)}${p.n}` });
  return { prov: 'estatico', copia_cola: cc, qr: await QRCode.toDataURL(cc, { margin: 1, width: 320 }) };
}
function marcarPago(c, p, como) {
  if (p.status === 'paga') return false;
  p.status = 'paga'; p.paga_em = new Date().toISOString(); p.como = como; salvar();
  const quitado = c.parcelas.every(x => x.status === 'paga');
  alertar(`💰 PLACE PARCELA: ${c.nome} (${c.whatsapp}) pagou ${p.entrada ? 'a ENTRADA' : 'a parcela ' + (p.n - 1)} de ${reais(p.valor)} (${como}).${quitado ? ' Carnê QUITADO.' : ''} ${CFG.url}${CFG.base}/c/${c.token}`);
  log({ ev: 'parcela_paga', token: c.token, n: p.n, como }); return true;
}

// ---------- páginas ----------
const CSS = `:root{--azul:#123B46;--laranja:#F56A22;--tinta:#202629;--creme:#F7F4EE;--cinza:#6B7479}*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--tinta);background:var(--creme);line-height:1.5}
.topo{background:var(--azul);color:#fff;padding:14px 20px;display:flex;justify-content:space-between;align-items:center}.marca{font-weight:800;letter-spacing:.3px}.marca b{color:var(--laranja)}.selo{font-size:12px;opacity:.85}
main{max-width:760px;margin:0 auto;padding:24px 18px 60px}h1{font-size:30px;line-height:1.15;margin:8px 0 10px}h2{font-size:21px;margin:30px 0 10px}.sub{color:var(--cinza);font-size:17px}
.card{background:#fff;border-radius:16px;padding:20px;box-shadow:0 1px 3px rgba(0,0,0,.08);margin:14px 0}.oferta{border:2px solid var(--laranja)}.grande{font-size:44px;font-weight:800;color:var(--laranja);line-height:1}
ul.ent{padding-left:0;list-style:none}ul.ent li{padding:8px 0 8px 30px;position:relative;border-bottom:1px solid #eee}ul.ent li:before{content:"";position:absolute;left:4px;top:15px;width:12px;height:12px;border-radius:50%;background:var(--laranja)}
label{display:block;font-weight:600;margin:12px 0 4px}input,select{width:100%;padding:12px;border:1px solid #cfd4d6;border-radius:10px;font-size:16px}button,.btn{display:inline-block;background:var(--laranja);color:#fff;border:0;border-radius:12px;padding:15px 20px;font-size:17px;font-weight:700;cursor:pointer;width:100%;text-align:center;text-decoration:none}button:disabled{opacity:.6}
table{width:100%;border-collapse:collapse}td,th{padding:8px 6px;border-bottom:1px solid #eee;text-align:left;font-size:15px}.ok{color:#1f7a45;font-weight:700}.pend{color:var(--laranja);font-weight:700}.aviso{background:#fff4ec;border-left:4px solid var(--laranja);padding:12px;border-radius:8px}
.chips{display:flex;gap:8px}.chips label{flex:1;margin:0}.chips input{display:none}.chips span{display:block;text-align:center;padding:10px;border:1px solid #cfd4d6;border-radius:10px;cursor:pointer;font-weight:600}.chips input:checked+span{border-color:var(--laranja);background:#fff4ec}
.qr{display:block;margin:10px auto;max-width:260px;width:100%}textarea{width:100%;font-size:13px;padding:10px;border-radius:10px;border:1px solid #cfd4d6;height:90px}.erro{color:#b3261e;font-weight:600}footer{text-align:center;color:var(--cinza);font-size:13px;margin-top:30px}`;
const pagina = (titulo, corpo) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title><meta name="robots" content="noindex"><style>${CSS}</style></head><body><div class="topo"><span class="marca">Place <b>Parcela</b></span><span class="selo">pagamento seguro VallePay · Place2u</span></div><main>${corpo}</main><footer>Place2u · CNPJ 34.243.829/0001-37 · Place Parcela by VallePay</footer></body></html>`;

function paginaVendas() {
  const p = plano(15), ent = p.parcelas[0], par = p.parcelas[1], aberta = ofertaAberta();
  return pagina('Place Parcela · Consultoria PlacePrime', `
<p class="pend">BLACK CHRISTMAS · ${CFG.ate === hojeSP() ? 'só hoje, ' + br(CFG.ate) : 'até ' + br(CFG.ate)}</p>
<h1>O teu Natal no Mercado Livre se decide agora, não em 20 de dezembro.</h1>
<p class="sub">Consultoria PlacePrime: 4 meses com especialista olhando a tua conta junto contigo. E pra caber no caixa, tu paga no Pix, parcelado, sem cartão de crédito.</p>
<div class="card"><h2 style="margin-top:0">O que tu leva</h2><ul class="ent">
<li><b>Diagnóstico da conta:</b> o que segura a tua venda hoje (anúncio, preço e margem, estoque ou Ads).</li>
<li><b>Plano de Natal:</b> os 3 a 5 produtos pra puxar, preço com piso de margem, estoque e Ads sem queimar caixa.</li>
<li><b>No mínimo 2 encontros por mês</b> com especialista, com direção estratégica e plano de ação.</li>
<li><b>Janeiro a março planejados:</b> tu sai do Natal com o calendário dos próximos 3 meses pronto.</li>
<li><b>Bônus:</b> aula de Liderança e Gestão Empresarial.</li></ul>
<p class="sub">A gente monta o plano, tu executa e a gente corrige junto. É o personal da tua conta.</p></div>
<div class="card oferta"><p style="margin:0">Entrada de ${Math.round(CFG.entrada * 100)}% · <b>${reais(ent.valor)} hoje</b></p><p style="margin:8px 0 4px">+ ${p.parcelas.length - 1}x no Pix de</p><div class="grande">${reais(par.valor)}</div>
<p class="sub" style="margin-top:8px">Total ${reais(CFG.total)}, sem juros. Tu termina de pagar antes do nosso último encontro. Quase ninguém no mercado faz assim: sem cartão, a gente assume o risco junto contigo.</p></div>
${aberta ? `<div class="card" id="form"><h2 style="margin-top:0">Fechar agora</h2>
<form id="f"><label>Nome e sobrenome</label><input name="nome" required autocomplete="name">
<label>WhatsApp com DDD</label><input name="whatsapp" required inputmode="tel" autocomplete="tel">
<label>E-mail</label><input name="email" type="email" required autocomplete="email">
<label>CPF ou CNPJ (opcional)</label><input name="documento" inputmode="numeric">
<label>Nome da loja (opcional)</label><input name="loja">
<label>Parcelas a cada</label><div class="chips">${[7, 10, 15].map(i => `<label><input type="radio" name="intervalo" value="${i}"${i === 15 ? ' checked' : ''}><span>${i} dias</span></label>`).join('')}</div>
<div id="sim" class="sub" style="margin:10px 0"></div>
<p class="erro" id="erro"></p><button id="b">Gerar meu Pix da entrada</button></form></div>
<script>const f=document.getElementById('f'),sim=document.getElementById('sim');
async function simular(){const i=f.intervalo.value;const r=await fetch('${CFG.base}/api/simular?intervalo='+i).then(r=>r.json());sim.innerHTML=r.parcelas.map(p=>(p.entrada?'Entrada':'Pix '+(p.n-1))+': <b>'+p.valor_txt+'</b> em '+p.data_txt).join(' · ')}
f.addEventListener('change',e=>{if(e.target.name==='intervalo')simular()});simular();
f.addEventListener('submit',async e=>{e.preventDefault();const b=document.getElementById('b');b.disabled=true;b.textContent='Gerando...';
const r=await fetch('${CFG.base}/api/carne',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(f)))}).then(r=>r.json()).catch(()=>({erro:'Falha de conexão. Tenta de novo.'}));
if(r.token)location.href='${CFG.base}/c/'+r.token;else{document.getElementById('erro').textContent=r.erro||'Confere os dados.';b.disabled=false;b.textContent='Gerar meu Pix da entrada'}});</script>`
  : `<div class="card aviso">A condição Black Christmas encerrou em ${br(CFG.ate)}. Fala com a gente no WhatsApp para ver a condição atual.</div>`}`);
}
function paginaCarne(c) {
  return pagina('Teu carnê · Place Parcela', `<h1>Oi, ${esc(c.nome.split(' ')[0])}!</h1><p class="sub">Teu carnê da Consultoria PlacePrime: entrada e ${c.parcelas.length - 1} Pix a cada ${c.intervalo} dias, sem cartão.</p>
<div class="card oferta" id="pagar">Carregando o teu Pix...</div>
<div class="card"><a class="btn" style="background:#25D366" target="_blank" rel="noopener" href="https://wa.me/${CFG.whats}?text=${encodeURIComponent(`Oi David! Sou ${c.nome}${c.loja ? ' (' + c.loja + ')' : ''} e fechei a Consultoria PlacePrime na Black Christmas. Meu carnê: ${CFG.url}${CFG.base}/c/${c.token} . Vou mandar o comprovante da entrada aqui.`)}">Mandar o comprovante no WhatsApp do David</a></div>
<div class="card"><h2 style="margin-top:0">Tuas parcelas</h2><table id="tab"></table></div>
<script>const T='${c.token}',B='${CFG.base}';let ultimo='';
async function carregar(){const r=await fetch(B+'/api/c/'+T).then(r=>r.json()).catch(()=>null);if(!r)return;
document.getElementById('tab').innerHTML='<tr><th>Parcela</th><th>Vencimento</th><th>Valor</th><th></th></tr>'+r.parcelas.map(p=>'<tr><td>'+(p.entrada?'Entrada':'Pix '+(p.n-1))+'</td><td>'+p.data_txt+'</td><td>'+p.valor_txt+'</td><td class="'+(p.status==='paga'?'ok':'pend')+'">'+({paga:'paga ✓',em_analise:'em conferência',aberta:'aberta'}[p.status])+'</td></tr>').join('');
const box=document.getElementById('pagar');if(r.quitado){box.innerHTML='<h2 style="margin-top:0">Carnê quitado. Obrigado! 🎉</h2>';return}
const p=r.proxima;const chave=p.n+':'+p.status+':'+(p.pix&&p.pix.copia_cola);if(chave===ultimo)return;ultimo=chave;
box.innerHTML='<p style="margin:0">'+(p.entrada?'Entrada':'Pix '+(p.n-1))+' · vence '+p.data_txt+'</p><div class="grande">'+p.valor_txt+'</div>'+(p.status==='em_analise'?'<p class="aviso">Recebemos teu comprovante. A gente confere e te confirma no WhatsApp.</p>':'')+
(p.pix?'<img class="qr" alt="QR Code Pix" src="'+p.pix.qr+'"><label>Pix copia e cola</label><textarea readonly id="cc">'+p.pix.copia_cola+'</textarea><button onclick="navigator.clipboard.writeText(document.getElementById(\\'cc\\').value);this.textContent=\\'Copiado ✓\\'">Copiar código Pix</button>'+(p.pix.prov==='mp'?'<p class="sub">A baixa é automática: esta página atualiza sozinha quando o Pix cair.</p>':'<label>Já pagou? Manda o comprovante</label><input type="file" id="arq" accept="image/*,application/pdf"><p class="sub" id="env"></p>'):'<p class="erro">'+(r.erro||'Pix indisponível agora. Fala com a gente no WhatsApp.')+'</p>');
const a=document.getElementById('arq');if(a)a.onchange=async()=>{const f=a.files[0];if(!f)return;if(f.size>6e6){document.getElementById('env').textContent='Arquivo grande demais (máx. 6 MB).';return}document.getElementById('env').textContent='Enviando...';
const ok=await fetch(B+'/api/c/'+T+'/comprovante/'+p.n,{method:'POST',headers:{'Content-Type':f.type||'application/octet-stream'},body:f}).then(r=>r.ok).catch(()=>false);document.getElementById('env').textContent=ok?'Comprovante enviado ✓':'Falhou, tenta de novo.';ultimo='';carregar()}}
carregar();setInterval(carregar,8000);</script>`);
}
function paginaAdmin() {
  const linhas = Object.values(db).sort((a, b) => b.criado_em.localeCompare(a.criado_em)).map(c => `<div class="card"><b>${esc(c.nome)}</b> · ${esc(c.whatsapp)} · ${esc(c.email)}${c.documento ? ' · ' + esc(c.documento) : ''}${c.loja ? ' · ' + esc(c.loja) : ''}<br><span class="sub">criado ${new Date(c.criado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} · a cada ${c.intervalo} dias · <a href="${CFG.base}/c/${c.token}">abrir carnê</a></span>
<table>${c.parcelas.map(p => `<tr><td>${p.entrada ? 'Entrada' : 'Pix ' + (p.n - 1)}</td><td>${br(p.vencimento)}</td><td>${reais(p.valor)}</td><td class="${p.status === 'paga' ? 'ok' : 'pend'}">${p.status}${p.como ? ' (' + esc(p.como) + ')' : ''}</td><td>${p.comprovante ? `<a href="${CFG.base}/admin/comprovante/${c.token}/${p.n}">comprovante</a>` : ''}</td><td>${p.status !== 'paga' ? `<form method="post" action="${CFG.base}/admin/pago" onsubmit="return confirm('Confirmar que o Pix caiu na conta?')"><input type="hidden" name="token" value="${c.token}"><input type="hidden" name="n" value="${p.n}"><button style="padding:6px 10px;font-size:14px;width:auto">marcar paga</button></form>` : ''}</td></tr>`).join('')}</table></div>`).join('');
  return pagina('Admin · Place Parcela', `<h1>Carnês Place Parcela</h1><p class="sub">${Object.keys(db).length} carnê(s). Pix ${CFG.mp ? 'pelo Mercado Pago (baixa automática)' : 'pela chave CNPJ (confira o extrato e marque como paga)'}.</p>${linhas || '<p>Nenhum carnê ainda.</p>'}`);
}
const vistaParcela = p => ({ n: p.n, entrada: p.entrada, valor: p.valor, valor_txt: reais(p.valor), data_txt: br(p.vencimento), status: p.status });

// ---------- servidor ----------
const corpo = (req, max = 64_000) => new Promise((ok, falha) => { const partes = []; let t = 0; req.on('data', b => { t += b.length; if (t > max) { falha(Object.assign(new Error('grande demais'), { status: 413 })); req.destroy(); } else partes.push(b); }); req.on('end', () => ok(Buffer.concat(partes))); req.on('error', falha); });
const json = (res, st, o) => { res.writeHead(st, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
const html = (res, st, h) => { res.writeHead(st, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' }); res.end(h); };
const limite = new Map(); const muito = (ip, n = 20) => { const agora = Date.now(), l = (limite.get(ip) || []).filter(t => agora - t < 3600_000); l.push(agora); limite.set(ip, l); return l.length > n; };
const adminOk = req => { if (!CFG.senha) return false; const dada = Buffer.from(String(req.headers.authorization || '').replace(/^Basic\s+/i, ''), 'base64').toString('utf8').split(':').slice(1).join(':'); const h = s => crypto.createHash('sha256').update(s).digest(); return crypto.timingSafeEqual(h(dada), h(CFG.senha)); };

export async function atender(req, res) {
  const u = new URL(req.url, 'http://x'), c0 = u.pathname.replace(/\/+$/, '') || '/', ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (!c0.startsWith(CFG.base)) return html(res, 404, 'não encontrado');
  const cam = c0.slice(CFG.base.length) || '/';
  try {
    if (req.method === 'GET' && cam === '/') return html(res, 200, paginaVendas());
    if (req.method === 'GET' && cam === '/api/simular') { const p = plano(u.searchParams.get('intervalo')); return json(res, 200, { passo: p.passo, parcelas: p.parcelas.map(vistaParcela) }); }
    if (req.method === 'POST' && cam === '/api/carne') {
      if (!ofertaAberta()) return json(res, 410, { erro: 'A condição encerrou.' });
      if (muito(ip, 10)) return json(res, 429, { erro: 'Muitas tentativas. Tenta daqui a pouco.' });
      let b; try { b = JSON.parse((await corpo(req)).toString('utf8')); } catch { return json(res, 400, { erro: 'Dados inválidos.' }); }
      const { erros, dados } = validar(b); if (erros.length) return json(res, 400, { erro: 'Confere: ' + erros.join(', ') + '.' });
      const ja = Object.values(db).find(c => c.whatsapp === dados.whatsapp && c.parcelas.every(p => p.status !== 'paga') && Date.now() - Date.parse(c.criado_em) < 48 * 3600_000);
      if (ja) return json(res, 200, { token: ja.token }); // mesmo cliente de novo: reaproveita o carnê
      const token = crypto.randomBytes(12).toString('base64url'), p = plano(dados.intervalo);
      db[token] = { token, ...dados, criado_em: new Date().toISOString(), total: CFG.total, passo: p.passo, ultimo_encontro: p.ultimoEncontro, parcelas: p.parcelas }; salvar();
      alertar(`🧾 PLACE PARCELA: ${dados.nome} (${dados.whatsapp}${dados.loja ? ', ' + dados.loja : ''}) gerou o carnê: entrada ${reais(p.parcelas[0].valor)} + ${p.parcelas.length - 1}x ${reais(p.parcelas[1].valor)} a cada ${p.passo} dias. ${CFG.url}${CFG.base}/c/${token}`);
      log({ ev: 'carne_criado', token, intervalo: p.passo }); return json(res, 200, { token });
    }
    let m;
    if (req.method === 'GET' && (m = cam.match(/^\/c\/([\w-]{10,40})$/))) { const c = db[m[1]]; return c ? html(res, 200, paginaCarne(c)) : html(res, 404, pagina('Não encontrado', '<h1>Carnê não encontrado</h1>')); }
    if (req.method === 'GET' && (m = cam.match(/^\/api\/c\/([\w-]{10,40})$/))) {
      const c = db[m[1]]; if (!c) return json(res, 404, { erro: 'não encontrado' });
      const p = proxima(c); let pix = null, erro = null;
      if (p && p.status === 'aberta') { try { pix = await pixDaParcela(c, p); } catch (e) { erro = 'Pix indisponível agora. Fala com a gente no WhatsApp.'; } }
      if (p?.pix?.prov === 'mp' && p.pix.id && CFG.mp && p.status === 'aberta') { try { const s = await consultarMP(CFG.mp, p.pix.id); if (s.status === 'pago' && s.referencia === `${c.token}:${p.n}`) marcarPago(c, p, 'Mercado Pago'); } catch { } }
      return json(res, 200, { quitado: c.parcelas.every(x => x.status === 'paga'), parcelas: c.parcelas.map(vistaParcela), proxima: p ? { ...vistaParcela(p), pix: pix && { prov: pix.prov, copia_cola: pix.copia_cola, qr: pix.qr } } : null, erro });
    }
    if (req.method === 'POST' && (m = cam.match(/^\/api\/c\/([\w-]{10,40})\/comprovante\/(\d{1,2})$/))) {
      const c = db[m[1]], p = c?.parcelas.find(x => x.n === +m[2]); if (!p) return json(res, 404, { erro: 'não encontrado' });
      if (muito(ip, 15)) return json(res, 429, { erro: 'Muitas tentativas.' });
      const tipo = String(req.headers['content-type'] || ''); if (!/^(image\/(png|jpe?g|webp|heic)|application\/pdf)/.test(tipo)) return json(res, 415, { erro: 'Manda imagem ou PDF.' });
      const buf = await corpo(req, 6_000_000); const ext = tipo.includes('pdf') ? 'pdf' : tipo.split('/')[1].replace('jpeg', 'jpg');
      const arq = path.join(CFG.dados, 'comprovantes', `${c.token}-${p.n}-${Date.now()}.${ext}`); fs.writeFileSync(arq, buf);
      p.comprovante = path.basename(arq); if (p.status === 'aberta') p.status = 'em_analise'; salvar();
      alertar(`📎 PLACE PARCELA: ${c.nome} (${c.whatsapp}) mandou comprovante ${p.entrada ? 'da ENTRADA' : 'da parcela ' + (p.n - 1)} (${reais(p.valor)}). Confira no extrato e marque como paga: ${CFG.url}${CFG.base}/admin`);
      log({ ev: 'comprovante', token: c.token, n: p.n }); return json(res, 200, { ok: true });
    }
    if (cam === '/webhook/mp') {
      if (req.method !== 'POST') return json(res, 200, { ok: true });
      const b = JSON.parse((await corpo(req)).toString('utf8') || '{}'), id = b?.data?.id || u.searchParams.get('data.id') || u.searchParams.get('id');
      if (!id || !CFG.mp) return json(res, 200, { ok: true });
      if (CFG.mpSegredo && !assinaturaOk(CFG.mpSegredo, { xSignature: req.headers['x-signature'], xRequestId: req.headers['x-request-id'], dataId: id })) { log({ ev: 'webhook_assinatura_invalida' }); return json(res, 401, { erro: 'assinatura' }); }
      const s = await consultarMP(CFG.mp, id); const [tok, n] = String(s.referencia || '').split(':'); const c = db[tok], p = c?.parcelas.find(x => x.n === +n);
      if (p && s.status === 'pago' && p.pix?.id === s.id) marcarPago(c, p, 'Mercado Pago');
      return json(res, 200, { ok: true });
    }
    if (cam.startsWith('/admin')) {
      if (!adminOk(req)) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Place Parcela", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Senha necessária.'); }
      if (req.method === 'GET' && cam === '/admin') return html(res, 200, paginaAdmin());
      if (req.method === 'POST' && cam === '/admin/pago') { const f = new URLSearchParams((await corpo(req)).toString('utf8')); const c = db[f.get('token')], p = c?.parcelas.find(x => x.n === +f.get('n')); if (p) marcarPago(c, p, 'conferido pelo David'); res.writeHead(303, { Location: `${CFG.base}/admin` }); return res.end(); }
      if (req.method === 'GET' && (m = cam.match(/^\/admin\/comprovante\/([\w-]{10,40})\/(\d{1,2})$/))) { const p = db[m[1]]?.parcelas.find(x => x.n === +m[2]); if (!p?.comprovante) return html(res, 404, 'sem comprovante'); const a = path.join(CFG.dados, 'comprovantes', path.basename(p.comprovante)); res.writeHead(200, { 'Content-Type': a.endsWith('.pdf') ? 'application/pdf' : 'image/' + path.extname(a).slice(1).replace('jpg', 'jpeg') }); return fs.createReadStream(a).pipe(res); }
    }
    return html(res, 404, pagina('Não encontrado', '<h1>Página não encontrada</h1>'));
  } catch (e) { log({ ev: 'erro', caminho: cam, erro: String(e?.stack || e).slice(0, 300) }); return json(res, e.status || 500, { erro: 'Erro interno. Tenta de novo.' }); }
}

if (process.argv[1]?.endsWith('server.mjs') && process.argv.includes('--autoteste')) {
  let f = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) f++; };
  const p = plano(15, Date.parse('2026-11-30T20:00:00-03:00'));
  ok(p.parcelas.length === CFG.pix && p.parcelas[0].valor === Math.round(CFG.total * CFG.entrada * 100) / 100 && Math.abs(p.parcelas.reduce((s, x) => s + x.valor, 0) - CFG.total) < 0.01 && p.cabe, 'plano: entrada + parcelas somam o total e cabem antes do último encontro');
  ok(validar({ nome: 'Ana', whatsapp: '13', email: 'x' }).erros.length === 3, 'validação recusa nome sem sobrenome, WhatsApp e e-mail ruins');
  const v = validar({ nome: ' Ana  Souza ', whatsapp: '(13) 99999-0000', email: 'A@B.COM', documento: '123.456.789-09', intervalo: '7' });
  ok(!v.erros.length && v.dados.whatsapp === '5513999990000' && v.dados.email === 'a@b.com' && v.dados.intervalo === 7 && v.dados.nome === 'Ana Souza', 'validação normaliza');
  console.log(f ? `\nPLACE PARCELA: ${f} falharam` : '\nPLACE PARCELA: todas as verificações passaram'); process.exit(f ? 1 : 0);
}
if (!process.argv.includes('--autoteste')) http.createServer(atender).listen(CFG.porta, '127.0.0.1', () => log({ ev: 'place_parcela_no_ar', porta: CFG.porta, mp: !!CFG.mp, chave: !!CFG.chave }));
