# Contrato para os construtores das telas

Este é o contrato da fundação do **SDR David Place2u**. Quem constrói uma tela lê só este arquivo (e `docs/ESCOPO.md` e `docs/REFERENCIA.md` para o que a tela mostra). Tudo que está aqui já funciona e já tem teste.

## 1. Como uma tela é

Cada rota tem um arquivo em `telas/`, e ele exporta **uma** função:

```js
// telas/pipeline.mjs
import * as ui from '../lib/ui.mjs';

export async function tela(ctx) {
  return { titulo: 'Pipeline Review', html: ui.h`${ui.cabecalho({ titulo: 'Pipeline Review', sub: '...' })}...` };
}
```

- Devolve `{ titulo, html }`. O `html` **tem** que ser HTML seguro, montado com `ui.h` ou com um componente de `ui.mjs`. Se for texto solto (string), o servidor mostra cartão de erro. Assim nada entra na página sem escape.
- Para mandar o navegador para outra página depois de um formulário: devolva `{ redirecionar: '/alimentar?aba=metas' }`. Só aceita caminho que começa com `/` (vira 303).
- Se a tela lançar erro (`throw`), o servidor mostra um cartão de erro **só nessa tela**; o resto do painel segue. Para uma parte da tela que depende do CRM não derrubar as outras partes, embrulhe com `ui.bloco(titulo, async () => ui.h\`...\`)`.
- Título da aba: o `titulo` devolvido. Se faltar, vale o título da tabela de rotas.

### O que vem em `ctx`

| Campo | O que é |
|---|---|
| `ctx.rota` | a rota, ex.: `'/pipeline'` |
| `ctx.caminho` | o caminho pedido (igual à rota nas telas normais) |
| `ctx.query` | objeto com os parâmetros da URL, ex.: `{ aba: 'closer', f: 'quentes' }` (último valor vence) |
| `ctx.metodo` | `'GET'` ou `'POST'` |
| `ctx.corpo` | só em POST (tela Alimentar): objeto com os campos do formulário; em GET vale `null` |
| `ctx.agora` | `Date` do momento da requisição |

POST só é aceito nas telas marcadas com `post: true` em `lib/rotas.mjs` (hoje só `/alimentar`). Corpo máximo: 200 KB. Formulário precisa ser `application/x-www-form-urlencoded`.

## 2. Componentes de `lib/ui.mjs`

Importe com `import * as ui from '../lib/ui.mjs';`. Todo componente devolve HTML seguro. Passe texto normal: o componente escapa.

**Escape e montagem**
- `ui.h\`...\`` — etiqueta de template. Escapa cada valor interpolado. Listas são juntadas; `null`, `undefined` e `false` somem.
- `ui.esc(texto)` — escapa uma string. `ui.cru(html)` — marca como seguro (só para HTML que você escreveu).
- `ui.md(texto)` — Markdown simples (títulos, listas, tabelas, **negrito**, `código`, `> citação`, links http). Tudo escapado. `ui.secoesMd(texto, 2)` — divide por `## ` em `[{ titulo, texto }]`.

**Formatos**
- `ui.fmtDia(d)` → `15/11`; `ui.fmtData(d)` → `15/11/2026`; `ui.fmtHora(d)` → `14:30`; `ui.fmtDataHora(d)` → `15/11, 14:30`; `ui.fmtExtenso(d)` → `domingo, 15 de novembro`.
- `ui.haQuanto(d)` → `há 5 min`, `há 2 d`, `em 3 h`. `ui.emQuanto(d)` é o mesmo.
- `ui.num(n)` → `1.234`; `ui.brl(n)` → `R$ 1.200,00`; `ui.pct(parte, total)` → `42%` (0% se total zero).
- `ui.url(base, query, mudar)` — monta endereço trocando parâmetros: `ui.url('/pipeline', ctx.query, { aba: 'closer' })`.
- `ui.semHtml(texto)` — texto de erro para a tela: página HTML (ex.: erro 502) vira só o título dela. `ui.valorCampo(v)` — campo do CRM gravado como lista (`["a","b"]`) vira `a, b`.

