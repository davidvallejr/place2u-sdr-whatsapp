# E-mail de Black Friday para os perdidos (todos os funis)

Fluxo: CRM (negócios `lost` com e-mail, sem negócio aberto/ganho hoje) → `perdidos.json` com o recorte da oferta → ActiveCampaign (contato + campo EMPRESA + tag `bf2026-perdido-rX` + lista por lote) → campanhas agendadas em lotes de 150 a cada 40 min, seg–sex 9–18h (SP) → o lead clica em "Me chama no WhatsApp" (David Pessoal) → o Oráculo reconhece que ele veio do e-mail (`leadDoEmailBF`), confirma a condição pelo nome e agenda.

- `enviar.mjs --montar` remonta a base; `--previa` grava `previa-R*.html`; sem flag sincroniza e agenda (idempotente, estado em `estado.json`).
- Serviço: `br.place2u.emailbf` (launchd, a cada 30 min). Enquanto `AC_URL`/`AC_API_KEY` estiverem vazios em `email-bf/.env`, só registra `aguardando_chave_ac`.
- Ofertas por recorte em `recortes.json` (sem valor em reais, nunca). Regra: concorrência → R5; não viu valor/objeção → R6; orçamento → R1/R2/R3 pelo valor da proposta; timing/sumiu/desistiu → R6 (prova sem risco).
- Proteção do número: o e-mail nunca dispara WhatsApp; só o lead inicia. Lotes de 150 evitam enxurrada de respostas no mesmo minuto.
