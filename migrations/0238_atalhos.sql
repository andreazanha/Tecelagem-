-- Atalhos personalizados do cabeçalho (Etapa 2). Guardados no BANCO (não no navegador), por usuário.
-- 'atalhos' = JSON com a lista ORDENADA de chaves (a rota de cada funcionalidade). O front resolve a
-- chave → item do menu (rótulo/ícone/rota) e filtra por permissão, então tirar uma permissão some o atalho.
CREATE TABLE IF NOT EXISTS usuario_atalhos (
  usuario_id    TEXT PRIMARY KEY,
  atalhos       TEXT NOT NULL DEFAULT '[]',
  oculto        INTEGER NOT NULL DEFAULT 0,   -- 1 = o usuário escolheu esconder a barra de atalhos
  atualizado_em TEXT
);
-- Padrão INICIAL por setor/perfil (configurado pelo Master). Não sobrescreve quem já personalizou:
-- só vale para quem AINDA não tem linha em usuario_atalhos.
CREATE TABLE IF NOT EXISTS setor_atalhos (
  setor         TEXT PRIMARY KEY,
  atalhos       TEXT NOT NULL DEFAULT '[]',
  atualizado_em TEXT
);
