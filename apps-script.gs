// Apps Script da planilha "Processo Copy SDR" — registra cada tentativa de envio.
// Instalar: Extensões → Apps Script → colar este arquivo → Salvar.
// Para o script de envio gravar sozinho: Implantar → Nova implantação → App da Web
//   (Executar como: eu · Acesso: Qualquer pessoa) → copiar a URL → SHEET_WEBHOOK no enviar.mjs.
const ABA_LEADS = 'Página1', ABA_REG = 'REGISTRO DE AÇÕES';
const COL = { data1: 2, tel: 15, sdr: 14, proxima: 17, msg: 20, t2: 30, t3: 31, resultado: 32 }; // B, O, N, Q, T, AD, AE, AF

function doPost(e) {
  const p = JSON.parse(e.postData.contents);
  const out = registrar(p);
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// p = {linha, tentativa, nome, empresa, telefone, sdr, mensagem, status, origem}
function registrar(p) {
  const ss = SpreadsheetApp.getActive();
  const reg = ss.getSheetByName(ABA_REG), leads = ss.getSheetByName(ABA_LEADS);
  const agora = new Date();
  reg.appendRow([agora, p.linha, p.nome || '', p.empresa || '', '', p.tentativa, p.sdr || '', p.mensagem || '', p.status || 'enviado', p.origem || 'script']);
  const last = reg.getLastRow();
  reg.getRange(last, 5).setNumberFormat('@').setValue(String(p.telefone || ''));
  if (p.linha) {
    const hoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
    if (p.status === 'enviado' || !p.status) {
      const col = { 1: COL.data1, 2: COL.t2, 3: COL.t3 }[+p.tentativa];
      if (col) leads.getRange(+p.linha, col).setValue(hoje);
    } else {
      leads.getRange(+p.linha, COL.resultado).setValue(p.status); // sem WhatsApp / erro / respondeu
    }
  }
  return { ok: true, registro: last };
}

// Menu para a SDR registrar à mão o envio feito pelo link "Abrir WhatsApp" (linha selecionada).
function onOpen() {
  SpreadsheetApp.getUi().createMenu('SDR')
    .addItem('Registrar tentativa da linha atual (enviado)', 'registrarEnviado')
    .addItem('Marcar linha atual: respondeu', 'registrarRespondeu')
    .addItem('Marcar linha atual: sem WhatsApp', 'registrarSemWhats')
    .addToUi();
}
function daLinha(status) {
  const sh = SpreadsheetApp.getActiveSheet(); const r = sh.getActiveRange().getRow();
  if (sh.getName() !== ABA_LEADS || r < 3) { SpreadsheetApp.getUi().alert('Selecione uma linha de lead na Página1.'); return; }
  const v = sh.getRange(r, 1, 1, 32).getValues()[0];
  const out = registrar({ linha: r, tentativa: v[COL.proxima - 1], nome: v[2], empresa: v[4], telefone: v[COL.tel - 1], sdr: v[COL.sdr - 1], mensagem: v[COL.msg - 1], status, origem: 'manual' });
  SpreadsheetApp.getActiveSpreadsheet().toast('Registrado (' + status + ') na linha ' + out.registro + ' do REGISTRO.');
}
function registrarEnviado() { daLinha('enviado'); }
function registrarRespondeu() { daLinha('respondeu'); }
function registrarSemWhats() { daLinha('sem WhatsApp'); }
