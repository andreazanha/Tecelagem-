-- Portal do representante: pedidos do cliente aguardam a conferencia do rep antes de ir a Big.
ALTER TABLE pedidos ADD COLUMN rep_resp_id TEXT;          -- representante responsavel pela conferencia
ALTER TABLE pedidos ADD COLUMN rep_conf_fase TEXT;        -- 'aguardando' | 'conferindo' (enquanto erp_sync_status='conferencia')
ALTER TABLE pedidos ADD COLUMN rep_conf_em TEXT;          -- quando o rep confirmou e enviou a Big
ALTER TABLE pedidos ADD COLUMN rep_aviso_em TEXT;         -- carimbo do aviso ao rep (evita aviso duplicado)
ALTER TABLE pedidos ADD COLUMN reserva_perdida_em TEXT;   -- a reserva venceu durante a conferencia
-- Codigo curto e publico do link de catalogo do representante (nao revela dados pessoais).
ALTER TABLE representantes ADD COLUMN link_codigo TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_rep_link_codigo ON representantes (link_codigo) WHERE link_codigo IS NOT NULL;
-- Visibilidade comercial LOCAL do produto (a sincronizacao com o Syntech NAO mexe aqui).
-- visibilidade: 'publico' (aparece) | 'exclusivo' | 'private_label' | 'interno' (nao aparece nos catalogos externos).
CREATE TABLE IF NOT EXISTS produto_visibilidade (
  ref           TEXT PRIMARY KEY,                -- codigo do produto (ou codigo-pai sem a letra final)
  visibilidade  TEXT NOT NULL DEFAULT 'publico',
  obs           TEXT,
  atualizado_em TEXT DEFAULT (datetime('now'))
);
