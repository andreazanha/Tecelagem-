-- Encaixe da foto no quadrado do catálogo: guarda o ajuste (ampliação e posição) feito no painel, para reabrir.
-- O arquivo original (url) não muda; só as cópias de exibição (media e mini) são recortadas.
ALTER TABLE loja_midia ADD COLUMN enq TEXT;
