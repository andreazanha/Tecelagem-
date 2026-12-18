-- FICHA TÉCNICA NOVA (Fase 3) — só tabelas NOVAS (nada existente é alterado ou apagado).
-- Uma ficha por modelo + tipo + tamanho. "dados" guarda o RASCUNHO atual (JSON: geral, producao, materiais, acabamentos, custos).
-- Cada aprovação grava uma foto imutável em ficha_versao; peças e etiquetas passam a apontar para o número da versão usada.
CREATE TABLE IF NOT EXISTS ficha_tecnica (
  id TEXT PRIMARY KEY,
  modelo TEXT NOT NULL,                 -- chave do modelo (regra única da Central: modeloCom)
  nome_modelo TEXT,
  tipo TEXT NOT NULL,                   -- Almofada | Capa | Peseira | Manta | Outros
  tamanho_chave TEXT NOT NULL,          -- tamanho normalizado (ex.: 45X45)
  tamanho TEXT,
  ref_principal TEXT,
  situacao TEXT NOT NULL DEFAULT 'rascunho',   -- rascunho | aprovada
  versao_atual INTEGER NOT NULL DEFAULT 0,     -- última versão APROVADA (0 = nunca aprovada)
  dados TEXT NOT NULL DEFAULT '{}',
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por TEXT,
  atualizado_em TEXT,
  atualizado_por TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ficha_tecnica_chave ON ficha_tecnica(modelo, tipo, tamanho_chave);

-- Referências Syntech que usam a ficha. Vínculo EXPLÍCITO (confirmado por uma pessoa); nunca automático por nome.
CREATE TABLE IF NOT EXISTS ficha_ref (
  ref TEXT NOT NULL,
  tamanho_chave TEXT NOT NULL,
  ficha_id TEXT NOT NULL,
  vinculado_por TEXT,
  vinculado_em TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (ref, tamanho_chave)
);
CREATE INDEX IF NOT EXISTS idx_ficha_ref_ficha ON ficha_ref(ficha_id);

CREATE TABLE IF NOT EXISTS ficha_versao (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ficha_id TEXT NOT NULL,
  versao INTEGER NOT NULL,
  dados TEXT NOT NULL,                  -- foto completa da ficha no momento da aprovação (não muda mais)
  motivo TEXT,
  aprovado_por TEXT,
  aprovado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ficha_versao ON ficha_versao(ficha_id, versao);

CREATE TABLE IF NOT EXISTS ficha_evento (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ficha_id TEXT NOT NULL,
  em TEXT NOT NULL DEFAULT (datetime('now')),
  usuario TEXT,
  acao TEXT NOT NULL,                   -- criada | salva | aprovada | copiada | vinculada | desvinculada
  descricao TEXT,
  antes TEXT,
  depois TEXT,
  motivo TEXT
);
CREATE INDEX IF NOT EXISTS idx_ficha_evento_ficha ON ficha_evento(ficha_id, id);
