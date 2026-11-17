// Mentor de negociação: lê o negócio no CRM (etapa, notas, linha do tempo, reunião, WhatsApp, contas do lead) e entrega ao VENDEDOR
// o plano para fechar: leitura do que trava, próximo passo, mensagem pronta, roteiro de áudio, roteiro de vídeo bolinha, material,
// gatilhos (só com fatos verdadeiros), pergunta de fechamento e o que não fazer. Funções puras; o oraculo.mjs busca os dados e chama o modelo.
// Teste: node mentor.mjs --autoteste

export const SCHEMA = JSON.stringify({
  type: 'object', additionalProperties: false,
  properties: {
    leitura: { type: 'string', description: '2 a 3 frases: em que ponto o cliente está, o que REALMENTE trava (objeção real, não a dita) e o que ele quer, com base no que está escrito no CRM e nas mensagens' },
    temperatura: { type: 'string', enum: ['quente', 'morno', 'frio', 'perdendo'] },
    proximo_passo: { type: 'string', description: 'a ação concreta de hoje, com quem e como (ex.: mandar o áudio X e marcar 15 min amanhã às 10h para fechar a forma de pagamento)' },
    mensagem_whatsapp: { type: 'string', description: 'mensagem pronta para o VENDEDOR copiar e mandar ao cliente, na voz dele, curta (até ~600 caracteres), com 1 gatilho real e terminando em pergunta fácil de responder' },
    audio_roteiro: { type: 'string', description: 'roteiro falado de 30 a 45 segundos (80 a 120 palavras), natural, com o nome do cliente, retomando a dor dele, a prova e o próximo passo; sem ler preço' },
    video_bolinha: { type: 'object', additionalProperties: false, properties: { roteiro: { type: 'string', description: 'o que falar em 20 a 30 segundos olhando para a câmera' }, mostrar: { type: 'string', description: 'o que aparece no vídeo (rosto, tela com o anúncio dele, painel, print do case) e por quê' } }, required: ['roteiro', 'mostrar'] },
    material: { type: ['string', 'null'], description: 'qual prova enviar junto (case do mesmo nicho/canal pelo nome, print, depoimento, conta do lead) e por que esse; null se nada ajuda agora' },
    gatilhos: { type: 'array', items: { type: 'string' }, maxItems: 4, description: 'gatilhos usados e o porquê, cada um em 1 linha (ex.: "prova social: case Yoyo, mesmo nicho e canal"). SÓ fatos verdadeiros: prazo real, case real, vaga real de agenda. Proibido escassez ou urgência inventada' },
    pergunta_fechamento: { type: 'string', description: 'a pergunta que leva à decisão (alternativa de escolha, não sim/não), adequada à etapa' },
    quando: { type: 'string', description: 'quando fazer o contato (hoje de manhã, hoje à tarde, amanhã cedo) e por quê' },
    cuidado: { type: 'string', description: 'o que NÃO fazer com este cliente agora (ex.: não mandar proposta de novo, não dar desconto antes de entender o caixa)' },
  },
  required: ['leitura', 'temperatura', 'proximo_passo', 'mensagem_whatsapp', 'audio_roteiro', 'video_bolinha', 'material', 'gatilhos', 'pergunta_fechamento', 'quando', 'cuidado'],
});

const corta = (t, n) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

