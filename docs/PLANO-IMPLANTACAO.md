# Plano de implantação e recuperação (nada disto é feito sem autorização do André)

## Quando
Com a fábrica parada (noite ou fim de semana), cerca de 2 horas. Ninguém movimentando.

## Passos
1. **Cópia do banco real** e conferência de que a cópia abre; anotar o horário (ponto de restauração da Cloudflare, vale 30 dias).
2. **Publicar com a chave desligada** (as migrações 0291–0298 só acrescentam). Conferir que tudo funciona como antes.
3. **Ensaiar a carga** sobre a cópia feita no passo 1 (`scripts/homologacao/mig-homolog.mjs`) e comparar antes/depois.
4. **Conferir à mão** o que o ensaio apontar, principalmente peças com costureiras.
5. **Aplicar a carga** (só inclusões no livro) e comparar de novo, setor por setor.
6. **Ligar a chave** `parcial_v2`.
7. Primeiro dia: um pedido por setor acompanhado; conferir `Divergências` no fim do turno.

A cópia do passo 1 precisa ser tirada **depois** que a fábrica parar. Se alguém movimentar entre a cópia e a carga, refazer.

## Se algo der errado
| Situação | O que fazer | O que se preserva |
|---|---|---|
| Antes de ligar a chave | Voltar à versão anterior do sistema | Tudo |
| Carga errada, chave ainda desligada | Desfazer a carga (só apaga o que a carga criou) | Tudo |
| Depois de ligada, erro em uma tela | **Desligar a chave = congela** as movimentações dos pedidos no livro; corrigir e religar | Todas as movimentações |
| Depois de ligada, erro grave | Manter congelado e corrigir **para frente** | Todas as movimentações |

**Nunca, depois de ligar a chave:**
- voltar à versão antiga do sistema (ela não conhece o livro e criaria diferença);
- restaurar o banco para o ponto anterior sem antes exportar o histórico de movimentações (`mov_producao`) — o que foi feito depois se perderia.

Restaurar o banco é o último recurso, para dano generalizado, e exige relançar à mão as movimentações exportadas.
