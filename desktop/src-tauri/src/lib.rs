// Big Tricot Desktop — "casco" nativo (Tauri 2) que abre o sistema web completo
// (https://sistema.bigtricot.com.br) dentro de uma janela própria do Windows.
//
// Regras de navegação ("tudo dentro do app", nada abre Chrome/Edge):
//   • Páginas do Big Tricot (mesmo host, *.bigtricot.com.br, *.workers.dev, localhost)
//     abrem DENTRO da janela.
//   • Qualquer outro endereço (link externo) é BARRADO na janela e aberto no navegador
//     padrão do sistema — comportamento seguro e previsível.
//   • window.open(url) e <a target="_blank"> são tratados por um script injetado (ver NAV_SCRIPT):
//     URL interna → sobreposição interna (iframe por cima do sistema, com botão Fechar);
//     janela em branco pra escrever+imprimir → iframe escondido (imprime dentro do app).

use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

// Endereço inicial do sistema (a versão web continua existindo normalmente).
const URL_INICIAL: &str = "https://sistema.bigtricot.com.br/";

// Host que faz parte do Big Tricot (abre dentro do app). Qualquer outro vai pro navegador do SO.
fn host_interno(host: &str) -> bool {
    let h = host.to_ascii_lowercase();
    h.is_empty()
        || h == "bigtricot.com.br"
        || h.ends_with(".bigtricot.com.br")
        || h.ends_with(".workers.dev") // staging/preview
        || h == "localhost"
        || h == "127.0.0.1"
}

