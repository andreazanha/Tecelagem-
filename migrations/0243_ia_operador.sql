-- USUÁRIO IA (operador automatizado) — políticas por operação, fila de aprovação, auditoria e
-- proteção contra duplicidade. Aditivo e seguro: sem usuário IA, nada muda no sistema.
ALTER TABLE usuarios ADD COLUMN ia INTEGER NOT NULL DEFAULT 0;

-- O que a IA pode fazer: modo = livre | aprovacao | bloqueado. 'padrao' casa o começo do caminho
-- (ex.: /api/pedidos); metodo '*' vale p/ qualquer método. Vence a regra mais específica (padrao mais longo).
CREATE TABLE IF NOT EXISTS ia_politicas (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  metodo    TEXT NOT NULL DEFAULT '*',
  padrao    TEXT NOT NULL,
  modo      TEXT NOT NULL DEFAULT 'bloqueado',
  nota      TEXT,
  UNIQUE (metodo, padrao)
);
-- Aprovações: a IA pede, o administrador decide; a aprovação vale UMA vez, p/ a mesma chamada.
CREATE TABLE IF NOT EXISTS ia_aprovacoes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id  TEXT NOT NULL,
  metodo      TEXT NOT NULL,
  caminho     TEXT NOT NULL,
  corpo_hash  TEXT NOT NULL,
  corpo       TEXT,
  status      TEXT NOT NULL DEFAULT 'pendente',   -- pendente | aprovada | recusada | usada
  criado_em   TEXT NOT NULL DEFAULT (datetime('now')),
  decidido_por TEXT,
  decidido_em TEXT,
  usado_em    TEXT
);
CREATE INDEX IF NOT EXISTS idx_iaaprov_status ON ia_aprovacoes(status, criado_em);
-- Histórico de TUDO que a IA fez (ou tentou).
CREATE TABLE IF NOT EXISTS ia_auditoria (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  em          TEXT NOT NULL DEFAULT (datetime('now')),
  usuario_id  TEXT NOT NULL,
  metodo      TEXT NOT NULL,
  caminho     TEXT NOT NULL,
  modo        TEXT,
  status      INTEGER,
  corpo       TEXT,
  aprovacao_id INTEGER,
  idem        TEXT,
  ms          INTEGER
);
CREATE INDEX IF NOT EXISTS idx_iaaud_em ON ia_auditoria(em);
-- Proteção contra duplicidade: a mesma Idempotency-Key devolve a resposta guardada.
CREATE TABLE IF NOT EXISTS ia_idempotencia (
  chave       TEXT NOT NULL,
  usuario_id  TEXT NOT NULL,
  metodo      TEXT NOT NULL,
  caminho     TEXT NOT NULL,
  status      INTEGER,
  resposta    TEXT,
  criado_em   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (usuario_id, chave)
);

-- Regras iniciais (conservadoras): leitura livre; as operações prioritárias pedem APROVAÇÃO;
-- todo o resto de escrita fica BLOQUEADO. O administrador ajusta na tela de Acessos.
INSERT OR IGNORE INTO ia_politicas (metodo, padrao, modo, nota) VALUES
 ('GET','/api/','livre','consultas'),
 ('*','/api/usuarios','bloqueado','contas e senhas: nunca pela IA'),
 ('*','/api/ia','bloqueado','configuração da IA: só o administrador'),
 ('GET','/api/integracao','bloqueado','dados da ponte/segredos'),
 ('*','/api/integracao','aprovacao','Syntech: só com autorização'),
 ('POST','/api/pedidos','aprovacao','criar pedido'),
 ('POST','/api/produtos','aprovacao','cadastrar produto'),
 ('PUT','/api/produtos','aprovacao','atualizar produto/preço'),
 ('PATCH','/api/produtos','aprovacao','atualizar produto/preço'),
 ('POST','/api/modelos','aprovacao','cadastrar modelo'),
 ('POST','/api/cores','aprovacao','cadastrar cor'),
 ('POST','/api/tamanhos','aprovacao','cadastrar tamanho'),
 ('POST','/api/romaneios','aprovacao','gerar romaneio'),
 ('POST','/api/producao','aprovacao','movimentar produção'),
 ('POST','/api/expedicao','aprovacao','expedição/estoque'),
 ('POST','/api/materiais','aprovacao','cadastro/entrada de material'),
 ('POST','/api/insumos','aprovacao','cadastro/entrada de insumo'),
 ('PUT','/api/materiais','aprovacao','atualizar material'),
 ('PUT','/api/insumos','aprovacao','atualizar insumo'),
 ('GET','/api/atendimento','bloqueado','conversas de clientes: privacidade'),
 ('GET','/api/assistente','bloqueado','assistente interno'),
 ('GET','/api/push','bloqueado','notificações');
