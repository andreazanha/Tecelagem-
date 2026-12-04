-- EDIÇÃO LIMITADA: no catálogo só aparece o que o Master PUBLICOU na aba Edição Limitada (mesmo com foto e estoque).
-- A 0249 tinha liberado em bloco tudo o que existia, inclusive ED; sem isto, um ED antigo sem saldo voltaria sozinho
-- quando o estoque chegasse. Tira da lista de liberados todo ED sem decisão "publicado" do Master. Não mexe no Syntech,
-- em códigos, preços, estoque nem fotos.
DELETE FROM catalogo_liberado_ref
 WHERE UPPER(TRIM(ref)) GLOB 'ED[0-9]*'
   AND ref NOT IN (SELECT ref FROM catalogo_ed WHERE estado = 'publicado');
