-- Marcas (logotipos) das etiquetas de composição de costura: a Big Tricot é fixa (arquivo web/public/logo-bigtricot.png);
-- aqui ficam as marcas de clientes (private label). O logo original fica no R2 (etiqueta-marca/); o limiar é o ponto de corte
-- do preto-e-branco da impressora térmica (0–255). Só admin cadastra (rotas em src/routes/etiquetas.ts).
CREATE TABLE IF NOT EXISTS etiqueta_marca (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  cliente_doc TEXT,
  cliente_nome TEXT,
  logo_key TEXT,
  limiar INTEGER NOT NULL DEFAULT 140,
  criado_em TEXT DEFAULT (datetime('now')),
  criado_por TEXT
);
-- Fornecedor (razão social + CNPJ) que sai impresso com esta marca; vazio = usa o fornecedor do modelo da etiqueta.
ALTER TABLE etiqueta_marca ADD COLUMN fornecedor_razao TEXT;
ALTER TABLE etiqueta_marca ADD COLUMN fornecedor_cnpj TEXT;
-- Valores iniciais (semente) da etiqueta de composição: dados da etiqueta que a Big Tricot já usa (foto do André).
-- O administrador pode mudar tudo na tela; a composição do fio continua vindo do Syntech por produto.
INSERT OR IGNORE INTO config (chave, valor, atualizado_em) VALUES ('etq_composicao_modelo',
 '{"linhas":{"marca":true,"fornecedor":true,"origem":true,"composicao":true,"simbolos":true,"cuidados":false,"modelo":true},"faces":{"marca":"externa","fornecedor":"externa","origem":"interna","composicao":"externa","simbolos":"interna","cuidados":"interna","modelo":"interna"},"simbolos":{"lavagem":"mao","alvejamento":"sim","secagem":"nao","secagem2":"varal","passadoria":"nao","profissional":"nao"},"cuidados":"","produzidoPor":"PRODUZIDO POR:","espelhar":true,"modeloTexto":"tamanho","origem":"Feito no Brasil","fornecedor":{"razao":"","cnpj":"37177019000118"},"medida":{"w":32,"l":75,"modo":"fita"},"orientacao":0,"dobra":50,"costura":2,"guia":false,"limiar":140}',
 datetime('now'));
