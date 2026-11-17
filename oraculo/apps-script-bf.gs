// Planilha "Recuperação por Preço — Black Friday" — recebe os eventos do Oráculo SDR.
// Extensões → Apps Script → cole isto → Implantar → Nova implantação → Tipo: App da Web →
// Executar como: eu · Quem pode acessar: qualquer pessoa → Implantar → copie a URL para SHEET_WEBHOOK_BF no oraculo/.env
// Teste: GET na URL responde "ok".
var ABA_LEADS = 'LEADS', ABA_REG = 'REGISTRO DE AÇÕES', ABA_CONV = 'CONVERSAS', ABA_APR = 'APRENDIZADOS';
var COL_ID = 1, COL_NOME = 2, COL_EMPRESA = 3, COL_TEL = 4;        // A, B, C, D
var COL_TOQUE = { 1: 37, 2: 38, 3: 39 };                            // AK, AL, AM
var COL_RESULTADO = 40, COL_OBS = 41;                                // AN, AO

function doGet() { return ContentService.createTextOutput('ok'); }

function aba(ss, nome, cabecalho) {
  var sh = ss.getSheetByName(nome);
  if (!sh) { sh = ss.insertSheet(nome); sh.appendRow(cabecalho); sh.getRange(1, 1, 1, cabecalho.length).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}

function doPost(e) {
  var ev = JSON.parse(e.postData.contents);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ev.tipo === 'conversa') { // uma linha por mensagem (lead ou Oráculo) de cada conversa conduzida pelo Oráculo
    var cv = aba(ss, ABA_CONV, ['Data/hora', 'Lead', 'Telefone', 'Quem', 'Mensagem', 'Classificação', 'Ação do Oráculo', 'Case usado', 'Reunião', 'Conversa (CRM)']);
    (ev.linhas || []).forEach(function (l) { cv.appendRow([l.quando ? new Date(l.quando) : new Date(), ev.nome || '', String(ev.telefone || ''), l.quem, String(l.texto || '').slice(0, 2000), ev.classificacao || '', ev.acao || '', ev.case || '', ev.reuniao || '', ev.conversa_id || '']); });
    return ContentService.createTextOutput('{"ok":true}').setMimeType(ContentService.MimeType.JSON);
  }
  if (ev.tipo === 'aprendizado') { // tabela inteira reescrita a cada hora: o que está gerando resposta e reunião
    var ap = aba(ss, ABA_APR, ['Tipo', 'Item', 'Usos', 'Respostas', 'Reuniões', '% resposta', '% reunião', 'Atualizado']);
    if (ap.getLastRow() > 1) ap.getRange(2, 1, ap.getLastRow() - 1, 8).clearContent();
    var rows = (ev.linhas || []).map(function (l) { return [l.tipo, l.item, l.usos, l.respostas, l.reunioes, l.usos ? l.respostas / l.usos : 0, l.usos ? l.reunioes / l.usos : 0, new Date()]; });
    if (rows.length) { ap.getRange(2, 1, rows.length, 8).setValues(rows); ap.getRange(2, 6, rows.length, 2).setNumberFormat('0%'); }
    if (ev.exemplos && ev.exemplos.length) { // mensagens que viraram reunião, para copiar o padrão
      var ex = aba(ss, 'MENSAGENS QUE FUNCIONAM', ['Lead', 'Quando', 'Mensagem', 'Resultado']);
      if (ex.getLastRow() > 1) ex.getRange(2, 1, ex.getLastRow() - 1, 4).clearContent();
      ex.getRange(2, 1, ev.exemplos.length, 4).setValues(ev.exemplos.map(function (x) { return [x.lead, x.quando, x.mensagem, x.resultado]; }));
    }
    return ContentService.createTextOutput('{"ok":true}').setMimeType(ContentService.MimeType.JSON);
  }
  if (ev.tipo === 'agenda') { // aba REUNIÕES AGENDADAS: modo 'substituir' recomeça a tabela, 'acrescentar' continua o lote
    var ag = aba(ss, 'REUNIÕES AGENDADAS', ev.cabecalho);
    var larg = ev.cabecalho.length;
    if (ev.modo === 'substituir') {
      if (ag.getLastRow() > 1) ag.getRange(2, 1, ag.getLastRow() - 1, larg).clearContent();
      ag.getRange(1, 1, 1, larg).setValues([ev.cabecalho]).setFontWeight('bold'); ag.setFrozenRows(1);
    }
    if (ev.linhas && ev.linhas.length) {
      var ini = Math.max(ag.getLastRow(), 1) + 1;
      ag.getRange(ini, 4, ev.linhas.length, 1).setNumberFormat('@'); // telefone como texto
      ag.getRange(ini, 1, ev.linhas.length, larg).setValues(ev.linhas);
    }
    return ContentService.createTextOutput('{"ok":true}').setMimeType(ContentService.MimeType.JSON);
  }
  if (ev.tipo === 'ler') { // devolve o que está escrito numa aba (o Oráculo compara com o que ele mesmo escreveu)
    var sh = ss.getSheetByName(ev.nome);
    return ContentService.createTextOutput(JSON.stringify({ ok: true, valores: sh ? sh.getDataRange().getDisplayValues() : [] })).setMimeType(ContentService.MimeType.JSON);
  }
  if (ev.tipo === 'aba') { // qualquer aba: valores (matriz), fundos (cores), larguras, linhas congeladas; modo 'substituir' limpa antes, 'acrescentar' continua
    var ab = ss.getSheetByName(ev.nome) || ss.insertSheet(ev.nome);
    var v = ev.valores || [], ini = 1;
    if (ev.modo === 'acrescentar') ini = Math.max(ab.getLastRow(), 0) + 1; else { ab.clear(); ab.clearFormats(); }
    if (v.length) {
      var w = v[0].length, rg = ab.getRange(ini, 1, v.length, w);
      (ev.textoCols || []).forEach(function (c) { ab.getRange(ini, c, v.length, 1).setNumberFormat('@'); });
      rg.setValues(v); if (ev.fundos) rg.setBackgrounds(ev.fundos);
      rg.setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP).setVerticalAlignment('top');
    }
    if (ev.modo !== 'acrescentar') {
      (ev.larguras || []).forEach(function (l, i) { ab.setColumnWidth(i + 1, l); });
      if (ev.congelarLinhas) ab.setFrozenRows(ev.congelarLinhas);
      (ev.negritoLinhas || []).forEach(function (l) { ab.getRange(l, 1, 1, ab.getMaxColumns()).setFontWeight('bold'); });
    }
    return ContentService.createTextOutput('{"ok":true}').setMimeType(ContentService.MimeType.JSON);
  }
  var leads = ss.getSheetByName(ABA_LEADS), reg = ss.getSheetByName(ABA_REG);
  var n = leads.getLastRow();
  var ids = leads.getRange(2, COL_ID, n - 1, 1).getValues(), tels = leads.getRange(2, COL_TEL, n - 1, 1).getValues();
  var tel = String(ev.telefone || '').replace(/\D/g, ''), linha = 0;
  for (var i = 0; i < ids.length; i++) {
    if ((ev.id_crm && String(ids[i][0]) === ev.id_crm) || (tel && String(tels[i][0]).replace(/\D/g, '') === tel)) { linha = i + 2; break; }
  }
  var agora = new Date();
  var nome = ev.nome || '', empresa = ev.empresa || '';
  if (linha) {
    nome = nome || leads.getRange(linha, COL_NOME).getValue();
    empresa = empresa || leads.getRange(linha, COL_EMPRESA).getValue();
    if (ev.tipo === 'toque') {
      var c = COL_TOQUE[ev.toque] || COL_TOQUE[1];
      if (!leads.getRange(linha, c).getValue()) leads.getRange(linha, c).setValue(agora);
    }
    if (ev.tipo === 'resposta' && !leads.getRange(linha, COL_RESULTADO).getValue()) leads.getRange(linha, COL_RESULTADO).setValue('respondeu');
    if (ev.tipo === 'reuniao') leads.getRange(linha, COL_RESULTADO).setValue('reunião marcada');
    if (ev.tipo === 'humano') leads.getRange(linha, COL_RESULTADO).setValue('humano');
    if (ev.obs) { var o = leads.getRange(linha, COL_OBS).getValue(); leads.getRange(linha, COL_OBS).setValue((o ? o + ' | ' : '') + ev.obs); }
  }
  var toqueTxt = ev.tipo === 'toque' ? 'toque ' + (ev.toque || 1) : ev.tipo;
  reg.appendRow([agora, linha || '', nome, empresa, tel, toqueTxt, ev.quem || 'Oráculo', (ev.mensagem || '').slice(0, 1500), ev.status || 'enviado', 'oraculo']);
  return ContentService.createTextOutput(JSON.stringify({ ok: true, linha: linha })).setMimeType(ContentService.MimeType.JSON);
}
