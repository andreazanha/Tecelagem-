// Sons CURTOS e distintos da bipagem (um só lugar): ok = bip agudo; aviso = bip médio duplo; erro = zumbido grave longo.
// Usa a Web Audio API (sem arquivo de som). Falha em silêncio se o navegador bloquear o áudio.
let ctx: AudioContext | null = null;
function tom(freq: number, ini: number, dur: number, tipo: OscillatorType, vol: number) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = tipo; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, ctx.currentTime + ini);
  g.gain.exponentialRampToValueAtTime(vol, ctx.currentTime + ini + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ini + dur);
  o.connect(g); g.connect(ctx.destination);
  o.start(ctx.currentTime + ini); o.stop(ctx.currentTime + ini + dur + 0.02);
}
// fiscal = quatro notas subindo, duas vezes (pedido para aprovar no Syntech). Diferente do toque do chat/WhatsApp.
export function tocarSom(tipo: "ok" | "aviso" | "erro" | "fiscal") {
  try {
    if (!ctx) { const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext; ctx = new AC(); }
    if (ctx.state === "suspended") void ctx.resume();
    if (tipo === "ok") tom(1320, 0, 0.12, "sine", 0.25);
    else if (tipo === "fiscal") { for (const t0 of [0, 0.9]) [523, 659, 784, 1047].forEach((f, i) => tom(f, t0 + i * 0.13, i === 3 ? 0.4 : 0.14, "triangle", 0.45)); }
    else if (tipo === "aviso") { tom(700, 0, 0.1, "square", 0.15); tom(700, 0.16, 0.1, "square", 0.15); }
    else { tom(180, 0, 0.45, "sawtooth", 0.3); tom(140, 0.2, 0.45, "sawtooth", 0.3); }
  } catch { /* sem áudio */ }
}
