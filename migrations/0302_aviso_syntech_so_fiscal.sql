-- O aviso "Aprovar pedido no Syntech" vai para o Fiscal (lista vazia = setor Fiscal), não mais para o Administrador.
UPDATE config SET valor='', atualizado_em=datetime('now') WHERE chave='pcp_popup_usuarios' AND valor='user-admin';
