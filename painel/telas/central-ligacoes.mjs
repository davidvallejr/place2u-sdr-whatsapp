// Tela /central/ligacoes — ligações que o Oráculo passou para as SDRs (quando a voz converte mais que a mensagem).
import * as ui from '../lib/ui.mjs';
import * as oraculo from '../lib/oraculo.mjs';
import * as crm from '../lib/crm.mjs';

export async function tela(ctx) {
  const lig = Object.entries(oraculo.estado()?.ligacoes || {}).map(([conv, l]) => ({ conv, ...l })).sort((a, b) => b.t - a.t);
  let atv = new Map(); try { atv = new Map((await crm.porIds('activities', 'id,status,result,completed_at,responsible', 'id', lig.map(l => l.atividade))).map(a => [a.id, a])); } catch { }
  const st = l => { const a = atv.get(l.atividade); return !a ? ['sem leitura', 'neutro'] : a.status === 'done' ? ['feita', 'ok'] : Date.now() - l.t > 24 * 3600e3 ? ['atrasada', 'erro'] : ['pendente', 'morno']; };
  const hoje = oraculo.diaSP(ctx.agora), doDia = lig.filter(l => oraculo.diaSP(l.t) === hoje);
  const porSdr = {}; for (const l of lig) { const o = (porSdr[l.sdr] ||= { sdr: l.sdr, total: 0, feitas: 0, pend: 0 }); o.total++; if (st(l)[0] === 'feita') o.feitas++; else o.pend++; }
  return { titulo: 'Ligações pedidas', html: ui.h`${ui.cabecalho({ titulo: 'Ligações pedidas pelo Oráculo', sub: 'O Oráculo conduz o WhatsApp e chama a SDR quando a voz converte mais: lead quente travado, faturamento alto, pediu para falar com alguém.' })}
    ${ui.grade(3, [
      ui.kpi({ rotulo: 'Pedidas hoje', valor: ui.num(doDia.length), icone: 'pessoas', destaque: true, como: 'ligações que o Oráculo criou hoje no CRM (atividade tipo ligação, com briefing e roteiro).' }),
      ui.kpi({ rotulo: 'Pendentes', valor: ui.num(lig.filter(l => st(l)[0] !== 'feita').length), icone: 'relogio', como: 'atividade de ligação ainda não concluída no CRM.' }),
      ui.kpi({ rotulo: 'Feitas', valor: ui.num(lig.filter(l => st(l)[0] === 'feita').length), icone: 'check', como: 'atividade de ligação concluída no CRM (status feito).' }),
    ])}
    ${ui.cartao('Por SDR', ui.tabela([{ rotulo: 'SDR', valor: o => ui.h`<b>${o.sdr}</b>` }, { rotulo: 'Pedidas', valor: o => ui.num(o.total), classe: 'direita' }, { rotulo: 'Feitas', valor: o => ui.num(o.feitas), classe: 'direita' }, { rotulo: 'Pendentes', valor: o => ui.num(o.pend), classe: 'direita' }], Object.values(porSdr), { vazio: 'Nenhuma ligação pedida ainda.' }))}
    ${ui.cartao('Ligações', ui.tabela([
      { rotulo: 'Quando', valor: l => ui.fmtDataHora(l.t) }, { rotulo: 'Lead', valor: l => ui.h`<b>${l.nome || '—'}</b><br><small class="mudo">${l.telefone || ''}</small>` },
      { rotulo: 'SDR', valor: l => l.sdr }, { rotulo: 'Motivo', valor: l => l.motivo || '—' },
      { rotulo: 'Situação', valor: l => ui.selo(...st(l)) }, { rotulo: 'Resultado', valor: l => atv.get(l.atividade)?.result || '—' },
    ], lig.slice(0, 60), { vazio: 'Nenhuma ligação pedida ainda.' }))}` };
}
