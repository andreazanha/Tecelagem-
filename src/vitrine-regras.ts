// Quando a Big (IA) TEM que mandar o link das lojas parceiras ("Onde comprar").
// Rede de segurança do servidor: a IA às vezes promete o link ("vou te passar o link da loja") e não escolhe a ação
// que anexa o endereço, ou fica só perguntando o estado. Como a própria página já deixa escolher estado e cidade,
// o link vai na hora.

// Pessoa perguntando onde comprar os produtos.
const ONDE_COMPRAR_RE = /\b(a?onde|em (que|qual) loja|qual loja)\b[^?!\n]{0,60}?(compr|encontr|vend)|\btem (alguma )?loja\b[^?!\n]{0,30}?\b(em|na|no|aqui|perto)\b|loja (virtual|online|on-line|f[ií]sica)[^?!\n]{0,30}?compr|compr[^?!\n]{0,30}?loja (virtual|online|on-line)/i;
// Sinal de lojista/revenda: aí quem cuida é o fluxo de CNPJ/vendedor, nunca a vitrine.
const LOJISTA_RE = /revend|atacad|lojist|\bcnpj\b|(pra|para)( a)?( minha| nossa)? loja|(minha|nossa|tenho( uma)?) loja|nota fiscal/i;
// Assunto de quem já comprou (não é "onde comprar").
const PEDIDO_RE = /(meu|nosso) (pedido|boleto|pagamento)|rastrei|nota fiscal/i;
// A fala da IA promete mandar link / indicar loja.
const PROMETE_RE = /\blink\b|(vou|posso|j[áa]) (te )?(indicar|passar|mandar|enviar)[^.!?\n]{0,50}?(loja|parceir)|te indico[^.!?\n]{0,30}?loja/i;
const OUTRO_LINK_RE = /cat[aá]logo|cadastr|pagamento|boleto/i;

export interface SinaisVitrine {
  texto: string;                 // mensagem do cliente
  respostaIa: string;            // o que a IA ia responder
  novoEstado: string;            // estado que a IA decidiu
  consumidor: boolean;           // já sabemos que é uso pessoal (conversa/IA/frase clara)
  lojistaConfirmado: boolean;    // cliente da base ou CNPJ confirmado
}

export function deveMandarVitrine(s: SinaisVitrine): boolean {
  if (s.lojistaConfirmado) return false;
  // A IA decidiu passar pra gente, coletar dados de lojista ou outro fluxo → respeita.
  if (!["ia-triagem", "aguardando-cidade-parceiro"].includes(s.novoEstado)) return false;
  if (!s.consumidor && (LOJISTA_RE.test(s.texto) || PEDIDO_RE.test(s.texto))) return false;
  if (s.novoEstado === "aguardando-cidade-parceiro") return true;        // a IA quis indicar, mas só perguntou o estado
  if (ONDE_COMPRAR_RE.test(s.texto)) return true;                        // "onde consigo comprar em Curitiba?"
  return s.consumidor && PROMETE_RE.test(s.respostaIa) && !OUTRO_LINK_RE.test(s.respostaIa); // prometeu e não mandou
}

export function mensagemVitrine(base: string, uf?: string | null, cidade?: string | null): string {
  const q = new URLSearchParams();
  if (uf) q.set("uf", uf); else if (cidade) q.set("cidade", cidade);
  const link = base + (q.toString() ? "?" + q.toString() : "");
  return `Prontinho! 💛 Abre esse link, escolha o seu *estado* e a *cidade* mais perto de você e veja os contatos das lojas parceiras 👇\n${link}`;
}
