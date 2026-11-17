# Rodar o Oráculo fora do Mac (VPS)

O Oráculo não precisa do Mac: é um processo Node que fala com o CRM pela API, transcreve áudio com whisper (CPU) e gera as respostas pelo `claude`. Precisa de uma VPS Linux (2 vCPU / 4 GB bastam; o whisper "small" usa ~1 GB) e de duas credenciais que só o David tem:

1. **CRM**: `CRM_EMAIL` / `CRM_PASSWORD` em `oraculo/.env` (usuário que assina as mensagens).
2. **Claude**: ou `ANTHROPIC_API_KEY=` no `.env` (recomendado em servidor — cobra por uso, sem navegador), ou `sudo -u oraculo claude auth login` uma vez (abre uma URL; cola o código no terminal; usa a assinatura).

## Opção A — um comando (Ubuntu/Debian, systemd)
```bash
curl -fsSL https://raw.githubusercontent.com/davidvallejr/place2u-sdr-whatsapp/main/deploy/instalar-vps.sh | sudo bash
sudo nano /opt/sdr-whatsapp/oraculo/.env     # CRM_EMAIL, CRM_PASSWORD, SHEET_WEBHOOK_BF, ANTHROPIC_API_KEY (ou claude auth login)
sudo systemctl restart oraculo && journalctl -u oraculo -f
```
Atualizar depois de um push: `cd /opt/sdr-whatsapp && sudo git pull && sudo systemctl restart oraculo`.

## Opção B — Docker
```bash
git clone https://github.com/davidvallejr/place2u-sdr-whatsapp.git && cd place2u-sdr-whatsapp
cp oraculo/.env.example oraculo/.env && nano oraculo/.env
docker compose -f deploy/docker-compose.yml up -d --build
docker logs -f Oráculo-sdr
```

## O que muda em relação ao Mac
- `launchd` → `systemd` (ou Docker `restart: unless-stopped`); kill switch igual: `touch oraculo/PAUSADO`.
- Notas de voz (`oraculo/voz`) ficam desligadas no servidor (modelo pesado; `AUDIO_VOZ=nao`).
- Cards usam a fonte DejaVu (já no instalador).
- Fuso: `TZ=America/Sao_Paulo` no serviço.
- A planilha BF continua via `SHEET_WEBHOOK_BF`; o CRM, via API — nada depende do Chrome.
