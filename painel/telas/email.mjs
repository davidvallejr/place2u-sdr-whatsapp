// Tela /email — E-mail marketing. Só o construtor desta tela edita este arquivo. Contrato em ARQUITETURA.md.
// Só lê arquivos de email-bf (log, recortes.json, perdidos.json, previas) via oraculo.emailBf(). Nada envia, nada grava.
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import path from 'node:path';
import fs from 'node:fs';
import * as C from '../lib/telas/canais.mjs';

// chaves que o envio precisa para ligar (só nomes; os valores nunca saem do .env)
const PRECISA = [
  ['AC_URL', 'endereço da conta ActiveCampaign'],
  ['AC_API_KEY', 'chave de API do ActiveCampaign'],
  ['AC_FROM_EMAIL', 'remetente, precisa estar verificado na conta'],
  ['AC_FROM_NAME', 'nome que aparece para quem recebe'],
];
const ABAS = [
  { id: 'estado', rotulo: 'Estado do envio' },
  { id: 'recortes', rotulo: 'Recortes R1 a R6' },
  { id: 'previas', rotulo: 'Prévias' },
];
const RECORTES_ESPERADOS = ['R1 Entrada', 'R2 Ajuste de ticket', 'R3 Parcelamento', 'R4', 'R5 Migração', 'R6 Prova'];

