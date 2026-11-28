# Big Tricot Financeiro — App Desktop (Windows)

Programa para **Windows** que abre o Big Tricot Financeiro numa **janela própria**, como
qualquer programa — sem cara de navegador. Ele carrega o sistema publicado na nuvem (precisa de
internet). Nada do sistema é reescrito: o app só abre a URL.

## Pré-requisito (uma vez)
Instale o **Node.js LTS**: https://nodejs.org → baixe o "LTS" → instale (Avançar → Concluir).

## Abrir o programa (sem instalar) — dois cliques
Dê **dois cliques** em **`ABRIR.bat`**. Na 1ª vez ele instala o necessário (uns minutos) e abre o
app. Nas próximas, abre na hora.

## Gerar o instalador (.exe) — vira um programa de verdade
Dê **dois cliques** em **`GERAR-INSTALADOR.bat`** (ele pede permissão de Administrador — clique
**SIM**). Ao terminar, o instalador fica em `dist\`, com nome tipo:

```
Big Tricot Financeiro Setup 0.1.0.exe
```

Dê dois cliques nesse `.exe` para instalar: cria **atalho na área de trabalho** e no **menu
Iniciar**, e daí você abre o **"Big Tricot Financeiro"** como qualquer programa.

> A 1ª geração demora um pouco (baixa ferramentas). Precisa ser feita **no Windows**.

## Trocar o endereço do sistema (se mudar a URL)
Por padrão o app abre `https://bigtricot-financeiro.andre-sellmac.workers.dev`. Para apontar
para outro endereço (ex.: um domínio próprio `financeiro.bigtricot.com.br`), defina a variável
de ambiente `FINANCEIRO_APP_URL` antes de abrir — ou me avise que eu ajusto no `main.js`.

## Segurança (já configurado)
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, sem Node exposto à página.
- Só carrega `https`; links/arquivos externos (ex.: abrir um boleto) abrem no navegador do sistema.
- Sem barra de menu de navegador.
