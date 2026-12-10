# Roteiro de testes — Homologação

**Endereço:** https://rolagem-de-fase-staging.andre-sellmac.workers.dev
**Entrar:** com o mesmo usuário e senha que você usa hoje (a base é uma cópia de 10/12, 1h da manhã).
**Como saber que é teste:** selo laranja **HOMOLOGAÇÃO** no alto da tela. Sem o selo, pare: você está no sistema de verdade.

## Antes de começar (importante)
- **Os papéis impressos aqui NÃO saem marcados como teste** (romaneio, etiqueta e ordem de produção são PDFs). Escreva "TESTE" neles à mão e **rasgue depois**. Não entregue nada a costureira.
- Não há WhatsApp, e-mail, ponte do Syntech nem notificações.
- Fotos e arquivos enviados no sistema real podem não aparecer aqui.
- O telefone e o e-mail dos clientes foram apagados da cópia.
- Mudanças feitas aqui nunca chegam ao sistema real.

## Pedidos prontos para você
- **H9006** — intocado: fabricação + 2 kits + 1 peça de Edição Limitada.
- Os pedidos reais da cópia também podem ser usados à vontade.
- H9001 a H9005, H9007 e H9101/H9102 já foram usados pelo teste automático.

Marque em cada linha: **OK** ou o que viu de errado (de preferência com foto da tela e o horário).

## 1. Computador — fluxo do H9006
| # | Quem | O que fazer | O que deve acontecer |
|---|---|---|---|
| 1 | Tecelagem | Iniciar o H9006 e enviar **só uma cor** | A cor aparece na Passadoria; o resto continua na Tecelagem |
| 2 | Passadoria | Enviar essa remessa ao Corte | Vai ao Corte mesmo com o resto atrás |
| 3 | Corte | Cortar, finalizar e enviar a **duas costureiras**, linhas diferentes | Um romaneio para cada, só com o que foi para ela |
| 4 | Corte | Imprimir os dois romaneios | Quantidades e valores certos, produto por produto |
| 5 | Costura | Dar retorno de **parte** das peças | Só essa parte vai para a Revisão |
| 6 | Revisão | Revisar parte e enviar; marcar 1 defeito | Peça vai para retrabalho; nada some |
| 7 | Revisão (admin) | Lançar 1 perda e depois desfazer | Total do pedido não muda |
| 8 | Separação | Bipar os kits e a peça de estoque | Cada bipada anda a peça (kit leva as 3) |
| 9 | Separação | Marcar **Defeito** numa peça separada | A etiqueta fica bloqueada; separar outra |
| 10 | Expedição | Tentar fechar incompleto | Não deixa |
| 11 | Expedição (admin) | Entrega parcial | Só o que foi bipado sai |
| 12 | Fiscal / Transporte | Completar nota, volumes e transportadora | Cada entrega segue separada |
| 13 | Qualquer setor | **Voltar etapa** | Peça volta uma vez; fica no histórico |
| 14 | PCP | Alterar quantidade e depois cancelar | Quantidades acompanham; o separado pede conferência em **Conferir estoque** |

## 2. Leitor de código de barras
1. Bipar a mesma peça duas vezes seguidas → "já bipada", conta uma.
2. Bipar peça de outro pedido → recusa com alerta.
3. Abrir H9101/H9102, escolher H9101 e bipar peça do H9102 → alerta, não confirma.
4. Bipar bem rápido, várias em sequência → nenhuma perdida, nenhuma dobrada.

## 3. Impressoras
Etiqueta de peça e de kit (tamanho, corte, leitura pelo leitor), etiqueta de composição, romaneio de costura, ordem de produção, etiqueta da Expedição com "Ped. N".

## 4. Tablet
Repetir as linhas 1, 2, 5 e 8 no tablet: botões alcançáveis, janelas sem cortar, sem rolagem para o lado.

## 5. Vários funcionários ao mesmo tempo
1. Duas pessoas abrem o mesmo pedido e as duas clicam em enviar → sai uma vez; a outra vê aviso para atualizar.
2. Duas pessoas salvam alteração do mesmo pedido → uma grava, a outra vê "confira e salve de novo".
3. Deixar uma tela aberta 10 minutos, outro movimentar, e então clicar na antiga → recusa sem mexer em nada.

## 6. Internet caindo
1. Desligar o Wi-Fi, clicar em enviar, religar, atualizar a tela → ou foi, ou não foi; nunca metade.
2. Clicar de novo → não duplica.
3. Fechar o navegador no meio de uma bipagem e reabrir → continua de onde parou.

## 7. Permissões
Entrar com o usuário de um funcionário de cada setor e confirmar que só vê e faz o que é dele.

## Quando um erro aparecer
Anote: pedido, tela, o que clicou, hora e usuário. Não tente consertar: é com isso que se descobre a causa.
