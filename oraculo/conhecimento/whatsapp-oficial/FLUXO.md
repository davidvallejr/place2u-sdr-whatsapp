# WhatsApp API oficial · mensagens pré-moldadas

Regra da Meta que define o desenho:
- **Fora da janela de 24 h** (primeiro contato, ou lead em silêncio há mais de 24 h): só **modelo aprovado** (`modelos-meta.json`).
- **Depois que o cliente responde** (janela aberta por 24 h): texto livre, **botões** (até 3) e **listas** (até 10 opções) (`estruturas-janela.json`).

## O caminho do lead

```
D0  modelo p2u_abertura_v1 ............ [Quero ver] [Agora não]
      │ Quero ver                          │ Agora não
      ▼                                    ▼
    jan_canal (lista: onde vende)        jan_agora_nao [Daqui 1 semana] [Mês que vem] [Não tenho interesse]
      ▼                                    → pausa 7 ou 30 dias · ou saída da lista (opt-out)
    jan_faturamento (lista: faixa)       → grava "Objeção" no CRM
      ▼
    jan_dor (lista: o que trava)
      ▼
    jan_valor (Oráculo: ideia prática + 1 case do nicho + imagem/carrossel do framework)
      ▼
    jan_convite [Hoje 17h] [Amanhã 10h] [Outro horário]
      ▼
    agenda → modelo p2u_reuniao_confirmada → p2u_reuniao_lembrete (no dia) → p2u_reuniao_falta (se não vier)
```

Cada toque já **preenche o CRM** com os mesmos valores das opções dos campos:
"Já vende nos marketplaces? Se sim, quais?", "Faturamento mensal?", "DOR" e "Objeção".
Se o lead escrever em vez de tocar no botão, o Oráculo responde normalmente e usa a estrutura como roteiro.

## Régua de quem sumiu (fora da janela → modelos)
| Dia | Modelo | Botões → para onde vai |
|---|---|---|
| D1 | p2u_retomada_d1 | Ver horários → convite · Tenho uma dúvida → dúvida · Agora não |
| D3 | p2u_retomada_d3_horarios | Primeiro/Segundo horário → agenda · Outro horário → convite |
| D5 | p2u_retomada_d5_case | Quero entender → diagnóstico · Agora não |
| D8 | p2u_retomada_d8_dica | Quero → convite · Agora não |
| D12 | p2u_retomada_d12_porta_aberta | Quero retomar → diagnóstico |

## Comandos
- Validar tudo (regras da Meta, ligações, valores do CRM): `node oficial.mjs --autoteste`
- Ver os modelos preenchidos: `node oraculo.mjs --modelos-meta`
- Enviar para aprovação (precisa META_WABA_ID e META_TOKEN no .env): `node oraculo.mjs --modelos-meta --confirmar`

## Observações
- O número cadastrado hoje (+1 555 382-6028) é o **número de teste** da Meta: só manda para até 5 números verificados. Para leads reais, registrar um número brasileiro na API.
- Modelos de MARKETING podem ser cobrados por conversa e a Meta limita o envio para quem não interage; UTILITY (confirmação, lembrete) é mais barato e entrega melhor.
