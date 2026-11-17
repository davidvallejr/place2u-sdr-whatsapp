# Módulo de inteligência visual Place2u

Versão 2.0. Público: sellers, indústrias, fabricantes e importadores de produtos físicos que vendem ou pretendem vender online. Este pacote corrige o foco da versão anterior.

## Começar

1. Ler `Manual_IA_Imagens_David.docx` ou a versão Markdown.
2. Substituir as instruções de imagens pelo texto completo de `Prompt_Mestre_Imagens.txt`.
3. Usar `biblioteca_visuais.json` como repertório de seleção. Há 29 ferramentas ou casos e 18 famílias de formato.
4. O agente planeja a peça; o backend valida `briefing_visual.schema.json` e as relações antes de gerar.
5. Revisar a imagem final e encaixá-la na conversa com legenda e pergunta de continuidade.

Integrar ao fluxo atual de atendimento sem reconstruir CRM, qualificação ou entrega. A geração de imagens e o envio ao lead são ações distintas, regidas pelas autorizações e pelo orçamento já configurados no aplicativo.

## Arquivos

- Manual e prompt permanente.
- `biblioteca_visuais.json`: identidade proposta, política editorial e repertório de ferramentas.
- `briefing_visual.schema.json`: contrato interno do conteúdo; não é schema de parâmetros da OpenAI.
- `compilador_visual.mjs`: validações de estrutura, compilação do prompt e exemplo de geração de candidata pela Responses API.
- `compilador_visual.test.mjs`: verificações locais com cliente simulado, sem rede ou credenciais.
- `renderizador_referencia.py`: três layouts conceituais precisos, em PNG e SVG, produzidos com Pillow.
- `exemplos/`: especificações JSON e imagens dos três layouts de referência.

## Duas formas de produção

### Continuar usando a API de imagem

O agente preenche a especificação; o compilador produz a instrução e a API gera uma candidata. O compilador aceita 18 famílias, mas a qualidade de cada família precisa ser homologada visualmente no sistema da equipe. Aceitar um nome de formato não comprova o desempenho do modelo nesse formato.

O exemplo exige um cliente do SDK oficial OpenAI e os modelos configurados no servidor. Não inclui chaves. `CONVERSATION_MODEL` deve ser compatível com a ferramenta de imagem e `IMAGE_MODEL` deve estar disponível no projeto da API. Confirmar suporte e opções na documentação oficial.

```javascript
import OpenAI from 'openai';
import { readFile } from 'node:fs/promises';
import { generateVisualCandidate } from './compilador_visual.mjs';

const spec = JSON.parse(await readFile('./exemplos/place_ciclo.json','utf8'));
const systemPrompt = await readFile('./Prompt_Mestre_Imagens.txt','utf8');
const candidate = await generateVisualCandidate({
  client: new OpenAI(), spec, systemPrompt,
  conversationModel: process.env.CONVERSATION_MODEL,
  imageModel: process.env.IMAGE_MODEL,
  outDir: './candidatas',
  size: 'auto'
});
// candidate.metadata.review_status permanece pending.
// Revisar semântica, números, texto, legibilidade e tamanho antes de entregar.
```

O tamanho em `spec.output` é o destino desejado. O executor confere as dimensões recebidas e sinaliza `needs_resize`; ele não declara que o pedido textual controla a resolução. Escolher um `size` aceito pelo modelo e tratar a exportação sem distorcer a composição. Para retrato 4:5, confirmar um tamanho compatível antes de defini-lo na API.

O exemplo não realiza revisão visual, edição de candidata existente, OCR, validação matemática geral, gestão de memória, controle de acesso, fila, armazenamento definitivo ou envio de mensagens. Essas funções permanecem na aplicação. Para correções estruturais, corrigir a especificação e renderizar novamente; para edição raster, enviar a candidata escolhida na rota de edição compatível e revisar a preservação da lógica.

### Preservar rótulos e relações com renderização controlada

O renderizador em Python mostra como exportar diagramas com texto e conexões definidos por dados. Não chama a API de imagem. Ele exige Pillow, disponível no ambiente de criação deste pacote.

```bash
python renderizador_referencia.py exemplos/place_ciclo.json exemplos
python renderizador_referencia.py exemplos/matriz_margem_giro.json exemplos
python renderizador_referencia.py exemplos/fluxo_industrial.json exemplos
```

Os layouts atuais são conceituais e usam tela 1200 por 1500. O ciclo aceita três a cinco etapas em um ciclo simples. A matriz exige quatro quadrantes. O fluxo industrial implementa o grafo de controle de qualidade fornecido. Outros grafos industriais precisam de novo layout ou da rota da API. O código rejeita estruturas que o layout não representa, evitando desenhar uma relação diferente silenciosamente.

Os PNGs foram conferidos também em largura próxima de 360 pixels. Os SVGs são fontes vetoriais editáveis. A aparência pode variar conforme as fontes instaladas; os PNGs preservam a aparência final. Os hexadecimais são uma proposta visual, não códigos oficiais certificados da marca. A assinatura tipográfica não substitui o logotipo oficial.

## Semântica e dados

Preservar as etapas P.L.A.C.E.; não chamar margem e giro de BCG; não confundir venda e recebimento nem contribuição e lucro. Não classificar produtos reais sem dados. `conceptual` não contém medidas, `illustrative` marca exemplos e `confirmed` depende de fontes efetivamente verificadas pela aplicação.

Remover nome completo, telefone e outros identificadores desnecessários do contexto enviado ao gerador. Capturas de CRM não fazem parte dos exemplos. As peças devem tratar do negócio e da decisão em discussão.

## Testes

Executar `node --test compilador_visual.test.mjs`. São testes locais do contrato e do executor simulado. Eles não validam a conta OpenAI, o suporte a modelo, custo ou desempenho visual das chamadas reais. A homologação deve usar o conjunto de casos do manual.

## Referências

https://developers.openai.com/api/docs/guides/image-generation

https://developers.openai.com/api/docs/guides/tools-image-generation

https://developers.openai.com/api/docs/guides/image-prompting