/** Prompt do mentor. d = { vendedor, negocio:{titulo, etapa, valor, prob, diasParado, criadoEm, notas, produtos[]}, campos{}, linhaDoTempo[], atividades[], mensagens[], contas[], cases[], agora, prazoBF } */
export function pedido(d) {
  const n = d.negocio || {};
  return `## MODO MENTOR DE VENDAS (você NÃO fala com o cliente agora)
Você é o mentor do vendedor ${d.vendedor} da Place2u. Leia o negócio abaixo e entregue o plano para AVANÇAR e FECHAR este cliente, com técnica de acompanhamento: diagnóstico da objeção real, P.O.N.T.E., SPIN de implicação, prova social do mesmo nicho/canal, compromisso e consistência (retomar o que o próprio cliente disse), reciprocidade (entregar valor antes de pedir), autoridade (método e especialista), urgência SÓ se for real${d.prazoBF ? ` (a condição de Black Friday vale até ${d.prazoBF})` : ''}. Nunca invente case, número, prazo ou escassez. Preço: a mensagem ao cliente não cita valor se o cliente não estiver na etapa de proposta/pagamento.
Escreva as falas (mensagem, áudio, vídeo) na voz de um vendedor próximo e seguro, em português do Brasil simples, tratando o cliente pelo primeiro nome.

## Negócio
${n.titulo} · etapa: ${n.etapa} · valor: ${n.valor ? 'R$ ' + Math.round(n.valor).toLocaleString('pt-BR') : 'não informado'}${n.prob != null ? ` · probabilidade no CRM: ${n.prob}%` : ''} · parado há ${n.diasParado} dia(s) · criado em ${n.criadoEm}
Produtos no negócio: ${(n.produtos || []).join(', ') || 'nenhum'}
Notas do negócio: ${corta(n.notas, 1500) || '—'}

## Campos do CRM (SPIN)
${Object.entries(d.campos || {}).map(([k, v]) => `- ${k}: ${corta(v, 300)}`).join('\n') || '- vazios'}

## Linha do tempo (mais recente primeiro)
${(d.linhaDoTempo || []).map(x => `- ${x.quando} · ${x.tipo}: ${corta(x.texto, 400)}`).join('\n') || '- nada registrado'}

## Atividades e reuniões
${(d.atividades || []).map(x => `- ${x.quando} · ${x.tipo} · ${x.status}${x.resultado ? ' · resultado: ' + corta(x.resultado, 300) : ''}${x.titulo ? ' · ' + corta(x.titulo, 80) : ''}`).join('\n') || '- nenhuma'}

## Últimas mensagens no WhatsApp (mais antiga → mais recente)
${(d.mensagens || []).map(m => `${m.quando} ${m.quem}: ${corta(m.texto, 300)}`).join('\n') || '(sem conversa no CRM)'}
${d.contas?.length ? `\n## Contas do cliente (calculadas com os números que ELE passou; use o número exato)\n${d.contas.map(x => '- ' + x).join('\n')}` : ''}

## Cases reais que podem servir de prova (use no máximo 1, pelo nome)
${(d.cases || []).map(c => `- ${c.cliente} (${c.nicho}, ${c.canal}): ${corta(c.conquista, 220)}`).join('\n') || '- nenhum'}

Agora: ${d.agora}. Responda só o JSON do plano.`;
}

const reais = v => v ? 'R$ ' + Math.round(v).toLocaleString('pt-BR') : '';
const TEMP = { quente: '🔥 quente', morno: '🟠 morno', frio: '🧊 frio', perdendo: '⚠️ perdendo' };
/** Mensagem do mentor para o WhatsApp do vendedor. */
export function mensagemVendedor(n, p, link = '') {
  return [`🧭 *Mentor · ${n.titulo}*`, `${n.etapa} · ${TEMP[p.temperatura] || p.temperatura}${n.valor ? ' · ' + reais(n.valor) : ''} · parado há ${n.diasParado} dia(s)`,
    '', `🔎 *Leitura:* ${p.leitura}`, `🎯 *Próximo passo (${p.quando}):* ${p.proximo_passo}`,
    '', `💬 *Mensagem pronta:*\n${p.mensagem_whatsapp}`,
    '', `🎙️ *Áudio (30–45 s):*\n${p.audio_roteiro}`,
    '', `🎥 *Vídeo bolinha:* ${p.video_bolinha?.roteiro}\n_Mostrar:_ ${p.video_bolinha?.mostrar}`,
    p.material ? `\n📎 *Material:* ${p.material}` : '',
    `\n🧠 *Gatilhos:*\n${(p.gatilhos || []).map(g => '• ' + g).join('\n')}`,
    `\n❓ *Pergunta de fechamento:* ${p.pergunta_fechamento}`, `⚠️ *Cuidado:* ${p.cuidado}`, link ? `\n${link}` : ''].filter(x => x !== '').join('\n');
}
/** Nota para a linha do tempo do negócio no CRM (o vendedor vê no próprio negócio). */
export const notaCRM = (p) => `🧭 Plano do Mentor (Oráculo)\nLeitura: ${p.leitura}\nPróximo passo (${p.quando}): ${p.proximo_passo}\n\nMensagem pronta:\n${p.mensagem_whatsapp}\n\nÁudio:\n${p.audio_roteiro}\n\nVídeo bolinha: ${p.video_bolinha?.roteiro} (mostrar: ${p.video_bolinha?.mostrar})${p.material ? `\nMaterial: ${p.material}` : ''}\nGatilhos: ${(p.gatilhos || []).join(' | ')}\nPergunta de fechamento: ${p.pergunta_fechamento}\nCuidado: ${p.cuidado}`;

/** Prioridade do negócio para o mentor: etapa mais perto do fechamento, mais valor e mais dias parado primeiro. */
export function prioridade(n) {
  const peso = /pagamento/i.test(n.etapa) ? 4 : /aceite/i.test(n.etapa) ? 3 : /negocia/i.test(n.etapa) ? 2 : /proposta|apresenta/i.test(n.etapa) ? 1 : 0;
  return peso * 1000 + Math.min(n.valor || 0, 50000) / 100 + Math.min(n.diasParado, 30) * 5;
}

if (process.argv[1]?.endsWith('mentor.mjs') && process.argv.includes('--autoteste')) {
  let falhas = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FALHOU ') + m); if (!c) falhas++; };
  const s = JSON.parse(SCHEMA); ok(s.required.length === 11 && s.properties.gatilhos.maxItems === 4, 'esquema com os 11 campos do plano');
  const pr = pedido({ vendedor: 'Ricardo Gomes', negocio: { titulo: 'Loja X', etapa: 'Negociação', valor: 4800, prob: 60, diasParado: 9, criadoEm: '01/11', produtos: ['Consultoria Shopee'] }, campos: { DOR: 'vendas paradas' }, mensagens: [{ quando: '10/11', quem: 'CLIENTE', texto: 'vou pensar' }], cases: [{ cliente: 'Yoyo', nicho: 'brinquedos', canal: 'Shopee', conquista: '16 mil → 49 mil' }], agora: '17/11', prazoBF: '27/11' });
  ok(/MODO MENTOR/.test(pr) && /Black Friday vale até 27\/11/.test(pr) && /Nunca invente/.test(pr) && /vou pensar/.test(pr) && /Yoyo/.test(pr), 'pedido traz o negócio, a conversa, o case e a regra de não inventar');
  const plano = { leitura: 'Cliente travou no caixa.', temperatura: 'morno', proximo_passo: 'mandar o áudio', mensagem_whatsapp: 'Oi, tudo bem?', audio_roteiro: 'Fala, Zé...', video_bolinha: { roteiro: 'Mostro o anúncio', mostrar: 'tela com o anúncio' }, material: 'case Yoyo', gatilhos: ['prova social: Yoyo'], pergunta_fechamento: 'Começamos dia 1º ou dia 15?', quando: 'hoje à tarde', cuidado: 'não dar desconto' };
  const m = mensagemVendedor({ titulo: 'Loja X', etapa: 'Negociação', valor: 4800, diasParado: 9 }, plano);
  ok(/Mentor · Loja X/.test(m) && /Mensagem pronta/.test(m) && /Vídeo bolinha/.test(m) && /R\$ 4\.800/.test(m) && /Começamos dia 1º/.test(m), 'mensagem ao vendedor com leitura, falas, gatilhos e pergunta');
  ok(prioridade({ etapa: 'Pagamento', valor: 3000, diasParado: 2 }) > prioridade({ etapa: 'Negociação', valor: 9000, diasParado: 20 }), 'pagamento vem antes de negociação');
  console.log(falhas ? `\nMENTOR: ${falhas} falharam.` : '\nMENTOR: todas as verificações passaram.'); process.exit(falhas ? 1 : 0);
}
