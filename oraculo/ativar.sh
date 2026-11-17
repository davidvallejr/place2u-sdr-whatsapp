#!/bin/zsh
# Ativa o Oráculo SDR como serviço (launchd). Confere os dois logins antes.
cd "$(dirname "$0")"
PLIST=~/Library/LaunchAgents/br.place2u.oraculo.plist
if ! grep -q '^CRM_EMAIL=.\+' .env 2>/dev/null || ! grep -q '^CRM_PASSWORD=.\+' .env 2>/dev/null; then
  echo "✗ Preencha CRM_EMAIL e CRM_PASSWORD em $(pwd)/.env (abra: open -e .env)"; exit 1; fi
if ! claude auth status 2>/dev/null | grep -qi "logged in\|autenticado\|✓\|email"; then
  echo "✗ O claude do terminal não está logado. Rode: claude auth login"; exit 1; fi
echo "→ testando login no CRM e uma rodada em simulação…"
node oraculo.mjs --simular || { echo "✗ falhou (veja acima)"; exit 1; }
cp br.place2u.oraculo.plist "$PLIST"
launchctl unload "$PLIST" 2>/dev/null; launchctl load "$PLIST" && echo "✓ Oráculo ativo (launchd br.place2u.oraculo). Log: $(pwd)/log/"
echo "   pausar:  touch $(pwd)/PAUSADO   ·  retomar: rm $(pwd)/PAUSADO   ·  parar: launchctl unload $PLIST"
