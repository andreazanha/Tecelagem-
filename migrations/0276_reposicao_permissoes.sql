-- Reposição de estoque: permissões por recurso (a tela é uma só; a função decide o que cada pessoa usa).
-- Para NINGUÉM perder o que já usava hoje, quem já tinha acesso pelas regras antigas recebe a função equivalente.
-- (Só usuários com permissões já configuradas e que não são administradores; admin passa sempre e "legado" não é bloqueado.)

-- Antes: tela "Pedidos" liberada → consultar estoque/necessidade, mínimos/ideal, sugestão, nova reposição (OP interna)
INSERT OR IGNORE INTO usuario_permissoes (usuario_id, permissao)
SELECT u.id, f.k FROM usuarios u
CROSS JOIN (SELECT 'reposicao.consultar' AS k UNION ALL SELECT 'reposicao.minimos' UNION ALL SELECT 'reposicao.sugestao' UNION ALL SELECT 'reposicao.nova') f
WHERE COALESCE(u.admin,0)=0 AND COALESCE(u.perm_configurado,0)=1 AND COALESCE(u.paginas,'') LIKE '%"pedidos"%';

-- Antes: tela "Pedidos" ou "Estoque" liberada → lançar estoque pronto e consultar o histórico de lançamentos
INSERT OR IGNORE INTO usuario_permissoes (usuario_id, permissao)
SELECT u.id, f.k FROM usuarios u
CROSS JOIN (SELECT 'reposicao.lancar_pronto' AS k UNION ALL SELECT 'reposicao.historico') f
WHERE COALESCE(u.admin,0)=0 AND COALESCE(u.perm_configurado,0)=1
  AND (COALESCE(u.paginas,'') LIKE '%"pedidos"%' OR COALESCE(u.paginas,'') LIKE '%"estoque"%');

-- Antes: quem tinha "Criar reposição" (liberada pela tela) → Acompanhar e etiquetas de kit junto
INSERT OR IGNORE INTO usuario_permissoes (usuario_id, permissao)
SELECT u.id, f.k FROM usuarios u
CROSS JOIN (SELECT 'estoque.criar_reposicao' AS k UNION ALL SELECT 'reposicao.acompanhar' UNION ALL SELECT 'reposicao.etiquetas') f
WHERE COALESCE(u.admin,0)=0 AND COALESCE(u.perm_configurado,0)=1 AND COALESCE(u.paginas,'') LIKE '%"estoque.criar_reposicao"%';
