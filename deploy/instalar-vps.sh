#!/bin/bash
# Instala o Oráculo SDR numa VPS Ubuntu/Debian em um comando (sem Docker). Rode como root:
#   curl -fsSL https://raw.githubusercontent.com/davidvallejr/place2u-sdr-whatsapp/main/deploy/instalar-vps.sh | bash
# Depois: edite /opt/sdr-whatsapp/oraculo/.env, faça `sudo -u oraculo claude auth login` (ou ANTHROPIC_API_KEY no .env) e `systemctl restart oraculo`.
set -e
REPO=https://github.com/davidvallejr/place2u-sdr-whatsapp.git
apt-get update -qq && apt-get install -y -qq git python3 python3-venv python3-pip fonts-dejavu-core ca-certificates curl
command -v node >/dev/null && node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y -qq nodejs; }
id oraculo >/dev/null 2>&1 || useradd -r -m -s /bin/bash oraculo
if [ -d /opt/sdr-whatsapp/.git ]; then git -C /opt/sdr-whatsapp pull -q; else git clone -q "$REPO" /opt/sdr-whatsapp; fi
cd /opt/sdr-whatsapp && npm ci --omit=dev -s
python3 -m venv inbox/venv && inbox/venv/bin/pip install -q faster-whisper pillow
npm install -g -s @anthropic-ai/claude-code
[ -f oraculo/.env ] || cp oraculo/.env.example oraculo/.env
chown -R oraculo:oraculo /opt/sdr-whatsapp
cp deploy/oraculo.service /etc/systemd/system/oraculo.service && systemctl daemon-reload && systemctl enable oraculo >/dev/null
echo "✓ instalado em /opt/sdr-whatsapp. Falta: (1) nano /opt/sdr-whatsapp/oraculo/.env  (2) sudo -u oraculo claude auth login  OU  ANTHROPIC_API_KEY no .env  (3) systemctl restart oraculo && journalctl -u oraculo -f"
