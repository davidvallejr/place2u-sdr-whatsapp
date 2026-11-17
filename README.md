# SDR WhatsApp — envio em massa da cadência

Lê a aba **Página1** da planilha *Processo Copy SDR* e manda a **Mensagem pronta** (coluna T)
para todo lead com **Gatilho = ENVIAR HOJE** (coluna S), pelo WhatsApp Web da SDR.

## 1ª vez
```bash
cd ~/sdr-whatsapp && npm install
```

## Rodar (uma SDR por vez, no WhatsApp dela)
1. Na planilha: Arquivo → Fazer download → CSV (aba Página1). Salve como `Página1.csv` nesta pasta.
   (ou compartilhe a planilha "qualquer pessoa com o link – leitor" e use `--sheet`)
2. Simule:   `node enviar.mjs --csv Página1.csv --sdr Julia`
3. Envie:    `node enviar.mjs --csv Página1.csv --sdr Julia --enviar`
   - 1º uso: escaneie o QR com o celular da SDR (WhatsApp → Dispositivos conectados).
   - Limites: 40 por execução, 45–120 s entre envios, só seg–sex 09–18h.
4. Com `SHEET_WEBHOOK` definido, cada envio é registrado na planilha na hora (aba REGISTRO DE AÇÕES + data em AD/AE).
   Sem ele, cole o `registro-AAAA-MM-DD.tsv` na aba e a data de hoje em AD (2ª) / AE (3ª tentativa).

## Cadência de tentativas (aba CADÊNCIAS) — até 3 por lead
Tentativa 1 D+0 (abertura, já feita pela SDR: coluna K, data em B) · 2 D+2 (case do nicho, coluna AC) ·
3 D+5 (última, horário direto). Para quando o lead responde (AF = respondeu), QUALIFICAÇÃO = Positivo,
Situação = Perdido ou após a 3ª tentativa (→ tag Régua Fria no CRM).

## Registro de cada ação (aba REGISTRO DE AÇÕES)
Toda tentativa vira uma linha: data/hora · linha · nome · empresa · telefone · tentativa · SDR · mensagem · status · origem,
e grava a data em B / AD / AE da Página1 (P conta as tentativas; S recalcula o gatilho sozinho).
- Automático: `apps-script.gs` já está colado em Extensões → Apps Script da planilha ("Registro SDR — tentativas").
  Falta: (1) Executar `onOpen` uma vez e autorizar; (2) Implantar → Nova implantação → App da Web
  (Executar como: eu · Acesso: Qualquer pessoa) → copiar a URL → `export SHEET_WEBHOOK="<url>"` antes de rodar o enviar.mjs.
- Manual (envio pelo link "Abrir WhatsApp"): menu **SDR** na planilha → "Registrar tentativa da linha atual".
- Sem webhook o enviar.mjs gera `registro-AAAA-MM-DD.tsv` para colar na aba REGISTRO DE AÇÕES.

Aviso: envio em massa pelo WhatsApp Web (número comum) viola os termos da Meta e pode bloquear
o número. Para volume alto ou automação total use a WhatsApp Cloud API com templates aprovados.

## Cases por nicho (toque 3)
- `cases/montar-cases.py Página1.csv` junta a planilha *Vitórias do Time* (`cases/vitorias_do_time.xlsx`) com o
  Discord #vitorias (`cases/discord-wins.json`, 638 vitórias Jul/2025→Nov/2026), classifica em 14 categorias de nicho,
  escolhe para cada lead um case forte (número, "do zero", mesmo canal) e gera a mensagem com história.
- Na planilha: aba **CASES** (595 vitórias) e colunas **W:AC** da Página1 (categoria, case, nicho, canal, tempo,
  conquista completa, mensagem com case). A coluna T usa AC automaticamente quando o próximo toque é o 3.
- Para atualizar: baixe o CSV da Página1, cole as novas vitórias do Discord em `discord-wins.json`
  (ou peça ao Claude para puxar o canal de novo), rode o script e cole `cases.tsv` em CASES!A1 e `leads-W.tsv` em Página1!W2.

## Recuperação por Preço — Black Friday (13/11/2026)
Planilha: https://docs.google.com/spreadsheets/d/1Lfrg7q7zNnHZphPQLPb9yzcc346T_-QlISUfVVsA2NY/edit
- Fonte: 242 negócios perdidos do CRM (Orçamento 142, concorrência 69, não vê valor 23, objeção 8) + 300 ganhos como régua de preço.
- `preco/montar-bf.py` regenera `recuperacao-preco-bf.xlsx` (cabeçalhos + fórmulas da linha 2) e os TSVs `leads-A.tsv` (LEADS!A2), `leads-AB.tsv` (LEADS!AB2), `cases.tsv` (CASES!A2). Depois do import: W2:AA243 e AE2:AJ243 → cmd+D.
- Recortes R1–R6 e preço BF editáveis na aba RECORTES (coluna I por faixa, coluna E por recorte, B11 = fator máximo sobre a proposta). Mensagens na aba CADÊNCIAS (3 toques D+0/3/6).
- Envio: `node enviar.mjs --perfil preco --csv preco/leads.csv --conta david --max 40 --enviar` (CSV = Arquivo > Download > CSV da aba LEADS, ou `--sheet` se compartilhada).
- Registro: TSV `registro-AAAA-MM-DD.tsv` → aba REGISTRO DE AÇÕES; datas dos toques em AK/AL/AM; Resultado em AN para a cadência.

## Oráculo SDR (13/11/2026)
Responde automaticamente o inbox do CRM com foco em agendar — ver `oraculo/README.md`. Ligar: preencher `oraculo/.env`, `claude auth login`, `oraculo/ativar.sh`. Pausar: `touch oraculo/PAUSADO`.