// Script injetado em TODA página (roda antes do site). Mantém a navegação dentro do app:
//  - marca que está rodando no app (window.__BIG_TRICOT_DESKTOP__);
//  - window.open(url) interno → sobreposição com iframe (não perde a tela atual);
//  - window.open("") (escrever HTML + imprimir) → iframe escondido que imprime no app;
//  - cliques em <a target="_blank"> → mesma lógica do window.open.
// Links externos caem no on_navigation (Rust) e abrem no navegador do sistema.
const NAV_SCRIPT: &str = r#"
(function(){
  if (window.__BIG_TRICOT_DESKTOP__) return;
  window.__BIG_TRICOT_DESKTOP__ = true;
  try { document.documentElement.setAttribute('data-bigtricot-app','1'); } catch(e){}

  function abs(u){ try { return new URL(u, location.href).href; } catch(e){ return String(u||''); } }
  function interno(u){
    try {
      var h = new URL(u, location.href).host.toLowerCase();
      return h === location.host || h === 'bigtricot.com.br' || /\.bigtricot\.com\.br$/.test(h)
          || /\.workers\.dev$/.test(h) || h === 'localhost' || h === '127.0.0.1';
    } catch(e){ return true; }
  }

  // Sobreposição interna: mostra um PDF/relatório/imagem por cima do sistema, sem abrir navegador.
  // Catálogo interno e área do representante abrem SEM a barra "Visualização": o botão Fechar fica no cabeçalho do próprio
  // portal e avisa esta camada por postMessage (ver o ouvinte 'message' mais abaixo).
  function semBarra(u){
    try { var x = new URL(u, location.href); return x.pathname.indexOf('/catalogo-interno') === 0 || /^vendas\./i.test(x.hostname); }
    catch(e){ return false; }
  }
  var _ultOv = { u: '', t: 0 };
  function sobrepor(url){
    // Um clique pode disparar o window.open duas vezes (link + código da página): ignora o repetido em 1,5 s.
    var agora = Date.now();
    if (_ultOv.u === url && agora - _ultOv.t < 1500) return;
    _ultOv = { u: url, t: agora };
    var sem = semBarra(url);
    var ov = document.createElement('div');
    ov.setAttribute('data-bigtricot-ov','1');
    ov.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#0b0b0e;display:flex;flex-direction:column';
    var bar = document.createElement('div');
    bar.style.cssText = 'flex:none;height:36px;box-sizing:border-box;background:#17253F;color:#fff;display:flex;align-items:center;gap:8px;padding:0 12px;font:600 12.5px system-ui,Segoe UI,Arial';
    var titulo = document.createElement('span'); titulo.textContent = 'Visualização'; titulo.style.cssText = 'margin-right:auto;opacity:.85';
    // Mesmo padrao do botao "Sair" do portal: fundo transparente, borda cinza discreta, texto e icone brancos (amarelo so p/ alerta).
    var fechar = document.createElement('button'); fechar.type = 'button';
    fechar.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg><span>Fechar</span>';
    fechar.style.cssText = 'display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 12px;box-sizing:border-box;background:transparent;color:#fff;border:1px solid rgba(255,255,255,.35);border-radius:6px;font:600 12.5px system-ui,Segoe UI,Arial;cursor:pointer';
    fechar.addEventListener('mouseenter', function(){ fechar.style.background = 'rgba(255,255,255,.08)'; });
    fechar.addEventListener('mouseleave', function(){ fechar.style.background = 'transparent'; });
    var ifr = document.createElement('iframe'); ifr.name = sem ? 'bigtricot-visualizacao-sembarra' : 'bigtricot-visualizacao'; ifr.src = url;
    ifr.style.cssText = 'flex:1;width:100%;border:0;background:#fff';
    function sair(){ try{ ov.remove(); }catch(e){} document.removeEventListener('keydown', onKey, true); }
    ov._sair = sair;
    function onKey(e){ if(e.key === 'Escape') sair(); }
    fechar.addEventListener('click', sair);
    bar.appendChild(titulo); bar.appendChild(fechar);
    if (!sem) ov.appendChild(bar);  // sem barra: o iframe ocupa a janela inteira
    ov.appendChild(ifr);
    (document.body || document.documentElement).appendChild(ov);
    document.addEventListener('keydown', onKey, true);
  }

  window.addEventListener('message', function(e){
    try {
      var d = e.data;
      if (!d || d.bigtricot !== 'fechar-visualizacao') return;
      if (!interno(e.origin)) return;
      var ovs = document.querySelectorAll('[data-bigtricot-ov]');
      for (var i = 0; i < ovs.length; i++) {
        var f = ovs[i].querySelector('iframe');
        if (f && f.contentWindow === e.source && ovs[i]._sair) { ovs[i]._sair(); return; }
      }
    } catch(x){}
  }, false);

  // Janela em branco pra escrever HTML e imprimir → iframe escondido (imprime dentro do app).
  function janelaImpressao(){
    var ifr = document.createElement('iframe');
    ifr.setAttribute('aria-hidden','true');
    ifr.style.cssText = 'position:fixed;left:-99999px;top:0;width:900px;height:600px;border:0;opacity:0';
    (document.body || document.documentElement).appendChild(ifr);
    var w = ifr.contentWindow;
    try { w.addEventListener('afterprint', function(){ setTimeout(function(){ if(ifr.parentNode) ifr.remove(); }, 400); }); } catch(e){}
    setTimeout(function(){ if(ifr.parentNode) ifr.remove(); }, 180000); // trava de segurança
    return w;
  }

  var _open = window.open;
  window.open = function(u, name, feats){
    try {
      if (!u) { return janelaImpressao(); }          // abrir "" → escrever + imprimir
      var full = abs(u);
      if (interno(full)) { sobrepor(full); return null; }  // PDF/relatório/imagem → sobreposição interna
      location.assign(full);                          // externo → on_navigation manda pro navegador
      return null;
    } catch(e) {
      return _open ? _open.apply(window, arguments) : null;
    }
  };

  document.addEventListener('click', function(e){
    var el = e.target;
    while (el && el.tagName !== 'A') { el = el.parentElement; }
    if (el && el.tagName === 'A' && el.getAttribute('target') === '_blank' && el.href) {
      e.preventDefault(); e.stopPropagation();
      window.open(el.href);
    }
  }, true);
})();
"#;

// ATUALIZAÇÃO AUTOMÁTICA DO APP (o "casco" nativo). As mudanças do SISTEMA já chegam sozinhas (o app carrega a
// versão viva do servidor); aqui é só o programa em si:
//   • App ABERTO: confere ao abrir e depois a cada 15 minutos; achou versão nova → instala e reinicia (com aviso na tela).
//   • App FECHADO: uma tarefa agendada do Windows (a cada 2 horas, só do usuário atual, sem administrador) roda
//     "big-tricot-desktop.exe --atualizar" em silêncio: baixa e instala a versão nova e sai, sem abrir janela.
const INTERVALO_ATUALIZACAO_SEG: u64 = 15 * 60;
const NOME_TAREFA: &str = "BigTricotAtualizar";

