# Revisão: Clientes × Cadastros da Loja × Acessos das Lojas

> **Somente análise (código lido, nada alterado).** Objetivo: entender a sobreposição **antes** de definir a estrutura definitiva. Nenhuma tela foi mexida nesta etapa.
> Fonte: `web/src/pages/Clientes.tsx`, `CadastrosLoja.tsx`, `AcessosLoja.tsx`, rotas `src/routes/clientes.ts` e `acessos-loja.ts`, e a navegação das 3 telas na cópia local.

## 1. Resumo
As três telas **não fazem a mesma coisa**; elas cobrem **três momentos diferentes** do mesmo cliente, e se sobrepõem só em **"dar acesso (senha/link) à loja"**. Por isso **não devem ser fundidas às cegas**: cada uma tem **permissão diferente**, tanto na tela quanto na **API**.

| | **Clientes** | **Cadastros da Loja** | **Acessos das Lojas** |
|---|---|---|---|
| **Momento** | Carteira/CRM: quem é o cliente, quem o atende, quando comprou | **Entrada:** cliente **novo** que se cadastrou na loja online (aprovar/recusar) e liberar acesso a cliente existente | **Manutenção:** situação do CNPJ/senha de **todos** (clientes e representantes), redefinir/bloquear |
| **Quem usa** | Comercial/CRM | Comercial/Representantes (gestor de cadastro) | **Só Master** |
| **Permissão da TELA (menu)** | página `comercial` | páginas `comercial` **ou** `representantes` | **só Master** |
| **Permissão da API** | `GET /api/clientes` (regra própria) e rotas de carteira; algumas ações (ex.: **definir o vendedor**) exigem a função **`clientes.aprovar`** | **função `clientes.aprovar`** (todas as rotas de aprovação/acesso) | **só Master** (`soMaster`) |
| **Tabelas** | `clientes`, `cliente_vendedor_hist`, `representantes`, `atend_conversas` | `clientes`, `representantes`, `config`, `erp_prazos` | `clientes`, `representantes`, `loja_sessoes`, `login_tentativas` |
| **Dados do Syntech?** | sincronizados do Syntech (carteira) + CRM interno | **sim** (formas de pagamento `erp_prazos`; **pode criar o cliente no Syntech** — chave "Criar o cliente no Syntech automaticamente") | não (só leitura do cadastro local) |

## 2. O que cada tela faz hoje (funções reais)
**Clientes** (`/clientes`): importar planilha de clientes; checar CNPJs; restaurar representantes; lista com régua de reativação ("hoje/ontem/há X dias"); **definir o vendedor** do cliente (individual e em lote, com histórico); abrir conversa do CRM; criar campanha; gerar link do catálogo do cliente; editar cadastro.
**Cadastros da Loja** (`/cadastros-loja`): lista de cadastros **pendentes** e **aprovados** vindos da loja; **aprovar** (define região norte/sul e forma de pagamento) ou **recusar**; **gerar acesso** (link para o cliente criar a senha) para cliente já existente (busca + confere o cadastro); **gerar acesso do representante**; **definir senha**; chave de segurança "criar o cliente no Syntech automaticamente".
**Acessos das Lojas** (`/acessos-loja`): lista de **representantes (loja vendas.)** e **clientes (loja pedidos.)** com **código Syntech, CNPJ/CPF, situação do documento, senha, acesso, último acesso**; **gerar/redefinir senha** (mostrada uma única vez), **enviar dados por WhatsApp**, **bloquear/liberar**, **informar/corrigir CNPJ**; diagnóstico dos acessos.

## 3. Onde realmente se sobrepõem
- **Gerar acesso/senha para a loja:** existe em **Cadastros da Loja** (`gerar-acesso-loja`, `definir-senha`, `gerar-acesso-rep`) **e** em **Acessos das Lojas** (`gerar-senha`, `enviar-whats`). São **rotas diferentes, com permissões diferentes** (função `clientes.aprovar` × Master) — **não são a mesma operação** para todos os usuários.
- **Lista de clientes:** as três mostram clientes, com **recortes diferentes** (carteira · pendentes/aprovados · situação de acesso).
- **Representantes:** aparecem em Cadastros da Loja (gerar acesso) e em Acessos das Lojas (senha/bloqueio) — e também na Central de Representantes (Comercial).

## 4. Riscos de unificar (por causa das permissões)
1. **Ampliar acesso:** juntar como abas **sem manter a permissão de cada aba** liberaria, por exemplo, **bloquear/redefinir senha** (hoje só Master) para quem só tem `comercial`. **Cada aba precisa manter o guard da tela e o guard da API.**
2. **Função `clientes.aprovar`:** a tela Cadastros da Loja é aberta por **página**, mas as **ações** exigem essa **função**; um usuário pode ver a tela e não poder agir. Essa regra tem de ser preservada exatamente.
3. **Syntech:** a aprovação pode **criar cliente no Syntech** (única escrita permitida). Qualquer mudança nessa tela é **sensível** e precisa de teste específico.
4. **Atalhos e rotas:** `/cadastros-loja`, `/acessos-loja` e `/clientes` têm atalhos salvos; as rotas devem continuar válidas.

## 5. Opções de estrutura (para você decidir; **nada será feito antes**)
- **Opção 1 — manter as 3 telas e só reorganizar o menu (recomendada para esta fase):** agrupar visualmente em **CRM › Clientes** (Carteira · Cadastros da loja) e deixar **Acessos das lojas** em **Gestão › Acessos** (Master). **Zero mudança de permissão**; dá para decidir a fusão real depois.
- **Opção 2 — "Clientes" com abas:** abas **Carteira** (`comercial`), **Cadastros da loja** (`comercial`/`representantes` + função `clientes.aprovar`) e, **somente para Master**, **Acesso à loja**. Exige uma tela-moldura nova que **verifique a permissão por aba** e testes com vários perfis.
- **Opção 3 — fundir funcionalidades repetidas** (gerar senha em um só lugar): só depois de definir **quem** pode gerar senha (hoje há duas regras) e **escrever testes de permissão** na API. Não recomendo antes de validar as opções 1/2.

## 6. O que fiz nesta etapa
**Nada nessas telas.** No menu, mantive "Clientes" (CRM), "Cadastros da Loja" (Comercial) e "Acessos das lojas" (Gestão) **exatamente onde estavam**, com as mesmas permissões.

## 7. Perguntas para decidir (uma de cada vez, depois da aprovação do menu)
1. Quem hoje usa **Cadastros da Loja** na prática: o próprio comercial, representantes ou só o gestor?
2. A chave "Criar o cliente no Syntech automaticamente" está **ligada** em produção? (afeta o cuidado nos testes)
3. Gerar/redefinir senha da loja deve continuar sendo **só Master**, ou algumas pessoas do comercial também devem poder?