**Peças**
- `ui.cabecalho({ titulo, sub, acoes })` — título da tela, subtítulo e botões à direita (`acoes` é HTML).
- `ui.cartao(titulo, corpo, { sub, acao, classe, id })` — cartão com título.
- `ui.kpi({ rotulo, valor, como, icone, sub, destaque })` — **cartão de número**. `como` é obrigatório: é a linha "Como contamos". Sem ela, sai o aviso "FALTA EXPLICAR" e o teste reprova. Ex.: `ui.kpi({ rotulo: 'Leads atendidos', valor: ui.num(n), como: 'conversas em que o David respondeu pelo menos uma vez, últimos 30 dias', icone: 'chat', destaque: true })`.
- `ui.numero({ valor, rotulo, sub })` — número pequeno dentro de um cartão.
- `ui.comoContamos(texto)` — linha "Como contamos" solta, embaixo de gráfico ou lista.
- `ui.barra({ rotulo, valor, total, max, destino, sub })` e `ui.barras([{ rotulo, valor, destino, sub }], { vazio, mostraPct })` — barras horizontais. `destino: true` pinta de laranja (o objetivo). O percentual é sobre a soma.
- `ui.tabela(colunas, linhas, { vazio, classe })` — colunas: `[{ rotulo, valor: linha => conteudo, classe }]` ou `{ rotulo, chave }`. Tabela vazia mostra `vazio`.
- `ui.selo(texto, tom)` — tons: `quente`, `morno`, `frio`, `neutro`, `ok`, `info`, `erro`, `tag`, `destaque`.
- `ui.seloTemperatura('quente')` e `ui.seloIcp('B', 52)` — selos prontos.
- `ui.botao(rotulo, href, { primario, externo, icone })`.
- `ui.abaAtual(ctx.query, [{ id, rotulo, n }])` + `ui.abas('/pipeline', itens, atual)` — abas por `?aba=`.
- `ui.filtros('/pipeline', ctx.query, [{ id: '', rotulo: 'Todas', n }, { id: 'quentes', rotulo: 'Quentes', n }])` — pílulas por `?f=`.
- `ui.pote({ rotulo, valor, meta })` — pote da sala de guerra (vidro com tampa, líquido laranja com onda).
- `ui.anel(valor, { max, rotulo })` — anel de score (0 a `max`, padrão 100).
- `ui.balao({ texto, lado: 'entrada' | 'saida', rodape, selos })` — balão de conversa.
- `ui.ficha([['Rótulo', 'valor'], ...])` — pares rótulo/valor (vazio mostra "—").
- `ui.vazio(texto, acao)` — lista vazia com frase curta e botão opcional.
- `ui.aviso(texto, 'info' | 'ok' | 'erro' | 'alerta')`.
- `ui.grade(n, [itens], classe)` — colunas iguais (2 a 5); vira uma coluna em tela estreita.
- `ui.erroCartao(titulo, erro)` — cartão de erro (vermelho). `ui.bloco(titulo, fn)` — já mostra cartão de erro no lugar se `fn` falhar.
- `ui.icone(nome)` — ícone de linha (casa, chat, alvo, escudo, calendario, crm, funil, cartao, enviar, email, voltar, pessoas, bussola, blocos, ciclo, grafico, lista, mais, livro, pulso, check, relogio, lupa, raio, alerta, sair, externo, usuario, dinheiro).

**Formulário (só tela Alimentar)**
- `ui.campo({ nome, rotulo, tipo, valor, obrigatorio, opcoes, ajuda, linhas, min, max })` — tipos: `text`, `tel`, `number`, `email`, `date`, `textarea`, `select`.
- `ui.formulario({ acao: '/alimentar?aba=metas', campos: ui.h\`...\`, botao: 'Salvar', tipo: 'metas' })` — método POST para a própria tela. `tipo` vai num campo escondido `_tipo`.

**Página vazia**
- `ui.emConstrucao({ titulo, sub, itens })` — o esqueleto que já existe nas 21 telas. Troque pelo conteúdo real.

Layout, barra lateral, selo do Oráculo no rodapé e botão de tema vêm prontos de `ui.layout`. A tela não mexe nisso.

Classes CSS úteis (estão em `public/app.css`): `.cartao`, `.kpi`, `.como`, `.grade`, `.g2`..`.g5`, `.pilha`, `.pilulas`, `.tabela`, `.selo-*`, `.barras`, `.pote`, `.vazio`, `.aviso`, `.laranja` (número em destaque), `.sub` (texto secundário), `.balao-saida` / `.balao-entrada`, `.ficha`, `.md`, `.campos`. Estilo específico da tela vai em `public/telas/<nome>.css` (o servidor carrega sozinho se o arquivo existir).

