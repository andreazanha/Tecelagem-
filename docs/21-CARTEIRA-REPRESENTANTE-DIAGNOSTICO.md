# Carteira do representante e Ficha do cliente — diagnóstico (02/12/2026)

Status: **aguardando aprovação do André. Nada implementado nem publicado.** Protótipo local: `prototipo/carteira-representante-v1.html`.

## O que já existe e será reaproveitado
- `carteiraDoRep` / `GET /api/loja/rep-carteira`: carteira por representante (a trava de carteira é no servidor).
- `GET /api/loja/rep-cliente-ficha` (com `repVeCliente`): já entrega todo o cadastro da aba Cadastro.
- `GET /api/loja/rep-compartilhar`, `POST /api/loja/rep-liberar-acesso`: catálogo de consulta, de pedidos e senha provisória.
- `GET /api/loja/rep-pedidos`, `rep-pedido-detalhe`: pedidos do representante (falta uma leitura por cliente, com a mesma trava).
- Tabela `.ec-tb`, janela `.fc-*`, `sitCli` (situação cadastral) em `site/loja.html`.
- Parâmetros: tabela `config` (chave/valor) para os prazos da classificação.

## Dados reais (leitura em produção)
| Item | Quantidade (de 1.690 clientes na lista do CRM) |
|---|---|
| Com código do Syntech | 624 |
| Sem CNPJ/CPF e sem código | 791 |
| Documento com tamanho errado (214 com 13 dígitos, 37 com outros) | 251 |
| Documento completo (14 ou 11) | 648 |
| Sem WhatsApp | 843 |
| Sem e-mail | 925 |
| Sem cidade/UF | 2 |
| Nome só numérico (`0`, `1180`, `34`) | 3 |
| Nome começando com número de CNPJ (padrão de MEI na Receita) | 29 |
| Com data de última compra gravada | 1.685 (a mais nova: 08/2026; nenhuma nos últimos 90 dias) |
| Com pedido que passou por este sistema | 2 |

## O que NÃO chega ao sistema hoje
- **Histórico de faturamento do Syntech.** A ponte não lê vendas antigas. Faltam: pedidos faturados por cliente (data, número, peças, valor, itens).
- **Endereço, bairro, CEP, e-mail, inscrição estadual, razão social, responsável:** a leitura de clientes da ponte traz só código, CNPJ, nome, fantasia, telefone, celular, cidade, UF e representante.

## Causas prováveis dos cadastros ruins (nada foi corrigido)
1. Cadastros carregados em lote (31/07, 05/08 e 14/08/2026), aparentemente de planilha: 13 dígitos = zero à esquerda perdido; muitos sem documento.
2. Sem documento correto, a ponte não consegue ligar o cadastro ao código do Syntech.
3. Endereço incompleto: a ponte não pede esses campos ao Syntech.
4. Nomes `06.292.842 FULANO` são a forma oficial de razão social de MEI, não erro. Nomes `0`, `1180`, `34` vieram assim da carga.
5. A confirmar no servidor da fábrica: nenhum cliente está marcado como criado pela sincronização do Syntech.
6. Há campo de representante com número de documento junto do nome.

## O que precisa ser construído (ordem proposta)
1. **Leitura do histórico na ponte (só leitura):** `PEDIDO` com status 30 (faturado), data por `PEDIDO_RASTR`, itens por `ITENS_PEDIDO`, cliente por código/CNPJ; guardado como espelho (como o estoque). Antes, conferir os nomes reais dos campos no banco do Syntech. Devoluções: não sabemos como aparecem — perguntar ao suporte.
2. Completar os dados de cliente na ponte (endereço etc.), preenchendo só o que está vazio — com autorização.
3. Tela nova (lista e ficha) e prazos configuráveis.

Enquanto o histórico não estiver completo: **“Histórico incompleto”**, sem classificar.

## Dúvida na regra de classificação
Cliente com compras antigas e **só uma** nos últimos 12 meses, feita há até 90 dias (voltou a comprar), não cabe em Recorrente, Novo, Inativo nem Sem compras.
Proposta: classificar como **Ativo**.
