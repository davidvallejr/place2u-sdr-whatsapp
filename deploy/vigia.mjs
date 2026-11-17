// Vigia do SDR IA: confere a saúde do sistema e avisa no WhatsApp do ALERTA_TELEFONE quando algo quebra (e quando volta).
// Roda pelo place2u-vigia.timer a cada 15 min (root). Uso manual: node vigia.mjs [--so-mostrar]
// Avisa uma vez quando o problema aparece, repete a cada 3 h se continuar e avisa quando normaliza. Estado em /var/lib/place2u-vigia.json.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const BASE = '/opt/sdr-whatsapp', R = path.join(BASE, 'oraculo'), ESTADO = '/var/lib/place2u-vigia.json', SO_MOSTRAR = process.argv.includes('--so-mostrar');
const env = {}; for (const l of fs.readFileSync(path.join(R, '.env'), 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !l.trim().startsWith('#')) env[m[1]] = m[2]; }
const agora = Date.now(), horaSP = (new Date(agora - 3 * 3600e3)).getUTCHours(), diaSP = new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);
const idadeMin = f => { try { return (agora - fs.statSync(f).mtimeMs) / 60000; } catch { return Infinity; } };
const ativo = s => { try { return execSync(`systemctl is-active ${s}`, { encoding: 'utf8' }).trim() === 'active'; } catch { return false; } };

const problemas = {}; // chave -> texto
if (!ativo('oraculo')) problemas.Oráculo = '🔴 O Oráculo (SDR David) está PARADO. Ninguém está respondendo os leads.';
if (!ativo('place2u-painel')) problemas.painel = '🔴 O painel (sdria.playtodigital.com.br) está fora do ar.';
const logHoje = path.join(R, 'log', diaSP + '.jsonl'), semSinal = Math.min(idadeMin(logHoje), idadeMin(path.join(R, 'estado.json')));
if (ativo('oraculo') && horaSP >= 8 && horaSP < 22 && semSinal > 45) problemas.sinal = `🟠 O Oráculo está ligado mas sem sinal de vida há ${Math.round(semSinal)} min (log e memória parados).`;
if (fs.existsSync(path.join(R, 'PAUSADO'))) problemas.pausado = '⏸️ O Oráculo está em PAUSA MANUAL (arquivo PAUSADO).';
if (fs.existsSync(path.join(R, 'PAUSADO-RISCO'))) problemas.risco = `⚠️ PAUSA DE RISCO: ${(() => { try { return fs.readFileSync(path.join(R, 'risco.md'), 'utf8').trim().split('\n').pop().slice(0, 200); } catch { return 'número caiu ou mensagens sem entrega'; } })()}. Confira os números no CRM.`;
try { const n = fs.readFileSync(path.join(R, 'planilha-pendente.jsonl'), 'utf8').split('\n').filter(Boolean).length; if (n >= 30) problemas.planilha = `🟠 ${n} eventos esperando para ir à planilha: o App da Web (SHEET_WEBHOOK_BF) pode estar falhando. A Central fica desatualizada.`; } catch {}
if (ativo('oraculo') && idadeMin(path.join(R, 'agenda-google.json')) > 90) problemas.google = '🟠 O Google Agenda dos closers não é lido há mais de 1h30: horários livres podem estar errados.';
try { const ult = fs.readdirSync('/var/backups/place2u').filter(f => f.endsWith('.tgz')).sort().pop(); if (!ult || idadeMin(path.join('/var/backups/place2u', ult)) > 8 * 60) problemas.backup = '🟠 O backup não roda há mais de 8 h.'; } catch { problemas.backup = '🟠 Pasta de backup não encontrada.'; }
try { const b = JSON.parse(fs.readFileSync(path.join(R, 'bateria-resultado.json'), 'utf8')); if (b.falhas || b.erro_execucao) problemas.bateria = `🧪 A bateria de testes do Oráculo falhou em ${b.falhas || '?'} de ${b.total} conversas (${(b.resultado || []).filter(x => !x.ok).map(x => x.cenario).join(', ').slice(0, 160)}). Veja em Inteligência no painel.`; if (Date.now() - Date.parse(b.t) > 30 * 3600e3) problemas.bateria_atrasada = '🧪 A bateria de testes do Oráculo não roda há mais de 30 h.'; } catch { }
try { const livre = Number(execSync("df --output=avail -k / | tail -1", { encoding: 'utf8' }).trim()) / 1048576; if (livre < 3) problemas.disco = `🟠 Disco do servidor quase cheio: ${livre.toFixed(1)} GB livres.`; } catch {}

