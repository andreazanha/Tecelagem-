-- =====================================================================
-- Big Tricot Financeiro — migração inicial.
-- Banco PRÓPRIO (Cloudflare D1 / SQLite). Começa pelo CONTAS A PAGAR,
-- com a base já preparada pra crescer (contas bancárias, categorias,
-- credores). Datas em TEXTO ISO (YYYY-MM-DD) ou datetime('now').
-- Valores em REAL (reais, 2 casas). IDs em TEXTO (gerados no app).
-- =====================================================================

-- Configurações chave/valor (empresa, flags, etc.).
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT
);

-- A empresa (uma só: Big Tricot). Linha única id=1.
CREATE TABLE IF NOT EXISTS empresa (
  id        INTEGER PRIMARY KEY CHECK (id = 1),
  nome      TEXT NOT NULL DEFAULT 'Big Tricot',
  cnpj      TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Usuários da equipe (acesso ao sistema). Senha = hash PBKDF2 (nunca texto puro).
CREATE TABLE IF NOT EXISTS usuarios (
  id         TEXT PRIMARY KEY,
  nome       TEXT NOT NULL,
  usuario    TEXT NOT NULL UNIQUE,
  senha      TEXT,                 -- hash PBKDF2 "pbkdf2$...". NULL = sem senha definida.
  admin      INTEGER NOT NULL DEFAULT 0,
  bloqueado  INTEGER NOT NULL DEFAULT 0,
  criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Sessões (crachá). Token aleatório, confere no servidor a cada request.
CREATE TABLE IF NOT EXISTS sessoes (
  token      TEXT PRIMARY KEY,
  usuario_id TEXT NOT NULL,
  criado_em  TEXT NOT NULL DEFAULT (datetime('now')),
  expira_em  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessoes_usuario ON sessoes(usuario_id);

-- Contas bancárias (saldo bancário — base pra fluxo de caixa). Saldo mantido no app.
CREATE TABLE IF NOT EXISTS contas_bancarias (
  id            TEXT PRIMARY KEY,
  nome          TEXT NOT NULL,      -- apelido ("Sicoob CC", "Caixa", "Itaú")
  banco         TEXT,
  agencia       TEXT,
  numero        TEXT,
  saldo_inicial REAL NOT NULL DEFAULT 0,
  saldo_atual   REAL NOT NULL DEFAULT 0,
  ativo         INTEGER NOT NULL DEFAULT 1,
  ordem         INTEGER NOT NULL DEFAULT 0,
  criado_em     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Categorias de despesa (classificação do contas a pagar).
CREATE TABLE IF NOT EXISTS categorias (
  id    TEXT PRIMARY KEY,
  nome  TEXT NOT NULL,
  tipo  TEXT NOT NULL DEFAULT 'pagar',   -- 'pagar' (deixa pronto p/ 'receber' no futuro)
  ativo INTEGER NOT NULL DEFAULT 1,
  ordem INTEGER NOT NULL DEFAULT 0
);

-- Credores / fornecedores (quem a gente paga).
CREATE TABLE IF NOT EXISTS credores (
  id         TEXT PRIMARY KEY,
  nome       TEXT NOT NULL,
  documento  TEXT,                 -- CNPJ/CPF (opcional)
  tipo       TEXT,                 -- fornecedor, imposto, funcionário, banco, serviço...
  observacao TEXT,
  ativo      INTEGER NOT NULL DEFAULT 1,
  criado_em  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- CONTAS A PAGAR (o coração deste primeiro módulo).
-- Uma linha = uma parcela/título a pagar. Parcelamento gera várias linhas
-- ligadas por grupo_id (parcela_num/parcela_total).
CREATE TABLE IF NOT EXISTS contas_pagar (
  id             TEXT PRIMARY KEY,
  descricao      TEXT NOT NULL,
  credor_id      TEXT,
  credor_nome    TEXT,             -- retrato do nome (não muda se editarem o cadastro)
  categoria_id   TEXT,
  categoria_nome TEXT,             -- retrato
  documento      TEXT,             -- nº da nota/boleto/recibo
  valor          REAL NOT NULL DEFAULT 0,  -- valor original da parcela
  valor_pago     REAL NOT NULL DEFAULT 0,  -- soma dos pagamentos (cache)
  vencimento     TEXT NOT NULL,            -- YYYY-MM-DD
  competencia    TEXT,                     -- YYYY-MM (mês de referência)
  status         TEXT NOT NULL DEFAULT 'aberta', -- aberta | parcial | paga | cancelada
  parcela_num    INTEGER NOT NULL DEFAULT 1,
  parcela_total  INTEGER NOT NULL DEFAULT 1,
  grupo_id       TEXT,             -- liga as parcelas do mesmo lançamento
  conta_bancaria_id TEXT,          -- conta prevista pra pagar (opcional)
  observacao     TEXT,
  criado_em      TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por     TEXT,
  atualizado_em  TEXT
);
CREATE INDEX IF NOT EXISTS idx_cp_venc   ON contas_pagar(vencimento);
CREATE INDEX IF NOT EXISTS idx_cp_status ON contas_pagar(status);
CREATE INDEX IF NOT EXISTS idx_cp_credor ON contas_pagar(credor_id);
CREATE INDEX IF NOT EXISTS idx_cp_grupo  ON contas_pagar(grupo_id);

-- Pagamentos efetuados (permite baixa parcial, juros e desconto; trilha).
CREATE TABLE IF NOT EXISTS conta_pagamentos (
  id                TEXT PRIMARY KEY,
  conta_id          TEXT NOT NULL,
  valor             REAL NOT NULL DEFAULT 0,  -- valor efetivamente pago (líquido do que saiu do caixa)
  juros             REAL NOT NULL DEFAULT 0,  -- juros/multa pagos a mais
  desconto          REAL NOT NULL DEFAULT 0,  -- desconto obtido
  data_pagamento    TEXT NOT NULL,            -- YYYY-MM-DD
  conta_bancaria_id TEXT,
  forma             TEXT,                     -- PIX, boleto, dinheiro, transferência...
  observacao        TEXT,
  criado_em         TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por        TEXT
);
CREATE INDEX IF NOT EXISTS idx_pag_conta ON conta_pagamentos(conta_id);

-- Empresa padrão.
INSERT OR IGNORE INTO empresa (id, nome) VALUES (1, 'Big Tricot');

-- Categorias iniciais comuns (o André pode editar/adicionar depois).
INSERT OR IGNORE INTO categorias (id, nome, ordem) VALUES
  ('cat-fornecedores', 'Fornecedores', 1),
  ('cat-insumos',      'Insumos / Matéria-prima', 2),
  ('cat-folha',        'Folha / Salários', 3),
  ('cat-impostos',     'Impostos', 4),
  ('cat-energia',      'Energia / Água / Telefone', 5),
  ('cat-aluguel',      'Aluguel', 6),
  ('cat-financeiro',   'Financeiro / Juros', 7),
  ('cat-outras',       'Outras despesas', 99);
