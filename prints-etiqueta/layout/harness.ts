import { etiquetaPecaHtml } from "./wt-lay/web/src/etiquetaPeca";
const nomes: [string,string,string,string][] = [
 ["Kit Balls","Almofada 50x50","AREIA","Decor Casa Bella Comércio de Presentes LTDA"],
 ["Kit Daytona","Almofada 50x50","OFF WHITE / CINZA CHUMBO","Loja do Zé"],
 ["Kit Montana","Peseira 40x180","TERRACOTA","Maria Aparecida dos Santos Souza ME"],
 ["Colméia","Manta 130x170","VERDE MUSGO ESCURO","Casa & Conforto Decorações"],
 ["Peseira Dália","Peseira 90x200","BROWN","Armarinhos São João"],
 ["Kit Pérola Premium Edição Especial","Almofada 50×50 Capa","AREIA / OFF WHITE / TERRACOTA","Ateliê Casa Nova Home Decor Ltda"],
 ["Alana","Almofada 45x45","CINZA","Joana"],
];
let h=""; const w=50, H=30, pageW=102, gap=6, w2=(pageW-gap)/2;
const css = `@page{size:${pageW}mm ${H}mm;margin:0}*{box-sizing:border-box}body{margin:0}.pg{position:relative;overflow:hidden;page-break-after:always;width:${pageW}mm;height:${H}mm}.et{position:absolute;overflow:hidden;padding:1.4mm 2.2mm;top:0;height:${H}mm;width:${w2}mm}.et{outline:0.1mm solid #ccc}`;
const labels:string[]=[]; 
for(let i=1;i<=19;i++){const n=nomes[(i-1)%nomes.length]; labels.push(`<div class="et" style="left:__X__mm">${etiquetaPecaHtml({nome:n[0],tipoTam:n[1],cor:n[2],cliente:n[3],codigo:"C1010-"+String(i).padStart(3,"0")},w2,H)}</div>`);}
for(let i=0;i<labels.length;i+=2){h+=`<div class="pg">${labels[i].replace("__X__","0")}${labels[i+1]?labels[i+1].replace("__X__",String(w2+gap)):""}</div>`;}
document.head.insertAdjacentHTML("beforeend",`<style>${css}</style>`); document.body.innerHTML=h;