// true = havia versão nova e ela foi baixada/instalada.
async fn instalar_se_houver(handle: &tauri::AppHandle) -> bool {
    let updater = match handle.updater() {
        Ok(u) => u,
        Err(_) => return false,
    };
    match updater.check().await {
        Ok(Some(update)) => update.download_and_install(|_baixado, _total| {}, || {}).await.is_ok(),
        _ => false,
    }
}

fn avisar_reinicio(handle: &tauri::AppHandle) {
    if let Some(w) = handle.get_webview_window("main") {
        let _ = w.eval("try{var d=document.createElement('div');d.textContent='Atualizando o Big Tricot… reiniciando em alguns segundos.';d.style.cssText='position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;background:#17253F;color:#fff;padding:12px 18px;border-radius:10px;font:600 14px system-ui,Segoe UI,Arial';document.body.appendChild(d);}catch(e){}");
    }
}

// App aberto: ao abrir e a cada 15 minutos.
fn ciclo_atualizacao(handle: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        let instalou = tauri::async_runtime::block_on(instalar_se_houver(&handle));
        if instalou {
            avisar_reinicio(&handle);
            std::thread::sleep(std::time::Duration::from_secs(4));
            handle.restart();
        }
        std::thread::sleep(std::time::Duration::from_secs(INTERVALO_ATUALIZACAO_SEG));
    });
}

// Existe OUTRO Big Tricot aberto além deste processo? (então ele mesmo cuida da atualização)
fn ja_tem_outra_instancia() -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if let Ok(o) = std::process::Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq big-tricot-desktop.exe", "/NH"])
            .creation_flags(0x0800_0000)
            .output()
        {
            let t = String::from_utf8_lossy(&o.stdout).to_lowercase();
            return t.matches("big-tricot-desktop.exe").count() >= 2;
        }
    }
    false
}

// Cria/atualiza a tarefa agendada do Windows (do usuário atual) que atualiza o app com ele FECHADO.
fn garantir_tarefa_agendada() {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let exe = match std::env::current_exe() {
            Ok(p) => p,
            Err(_) => return,
        };
        let tr = format!("\"{}\" --atualizar", exe.display());
        let _ = std::process::Command::new("schtasks")
            .args(["/Create", "/TN", NOME_TAREFA, "/TR", &tr, "/SC", "HOURLY", "/MO", "2", "/F"])
            .creation_flags(0x0800_0000)
            .output();
    }
}

// Modo silencioso (tarefa agendada): confere, instala se houver e SAI. Não abre janela.
fn modo_atualizar() {
    if ja_tem_outra_instancia() {
        return;
    }
    let app = match tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(tauri::generate_context!())
    {
        Ok(a) => a,
        Err(_) => return,
    };
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        let _ = tauri::async_runtime::block_on(instalar_se_houver(&handle));
        handle.exit(0);
    });
    app.run(|_app, evento| {
        if let tauri::RunEvent::ExitRequested { api, code, .. } = evento {
            if code.is_none() {
                api.prevent_exit(); // sem janela: só sai quando a atualização terminar
            }
        }
    });
}

pub fn run() {
    if std::env::args().any(|a| a == "--atualizar") {
        modo_atualizar();
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            // Atualização automática do app: ao abrir e a cada 15 min; e tarefa agendada p/ atualizar com o app fechado.
            ciclo_atualizacao(app.handle().clone());
            garantir_tarefa_agendada();

            let handle = app.handle().clone();
            let inicial = Url::parse(URL_INICIAL).expect("URL inicial inválida");

            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(inicial))
                .title(concat!("Big Tricot — v", env!("CARGO_PKG_VERSION")))
                // Sempre abre MAXIMIZADA (ocupa a área útil da tela e deixa a barra de tarefas do Windows visível).
                // O tamanho abaixo só vale se o usuário "restaurar" a janela.
                .inner_size(1360.0, 860.0)
                .min_inner_size(1024.0, 640.0)
                .maximized(true)
                .initialization_script(NAV_SCRIPT)
                .on_navigation(move |url| {
                    let interno = host_interno(url.host_str().unwrap_or(""));
                    if !interno {
                        // Link externo: não navega dentro do app; abre no navegador do sistema.
                        let _ = handle.opener().open_url(url.to_string(), None::<&str>);
                    }
                    interno
                })
                .build()
                .expect("falha ao criar a janela principal do Big Tricot");
            // Garante o maximizado mesmo se o Windows ignorar a opção na criação (tela pequena/escala).
            if let Some(w) = app.get_webview_window("main") { let _ = w.maximize(); }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Big Tricot Desktop");
}
