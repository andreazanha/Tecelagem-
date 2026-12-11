import { spawn } from "node:child_process";
import fs from "node:fs";
const CH = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const out = process.argv[2];
const prof = process.argv[3];
const W=+process.argv[4]||1920,H=+process.argv[5]||1080;
const base = "http://localhost:8794";
const lr = await fetch(base + "/api/usuarios/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ usuario: "admin", senha: "admin" }) });
const tok = /bt_sess=([^;]+)/.exec(lr.headers.get("set-cookie"))[1];
const ch = spawn(CH, ["--headless=new", "--remote-debugging-port=9334", "--user-data-dir=" + prof, "--hide-scrollbars", "--no-first-run", "about:blank"], { stdio: "ignore" });
let tgt; for (let i = 0; i < 40; i++) { try { tgt = (await (await fetch("http://127.0.0.1:9334/json")).json()).find(t => t.type === "page"); if (tgt) break; } catch {} await new Promise(r => setTimeout(r, 500)); }
const ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.value;
const sleep = ms => new Promise(r => setTimeout(r, ms));
await send("Network.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send("Page.enable");
await send("Page.navigate", { url: base + "/login" });
await sleep(3000);
await ev(`(()=>{const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}))};const i=document.querySelectorAll("input");set(i[0],"admin");set(i[1],"admin");[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Entrar").click()})()`);
await sleep(3500);
await send("Page.navigate", { url: base + "/gestao-catalogos" });
await sleep(4500);

const clk=(txt,sel)=>ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(txt)} && (!${JSON.stringify(sel||'')}||b.closest(${JSON.stringify(sel||'body')})))?.click()`);
const shot=async(nome)=>{await sleep(1500);const r=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(out+'/'+nome+'-'+W+'x'+H+'.png',Buffer.from(r.data,'base64'));};
const rolar=(y)=>ev(`(()=>{const e=document.querySelector('.gc-pag');if(e)e.scrollTop=${y}})()`);

const dbl=(txt)=>ev(`[...document.querySelectorAll('tr')].find(r=>/${txt}/i.test(r.textContent))?.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
const rolaF=(y)=>ev(`document.querySelectorAll('.gc-ficha, .gc-ficha *').forEach(x=>{if(x.scrollHeight>x.clientHeight+20&&getComputedStyle(x).overflowY!=='visible')x.scrollTop=${y}})`);

const rolaTxt=(txt)=>ev(`(()=>{const el=[...document.querySelectorAll(".gc-ficha span, .gc-ficha .ds-seclab")].find(e=>e.textContent.trim().startsWith(${JSON.stringify(txt)}));if(el)el.scrollIntoView({block:"start"})})()`);
const setSel=(label,txt)=>ev(`(()=>{const s=document.querySelector(\'select[aria-label="${label}"]\');const o=[...s.options].find(o=>o.textContent.includes(${JSON.stringify(txt)}));Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(s,o.value);s.dispatchEvent(new Event("change",{bubbles:true}));return o.textContent})()`);
await clk("KT",".gc-tabs"); await sleep(800); await dbl("P[ÉE]ROLA"); await sleep(1500);
await shot("G1-ficha-kt-antes-sem-fotos");
await clk("Reaproveitar fotos de outro grupo…"); await sleep(500);
console.log("origem:", await setSel("Anúncio de origem","Normal"));
await sleep(300); await shot("G2-escolhendo-origem");
await clk("Copiar"); await sleep(800); await shot("G3-confirmacao");
await ev(`[...document.querySelectorAll("button")].filter(b=>b.textContent.trim()==="Copiar" && !b.closest(".gc-copia")).pop()?.click()`); await sleep(2500);
await shot("G4-ficha-kt-depois-com-fotos");
ws.close(); ch.kill(); process.exit(0);
