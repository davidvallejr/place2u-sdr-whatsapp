#!/bin/bash
# Grava chaves e links no .env do Oráculo SEM mostrar na tela e SEM passar pelo chat.
# Uso: ./configurar-segredo.sh NOME [NOME ...]      ex.: ./configurar-segredo.sh ACTIVECAMPAIGN_URL ACTIVECAMPAIGN_KEY
# Nomes que terminam em KEY, TOKEN, SECRET ou PASSWORD ficam ocultos enquanto você cola.
cd "$(dirname "$0")" || exit 1
[ $# -eq 0 ] && { echo "uso: $0 NOME_DA_VARIAVEL [OUTRA ...]"; exit 1; }
touch .env
for VAR in "$@"; do
  case "$VAR" in
    *KEY|*TOKEN|*SECRET|*PASSWORD) printf "Cole o valor de %s e aperte Enter (não aparece na tela): " "$VAR"; read -rs VAL; echo ;;
    *) printf "Cole o valor de %s e aperte Enter: " "$VAR"; read -r VAL ;;
  esac
  VAL="${VAL//[$'\r\n ']/}"   # tira espaços e quebras de linha coladas sem querer
  if [ -z "$VAL" ]; then echo "  vazio: $VAR não foi alterado"; continue; fi
  grep -v "^${VAR}=" .env > .env.tmp || true
  printf '%s=%s\n' "$VAR" "$VAL" >> .env.tmp
  mv .env.tmp .env && chmod 600 .env
  echo "  ✓ $VAR gravado no .env (${#VAL} caracteres)"
done
echo "Pronto. Avise o Claude que terminou."
