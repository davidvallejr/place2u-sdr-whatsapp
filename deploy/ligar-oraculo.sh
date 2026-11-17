#!/bin/bash
# Liga o Oráculo nesta VPS com segurança: confere credenciais, reconstrói a memória pelo CRM, simula e só então liga.
# Uso (root): bash /opt/sdr-whatsapp/deploy/ligar-oraculo.sh [--corte ISO]
set -e
R=/opt/sdr-whatsapp/oraculo; cd "$R"
v() { grep -E "^$1=" .env | head -1 | cut -d= -f2-; }
[ -n "$(v CRM_EMAIL)" ] && [ -n "$(v CRM_PASSWORD)" ] || { echo "✗ falta CRM_EMAIL / CRM_PASSWORD em $R/.env"; exit 1; }
echo "1/5 Claude para o usuário Oráculo…"
set -a; . "$R/claude.env"; set +a
sudo -u oraculo -H env ANTHROPIC_API_KEY="$ANTHROPIC_API_KEY" claude -p "responda só: ok" --model haiku 2>&1 | grep -qi ok || { echo "✗ o claude não respondeu: ponha ANTHROPIC_API_KEY em $R/claude.env ou rode: sudo -u oraculo -H claude auth login"; exit 1; }
if [ -f estado.json ]; then echo "2-3/5 estado.json já existe: mantido (reconstrução pulada)"; else
echo "2/5 Reconstruindo a memória pelo CRM (simulação)…"; sudo -u oraculo -H node reconstruir-estado.mjs "$@"
echo "3/5 Gravando…"; sudo -u oraculo -H node reconstruir-estado.mjs --aplicar "$@"; fi
echo "4/5 Saúde dos números e do risco…"
sudo -u oraculo -H node oraculo.mjs --saude | head -40
echo "   abordagem fria pausada por 24 h (volta sozinha): primeiro o Oráculo responde quem está esperando."
date -u -d '+24 hours' +%Y-%m-%dT%H:%M:%SZ > PAUSADO-ABORDAGEM; chown oraculo:oraculo PAUSADO-ABORDAGEM
echo "5/5 Ligando…"
systemctl enable --now oraculo && sleep 20 && journalctl -u oraculo -n 25 --no-pager
