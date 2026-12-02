// No endereço do REPRESENTANTE (vendas.) não existe sistema: se alguma tela do sistema abrir lá pelo navegador, volta para a
// área do representante (a raiz desse endereço, que é entregue pelo servidor).
if (/^vendas\./i.test(location.hostname) && location.pathname !== "/") location.replace("/");
export {};