## 3. Funções de `lib/crm.mjs` (só leitura)

Não existe função de escrita. Só GET no REST (`/rest/v1`) e o POST de login. Timeout de 20 s por chamada.

- `crm.get(caminho, { ttl, todas, max })` → **array** de linhas. `caminho` é PostgREST sem o `/rest/v1/`, ex.: `'deals?select=id,title&status=eq.open'`. `ttl` é o cache em segundos (60 a 300; padrão 120). `todas: true` pagina de 1000 em 1000 até `max` (as páginas depois da primeira saem 4 por vez; ponha `order=` no caminho, senão linha pode repetir ou faltar entre páginas) (padrão 5000). **Não** ponha `limit=` quando usar `todas`.
- `crm.um(caminho, opts)` → primeira linha ou `null`.
- `crm.contar(caminho, { ttl })` → **número** exato (`Prefer: count=exact`), sem trazer as linhas. Ex.: `await crm.contar('deals?status=eq.open')`.
- `crm.porIds(tabela, select, coluna, ids, { ttl, extra, lote })` → **array** juntado de vários lotes. Ex.: `crm.porIds('contacts', 'id,name', 'id', ids)`. `extra` é filtro a mais, ex.: `'&status=eq.open'`.
- `crm.quemSou()` → `{ user_id }`. Só o id; nunca o token.
- `crm.limparCache()` — uso do integrador e do teste.
- `crm.medidas` — contadores (`chamadas`, `doCache`, `compartilhadas`, `erros`, `ultimoErro`, `ultimoOk`).
- `crm.URL_CRM` — endereço do CRM.

Cache: a mesma consulta dentro da validade volta do cache. Consulta idêntica em andamento compartilha a mesma promessa. Caminho inválido (ex.: `rpc/...`) lança erro antes de ir ao CRM.

## 4. Funções de `lib/oraculo.mjs` (arquivos do Oráculo, só leitura)

Caminho do Oráculo: `ORACULO_DIR` (variável de ambiente) ou `../oraculo`. E-mail: `EMAIL_DIR` ou `../email-bf`. Cache por data de modificação do arquivo.

- `Oráculo.estado()` → objeto do `estado.json` **sem a sessão** (token). `{}` se não existe.
- `Oráculo.pausas()` → `{ pausado, pausadoRisco, textoRisco, pausadoAbordagem, abordagemAte, sinais }`.
- `Oráculo.log(dias, { ev, desde })` → **array** de eventos do log dos últimos `dias` dias (Brasília), do mais antigo ao mais novo. `ev`: nome ou lista de nomes (ex.: `'decisao'`). Lê linha a linha.
- `Oráculo.logHoje(opts)` — o mesmo, com 1 dia. `Oráculo.diasDeLog()` — dias com arquivo de log.
- `Oráculo.aprendizados()` → objeto ou `null`. `Oráculo.aprendizadosTexto()`, `Oráculo.agendamentos()`, `Oráculo.risco()`, `Oráculo.persona()` → texto (`''` se não existe).
- `Oráculo.fila()` e `Oráculo.fila40k()` → array de objetos (cabeçalho do CSV = chaves). `Oráculo.planilhaPendente()` → array.
- `Oráculo.cases()` → array de linhas do `conhecimento/cases.tsv`.
- `Oráculo.conhecimento()` → `[{ arquivo, titulo, bytes, modificado }]`. `Oráculo.conhecimentoTexto(arquivo)` → texto. Nome que sai da pasta lança erro.
- `Oráculo.docs()` → `[{ arquivo, titulo, bytes, modificado }]` de `oraculo/docs/*.md`. `Oráculo.doc(arquivo)` → texto.
- `Oráculo.pedidos()` → `[{ arquivo, bytes, modificado, conteudo }]` (conteúdo lido se for `.json`).
- `Oráculo.config()` → `{ valores, definidas }`. `valores`: só chaves **não sensíveis** de uma lista permitida. `definidas`: para cada chave do `.env`, `true` se tem valor, **sem o valor**.
- `Oráculo.emailBf()` → `{ existe, recortes, perdidos, logs, lerLog(arquivo), previas, chaves, leiame }`. `chaves` diz quais chaves estão preenchidas, sem valor.
- `Oráculo.diaSP(data)` → `AAAA-MM-DD` em Brasília.

