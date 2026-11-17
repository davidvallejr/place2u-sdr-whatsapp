// Tabela única de rotas: o servidor registra as telas daqui e a barra lateral é desenhada daqui.
// post: true libera POST de formulário na rota (só a tela Alimentar).
export const GRUPOS = ['Principal', 'Detalhes da Central', 'Operação', 'Comercial', 'Direção', 'Empresa'];
/** Só o grupo Principal fica à vista no menu; os outros ficam em "Aprofundar" (recolhido, abre sozinho quando a tela atual está lá). */
export const GRUPO_PRINCIPAL = 'Principal';
export const ROTAS = [
  { rota: '/', titulo: 'Início', grupo: 'Principal', icone: 'casa', arquivo: 'telas/central.mjs' },
  { rota: '/central/agenda', titulo: 'Agenda', grupo: 'Principal', icone: 'calendario', arquivo: 'telas/central-agenda.mjs' },
  { rota: '/central/reunioes', titulo: 'Reuniões', grupo: 'Detalhes da Central', icone: 'lista', arquivo: 'telas/central-reunioes.mjs' },
  { rota: '/central/mentor', titulo: 'Mentor de negociação', grupo: 'Detalhes da Central', icone: 'bussola', arquivo: 'telas/central-mentor.mjs', post: true },
  { rota: '/central/comparativo', titulo: 'Oráculo × SDR humana', grupo: 'Detalhes da Central', icone: 'grafico', arquivo: 'telas/central-comparativo.mjs' },
  { rota: '/central/ligacoes', titulo: 'Ligações pedidas', grupo: 'Detalhes da Central', icone: 'pessoas', arquivo: 'telas/central-ligacoes.mjs' },
  { rota: '/central/auditoria', titulo: 'Auditoria das conversas', grupo: 'Detalhes da Central', icone: 'lupa', arquivo: 'telas/central-auditoria.mjs', post: true },
  { rota: '/central/duvidas', titulo: 'Dúvidas sem resposta', grupo: 'Detalhes da Central', icone: 'livro', arquivo: 'telas/central-duvidas.mjs', post: true },
  { rota: '/central/funil', titulo: 'Funil por etapa', grupo: 'Detalhes da Central', icone: 'funil', arquivo: 'telas/central-funil.mjs' },
  { rota: '/central/david', titulo: 'Resultados', grupo: 'Principal', icone: 'raio', arquivo: 'telas/central-david.mjs' },
  { rota: '/central/inteligencia', titulo: 'Inteligência', grupo: 'Principal', icone: 'pulso', arquivo: 'telas/central-inteligencia.mjs' },
  { rota: '/visao-geral', titulo: 'Visão geral do Oráculo', grupo: 'Operação', icone: 'pulso', arquivo: 'telas/visao-geral.mjs' },
  { rota: '/atendimento', titulo: 'Atendimento 24/7', grupo: 'Operação', icone: 'chat', arquivo: 'telas/atendimento.mjs' },
  { rota: '/qualificacao', titulo: 'Qualificação (ICP)', grupo: 'Operação', icone: 'alvo', arquivo: 'telas/qualificacao.mjs' },
  { rota: '/objecoes', titulo: 'Objeções', grupo: 'Operação', icone: 'escudo', arquivo: 'telas/objecoes.mjs' },
  { rota: '/agenda', titulo: 'Agendamentos', grupo: 'Operação', icone: 'calendario', arquivo: 'telas/agenda.mjs' },
  { rota: '/crm', titulo: 'Integração CRM', grupo: 'Operação', icone: 'crm', arquivo: 'telas/crm.mjs' },
  { rota: '/pipeline', titulo: 'Pipeline Review', grupo: 'Comercial', icone: 'funil', arquivo: 'telas/pipeline.mjs' },
  { rota: '/vendas', titulo: 'Vendas e pagamentos', grupo: 'Comercial', icone: 'cartao', arquivo: 'telas/vendas.mjs' },
  { rota: '/abordagem', titulo: 'Abordagem ativa', grupo: 'Comercial', icone: 'enviar', arquivo: 'telas/abordagem.mjs' },
  { rota: '/email', titulo: 'E-mail marketing', grupo: 'Comercial', icone: 'email', arquivo: 'telas/email.mjs' },
  { rota: '/reengajamento', titulo: 'Reengajamento', grupo: 'Comercial', icone: 'voltar', arquivo: 'telas/reengajamento.mjs' },
  { rota: '/clientes', titulo: 'Base de clientes', grupo: 'Comercial', icone: 'pessoas', arquivo: 'telas/clientes.mjs' },
  { rota: '/plano', titulo: 'Plano diretor', grupo: 'Direção', icone: 'bussola', arquivo: 'telas/plano.mjs' },
  { rota: '/modulos', titulo: 'Módulos', grupo: 'Direção', icone: 'blocos', arquivo: 'telas/modulos.mjs' },
  { rota: '/anti-bombardeio', titulo: 'Anti-bombardeio', grupo: 'Direção', icone: 'escudo-alerta', arquivo: 'telas/anti-bombardeio.mjs' },
  { rota: '/reguas', titulo: 'Réguas e follow-ups', grupo: 'Direção', icone: 'ciclo', arquivo: 'telas/reguas.mjs' },
  { rota: '/indicadores', titulo: 'Indicadores', grupo: 'Direção', icone: 'grafico', arquivo: 'telas/indicadores.mjs' },
  { rota: '/pendencias', titulo: 'Pendências', grupo: 'Direção', icone: 'lista', arquivo: 'telas/pendencias.mjs' },
  { rota: '/alimentar', titulo: 'Alimentar dados', grupo: 'Empresa', icone: 'mais', arquivo: 'telas/alimentar.mjs', post: true },
  { rota: '/playbooks', titulo: 'Playbooks e produtos', grupo: 'Empresa', icone: 'livro', arquivo: 'telas/playbooks.mjs' },
  { rota: '/saude', titulo: 'Saúde do Oráculo', grupo: 'Empresa', icone: 'pulso', arquivo: 'telas/saude.mjs' },
];
/** Nome curto da tela (do arquivo): 'visao-geral', 'atendimento'... Usado para public/telas/<nome>.css e .js. */
export const nomeDaTela = r => r.arquivo.replace(/^telas\//, '').replace(/\.mjs$/, '');
