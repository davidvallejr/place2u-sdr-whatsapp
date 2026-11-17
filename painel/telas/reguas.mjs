// Tela /reguas — Réguas e follow-ups. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Réguas por estágio: seção 7 do plano. O que o Oráculo roda: log dos últimos 7 dias e configuração do oraculo/.env (só valores não sensíveis).
import * as ui from '../lib/ui.mjs';
import * as d from '../lib/telas/direcao.mjs';
import * as oraculo from '../lib/oraculo.mjs';

const TITULO = 'Réguas e follow-ups';

// Frentes que o Oráculo já roda. "plano" é o que a seção 7 pede; "env" é o que o Oráculo lê do .env agora.
const FRENTES = (v) => [
  { frente: 'Retomada de conversa parada (follow-up)', evs: ['followup'], erro: 'erro_followup', env: `${v.FOLLOWUP_H ?? 'padrão'} h de silêncio; até ${v.MAX_FOLLOWUPS ?? 'padrão'} retornos`, plano: '20 h de silêncio e no máximo 2 retornos (7.0)' },
  { frente: 'Lembrete de reunião marcada', evs: ['lembrete'], erro: 'erro_lembrete', env: 'lembrete antes da reunião (já existe)', plano: 'véspera, 2 h antes e 30 min antes (7.2)' },
  { frente: 'Boas-vindas a lead novo', evs: ['boasvindas'], erro: 'erro_boasvindas', env: `lote de ${v.BOASVINDAS_LOTE ?? 'padrão'} por rodada`, plano: 'primeiro toque no dia 0, depois dias 3, 9 e 16 (7.1)' },
  { frente: 'Cobrança e link de pagamento', evs: ['venda_link_gerado', 'venda_link_enviado', 'venda_paga'], erro: 'erro_venda', env: `Mercado Pago em produção: ${v.MP_PRODUCAO ?? 'não definido'}`, plano: 'lembretes no dia 1, dia 3 e véspera do vencimento (7.5)' },
  { frente: 'Abordagem fria (número frio)', evs: ['abordagem', 'abordagem40k', 'disparo_inscritos'], erro: 'erro_abordagem', env: `inscritos ${v.DISPARO_INSCRITOS_MIN ?? '—'} a ${v.DISPARO_INSCRITOS_MAX ?? '—'} por dia; teto do dia ${v.DISPARO_MAX_DIA ?? '—'}`, plano: 'teto de 10 por dia, 5 e 5 (5.5); sem régua de perdido por enquanto' },
  { frente: 'Pedido de saída (opt-out)', evs: ['optout'], erro: null, env: 'respeitado pelo Oráculo', plano: 'encerra tudo na hora (5.4)' },
];

export async function tela(ctx) {
  const cab = ui.cabecalho({ titulo: TITULO, sub: 'As réguas que o plano pede por estágio e o que o Oráculo já roda, com a contagem dos últimos 7 dias pelo log.' });
  const texto = d.textoPlano();
  if (!texto) return { titulo: TITULO, html: ui.h`${cab}${d.avisoArquivo()}` };

  // Oráculo: contagem pelo log (7 dias, Brasília), sem as simulações
  const v = (() => { try { return oraculo.config().valores || {}; } catch { return {}; } })();
  let linhasOraculo;
  try {
    const frentes = FRENTES(v);
    const tudo = oraculo.log(7, { ev: [...new Set(frentes.flatMap(f => [...f.evs, f.erro].filter(Boolean)))] }).filter(e => !e.simulado);
    const conta = nomes => tudo.filter(e => nomes.includes(e.ev)).length;
    linhasOraculo = [...frentes.map(f => ({ ...f, n: conta(f.evs), erros: f.erro ? conta([f.erro]) : null })), ...d.frentesAtivas(ctx.agora || new Date()).map(f => ({ ...f, env: `${f.env.replace(/\.$/, '')}. Agora: ${f.estado}` }))];
  } catch (e) {
    console.error('[reguas] log do Oráculo:', e.message);
    linhasOraculo = null;
  }

  const secao7 = d.secao(texto, /^7\./) || d.secao(texto, /Follow-ups|réguas/i);
  const regraGeral = secao7 ? ui.md(secao7.texto.split(/^### /m)[0]) : '';
  const cards = secao7 ? d.subsecoes(secao7.texto).map(s => ui.cartao(s.titulo, ui.md(s.texto))) : [];

  const tabelaOraculo = linhasOraculo === null
    ? ui.aviso('Não consegui ler o log do Oráculo agora. A contagem volta na próxima abertura.', 'erro')
    : ui.tabela([
        { rotulo: 'Frente', valor: l => ui.h`<b>${l.frente}</b>${l.selo ? ui.h` ${ui.selo(l.selo.rotulo, l.selo.tom)}` : ''}` },
        { rotulo: 'Como o Oráculo roda hoje (.env)', valor: l => l.env },
        { rotulo: 'Como o plano pede', valor: l => l.plano },
        { rotulo: 'Envios, últimos 7 dias', valor: l => ui.num(l.n), classe: 'num' },
        { rotulo: 'Erros, últimos 7 dias', valor: l => l.erros == null ? '—' : ui.num(l.erros), classe: 'num' },
      ], linhasOraculo, { vazio: 'Sem frentes configuradas.' });

  const diferencaRetomada = v.FOLLOWUP_H && String(v.FOLLOWUP_H) !== '20'
    ? ui.aviso(`O Oráculo está com retomada em ${v.FOLLOWUP_H} h e ${v.MAX_FOLLOWUPS ?? '?'} retornos (oraculo/.env). O plano, na seção 7.0, diz 20 h e 2 retornos. Decida qual vale; esta tela não altera o Oráculo.`, 'alerta')
    : '';

  return {
    titulo: TITULO,
    html: ui.h`${cab}
      <section class="cartao"><div class="cartao-topo"><div><h2>O que o Oráculo já roda</h2><p class="sub">Frentes do Oráculo, com a configuração atual e o que o plano pede.</p></div></div>
        ${tabelaOraculo}
        ${ui.comoContamos('eventos do log do Oráculo dos últimos 7 dias (dia de Brasília), sem as simulações. "Envios" conta cada evento de envio; uma conversa pode gerar mais de um. A configuração vem do oraculo/.env e mostra só valores que não são segredo. Na campanha de reengajar, "envios" são os contatos com status enviado em estado.campanha nos últimos 7 dias e "erros" são as pausas por erro de envio; no motor de agenda, "envios" são reuniões marcadas ou remarcadas no CRM pelo Oráculo e "erros" são as marcações que falharam. O selo ao lado dessas duas é a situação lida agora.')}
        ${diferencaRetomada}
      </section>
      <section class="cartao"><div class="cartao-topo"><div><h2>Réguas por estágio</h2><p class="sub">Seção 7 do plano: dia, canal, conteúdo e parada de cada régua.</p></div></div>
        ${regraGeral}
      </section>
      ${secao7 ? ui.grade(2, cards) : d.avisoSecao('7. Follow-ups: réguas por estágio', texto)}`,
  };
}
