# Auditoria de desempenho do desenvolvimento — 09/12/2026

## Medições reais (antes)
- Código: 817 arquivos no git. ~76 mil linhas de TypeScript/TSX (92 .ts + 129 .tsx), 5,9 mil de CSS, 3,1 mil de JS, 6,8 mil de HTML, 273 migrações SQL.
- Arquivos gigantes: atendimento.ts 5.407 linhas · integracao.ts 4.767 · site/loja.html 4.317 · Atendimento.tsx 4.211 · Cadastros.tsx 3.553 · styles.css 3.230 · Quadro.tsx 2.731 · api.ts 2.592 · loja.ts 2.343.
- Arquivos GERADOS enormes dentro de src/: siteTemplateFull.ts 624 KB, siteLoja.ts 435 KB, bridgeScript.ts 112 KB, siteTemplate.ts 66 KB (1,2 MB de texto que ninguém edita, mas aparece em busca).
- CLAUDE.md: 102.954 bytes (cerca de 600 linhas), lido inteiro em TODA sessão. A seção "Estado atual" tinha mais de 260 linhas (80 KB) (um diário, não um manual).
- Ambiente: 321 branches, 11 worktrees ativas (várias de PRs já publicados), 5 PRs abertos, 3 stashes, 29 arquivos soltos fora do git na raiz (.tmp, protótipos).
- Compilação (tsc, só verificação de tipos): servidor 26 s · tela (web) 73 s.
- Dependências: só 4 + 3. Não é um problema.

## Causas comprovadas
1. Manual de 76 KB lido a cada sessão e a cada subagente (custo fixo alto, e metade era histórico).
2. Arquivos muito grandes e com muitas responsabilidades: achar um trecho exige ler milhares de linhas.
3. Sem mapa de onde está cada coisa: cada pedido começava com varredura.
4. Muita estrutura paralela: 11 worktrees, 321 branches, PRs em série (rascunho, pronto, merge, deploy) para cada ajuste.
5. Erros meus de processo nesta semana que geraram retrabalho: barras invertidas perdidas por causa da ferramenta de comando (regex quebrada em 3 lugares), consulta SQL com aspas faltando (derrubou a lista da Expedição por alguns minutos), trabalhar em cópia desatualizada.

## Não medido (não afirmo)
- Tempo gasto por subagentes e o tempo de testes completos: não há registro. Para medir daqui para frente, anotar início e fim de cada pedido.
- Comparação com seu outro projeto: sem acesso. Se me der a pasta, comparo CLAUDE.md, hooks e configurações.

## Já implementado (sem publicar, sem tocar em dados)
- CLAUDE.md: 102.954 -> 24.628 bytes (-76%). A seção de estado foi movida inteira, sem apagar nada, para docs/ESTADO-ATUAL.md (consulta por grep). Regras 0 a 5 intactas.
- Método de trabalho proporcional registrado no CLAUDE.md (seção 6.1).
- docs/MAPA-TECNICO.md gerado por scripts/gerar-mapa.mjs: 46 rotas -> arquivo, telas, componentes, banco.

## Plano (ainda não feito)
1. Apagar as worktrees e branches de PRs já publicados (com sua autorização).
2. Mover os .tmp e protótipos soltos para fora do projeto ou para .gitignore.
3. Dividir atendimento.ts e integracao.ts por assunto (mudança grande; só com teste e seu OK).
4. Reduzir o tsc da tela (73 s) com compilação incremental.
5. Duplicidades (produto, kit, ref/nome, destino produzir x estoque): a auditoria "em cada lugar" segue pendente. Uma função só, depois substituir as cópias.
6. Depois de 1 semana, medir de novo: tempo por pedido simples, arquivos lidos, tamanho do manual.

## Conferência (feita)
- Das 541 linhas não vazias do CLAUDE.md original, 0 ficaram de fora: cada uma está no CLAUDE.md novo ou em docs/ESTADO-ATUAL.md.
- Os arquivos em docs/ NÃO são carregados sozinhos: o CLAUDE.md só os cita por link (sem importação automática). Só entram na conversa se eu os abrir.

## Teste real de alteração simples (texto de rodapé da Expedição), novo método
- Achar o arquivo: 1 s (um grep). Arquivos lidos: 1. Subagentes: 0.
- Editar: menos de 1 s.
- Verificação de tipos da tela: 23 s, mas NESTA cópia de trabalho faltavam as dependências da tela, então a verificação falhou por isso e não vale como prova. A medição de 73 s (antes) foi feita na pasta principal.
- A alteração foi descartada (era só teste). Falta repetir numa pasta com dependências para ter o tempo total ponta a ponta.
