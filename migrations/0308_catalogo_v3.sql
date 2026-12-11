-- Gestão de Catálogos (V3). Cada assunto fica separado: coleção (categoria), linha (em linha / fora de linha),
-- visibilidade (produto_visibilidade, já existe) e autorização de venda (catalogo_liberacao + catalogo_restricao_cliente).
-- A disponibilidade (pronta entrega × sob encomenda) NÃO é gravada: sai do código do produto.
-- Chave = número do modelo ("1078"; Edição Limitada "ed1012") ou o código do Syntech em minúsculas.
CREATE TABLE IF NOT EXISTS catalogo_situacao (
  chave TEXT PRIMARY KEY,
  categoria TEXT NOT NULL DEFAULT 'atual',   -- atual | classico | outlet
  linha TEXT,                                -- NULL = segue o modelo; em_linha | fora_de_linha
  por TEXT, em TEXT
);
-- Próxima coleção preparada em rascunho: nada muda no catálogo até publicar.
CREATE TABLE IF NOT EXISTS catalogo_rascunho (
  chave TEXT PRIMARY KEY, categoria TEXT, linha TEXT, por TEXT, em TEXT
);
CREATE TABLE IF NOT EXISTS catalogo_publicacao (
  id INTEGER PRIMARY KEY AUTOINCREMENT, em TEXT, por TEXT, n INTEGER, antes TEXT, desfeita_em TEXT
);
-- Liberações especiais. Linha nunca é apagada (é o histórico).
CREATE TABLE IF NOT EXISTS catalogo_liberacao (
  id TEXT PRIMARY KEY,
  alvo TEXT NOT NULL,          -- modelo | codigo
  chave TEXT NOT NULL,
  para TEXT NOT NULL,          -- representante | rep_cliente | cliente
  rep_id TEXT, cliente_id TEXT,
  modo TEXT NOT NULL,          -- ver | comprar
  validade TEXT,               -- AAAA-MM-DD (último dia válido) ou NULL
  motivo TEXT,
  criado_em TEXT NOT NULL, criado_por TEXT,
  revogado_em TEXT, revogado_por TEXT
);
CREATE INDEX IF NOT EXISTS idx_catalogo_liberacao_rep ON catalogo_liberacao (rep_id);
CREATE INDEX IF NOT EXISTS idx_catalogo_liberacao_cli ON catalogo_liberacao (cliente_id);

-- Fora de linha: item vendido do estoque (não vira produção). Decidido no fechamento do pedido.
ALTER TABLE pedido_itens ADD COLUMN de_estoque INTEGER;
