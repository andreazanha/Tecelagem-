# Login, equipamentos e usuários — análise e desenho

Branch `claude/login-equipamentos`, a partir da produção. Não mistura com a PR 478.

## Como é hoje
- **Motivo das desconexões:** `web/src/ds/SessaoInativa.tsx` faz **logout completo após 3 minutos** sem uso (padrão, nunca alterado). Ajustável pelo administrador em Ferramentas → "Sair por inatividade" (0 = desligado, máximo 240).
- Sessão no servidor: tabela `sessoes`, 30 dias. O token fica no `localStorage`.
- Senhas: guardadas embaralhadas (PBKDF2). Ninguém consegue ver. Mínimo de 8 só ao criar ou trocar.
- **Não há limite de tentativas** de senha, e o login é acessível pela internet.
- Usuário sem senha: quem souber o nome pode criá-la no primeiro acesso.
- Master = conta marcada como administrador.
- Há um "bloquear tela" por computador, e um login por nomes do setor.
- Toda rota `/api` já exige sessão, num ponto único (`src/index.ts`): é onde entram as travas novas.
- O endereço `sistema.bigtricot.com.br` é uma página de outro servidor que **embute** o sistema. Por isso a identificação do equipamento usa cookie protegido do tipo particionado, a testar nos tablets.

## Desenho
1. **Duas credenciais.** A senha atual continua valendo em qualquer lugar. A senha numérica (6 dígitos ou mais, sem sequências nem repetições) **só funciona em equipamento cadastrado**. De fora, nada muda.
2. **Equipamento** cadastrado pelo Master no próprio aparelho: nome, setor, modo, ativo, tempo de bloqueio, último acesso. Reconhecido por cookie protegido; no banco fica só o resumo do código.
3. **Modos.** Individual: bloqueia e volta na mesma tela. Compartilhado: troca rápida e confirmação nas operações importantes. Terminal: consulta livre; cada alteração pede usuário e senha, vale **só para aquela operação** e é conferida no servidor.
4. **Trava de tentativas:** 5 erros bloqueiam por 15 minutos, por usuário e por equipamento.
5. **Uma sessão por usuário comum** (configurável); não afeta terminais. Master sem limite.
6. **Master** entra com a senha forte, nunca com a numérica; em terminal, a autorização dele também morre ao fim da operação.
7. **Histórico:** usuário, equipamento, setor, data e hora em cada acesso e alteração.
8. **Painel do Master:** conectados, equipamentos, bloqueios, tentativas, histórico; encerrar sessão, bloquear e redefinir senha.

## Etapas (publicar só depois de testar tudo junto)
1. Servidor: tabelas (migração 0299), senha numérica, trava de tentativas, sessões e equipamentos.
2. Telas: troca de usuário, bloqueio, saída, entrada numérica, cadastro de equipamentos.
3. Terminal: confirmação por operação, incluindo bipagem (uma identificação por confirmação).
4. Painel de acessos.
5. Testes dos três modos, permissões, acessos simultâneos, computador e tablet.

## Riscos
- Mexer no login pode travar a fábrica: publicar fora do expediente, com chave para voltar ao login atual.
- A chave liga os modos aos poucos: equipamento não cadastrado segue como hoje.

## Situação em 10/12/2026: implementado, NÃO publicado

- Servidor: `migrations/0299_login_equipamentos.sql`, `src/acesso.ts`, `src/acesso-guard.ts`, `src/routes/acesso.ts`.
- Telas: `web/src/acesso.ts`, `web/src/ds/Acesso.tsx`, `web/src/pages/Equipamentos.tsx` (menu "Equipamentos e sessões").
- Master = conta marcada como Master em Usuários e acessos (sem lista fixa).
- Chave "Acesso por equipamento" nasce DESLIGADA: publicar não muda nada até o Master ligar.
- Teste: `node scripts/teste-acesso.mjs` com o sistema rodando local (banco local de teste).
- Falta testar em tablet de verdade e dentro de sistema.bigtricot.com.br (cookie dentro de outra página).
- Depois de publicar: incorporar à PR 478.
- Senha numérica: mínimo de 2 dígitos (decisão do André em 10/12/2026; a proposta original era 6).
- Sessão em equipamento cadastrado (decisão do André): vale enquanto o computador está ligado com o sistema aberto; vence após 3 h sem sinal.
