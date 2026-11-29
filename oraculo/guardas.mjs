// Guardas por regras na saída do modelo (a mesma ideia do Especialista em hospedagens da Litoral Reservas):
// o que a persona pede em texto e dá para conferir sem IA é conferido aqui, antes de enviar.
// Funções puras, sem rede e sem estado. Teste: node --test oraculo/guardas.test.mjs

// Um emoji conta como a sequência inteira (pele, variação, ZWJ, bandeira).
const EMOJI = /(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)*)/gu;

/** Persona: "No máximo 1 emoji". Mantém o primeiro emoji da mensagem e tira os demais, sem deixar espaço dobrado nem espaço antes de pontuação. */
export function umEmoji(texto) {
  let visto = false;
  return String(texto ?? '')
    .replace(EMOJI, m => (visto ? '' : ((visto = true), m)))
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .replace(/[ \t]+$/gm, '');
}

/** Quantos emojis a mensagem tem (para auditoria e teste). */
export const contarEmojis = texto => (String(texto ?? '').match(EMOJI) || []).length;