export async function tela(ctx) {
  const em = oraculo.emailBf();
  const agora = ctx.agora || new Date();
  const atual = ui.abaAtual(ctx.query, ABAS);
  const perdidos = Array.isArray(em.perdidos) ? em.perdidos : [];
  const recortes = em.recortes || {};
  const nomesRecortes = Object.keys(recortes).filter(k => !k.startsWith('_') && k !== 'excluir_motivos');
  const porRecorte = Object.fromEntries(nomesRecortes.map(n => [n, perdidos.filter(p => p.recorte === n).length]));
  const semRecorte = perdidos.filter(p => !nomesRecortes.includes(p.recorte)).length;
  const chavesOk = PRECISA.filter(([k]) => em.chaves?.[k]).length;
  const log = (em.lerLog('envios.jsonl') || []).filter(x => typeof x === 'object');
  const eventosEnvio = log.filter(x => /lote|campanha|envio/i.test(x.ev || '') && !/aguardando/i.test(x.ev || '')).length;
  const aguardando = log.filter(x => x.ev === 'aguardando_chave_ac').length;
  const ultimoLog = log.length ? log[log.length - 1] : null;
  const chavesFaltam = PRECISA.filter(([k]) => !em.chaves?.[k]).map(([k]) => k);
  const comReal = nomesRecortes.filter(n => /R\$/.test(recortes[n]?.oferta || ''));

  const cabecalho = ui.cabecalho({
    titulo: 'E-mail marketing',
    sub: 'O segundo canal: campanhas por recorte. Hoje o sistema não envia e-mail: esta tela mostra o estado real e o que falta.',
  });
  const aviso = ui.aviso(ui.h`<b>Hoje o e-mail não envia.</b> Faltam ${chavesFaltam.length ? chavesFaltam.join(', ') : 'nenhuma chave, mas ainda não há envio gravado'}. Enquanto a conta do ActiveCampaign não estiver ligada, o envio só monta a base e registra <i>aguardando_chave_ac</i>.`, chavesFaltam.length ? 'alerta' : 'info');

  let corpo;
  if (atual === 'estado') {
    const kpis = ui.grade(4, [
      ui.kpi({ rotulo: 'Perdidos na base', valor: ui.num(perdidos.length), icone: 'lista', como: 'linhas de email-bf/perdidos.json: negócios perdidos com e-mail, montados do CRM. Um contato por linha.' }),
      ui.kpi({ rotulo: 'Chaves prontas', valor: `${chavesOk} de ${PRECISA.length}`, icone: 'check', destaque: chavesOk < PRECISA.length, como: 'AC_URL, AC_API_KEY, AC_FROM_EMAIL e AC_FROM_NAME preenchidas no email-bf/.env. Mostra só se está preenchida, nunca o valor.' }),
      ui.kpi({ rotulo: 'Envios feitos', valor: ui.num(eventosEnvio), icone: 'enviar', como: 'eventos de lote ou campanha no log email-bf/log/envios.jsonl. Até hoje: nenhum.' }),
      ui.kpi({ rotulo: 'Vezes que o envio esperou a chave', valor: ui.num(aguardando), icone: 'relogio', como: 'eventos aguardando_chave_ac no log. O serviço roda a cada 30 min e registra a espera a cada rodada.' }),
    ], 'kpis');
    const falta = ui.tabela([
      { rotulo: 'O que falta', valor: i => i.o },
      { rotulo: 'Situação', valor: i => ui.selo(i.s, i.t) },
      { rotulo: 'De quem', valor: i => i.q },
    ], [
      ...PRECISA.map(([k, desc]) => ({ o: `${k}: ${desc}`, s: em.chaves?.[k] ? 'preenchida' : 'vazia', t: em.chaves?.[k] ? 'ok' : 'erro', q: 'David (ActiveCampaign, Configurações → Desenvolvedor)' })),
      { o: 'estado.json do envio (o que já foi sincronizado com o ActiveCampaign)', s: fs.existsSync(path.join(oraculo.EMAIL_DIR, 'estado.json')) ? 'existe' : 'ainda não existe', t: fs.existsSync(path.join(oraculo.EMAIL_DIR, 'estado.json')) ? 'ok' : 'morno', q: 'Só aparece depois da primeira sincronização' },
      { o: 'Lista limpa (sem quem recusou, sem duplicata)', s: 'a fazer', t: 'morno', q: 'Oráculo e David (plano 6.4: conferência em 16/11)' },
      { o: 'Textos aprovados pelo David (assuntos e corpo dos recortes)', s: 'a conferir', t: 'morno', q: 'David' },
      { o: 'Condição de Black Friday definida (validade 27/11)', s: 'a conferir', t: 'morno', q: 'David' },
      { o: 'Remetente e domínio verificados na conta', s: 'a conferir', t: 'morno', q: 'David' },
    ], { vazio: 'Nada a fazer.' });
    const logTab = ui.tabela([
      { rotulo: 'Quando', valor: x => ui.fmtDataHora(x.t) },
      { rotulo: 'Evento', valor: x => ui.selo(x.ev || '—', x.ev === 'aguardando_chave_ac' ? 'alerta' : 'neutro') },
      { rotulo: 'Detalhe', valor: x => x.dica || (x.leads != null ? `${ui.num(x.leads)} leads na base` : '') },
    ], log.slice(-8).reverse(), { vazio: 'Log vazio: o envio ainda não rodou.' });
    const filasE = await C.cartaoFilas('Filas do Pipeline Review que dependem do e-mail', C.FILAS_EMAIL, { sub: 'Ação de e-mail, só depois das chaves', nota: 'E-mail nunca dispara WhatsApp: quem responde é que entra na conversa com o SDR David.' });
    const leiame = em.leiame ? ui.cartao('Como funciona (README do e-mail)', ui.md(em.leiame), { sub: 'email-bf/README.md' }) : '';
    corpo = ui.h`${aviso}${kpis}
      ${ui.cartao('O que falta para ligar', ui.h`${falta}${ui.comoContamos('chaves lidas do email-bf/.env (só se estão preenchidas). Os demais itens vêm do plano diretor (seção 6.4) e do README do e-mail; a tela não tem como confirmar eles sozinha.')}`, { sub: 'Antes de qualquer envio' })}
      ${leiame}
      ${ui.cartao('Últimos eventos do envio', ui.h`${logTab}${ui.comoContamos(`últimas 8 linhas de email-bf/log/envios.jsonl (${log.length} no total). Último evento: ${ultimoLog ? ui.fmtDataHora(ultimoLog.t) : 'nenhum'}.`)}`)}
      ${filasE}`;
  } else if (atual === 'recortes') {
    const linhas = nomesRecortes.map(n => ({ n, r: recortes[n] || {}, q: porRecorte[n] || 0 }));
    const tabela = ui.tabela([
      { rotulo: 'Recorte', valor: l => ui.h`<b>${l.n}</b>` },
      { rotulo: 'Perdidos nele', valor: l => ui.num(l.q) },
      { rotulo: 'Oferta (sem valor em reais)', valor: l => l.r.oferta || '—' },
      { rotulo: 'Parcelas', valor: l => l.r.parcelas ?? '—' },
      { rotulo: 'Validade', valor: l => l.r.validade || '—' },
      { rotulo: 'Assunto (modelo)', valor: l => l.r.assunto || '—' },
    ], linhas, { vazio: 'recortes.json sem recortes.' });
    const faltaR4 = RECORTES_ESPERADOS.includes('R4') && !nomesRecortes.some(n => n.startsWith('R4'))
      ? ui.aviso('Não existe recorte R4 em recortes.json. A lista tem R1, R2, R3, R5 e R6. Confirmar com o David se o R4 saiu do plano ou ainda vai ser criado.', 'alerta') : '';
    const alertaReal = comReal.length ? ui.aviso(`Recortes com "R$" no texto da oferta: ${comReal.join(', ')}. A regra do e-mail é nunca mostrar valor em reais.`, 'erro') : '';
    corpo = ui.h`${faltaR4}${alertaReal}${ui.cartao('Recortes do e-mail', ui.h`${tabela}${ui.comoContamos(`quantos perdidos caem em cada recorte, lidos de perdidos.json (campo recorte). Total na base: ${ui.num(perdidos.length)}${semRecorte ? `; ${ui.num(semRecorte)} sem recorte válido` : ''}.`)}`, { sub: 'Regra: concorrência → R5; não viu valor ou objeção → R6; orçamento → R1, R2 ou R3 pelo valor da proposta' })}
      ${ui.cartao('Exclusões e regra', ui.h`${ui.ficha([
        ['Motivos excluídos', (recortes.excluir_motivos || []).join(', ') || '—'],
        ['Regra do arquivo', recortes._regra || '—'],
      ])}${ui.comoContamos('lidos de recortes.json. Quem está na lista de exclusão do Black Friday não entra em nenhum recorte.')}`)}
      ${ui.cartao('Barras por recorte', ui.barras(nomesRecortes.map(n => ({ rotulo: n, valor: porRecorte[n] || 0 })), { vazio: 'Sem recortes.' }))}`;
  } else if (atual === 'previas') {
    const previas = em.previas || [];
    const tab = previas.length ? ui.tabela([
      { rotulo: 'Arquivo', valor: r => ui.h`<code>${r.p}</code>` },
      { rotulo: 'Recorte', valor: r => (r.p.match(/previa-(R\d)/)?.[1] || '—') },
    ], previas.map(p => ({ p }))) : ui.vazio('Nenhuma prévia gerada ainda. A prévia sai com o comando de montagem do e-mail (--previa).');
    corpo = ui.cartao('Prévias do e-mail', ui.h`${tab}${ui.comoContamos('arquivos previa-R*.html em email-bf/. A tela não abre o HTML: ele fica na pasta do e-mail, para ser visto no Mac. Nada é enviado com a prévia.')}`, { sub: previas.length + ' prévias' });
  }

  const html = ui.h`${cabecalho}${ui.abas('/email', ABAS.map(a => ({ ...a, n: a.id === 'previas' ? (em.previas || []).length : a.id === 'recortes' ? nomesRecortes.length : undefined })), atual)}${corpo}`;
  return { titulo: 'E-mail marketing', html };
}
