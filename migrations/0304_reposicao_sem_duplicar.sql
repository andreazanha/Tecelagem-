-- Sem duplicar: lote reservado pela ponte e uma chave única para cada operação que movimenta estoque.
ALTER TABLE reposicao_lancamentos ADD COLUMN enviado_ponte_em TEXT;
CREATE TABLE IF NOT EXISTS chaves_operacao (chave TEXT PRIMARY KEY, criado_em TEXT NOT NULL DEFAULT (datetime('now')), resposta TEXT);

-- Garantias do próprio banco (valem para qualquer caminho):
-- um pedido não tem duas baixas ativas do mesmo material
CREATE TRIGGER IF NOT EXISTS trg_baixa_pedido_unica BEFORE INSERT ON material_mov
WHEN NEW.motivo = 'pedido' AND NEW.estornado = 0 AND NEW.pedido_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM material_mov m WHERE m.pedido_id = NEW.pedido_id AND m.motivo = NEW.motivo AND m.estornado = 0 AND m.material_id = NEW.material_id AND COALESCE(m.fonte,'') = COALESCE(NEW.fonte,''))
BEGIN SELECT RAISE(ABORT, 'baixa_ja_feita'); END;
-- os insumos de uma entrada só saem uma vez
CREATE TRIGGER IF NOT EXISTS trg_insumos_baixados_uma_vez BEFORE UPDATE OF insumos_baixados ON produto_mov
WHEN OLD.insumos_baixados = 1 AND NEW.insumos_baixados = 1
BEGIN SELECT RAISE(ABORT, 'insumos_ja_baixados'); END;
