# Reformulação do catálogo digital — diagnóstico e plano

> Situação: **visual aprovado**. Etapa 1 (galeria de fotos e vídeos no painel e permissões) pronta; a loja ainda tem o visual antigo.
> Propostas (locais, fora do deploy): `prototipo/catalogo-novo-1-inicio` … `catalogo-novo-5-admin` (`.html` e `.png`).
> Nas propostas, nomes e fotos são reais; preços, quantidades, textos e "lançamentos/destaques" são exemplo.

## 1. Como é hoje (conferido no código e no catálogo publicado)

- Tudo em `site/loja.html` (~373 KB, 4,2 mil linhas): vitrine, login, carrinho e área do representante no mesmo arquivo.
- Uma página só. Clicar na categoria **rola** até a seção. Não existe endereço de categoria nem de produto.
- Categorias vêm fixas no código (`SECOES`: Pronta Entrega, Polisoft, Soft, Natal, Edição Limitada, Outros),
  derivadas do **grupo do Syntech** e do código `ED`. As categorias do painel (`catalogo_categoria`) **não são usadas pela loja**.
- 41 produtos públicos (26 modelos + 15 kits), na ordem alfabética. Sem lançamentos nem destaques.
- **Uma foto por produto.** Nas cores, 522 de 528 imagens são **amostras do fio** (não fotos do produto);
  só 6 são próprias. 34 produtos têm um vídeo (vários em `.mov`).
- Busca só pelo **nome** (o campo promete cor e referência). Sem filtros nem ordenação.
- No celular o **banner é escondido**.
- Produto abre em janela sem anterior/próximo; fechar perde o que não foi adicionado.
- Botão de WhatsApp aparece em todos os modos; no link "somente consulta" é trocado pelo número do representante.
- Imagens: Cloudinary (a maioria, vinda do cadastro antigo `catalogo/main`, lido a cada abertura), R2 (uploads novos,
  até 12 MB, **sem miniatura nem conversão**) e algumas do Syntech. Amostra de cor com ~2 MB; a mesma foto
  redimensionada pelo Cloudinary fica entre 50 e 110 KB.
- Página publicada: ~508 KB (104 KB comprimida), com todos os produtos dentro e sem cache.
- Segurança a corrigir junto: envio/gravação de fotos e banners aceita quem tem a tela "pedidos"
  (`integracao.ts`, rotas `loja-imagem*` e `banner*`); o painel é só do administrador.

## 2. O que será reaproveitado / o que é novo

| Reaproveita | Novo |
|---|---|
| `gerarCatalogoSite` (produtos, preços, estoque, kits, visibilidade) | Tabela de mídias do produto (várias por modelo e por cor: ordem, principal, oculta, tipo) |
| `loja_imagem` e `loja_produto_extra` (migrados para a tabela nova, sem recadastrar) | Configuração das seções da página inicial (ligar, ordenar, escolher produtos) |
| Banners (`config.loja_banners`, já com imagem de celular no formato) | Banner e dados por categoria (computador, celular, título, descrição, link, ordem, visibilidade) |
| `catalogo_categoria`/`catalogo_modelo` | Endereços `/categoria/...` e `/produto/...` (precisa de rota no Worker) |
| Carrinho, reserva, login, links do representante, conferência | Miniaturas geradas no painel antes do envio |

⚠️ Rotas novas não podem começar com `/r` (hoje todo caminho com `/r` abre o portal do representante).

## 3. Fotos: limite e custo

- Proposta: **até 30 fotos e 3 vídeos por produto** (vídeo MP4 até 60 MB), carregados sob demanda ao abrir o produto.
- O painel gera 3 tamanhos (≈400, 900 e 2000 px, WebP) no próprio computador antes de enviar: sem serviço novo.
- R2 (já usado): estimativa de ~20 MB por produto cheio de fotos; 100 produtos ≈ 2 GB. Referência da Cloudflare:
  10 GB grátis, depois ~US$ 0,015 por GB/mês, sem cobrança de saída. Confirmar na conta.
