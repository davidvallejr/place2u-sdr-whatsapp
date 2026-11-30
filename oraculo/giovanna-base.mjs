// Monta conhecimento/giovanna/BASE-GIOVANNA.md: a documentação técnica e estratégica da Giovanna (especialista de Mercado Livre da Place2u,
// Consultoria e Assessoria), compilada de todos os repositórios de conhecimento do Oráculo. Rodar de novo quando a base mudar:
// node giovanna-base.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), K = path.join(HERE, 'conhecimento'), SAIDA = path.join(K, 'giovanna', 'BASE-GIOVANNA.md');
const ler = f => { try { return fs.readFileSync(path.join(K, f), 'utf8').trim(); } catch { return ''; } };
const rebaixa = t => t.replace(/^(#{1,4}) /gm, (_, h) => '#'.repeat(Math.min(6, h.length + 2)) + ' '); // títulos da fonte entram abaixo da seção
const secao = (titulo, fontes) => { const partes = fontes.map(f => ({ f, t: ler(f) })).filter(x => x.t); return partes.length ? `## ${titulo}\n\n${partes.map(x => `> Fonte: \`conhecimento/${x.f}\`\n\n${rebaixa(x.t)}`).join('\n\n')}\n` : ''; };
const primeiroParagrafo = t => (t.split(/\n\s*\n/).find(p => p.trim() && !p.trim().startsWith('#')) || '').replace(/\s+/g, ' ').trim().slice(0, 280);

const fws = fs.readdirSync(path.join(K, 'digest')).filter(f => /^fw.*\.md$/.test(f)).sort();
const frameworks = `## Frameworks de diagnóstico e solução (${fws.length})\n\nCada um ensina uma decisão do seller. O texto completo está em \`conhecimento/digest/\`; o carrossel e a imagem, em \`conhecimento/carrosseis/\`.\n\n${fws.map(f => { const t = ler('digest/' + f); const tit = (t.match(/^#\s+(.+)$/m) || [, f])[1]; return `- **${tit}** (\`${f}\`): ${primeiroParagrafo(t)}`; }).join('\n')}\n`;

let casesML = '';
try { const of = JSON.parse(ler('cases-oficiais.json')).cases || []; const ml = of.filter(c => /mercado livre/i.test(c.canal));
  casesML = `## Cases oficiais de Mercado Livre (${ml.length})\n\nUse só os números escritos; case sem nome é citado como "um cliente nosso de <nicho>". Vídeo: link do Reels.\n\n${ml.map(c => `- **${c.cliente.replace(/ \(case \d+\)$/, '')}** · ${c.servico} · ${c.resultado}${c.alerta ? ' (número em conferência: cite só o resultado)' : ''}${c.link ? ` · vídeo: ${c.link}` : ''}\n  ${String(c.historia || '').replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')}\n`; } catch { }

const fontes = ['metodologia.md', 'onboarding.md', 'digest/processo-cs.md', 'playbooks.md', 'digest/tecnico-mercado-livre.md', 'digest/tecnico-catalogo-erp-conta.md', 'digest/tecnico-outros-canais.md', 'banco-de-objecoes.md', 'mapa-de-dores-e-desejos.md', 'metodo-ponte.md', 'copy-gatilhos-whatsapp.md', 'pilares-de-prova.md', 'historia-e-socios.md', 'fontes-frameworks/place-sprints-logica.md', 'fontes-frameworks/roas-equilibrio-logica.md', 'fontes-frameworks/ciclos-do-negocio-logica.md'];
const doc = [`# Base da Giovanna · Especialista de Mercado Livre da Place2u`,
  `Documentação técnica e estratégica compilada em ${new Date().toLocaleDateString('pt-BR')} de ${fontes.filter(ler).length + fws.length + 1} fontes do repositório. Persona e regras de conversa: \`conhecimento/giovanna/PERSONA.md\`.`,
  `## Índice\n1. Persona e regras\n2. Produtos e método (P.L.A.C.E., R.A.D.A.R., jornada de entregáveis)\n3. Depois que o cliente fecha (onboarding e acompanhamento)\n4. Como o time vende e acompanha (playbooks)\n5. Técnico: Mercado Livre, catálogo/ERP/conta e outros canais\n6. Frameworks de diagnóstico\n7. Cases oficiais de Mercado Livre\n8. Objeções, dores e desejos, método PONTE, gatilhos e provas\n9. Lógicas de cálculo (Place Sprints, ROAS de equilíbrio, ciclos do negócio)\n10. História e sócios`,
  `## 1. Persona e regras\n\n${rebaixa(ler('giovanna/PERSONA.md'))}`,
  secao('2. Produtos e método', ['metodologia.md']),
  secao('3. Depois que o cliente fecha', ['onboarding.md', 'digest/processo-cs.md']),
  secao('4. Como o time vende e acompanha', ['playbooks.md']),
  secao('5. Técnico', ['digest/tecnico-mercado-livre.md', 'digest/tecnico-catalogo-erp-conta.md', 'digest/tecnico-outros-canais.md']),
  frameworks, casesML,
  secao('8. Objeções, dores e desejos, método PONTE, gatilhos e provas', ['banco-de-objecoes.md', 'mapa-de-dores-e-desejos.md', 'metodo-ponte.md', 'copy-gatilhos-whatsapp.md', 'pilares-de-prova.md']),
  secao('9. Lógicas de cálculo', ['fontes-frameworks/place-sprints-logica.md', 'fontes-frameworks/roas-equilibrio-logica.md', 'fontes-frameworks/ciclos-do-negocio-logica.md']),
  secao('10. História e sócios', ['historia-e-socios.md']),
].filter(Boolean).join('\n\n');
fs.mkdirSync(path.dirname(SAIDA), { recursive: true }); fs.writeFileSync(SAIDA, doc + '\n');
console.log(`${SAIDA}: ${Math.round(doc.length / 1024)} KB, ${(doc.match(/^## /gm) || []).length} seções`);
