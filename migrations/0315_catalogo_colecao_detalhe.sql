-- Coleções do catálogo: descrição, imagem e estado (rascunho / publicada / futura) para a página Coleções da Gestão de Catálogos.
-- Só acrescenta colunas: nada que já existe é alterado. Coleção ≠ categoria. O catálogo da loja ainda não lê estes campos.
ALTER TABLE catalogo_colecao ADD COLUMN descricao TEXT;
ALTER TABLE catalogo_colecao ADD COLUMN imagem TEXT;
ALTER TABLE catalogo_colecao ADD COLUMN estado TEXT NOT NULL DEFAULT 'publicada';
ALTER TABLE catalogo_colecao ADD COLUMN publica_em TEXT;
