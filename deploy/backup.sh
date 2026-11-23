#!/bin/bash
# Backup do que NÃO está no GitHub: memória e configuração do Oráculo e do painel.
# Local: /var/backups/place2u/AAAA-MM-DD_HHMM.tgz (14 dias). Fora do servidor: 1x por dia, cifrado (AES-256, gpg)
# no branch "backup-cifrado" do próprio repositório privado (só a cópia mais recente; o histórico fica no servidor).
# Senha da cifra: /root/.config/place2u-backup.senha (guarde uma cópia FORA do servidor: sem ela o backup não abre).
# Restaurar: gpg -d --batch --passphrase-file SENHA place2u.tgz.gpg | tar xzf - -C /
# Uso (root): bash backup.sh [--fora-agora]
set -euo pipefail
BASE=/opt/sdr-whatsapp; DEST=/var/backups/place2u; SENHA=/root/.config/place2u-backup.senha
mkdir -p "$DEST"; chmod 700 "$DEST"
[ -s "$SENHA" ] || { umask 077; openssl rand -base64 33 > "$SENHA"; }
ARQ="$DEST/$(date +%Y-%m-%d_%H%M).tgz"
cd /
LISTA=()
for p in "$BASE"/oraculo/.env "$BASE"/oraculo/claude.env "$BASE"/oraculo/estado*.json "$BASE"/oraculo/aprendizados.* "$BASE"/oraculo/merovingio.json "$BASE"/oraculo/agenda-google.json "$BASE"/oraculo/conhecimento-time.jsonl "$BASE"/oraculo/conhecimento-pendente.jsonl "$BASE"/oraculo/bateria-resultado.json "$BASE"/oraculo/embeddings.json "$BASE"/oraculo/participacao.json "$BASE"/oraculo/conhecimento/cases-oficiais.json "$BASE"/oraculo/agendamentos.md \
         "$BASE"/oraculo/risco.md "$BASE"/oraculo/avisos-vendedor.json "$BASE"/oraculo/pedidos "$BASE"/oraculo/planilha-pendente.jsonl "$BASE"/oraculo/PAUSADO* \
         "$BASE"/oraculo/log "$BASE"/painel/dados "$BASE"/email-bf/.env "$BASE"/email-bf/estado.json "$BASE"/email-bf/perdidos.json \
         /etc/place2u-painel.env /etc/systemd/system/oraculo.service /etc/systemd/system/place2u-painel.service /etc/systemd/system/place2u-backup.*; do
  [ -e "$p" ] && LISTA+=("${p#/}")
done
umask 077; tar czf "$ARQ" "${LISTA[@]}"
find "$DEST" -maxdepth 1 -name '*.tgz' -mtime +14 -delete
echo "local: $ARQ ($(du -h "$ARQ" | cut -f1), ${#LISTA[@]} itens)"

# fora do servidor: no máximo 1x a cada 20 h (ou --fora-agora)
MARCA="$DEST/.ultimo-envio"
if [ "${1:-}" = "--fora-agora" ] || [ ! -f "$MARCA" ] || [ $(( $(date +%s) - $(stat -c %Y "$MARCA") )) -gt 72000 ]; then
  G="$DEST/git"
  if [ ! -d "$G/.git" ]; then git init -q "$G"; git -C "$G" remote add origin "$(git -C "$BASE" remote get-url origin)"; fi
  gpg --batch --yes --symmetric --cipher-algo AES256 --passphrase-file "$SENHA" -o "$G/place2u.tgz.gpg" "$ARQ"
  printf 'Backup cifrado do oraculo/painel Place2u (%s). Abrir: gpg -d --batch --passphrase-file SENHA place2u.tgz.gpg | tar xzf - -C /\n' "$(date -Iseconds)" > "$G/LEIA.txt"
  cd "$G"; git checkout -q --orphan tmp 2>/dev/null || git checkout -q tmp; git add -A
  git -c user.name="Backup Place2u" -c user.email="david@place2u.com.br" commit -q -m "backup cifrado $(date +%Y-%m-%d_%H%M)"
  git branch -M backup-cifrado; git push -q -f origin backup-cifrado
  touch "$MARCA"; echo "fora do servidor: enviado ao branch backup-cifrado"
fi
