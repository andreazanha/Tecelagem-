-- Central de Produtos: cada modelo usa UM tipo de fio (cadastro atual tipos_fio, que já tem o preço por kg).
-- Só guarda o vínculo; nenhum cadastro existente é alterado.
ALTER TABLE central_modelo ADD COLUMN fio_id TEXT;