let est = {}; try { est = JSON.parse(fs.readFileSync(ESTADO, 'utf8')); } catch {}
est.abertos ||= {};
const avisar = [];
for (const [k, txt] of Object.entries(problemas)) { const a = est.abertos[k]; if (!a) { avisar.push(txt); est.abertos[k] = { desde: agora, ultimo: agora }; } else if (agora - a.ultimo > 3 * 3600e3) { avisar.push(txt + ` (desde ${new Date(a.desde - 3 * 3600e3).toISOString().slice(11, 16)})`); a.ultimo = agora; } }
for (const k of Object.keys(est.abertos)) if (!problemas[k]) { avisar.push(`✅ Normalizou: ${k} (estava com problema desde ${new Date(est.abertos[k].desde - 3 * 3600e3).toISOString().slice(11, 16)}).`); delete est.abertos[k]; }
console.log(new Date().toISOString(), Object.keys(problemas).length ? 'problemas: ' + Object.keys(problemas).join(', ') : 'tudo ok', avisar.length ? `· ${avisar.length} aviso(s)` : '');
est.ultimo = agora; est.problemas = Object.values(problemas); // o painel mostra a última checagem
if (!avisar.length || SO_MOSTRAR) { if (SO_MOSTRAR) avisar.forEach(a => console.log('  ' + a)); else fs.writeFileSync(ESTADO, JSON.stringify(est)); process.exit(0); }

// envio pelo CRM (mesmo caminho dos alertas do Oráculo); se o CRM estiver fora, fica só no log e tenta de novo na próxima rodada
try {
  const U = (env.CRM_URL || 'https://crm.place2u.com.br').replace(/\/+$/, '');
  const html = await (await fetch(U + '/')).text(); const js = await (await fetch(U + html.match(/\/assets\/index-[^"]+\.js/)[0])).text();
  const anon = js.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)[0];
  const j = await (await fetch(U + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: env.CRM_EMAIL, password: env.CRM_PASSWORD }) })).json();
  const H = { apikey: anon, Authorization: 'Bearer ' + j.access_token, 'Content-Type': 'application/json' };
  const ns = await (await fetch(`${U}/rest/v1/whatsapp_numeros?select=id,nome,estado&ativo=eq.true`, { headers: H })).json();
  const n = ns.find(x => x.estado === 'open' && x.nome !== env.NUMERO_NOME) || ns.find(x => x.estado === 'open');
  if (!n) throw new Error('nenhum número aberto no CRM');
  const texto = `🛰️ Vigia do SDR IA\n\n${avisar.join('\n\n')}\n\nPainel: https://sdria.playtodigital.com.br`;
  for (const tel of String(env.ALERTA_TELEFONE || '').split(',').map(x => x.trim()).filter(Boolean)) {
    const r = await fetch(`${U}/functions/v1/whatsapp-send`, { method: 'POST', headers: H, body: JSON.stringify({ numero_id: n.id, telefone: tel, contact_id: null, texto }) });
    if (!r.ok) throw new Error('whatsapp-send ' + r.status);
  }
  fs.writeFileSync(ESTADO, JSON.stringify(est)); console.log('aviso enviado');
} catch (e) { console.log('não consegui avisar:', String(e).slice(0, 200)); /* não grava o estado: tenta avisar de novo na próxima rodada */ }