Nunca devolve valor de variável sensível (senha, token, chave, telefone de alerta, webhook).

## 5. Funções de `lib/dados.mjs` (compartilhadas, com cache)

Use estas antes de escrever consulta nova. Se duas telas precisarem do mesmo dado, ele mora aqui. Cada função tem cache de 60 a 300 s.

- `dados.funis()` → `{ funis: [{ id, nome, ativo, etapas: [{ id, nome, ordem }] }], etapa: { [etapaId]: { ..., funil } }, sdr }`.
- `dados.negociosAbertos()` → `[{ id, titulo, valor, etapaId, etapa, ordem, funilId, funil, dono, contatoId, empresaId, origemId, criadoEm, atualizadoEm, fechamentoPrevisto, idadeDias, diasParado, tags }]`. `diasParado` conta desde a última alteração do negócio (`updated_at`).
- `dados.reunioes({ diasAtras })` → `{ futuras, passadas, todas }`. Cada reunião: `{ id, titulo, quando, closer, status, resultado: { tipo, rotulo, produto }, textoResultado, google, contatoId, nome, telefone, negocioId, marcadaEm, doOraculo, conversaId, confirmacoes }`. `futuras` a mais próxima primeiro; `passadas` a mais recente primeiro.
- `dados.resultadoReuniao(atividade, agora)` → `{ tipo, rotulo, produto }`. `tipo`: `por_acontecer`, `sem_resultado`, `no_show`, `cancelada`, `parcial`, `qualificado`, `desqualificado`, `feita`.
- `dados.conversasRecentes({ dias, limite })` → `[{ id, numeroId, telefone, nome, contatoId, status, naoLidas, ultimaMensagem, ultimaMensagemEm, aguardandoDesde, doOraculo }]`, mais recente primeiro. Já vem sem os números internos e os contatos de teste.
- `dados.closersDoOraculo()` → vendedores na ordem do Oráculo (`CLOSERS_ORDEM` do `oraculo/.env`, formato `A+B > C > D`; sem a chave, o padrão da casa). `await dados.closers()` → os mesmos mais quem tiver reunião por acontecer no CRM. `dados.TIME_SDR` → time SDR humano. **Nenhuma tela escreve nome de vendedor à mão: sempre por aqui.**
- `await dados.internos()` → finais (8 dígitos) dos telefones do time (números de WhatsApp do CRM e telefones de alerta do Oráculo); `dados.ehInterno(ints, { telefone, nome })` → `true` para número interno ou nome com "teste". Use antes de contar conversa ou contato como lead. Nunca mostrar esses telefones.
- `dados.mensagens(conversaId, { limite })` → `[{ id, direcao ('entrada'|'saida'), tipo, conteudo, status, enviadaEm, enviadoPor, doOraculo, transcricao }]`, da mais antiga para a mais nova. ID inválido: promessa rejeitada.
- `dados.decisoesPorConversa(diasLog)` → `{ [conversaId]: { conversaId, nome, decisoes, eventos, ultima, temperatura, objecoes, cases, pediuHumano, agendou, mensagensEnviadas, primeiraEm, ultimaEm } }` a partir do log do Oráculo.
- `dados.qualificacao({ dias })` → `[{ conversaId, nome, telefone, temperatura, objecoes, pediuHumano, temReuniao, motivo, resumo, negocio: { id, titulo, status, etapa, funil, dono, valor } | null, campos, icp }]`.
- `dados.icp(c)` → `{ score (0 a 100), faixa ('A'|'B'|'C'|'D'), nome, acao, criterios: [{ nome, pontos, max, motivo }], falta: [...] }`. Função pura, pelas regras da casa (ver `docs/ESCOPO.md` e `docs/REFERENCIA.md`).
- `dados.FAIXAS_ICP`, `dados.FAIXAS_FATURAMENTO`, `dados.faixaFaturamento(texto)`, `dados.CRM_IDS` (ids do funil SDR e dos campos SPIN), `dados.ROTULOS_SPIN`.
- `dados.periodos(agora)` → `{ hoje, semana, mes }` com `{ de, ate }` em Date (Brasília; `ate` exclusivo). `dados.noPeriodo(data, periodo)`. `dados.corte(diasAtras)` → ISO do começo do dia em Brasília (use em filtros de data do CRM).
- `dados.metas()` → `{ dia, semana, mes, leadsDia }` (padrão 5, 25, 100, 30). Arquivo: `painel/dados/metas.json`.
- `dados.salvarMetas({ dia, semana, mes, leadsDia })` — só a tela Alimentar usa. Lança erro com mensagem para o formulário se a meta for inválida.
- `dados.registrarEntrada(tipo, dados)` — tipos: `lead`, `lista`, `case`, `conhecimento`, `objecao`, `resultado_reuniao`. Grava em `painel/dados/entradas.jsonl`. **Fica só no painel**: não vai para a fila do Oráculo nem para o CRM.
- `dados.entradas(tipo?)` → entradas gravadas, mais nova primeiro.
- `dados.estadoOraculo()` → `{ rodando, pausado, risco: { nivel, motivo, desde }, abordagemPausada, foraDaJanela, ultimoSinal, rotulo, tom, desde, detalhe }`. Só lê arquivos; não chama o CRM. É o selo do rodapé da barra lateral.
- `dados.limparCache()` — uso do integrador e do teste.