- Cloudinary: as fotos atuais continuam onde estão. O plano da conta não é conhecido; conferir o limite de uso.

## 4. Etapas depois da aprovação

1. ✅ Base e painel de fotos e vídeos: tabela `loja_midia` (0268), `GaleriaModelo.tsx`, permissões só do Master. As fotos atuais não são copiadas: entram como sugestão ao abrir o produto.
2. ✅ Painel: banners (imagem de celular e destino), página inicial e páginas de categoria (`config.loja_vitrine`, `src/loja-vitrine.ts`). Categorias: as do Syntech como base automática, mais as criadas no painel.
3. Loja: cabeçalho, página inicial, páginas de categoria com busca/filtros/ordem.
4. Loja: tela de produto (galeria por cor, anterior/próximo, compartilhar, botão fixo).
5. Regra do link do representante: **sem botão de WhatsApp** em nenhuma tela, sem trocar pelo do representante.
6. Testes (preço, estoque, reserva, kits, exclusivos, consulta/pedido, conferência do representante, celular).

Nada é publicado nem migrado no servidor sem autorização do André.

**Primeira versão rodando (etapas 3, 4 e 5, publicada ESCONDIDA em `/loja-nova` no endereço workers.dev):** `site/loja-nova.js` e `site/loja-nova.css`, colados
dentro da loja pelo gerador (mesmos produtos, preços, estoque, carrinho, reserva e login). Desligada para os clientes:
liga com `?novo=1` e desliga com `?novo=0`. Endereços por `#/c/<categoria>` e `#/p/<produto>` (conferir como se
comportam dentro das páginas-casca `pedidos.`/`vendas.`). Não vale na área do representante nem no Catálogo Interno.
Falta: aprovação do André, celular real, login/reserva/pedido de ponta a ponta no servidor local, `srcset`.

## 5. Decisão pendente

Resolvida (vale a recomendação). Categorias: usar as de hoje (vindas do grupo do Syntech) como base automática, com o painel configurando
banner/ordem/visibilidade e permitindo criar categorias extras — ou passar a valer só o cadastro do painel.
Recomendado: a primeira (nenhum produto fica sem categoria e nada precisa ser recadastrado).

## Qualidade das fotografias (prioridade absoluta, dez/2026)

Regras: preservar o original na máxima resolução; sem redução permanente, compressão agressiva, filtro ou IA; três níveis
(vitrine, tela do produto, tela cheia com o original); zoom progressivo, arrastar, roda do mouse, dois dedos e passar de
foto sem sair; não deformar nem cortar; carregar o original só quando o cliente ampliar; não contratar serviço sem autorização.

Como estava (galeria da etapa 1): o original **não era enviado**; a maior cópia era 2000 px WebP 0,86 e a loja mostrava a de 900 px,
sem zoom. Foto principal cortada (`cover`).

Como fica: `url` = original; `media` até 1800 px (0,92); `mini` até 800 px (0,9). Limite por foto 60 MB (a Cloudflare limita o
envio inteiro em torno de 100 MB). Formatos JPG, PNG e WebP (HEIC/TIFF não abrem no navegador).

Medição (foto ALANA do catálogo, 2400 × 1868, 1759 KB): antes, cópia maior 2000 × 1557 (753 KB) e loja 900 × 701 (123 KB);
depois, original idêntico byte a byte, tela 1800 × 1401 (870 KB), vitrine 800 × 623 (134 KB).

Fotos antigas do catálogo (Cloudinary, 45 capas medidas): nenhuma passa de 2400 px; 19 têm até 1200 px. Para ganhar detalhe
é preciso reenviar o arquivo da câmera pela galeria. Fotos publicadas na galeria antes desta correção não têm o original:
usar "Substituir".

Armazenamento: R2 atende (10 GB grátis por mês, sem cobrança de tráfego; depois cerca de US$ 0,015 por GB/mês). Cloudinary
não é necessário.

Pendente na loja nova: vitrine sem corte, fotos por cor na tela do produto e na ampliação, imagens responsivas (`srcset`).
