// ─────────────────────────────────────────────────────────────────────────────
// Big Tricot Financeiro — camada DESKTOP (Electron).
// Abre o sistema (publicado na nuvem) numa JANELA PRÓPRIA, como um programa normal
// do Windows — sem cara de navegador. Nada do sistema web é reescrito: o Electron
// só carrega a URL do app.
//
// Segurança: contextIsolation ligado, nodeIntegration desligado, sandbox ligado,
// sem preload/Node exposto, só carrega https, e qualquer link/arquivo externo
// (ex.: abrir um boleto) vai pro navegador do sistema.
// ─────────────────────────────────────────────────────────────────────────────
"use strict";
const { app, BrowserWindow, shell, Menu } = require("electron");

// URL do app publicado (pode trocar pela variável de ambiente FINANCEIRO_APP_URL).
// Padrão: mesma conta Cloudflare do ERP.
const APP_URL = (process.env.FINANCEIRO_APP_URL || "https://bigtricot-financeiro.andre-sellmac.workers.dev").replace(/\/$/, "");
const TITULO = "Big Tricot Financeiro";

let win = null;

function urlValida(u) {
  try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:"; }
  catch { return false; }
}

function criarJanela() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 900, minHeight: 600, show: false,
    backgroundColor: "#17253f",
    title: TITULO,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  Menu.setApplicationMenu(null);      // sem barra de menu do navegador
  win.loadURL(APP_URL);
  win.once("ready-to-show", () => win.show());

  // Mantém o título fixo (não deixa a página trocar o nome da janela).
  win.on("page-title-updated", (e) => { e.preventDefault(); if (win && !win.isDestroyed()) win.setTitle(TITULO); });

  // Popups e downloads (ex.: abrir um boleto/PDF anexado) vão pro navegador do sistema.
  win.webContents.setWindowOpenHandler(({ url }) => { if (urlValida(url)) shell.openExternal(url); return { action: "deny" }; });

  // Não deixa a janela "sair" do app pra um site externo: abre externo no navegador.
  win.webContents.on("will-navigate", (e, url) => {
    try {
      const dest = new URL(url); const base = new URL(APP_URL);
      if (dest.origin !== base.origin) { e.preventDefault(); if (urlValida(url)) shell.openExternal(url); }
    } catch { /* ignore */ }
  });

  win.on("closed", () => { win = null; });
}

app.whenReady().then(criarJanela);
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) criarJanela(); });