## 6. Quem edita o quê

- **Cada construtor** edita **só** os arquivos das telas que são dele:
  - `telas/<nome>.mjs` (a tela)
  - `lib/telas/<nome>.mjs` (código auxiliar da tela, que o construtor pode criar)
  - `public/telas/<nome>.css` e `public/telas/<nome>.js` (estilo e comportamento da tela)
- **Ninguém além do integrador** edita: `server.mjs`, `lib/rotas.mjs`, `lib/ui.mjs`, `lib/crm.mjs`, `lib/oraculo.mjs`, `lib/dados.mjs`, `public/app.css`, `public/app.js`, `teste.mjs`, este `ARQUITETURA.md`, `README.md`.
- Precisa de dado novo que outra tela também usa? Peça ao integrador para pôr em `dados.mjs`. Não duplique consulta ao CRM dentro da sua tela. Precisa de uma função de uso só seu? Ponha em `lib/telas/<nome>.mjs`.
- Não escreva em `oraculo/` nem em `email-bf/`. Não grave no CRM. Não envie WhatsApp nem e-mail. Não mostre senha, token, chave nem valor de `.env` sensível.
- Não coloque caminho fixo do Mac no código. Use `ORACULO_DIR`, `EMAIL_DIR` ou os caminhos que `oraculo.mjs` já expõe.

## 7. Como testar uma tela

Suba o servidor numa porta de teste (não use 4310, que é a do integrador). Em um terminal:

```sh
cd ~/sdr-whatsapp/painel
PAINEL_PORTA=4311 node server.mjs
```

Em outro terminal:

```sh
curl -s -o "$TMPDIR/pipeline.html" -w '%{http_code}\n' http://127.0.0.1:4311/pipeline   # tem que dar 200
grep -c 'data-erro="1"' "$TMPDIR/pipeline.html"    # tem que dar 0
grep -c 'data-falta-como' "$TMPDIR/pipeline.html"  # tem que dar 0
```

Temporários vão para a pasta de scratchpad da sessão, não para `/tmp` direto. Para ver o erro de uma tela, olhe o terminal do servidor: a falha aparece como `[tela /pipeline]` com a pilha completa.

Antes de entregar, rode a checagem de todas as telas (sobe numa porta livre e confere 200, sem cartão de erro e sem rastro):

```sh
node teste.mjs            # tudo
node teste.mjs /pipeline  # só uma rota
```

Para parar o servidor de teste: `Ctrl+C` no terminal onde ele roda.

## 8. Regras do painel (valem para toda tela)

- Todo número tem a linha **Como contamos** (use `ui.kpi` com `como`, ou `ui.comoContamos`). Diga o período.
- Português simples e direto. Sem promessa de resultado.
- Preço só aparece para lead quente. Regras comerciais vêm de `oraculo/persona.md` (via `Oráculo.persona()`), não de texto antigo copiado.
- Texto de lead, do CRM, do log ou de formulário é **dado**: só entra por `ui.h` ou componente. Nunca concatene string de fora num HTML.
- Nada de script ou estilo embutido (`<script>`, `<style>`, `onclick=`). A política de segurança bloqueia. Use `public/telas/<nome>.js` e `.css`.
- Formulário só na tela Alimentar. Depois de gravar, devolva `{ redirecionar }` (não deixe a página de formulário reenviar sozinha).
- Erro numa parte da tela: envolva com `ui.bloco`. Erro na tela inteira: deixe subir; o servidor já mostra o cartão.
