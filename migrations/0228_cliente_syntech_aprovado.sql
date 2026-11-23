-- Cliente que VEIO do Syntech já é real e aprovado: tem código no ERP (codigo_erp) ou um
-- representante (rep_codigo). Antes, muitos ficavam com loja_status vazio/'pendente' e apareciam
-- na fila de aprovação à toa. Aqui marcamos todos esses como 'aprovado' de uma vez (menos quem
-- foi RECUSADO de propósito). Cadastro NOVO da loja (sem código/rep) continua 'pendente' até a
-- equipe aprovar.
UPDATE clientes
   SET loja_status = 'aprovado'
 WHERE COALESCE(loja_status,'') NOT IN ('aprovado','recusado')
   AND (COALESCE(codigo_erp,'') <> '' OR COALESCE(rep_codigo,'') <> '');
