// Tela /crm — Integração com CRM. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Só lê: nada é gravado no CRM aqui. Cada seção vem embrulhada em ui.bloco (uma falha não derruba as outras).
import * as ui from '../lib/ui.mjs';
import * as crm from '../lib/crm.mjs';
import * as X from '../lib/telas/crm-saude.mjs';

const { h } = ui;

export async function tela(ctx) {
  const titulo = 'Integração CRM';
  const q = ctx.query || {};
  const [etapas, sincronizacao, campos, registros, numeros, automacoes] = await Promise.all([
    ui.bloco('Etapas do funil SDR', () => X.etapas()),
    ui.bloco('Sincronização', () => X.sincronizacao(q)),
    ui.bloco('Campos SPIN', () => X.camposSpin()),
    ui.bloco('O que fica registrado no CRM', () => X.registros()),
    ui.bloco('Números de WhatsApp', () => X.numeros()),
    ui.bloco('Automações do CRM', () => X.automacoes(q)),
  ]);
  const html = h`${ui.cabecalho({
    titulo,
    sub: 'O que o SDR David grava no CRM, campo a campo, e o que está no CRM agora. Esta tela só lê: não grava nada no CRM.',
    acoes: ui.botao('Abrir o CRM', crm.URL_CRM, { externo: true, icone: 'externo' }),
  })}
${etapas}
${ui.grade(2, [sincronizacao, campos])}
${registros}
${ui.grade(2, [numeros])}
${automacoes}`;
  return { titulo, html };
}
