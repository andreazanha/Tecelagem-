# Integração com o Syntech: cadastro do cliente e pagamento

Auditoria e correção de 10/12/2026. Nada publicado. O Syntech e o banco real foram só lidos.

## 1. Causas

| Problema | Causa |
|---|---|
| Condição de pagamento diferente | A ponte enviava a condição **do cadastro do cliente** no Syntech. A escolhida no catálogo nunca saía do nosso sistema. |
| Cliente sem endereço | A cópia dos clientes lia só código, CNPJ, nome, fantasia, telefones, cidade, UF e representante. Endereço nunca era lido. |
| Pedido sem endereço na produção | A cópia do pedido criada para a produção não ficava ligada ao cadastro do cliente. |
| Observação perdida | A ponte enviava sempre o texto fixo "Pedido Loja B2B (site)". |
| Data de entrega trocada | A ponte enviava a data do envio no lugar da escolhida. |

## 2. Campos do cliente

Passam a ser importados: razão social, fantasia, inscrição estadual, contato, telefone, celular, e-mail, CEP, endereço, número, complemento, bairro, cidade, UF, endereço de entrega e de cobrança. Código, CNPJ/CPF e representante já vinham.

Regra: vazio no Syntech não apaga; campo vazio aqui é preenchido; mudança no Syntech atualiza, salvo se o campo foi editado à mão aqui. Atualização a cada 12 horas.

Situação antes da correção: 2.066 clientes, 2.061 sem endereço, CEP e bairro; 2.062 sem inscrição estadual; 1.296 sem e-mail; 673 sem código do Syntech (para esses, o vínculo depende do CNPJ).

## 3. Condições comerciais

O catálogo oferece exatamente a tabela PRAZO do Syntech, com o mesmo código:

1 À vista · 10 15 · 15 20 · 3 30 · 14 35 · 4 45 · 11 50 · 5 60 · 6 90 · 13 1-30 · 7 30-60 · 2 1-30-60 · 16 45-75 · 8 30-60-90 · 18 45-60-90 · 17 45-75-90 · 19 30-60-90-120 (juros 4%) · 20 30-60-90-120-150 (5%) · 21 30-60-90-120-150-180 (12%) · 9 não gera títulos.

**Não existem** no catálogo nem nessa tabela: "à vista com 5% de desconto", "cartão até 3x sem juros" e "cartão de 4 a 6x com juros".

**Forma de pagamento** (boleto, cartão, PIX): o catálogo não pergunta, e nas vendas ela vai vazia. O Syntech tem tabela própria (FORMA_PAGTO, 10 códigos).

Agora: código inexistente, ou condição escrita sem código, **não envia** o pedido e mostra o erro. Pedido sem nenhuma escolha continua usando a condição do cadastro do cliente.

## 4. Conferência depois do envio

A ponte lê o pedido gravado e compara condição, data de entrega, observação, peças, valor e cliente. Divergência vai para o histórico do pedido. Nunca reenvia nem altera.

## 5. Pedidos já enviados

| Nº Syntech | Cliente | Condição escolhida | Observação | Entrega escolhida |
|---|---|---|---|---|
| 37 | SELECCIO | À vista | não foi enviada | 11/12/**2027** (conferir o ano) |
| 35 | SILVA E ALVES (faturado) | 30-60-90 | não foi enviada | 11/12/2026 |
| 33 | QUENIA COSTA DECOR | 30-60-90 | não havia | não havia |

Nos três, a condição enviada foi a do cadastro do cliente e a data enviada foi a do dia do envio. O que ficou gravado no Syntech só pode ser lido depois de publicar (a conferência faz isso sozinha) ou olhando no Syntech. Nenhum pedido é alterado.

## 6. Sem mudança

Preços, juros (aplicados pelo Syntech conforme o prazo), desconto, frete (3.000 ou mais = CIF), representante, kits e reposição.

Não há escolha de endereço de entrega por pedido no catálogo, e o comando de envio do Syntech não tem esse campo.

## 7. Testes

`node scripts/teste-syntech-ponte.mjs` (12 casos, Syntech simulado) e `scripts/teste-syntech-servidor.mjs` (14 casos, banco local): todos passaram.

Não testado: leitura no Syntech real (as colunas foram conferidas no diagnóstico da ponte) e a aparência das duas linhas novas na janela do pedido.

## 8. Depois de publicar

Incorporar à PR 478 (usa migrations 0292–0298; esta é a 0303).
