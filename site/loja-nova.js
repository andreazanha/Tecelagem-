  // ================= CATÁLOGO NOVO (visual) =================
  // Inserido por scripts/gen-site-template.mjs DENTRO do script da loja: usa os mesmos produtos, preços, estoque,
  // carrinho, reserva e login. Só troca o desenho. LIGADO em TODOS os catálogos (cliente, representante e equipe);
  // ?novo=0 volta ao desenho antigo (saída de emergência) e ?novo=1 desfaz isso.
  var PORTAL = (function(){ try{ return window.__REP_PORTAL__===true || window.__CAT_INTERNO__===true || new URLSearchParams(location.search).get("rep")==="1"; }catch(e){ return false; } })();
  var NOVO = (function(){
    try{
      var v=new URLSearchParams(location.search).get("novo");
      if(PORTAL) return v!=="0";
      if(window.__NOVO__===true) return true;
      if(v==="0") sessionStorage.setItem("bt_novo","0"); else if(v==="1") sessionStorage.removeItem("bt_novo");
      return sessionStorage.getItem("bt_novo")!=="0";
    }catch(e){ return true; }
  })();
  if(NOVO) montarNovo();

  function montarNovo(){
    var VT = D.vitrine || {inicio:[], categorias:[], nomes:[], de:{}};
    var $ = function(id){ return document.getElementById(id); };
    var BANNER=document.getElementById("banner");   // guardado: um aviso de link inativo apaga a área onde ele está
    var LISTA=[], ORIGEM={hash:"#/", nome:"Início"}, BASE="#/", FILTRO={cor:"",tam:"",pronta:"",ordem:"sugerida",q:""}, CAT_ATUAL="", MIDIA=0, rolagem={};
    var SV={
      lupa:'<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>', conta:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
      caixa:'<path d="M21 8 12 3 3 8v8l9 5 9-5Z"/><path d="m3 8 9 5 9-5M12 13v8"/>', sacola:'<path d="M5 8h14l-1 13H6Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
      menu:'<path d="M3 6h18M3 12h18M3 18h18"/>', esq:'<path d="m15 18-6-6 6-6"/>', dir:'<path d="m9 18 6-6-6-6"/>', x:'<path d="M18 6 6 18M6 6l12 12"/>',
      link:'<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
      zoom:'<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>'
    };
    function ic(n){ return '<svg class="nv-ic" viewBox="0 0 24 24" aria-hidden="true">'+SV[n]+'</svg>'; }

    // ---------- categorias ----------
    function nomeCat(k){ var c=(VT.nomes||[]).filter(function(x){return x.key===k;})[0]; if(c) return c.nome; var cl=(VT.colecoes||[]).filter(function(x){return x.key===k;})[0]; if(cl) return cl.nome; var s=SECOES.filter(function(x){return x.key===k;})[0]; if(s&&s.colecao){ var p=PRODUTOS.filter(function(x){return x.colecao===k&&x.colecao_nome;})[0]; if(p) return p.colecao_nome; } return s?s.titulo:k; }
    function pagina(k){ return (VT.categorias||[]).filter(function(x){return x.key===k;})[0] || {key:k, visivel:true}; }
    // KT/ED zerado em TODAS as cores sai da vitrine (regra do André). Sem estoque lido ainda (visitante) nada some.
    function esgotado(p){
      if(temLimiteEstoque(p) && EST_AGUARDA) return true;   // estoque ainda carregando: não mostra pra não piscar
      if(!temLimiteEstoque(p) || !Object.keys(EST).length) return false;
      var cs=(p.cores||[]).filter(function(c){return !c.oculta;});
      return cs.length>0 && !cs.some(function(c){ return corComEstoque(p,c.id_cor); });
    }
    function disponiveis(){ return PRODUTOS.filter(function(p){ return !esgotado(p); }); }
    function produtosDa(k, semFiltroEstoque){
      var s=SECOES.filter(function(x){return x.key===k;})[0], pg=pagina(k), inc=pg.incluir||[];
      var l=(semFiltroEstoque?PRODUTOS:disponiveis()).filter(function(p){ if(inc.indexOf(String(p.id))>=0) return true; var so=(VT.so||{})[p.id]; if(so) return so===k; if(s && s.test(p)) return true; return ((VT.de||{})[p.id]||[]).indexOf(k)>=0; });
      l.sort(function(a,b){ return String(a.nome).localeCompare(String(b.nome),"pt"); });
      if(pg.manual&&pg.ordem&&pg.ordem.length){ var o=pg.ordem; l.sort(function(a,b){ var i=o.indexOf(String(a.id)), j=o.indexOf(String(b.id)); return (i<0?9999:i)-(j<0?9999:j); }); }
      return l;
    }
    function categorias(){
      var ordem=(VT.categorias||[]).map(function(c){return c.key;}); SECOES.forEach(function(s){ if(ordem.indexOf(s.key)<0) ordem.push(s.key); });
      return ordem.filter(function(k){ return pagina(k).visivel!==false && produtosDa(k, EST_AGUARDA).length; });
      /* enquanto o estoque carrega, o MENU conta todos os produtos (kits/ED só somem das páginas): assim o menu não vai aparecendo aos poucos */
    }
    function rotuloProduto(p){
      if(p._kit) return p._edicao_limitada?"Edição Limitada · Kit":"Kit pronta entrega";
      if(p._edicao_limitada) return "Edição Limitada";
      if(p.pronta_entrega) return "Pronta Entrega";
      return p.linha==="polisoft"?"Linha Polisoft":p.linha==="soft"?"Linha Soft":p.linha==="natal"?"Natal":"Big Tricot";
    }

    // ---------- busca / filtros ----------
    function limpo(s){ return String(s||"").normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase(); }
    function nomesCores(p){ return coresVisiveis(p).map(function(c){ return (CORES[c.id_cor]||{}).nome||""; }).filter(Boolean); }
    function codigos(p){ var l=[String(p.id)]; (p.grupos||[]).forEach(function(g){(g.linhas||[]).forEach(function(x){ l.push(x.cod); });}); return l; }
    function medidas(p){ var l=[]; (p.grupos||[]).forEach(function(g){(g.linhas||[]).forEach(function(x){ var m=medidaDe(x.id_tamanho); if(m&&l.indexOf(m)<0) l.push(m); });}); return l; }
    function casa(p,q){ if(!q) return true; var alvo=limpo([p.nome, rotuloProduto(p)].concat(codigos(p), nomesCores(p)).join(" | ")); return limpo(q).split(/\s+/).every(function(t){ return !t||alvo.indexOf(t)>=0; }); }
    function filtrar(base){
      var l=base.filter(function(p){
        if(!casa(p,FILTRO.q)) return false;
        if(FILTRO.cor && nomesCores(p).indexOf(FILTRO.cor)<0) return false;
        if(FILTRO.tam && medidas(p).indexOf(FILTRO.tam)<0) return false;
        if(FILTRO.pronta==="sim" && !p.pronta_entrega) return false;
        if(FILTRO.pronta==="nao" && p.pronta_entrega) return false;
        return true;
      });
      if(FILTRO.ordem==="az") l.sort(function(a,b){ return String(a.nome).localeCompare(String(b.nome),"pt"); });
      if(FILTRO.ordem==="menor"||FILTRO.ordem==="maior") l.sort(function(a,b){ var x=menorPreco(a)||1e12, y=menorPreco(b)||1e12; return FILTRO.ordem==="menor"?x-y:(menorPreco(b)||0)-(menorPreco(a)||0); });
      return l;
    }

    // ---------- cartão ----------
    function fundo(u){ return "url('"+String(u).replace(/'/g,"%27")+"')"; }
    function precoCartao(p){
      if(!LIBERADO) return '<div class="nv-preco nv-trava">Entre para ver os preços</div>';
      var m=menorPreco(p); if(!m) return '<div class="nv-preco">&nbsp;</div>';
      var o=menorPreco0(p);
      return '<div class="nv-preco">a partir de '+(o>m?'<s>'+brl(o)+'</s> ':'')+'<b>'+brl(m)+'</b></div>';
    }
    function bolinhas(p){
      var cs=coresVisiveis(p); // KT/ED: cor zerada também não aparece na vitrine
      return '<div class="nv-bolas">'+cs.slice(0,4).map(function(c){ var f=corFotoDe(p,c.id_cor); return '<i style="'+(f?"background-image:"+esc(fundo(f)):"background:"+esc((CORES[c.id_cor]||{}).hex||"#ddd"))+'"></i>'; }).join("")+(cs.length>4?'<span>+ '+(cs.length-4)+' cores</span>':'')+'</div>';
    }
    function cartao(p,selo){
      var f=p.fotoMini||p.foto; if(p.ultimas_unidades) selo="Últimas unidades"; // fora de linha com saldo: selo automático (sem desconto)
      if(p.tarja) selo=p.tarja; // tarja escrita pelo Master na Gestão (vale mais que o selo automático)
      return '<a class="nv-card" data-id="'+esc(p.id)+'" href="#/p/'+encodeURIComponent(p.id)+'">'+
        '<div class="nv-foto'+(p.fotoEnc?' enc':'')+'"><span class="nv-sem serif">'+esc(inicial(p.nome))+'</span>'+(f?'<img loading="lazy" decoding="async" src="'+esc(f)+'" alt="'+esc(p.nome)+'" onload="this.parentNode.classList.add(\'ok\')" onerror="this.remove()">':'')+(selo?'<em'+((p.ultimas_unidades||p.tarja)?' class="ult"':'')+'>'+esc(selo)+'</em>':'')+'</div>'+
        '<div class="nv-nome serif">'+esc(window.__escrita(p.nome))+'</div><div class="nv-linha">'+esc(rotuloProduto(p))+'</div>'+precoCartao(p)+bolinhas(p)+'</a>';
    }
    function grade(l,selo){ return '<div class="nv-grade">'+l.map(function(p){return cartao(p,selo);}).join("")+'</div>'; }

    // ---------- cabeçalho ----------
    document.body.classList.add("nv");
    if(LINK_REP) document.body.classList.add("nv-rep");
    if(PORTAL) document.body.classList.add("nv-portal");
    var topo=document.createElement("header"); topo.id="nvTopo";
    topo.innerHTML='<div class="nv-h1"><button type="button" id="nvMenuBt" aria-label="Categorias">'+ic("menu")+'</button><a class="nv-logo" href="#/"><img src="/logo-bt-mark.png" alt="Big Tricot Home Decor"></a><div class="nv-busca">'+ic("lupa")+'</div>'+
      '<div class="nv-acoes"><div class="nv-conta">'+ic("conta")+'<span id="nvConta"></span></div><button type="button" id="nvMeus">'+ic("caixa")+'<span>Meus pedidos</span></button><button type="button" id="nvCart">'+ic("sacola")+'<span>Carrinho</span><b id="nvCartN">0</b></button></div></div>'+
      '<nav class="nv-menu" id="nvMenu"></nav>';
    var antes=document.querySelector(".buscafaixa");
    antes.parentNode.insertBefore(topo, antes);
    topo.insertBefore($("consultaBar"), topo.firstChild);
    var campo=$("q"); campo.placeholder="Buscar produto, referência ou cor"; // busca fica somente-leitura quando não está em uso: o navegador não joga e-mail/login salvo nela
    campo.removeAttribute("onfocus"); campo.setAttribute("readonly","");
    ["pointerdown","touchstart","focus"].forEach(function(ev){ campo.addEventListener(ev,function(){ campo.removeAttribute("readonly"); },{passive:true}); });
    topo.querySelector(".nv-busca").appendChild(campo);
    $("nvConta").appendChild($("saudacao"));
    var voltarArea=$("repVoltarCat"); if(voltarArea) topo.querySelector(".nv-h1").insertBefore(voltarArea, topo.querySelector(".nv-h1").firstChild);   // aparece só no modo representante
    $("nvCart").onclick=function(){ $("abrirCart").click(); };
    $("nvMeus").onclick=function(){ $("abrirMeus").click(); };
    var gaveta=document.createElement("div"); gaveta.id="nvGaveta"; document.body.appendChild(gaveta);
    $("nvMenuBt").onclick=function(){
      gaveta.innerHTML='<div class="nv-gav"><div class="nv-gh"><b class="serif">Categorias</b><button type="button" data-f="1" aria-label="Fechar">'+ic("x")+'</button></div><a href="#/">Início</a>'+
        categorias().map(function(k){ var p0=produtosDa(k)[0]||{}; var f=pagina(k).bannerMobile||pagina(k).banner||p0.fotoMini||p0.foto||""; return '<a href="#/c/'+k+'"><i style="'+(f?"background-image:"+esc(fundo(f)):"")+'"></i>'+esc(nomeCat(k))+ic("dir")+'</a>'; }).join("")+'</div>';
      gaveta.classList.add("show");
    };
    gaveta.onclick=function(e){ if(e.target===gaveta||e.target.closest("[data-f]")||e.target.closest("a")) gaveta.classList.remove("show"); };
    var contar=atualizarCartN; atualizarCartN=function(){ contar(); $("nvCartN").textContent=cartQtd(); };

    // O menu só é desenhado quando TUDO que decide quais categorias existem já chegou (configuração da Gestão, que vem junto com a página,
    // mais exclusivos e estoque). Até lá mostra um esqueleto do mesmo tamanho, sem trocar nome nem ir aparecendo categoria por categoria.
    function menuEspera(){ return !!EST_AGUARDA || (typeof EXCL_AGUARDA!=="undefined"&&EXCL_AGUARDA) || (typeof ESPERA_SESSAO!=="undefined"&&ESPERA_SESSAO&&!(typeof EXCL_OK!=="undefined"&&EXCL_OK)); }
    function menu(){
      var h=BASE;
      var base='<a href="#/"'+(/^#\/?$/.test(h)?' class="on"':'')+'>Início</a>';
      if(menuEspera()){ $("nvMenu").innerHTML=base+'<span class="nv-esq" aria-hidden="true"></span><span class="nv-esq" aria-hidden="true"></span><span class="nv-esq" aria-hidden="true"></span><span class="nv-esq" aria-hidden="true"></span>'; $("nvMenu").setAttribute("aria-busy","true"); return; }
      $("nvMenu").removeAttribute("aria-busy");
      $("nvMenu").innerHTML=base+categorias().map(function(k){ return '<a href="#/c/'+k+'"'+(CAT_ATUAL===k?' class="on"':'')+'>'+esc(nomeCat(k))+'</a>'; }).join("");
    }

    function aberto(){ return $("modal").classList.contains("show"); }

    // ---------- páginas ----------
    function secao(titulo, corpo, link, alt){ return '<section class="nv-sec'+(alt?' alt':'')+'"><div class="nv-th"><h2 class="serif">'+esc(titulo)+'</h2>'+(link?'<a href="'+link+'">Ver todos</a>':'')+'</div>'+corpo+'</section>'; }
    function porIds(ids){ return (ids||[]).map(findProd).filter(function(p){ return p && !esgotado(p); }); }
    function paginaInicio(){
      var ini=(VT.inicio&&VT.inicio.length)?VT.inicio:[{key:"banner",ligada:true},{key:"categorias",ligada:true},{key:"lancamentos",ligada:true},{key:"pronta",ligada:true},{key:"destaques",ligada:true}];
      var html="", vistos=[];
      ini.forEach(function(s){
        if(!s.ligada) return;
        if(s.key==="banner") html+='<div id="nvBanner"></div>';
        else if(s.key==="categorias"){
          html+=secao("Categorias", '<div class="nv-cats">'+(menuEspera()?["","","",""]:categorias()).map(function(k){ if(!k) return '<a class="nv-esq-card" aria-hidden="true"></a>'; var l=produtosDa(k), todos=produtosDa(k, EST_AGUARDA), carregando=todos.length!==l.length; /* estoque ainda chegando: foto de qualquer um e sem número, em vez de "0 produtos" */ var livre=todos.filter(function(p){return p.foto&&vistos.indexOf(p.foto)<0;})[0]||todos[0]; var f=pagina(k).banner||(livre&&(livre.fotoMini||livre.foto))||""; if(livre) vistos.push(livre.foto); return '<a href="#/c/'+k+'" style="'+(f?"background-image:"+esc(fundo(f)):"")+'"><i class="nv-ct"><b class="serif">'+esc(nomeCat(k))+'</b><span>'+(carregando?"&nbsp;":l.length+(l.length===1?" produto":" produtos"))+'</span></i></a>'; }).join("")+'</div>');
        }
        else if(s.key==="lancamentos"){ var a=porIds(s.produtos); if(a.length) html+=secao("Lançamentos", grade(a,"Lançamento")); }
        else if(s.key==="destaques"){ var d=porIds(s.produtos); if(d.length) html+=secao("Destaques", grade(d)); }
        else if(s.key==="pronta"){ var pe=porIds(s.produtos); if(!pe.length) pe=produtosDa("pe").slice(0,8); if(pe.length) html+=secao("Pronta Entrega", grade(pe,"Pronta entrega"), "#/c/pe", true); }
        else if(s.key==="ultimas"){ var ul=disponiveis().filter(function(p){return p.ultimas_unidades;}); if(ul.length) html+=secao("Últimas unidades", grade(ul.slice(0,8))); }
        else if(s.key==="colecoes"){ (VT.colecoes||[]).forEach(function(c){ var l=produtosDa(c.key); if(l.length) html+=secao(c.nome, grade(l.slice(0,4)), "#/c/"+c.key); }); }
      });
      $("app").innerHTML=html;
      var b=$("nvBanner"); if(b&&BANNER) b.appendChild(BANNER);
    }
    function opcoes(rotulo, chave, lista){ return '<label class="nv-sel"><select data-f="'+chave+'"><option value="">'+rotulo+'</option>'+lista.map(function(o){ var v=Array.isArray(o)?o[0]:o, t=Array.isArray(o)?o[1]:o; return '<option value="'+esc(v)+'"'+(FILTRO[chave]===v?' selected':'')+'>'+esc(t)+'</option>'; }).join("")+'</select></label>'; }
    function paginaCategoria(k){
      var base=k?produtosDa(k):disponiveis(), pg=k?pagina(k):{}, titulo=k?(pg.titulo||nomeCat(k)):"Resultado da busca";
      var cores=[], tams=[]; base.forEach(function(p){ nomesCores(p).forEach(function(c){ if(cores.indexOf(c)<0) cores.push(c); }); medidas(p).forEach(function(m){ if(tams.indexOf(m)<0) tams.push(m); }); });
      cores.sort(); tams.sort();
      var dest=pg.destino||{}, href=dest.tipo==="produto"?"#/p/"+encodeURIComponent(dest.valor):dest.tipo==="categoria"?"#/c/"+dest.valor:dest.tipo==="link"?dest.valor:"";
      var ban=pg.banner?'<picture class="nv-cban">'+(pg.bannerMobile?'<source media="(max-width:760px)" srcset="'+esc(pg.bannerMobile)+'">':'')+'<img src="'+esc(pg.banner)+'" alt=""></picture>':'';
      if(ban&&href) ban='<a href="'+esc(href)+'">'+ban+'</a>';
      $("app").innerHTML='<div class="nv-migalha"><a href="#/">Início</a> › '+esc(titulo)+'</div>'+ban+
        '<div class="nv-chead"><div><h1 class="serif">'+esc(titulo)+'</h1>'+(pg.descricao?'<p>'+esc(pg.descricao)+'</p>':'')+(pg.botao&&href?'<a class="nv-bt" href="'+esc(href)+'">'+esc(pg.botao)+'</a>':'')+'</div>'+(k?'<button type="button" class="nv-bt2" id="nvCopiar">'+ic("link")+'Copiar link desta página</button>':'')+'</div>'+
        '<div class="nv-filtros">'+opcoes("Cor","cor",cores)+opcoes("Tamanho","tam",tams)+(k==="pe"?"":opcoes("Pronta entrega","pronta",[["sim","Só pronta entrega"],["nao","Só sob encomenda"]]))+'<span id="nvQtd"></span>'+
          '<label class="nv-sel"><select data-f="ordem"><option value="sugerida">Ordem sugerida</option><option value="az"'+(FILTRO.ordem==="az"?" selected":"")+'>Nome (A a Z)</option>'+(LIBERADO?'<option value="menor"'+(FILTRO.ordem==="menor"?" selected":"")+'>Menor preço</option><option value="maior"'+(FILTRO.ordem==="maior"?" selected":"")+'>Maior preço</option>':'')+'</select></label></div>'+
        '<div class="nv-sec" id="nvRes"></div>'+(k?'<div class="nv-outras"><b>Outras categorias:</b>'+categorias().filter(function(x){return x!==k;}).map(function(x){ return '<a href="#/c/'+x+'">'+esc(nomeCat(x))+'</a>'; }).join("")+'</div>':'');
      function lista(){
        var l=filtrar(base); if(!aberto()){ LISTA=l.map(function(p){return String(p.id);}); ORIGEM={hash:BASE, nome:titulo}; }
        $("nvQtd").textContent=l.length+(l.length===1?" produto":" produtos");
        $("nvRes").innerHTML=l.length?grade(l):'<div class="vazio">'+(EST_AGUARDA?'Carregando o estoque…':'Nada encontrado. Tire um filtro ou mude a busca.')+'</div>';
      }
      [].forEach.call($("app").querySelectorAll("select[data-f]"),function(s){ s.onchange=function(){ FILTRO[s.getAttribute("data-f")]=s.value; lista(); }; });
      var cp=$("nvCopiar"); if(cp) cp.onclick=function(){ copiarLink("#/c/"+k); };
      lista();
    }
    // A loja roda DENTRO da página de pedidos.bigtricot.com.br (num endereço workers.dev): o link para mandar a
    // alguém tem que ser o da página de fora, que repassa o ?... e o #... para a loja. Só vão o representante e o modo.
    function linkPublico(hash){
      var de=new URLSearchParams(location.search), qs=new URLSearchParams();
      ["r","m"].forEach(function(n){ if(de.get(n)) qs.set(n, de.get(n)); });
      var h=location.hostname, publico=/\.workers\.dev$/.test(h)||h==="pedidos.bigtricot.com.br";
      return (publico?"https://pedidos.bigtricot.com.br/":location.origin+location.pathname)+"?"+qs.toString()+hash;
    }
    function copiarLink(hash){
      if(PORTAL) return linkDoPortal(hash);
      mandarLink(linkPublico(hash));
    }
    // Representante e Equipe: o link sai com o código do representante (na Equipe, o do representante do cliente
    // escolhido; sem cliente, só Big Tricot). Quem compartilha escolhe como a pessoa vai abrir.
    function linkDoPortal(hash){
      var cli=window.__CAT_INTERNO__ ? "?cliente="+encodeURIComponent((REP_CLIENTE&&REP_CLIENTE.id)||"") : "";
      function falhou(t){ btAlerta(t||"Não consegui gerar o link agora. Tente de novo.","Compartilhar"); }
      jget("/api/loja/rep-compartilhar"+cli).then(function(res){
        if(!res.ok||!res.j.ok) return falhou(res.j&&res.j.msg);
        function vai(l){
          return function(c){
            c.fechar();
            var h=location.hostname, publico=/.workers.dev$/.test(h)||/.bigtricot.com.br$/.test(h);
            if(!publico) l=String(l).replace("https://pedidos.bigtricot.com.br/", location.origin+location.pathname);
            mandarLink(l+hash);
          };
        }
        btJanela({titulo:"Compartilhar link",
          corpo:btCorpo("Como a pessoa vai abrir este link?", window.__CAT_INTERNO__?[["Enviado em nome de",res.j.em_nome||"Big Tricot"]]:null),
          botoes:[{txt:"Cancelar",fn:function(c){ c.fechar(); }}, {txt:"Só consulta",fn:vai(res.j.link_consulta)}, {txt:"Para fazer pedido",cls:"ok",fn:vai(res.j.link_pedido)}]});
      }).catch(function(){ falhou("Sem conexão. Tente de novo."); });
    }
    function mandarLink(u){
      if(navigator.share && ehDispositivoToque()){ navigator.share({url:u}).catch(function(){}); return; }
      copiarTexto(u).then(function(){ toast("Link copiado."); }, function(){ btAlerta(u,"Copie o link"); });
    }

    function desenhar(){
      var h=location.hash||"#/"; if(/^#\/p\//.test(h)) h=BASE; else BASE=h; var m=h.match(/^#\/c\/([\w-]+)/);
      var q=filtroTxt.trim();
      CAT_ATUAL=(!q&&m)?m[1]:"";
      var chave=(q?"busca":CAT_ATUAL||"inicio");
      if(desenhar.ultima!==chave){ if(desenhar.ultima) FILTRO={cor:"",tam:"",pronta:"",ordem:"sugerida",q:""}; desenhar.ultima=chave; }
      FILTRO.q=q;
      var b=$("banner"); if(b&&b.parentNode&&b.parentNode.id==="nvBanner") document.body.appendChild(b);
      menu();
      if(q) paginaCategoria(""); else if(CAT_ATUAL) paginaCategoria(CAT_ATUAL); else { paginaInicio(); if(!aberto()){ LISTA=[]; ORIGEM={hash:"#/",nome:"Início"}; } }
      atualizarCartN(); medirTopo();
    }
    render=desenhar;
    function medirTopo(){ var r=$("nvTopo").getBoundingClientRect(); document.documentElement.style.setProperty("--nv-topo", Math.max(0,Math.round(r.bottom))+"px"); }
    window.addEventListener("resize",medirTopo);

    // ---------- tela do produto ----------
    function galeria(p){
      var todas=(p.midias||[]);
      var daCor=todas.filter(function(m){ return m.c && String(m.c)===String(sel.corId); });
      var gerais=todas.filter(function(m){ return !m.c; });
      var l=(daCor.length?daCor:gerais).map(function(m){ return m.t==="v"?{video:m.u}:{tela:m.m||m.u, orig:m.u, mini:m.s||m.m||m.u}; });
      if(daCor.length) gerais.filter(function(m){return m.t==="v";}).forEach(function(m){ l.push({video:m.u}); });
      if(!l.some(function(x){return !x.video;}) && p.foto) l.unshift({tela:p.foto, orig:p.foto, mini:p.fotoMini||p.foto});
      if(p.video && !l.some(function(x){return x.video;})) l.push({video:p.video});
      var nome=(CORES[sel.corId]||{}).nome||"";
      return {itens:l, aviso: daCor.length?"fotos da cor "+nome : (coresVisiveis(p).length>1?"foto ilustrativa: pode não ser a cor escolhida":"")};
    }
    function pintarGaleria(){
      var p=sel.prod, box=$("nvGal"); if(!p||!box) return;
      var g=galeria(p), l=g.itens; if(MIDIA>=l.length) MIDIA=0; var at=l[MIDIA];
      var meio=!at?'<span class="nv-sem serif">'+esc(inicial(p.nome))+'</span>' : at.video?'<video controls playsinline preload="metadata" src="'+esc(at.video)+'"></video>' : '<img src="'+esc(at.tela)+'" alt="'+esc(p.nome)+'">';
      box.innerHTML='<div class="nv-thumbs">'+(l.length>1?l.map(function(x,i){ return '<button type="button" data-i="'+i+'"'+(i===MIDIA?' class="on"':'')+'>'+(x.video?'<span>Vídeo</span>':'<img loading="lazy" src="'+esc(x.mini)+'" alt="">')+'</button>'; }).join(""):'')+'</div>'+
        '<div class="nv-grande">'+meio+(l.length>1?'<button type="button" class="nv-seta e" data-p="-1" aria-label="Foto anterior">'+ic("esq")+'</button><button type="button" class="nv-seta d" data-p="1" aria-label="Próxima foto">'+ic("dir")+'</button>':'')+
        ((l.length>1||g.aviso)?'<span class="nv-cont">'+(l.length>1?(MIDIA+1)+" de "+l.length:"")+(l.length>1&&g.aviso?" · ":"")+esc(g.aviso)+'</span>':'')+
        (at&&!at.video?'<button type="button" class="nv-amp">'+ic("zoom")+'Ampliar</button>':'')+'</div>';
      function abrirZoom(){ var f=l.filter(function(x){return !x.video;}); ampliar(f, Math.max(0,f.indexOf(at)), p.nome||""); }
      function passo(d){ MIDIA=(MIDIA+d+l.length)%l.length; pintarGaleria(); }
      [].forEach.call(box.querySelectorAll("[data-i]"),function(b){ b.onclick=function(){ MIDIA=Number(b.getAttribute("data-i")); pintarGaleria(); }; });
      [].forEach.call(box.querySelectorAll("[data-p]"),function(b){ b.onclick=function(){ passo(Number(b.getAttribute("data-p"))); }; });
      var am=box.querySelector(".nv-amp"); if(am) am.onclick=abrirZoom;
      var gr=box.querySelector(".nv-grande"), img=gr.querySelector(":scope > img"), x0=null, deslizou=false;
      if(img) img.onclick=function(){ if(!deslizou) abrirZoom(); };
      gr.addEventListener("touchstart",function(e){ x0=e.touches.length===1?e.touches[0].clientX:null; deslizou=false; },{passive:true});
      gr.addEventListener("touchend",function(e){ if(x0==null||l.length<2) return; var dx=e.changedTouches[0].clientX-x0; x0=null; if(Math.abs(dx)>45){ deslizou=true; passo(dx<0?1:-1); } },{passive:true});
    }
    function dobra(t, corpo, aberta){ return corpo?'<details class="nv-dobra"'+(aberta?' open':'')+'><summary>'+esc(t)+'</summary><div>'+corpo+'</div></details>':''; }
    function itensDoTexto(v){ return '<ul>'+String(v||"").split("\n").map(function(x){return x.trim();}).filter(Boolean).map(function(x){return "<li>"+esc(x)+"</li>";}).join("")+'</ul>'; }
    function vizinhos(p){
      var l=LISTA.indexOf(String(p.id))>=0?LISTA:null;
      if(!l){ var k=categorias().filter(function(c){ return produtosDa(c).indexOf(p)>=0; })[0]; l=(k?produtosDa(k):disponiveis()).map(function(x){return String(x.id);}); if(k){ ORIGEM={hash:"#/c/"+k,nome:nomeCat(k)}; LISTA=l; } }
      var i=l.indexOf(String(p.id));
      return {i:i,total:l.length,ant:l.length>1?findProd(l[(i-1+l.length)%l.length]):null,prox:l.length>1?findProd(l[(i+1)%l.length]):null};
    }
    function telaProduto(){
      var p=sel.prod, v=vizinhos(p), blocos=(p.blocos&&typeof p.blocos==="object")?p.blocos:{};
      function viz(x,lado){ return x?'<button type="button" class="'+lado+'" data-ir="'+esc(x.id)+'">'+(lado==="e"?ic("esq"):"")+'<span><small>Produto '+(lado==="e"?"anterior":"seguinte")+'</small><b>'+esc(x.nome)+'</b></span>'+(lado==="d"?ic("dir"):"")+'</button>':''; }
      $("sheet").innerHTML='<div class="nv-pbar"><button type="button" class="nv-volta">'+ic("esq")+'Voltar para '+esc(ORIGEM.nome)+'</button><span>Produto '+(v.i+1)+' de '+v.total+'</span><div class="nv-viz">'+viz(v.ant,"e")+viz(v.prox,"d")+'</div></div>'+
        '<div class="nv-prod"><div class="nv-gal" id="nvGal"></div><div class="nv-info">'+
          '<div class="nv-ph"><div class="nv-linha">'+esc(rotuloProduto(p))+'</div><button type="button" class="nv-bt2" id="nvShare">'+ic("link")+'Compartilhar</button></div>'+
          '<h1 class="serif">'+esc(window.__escrita(p.nome))+'</h1>'+(p.ultimas_unidades?'<div class="nv-ult"><b>Últimas unidades</b><span>Disponível enquanto durar o estoque. Produto sem reposição.</span></div>':'')+(p.composicao?'<div class="nv-comp">'+esc(p.composicao)+'</div>':'')+prazoHTML(p).replace(/📦 |🧶 /g,"")+
          '<div class="montar"><div class="nv-aviso nv-esg">Produto sem estoque no momento.</div><div class="lbl">'+(REP_SOVER?'Cores':'Escolha a cor')+'</div><div class="cores" id="cores">'+coresHTML(p)+'</div><div id="corfoto">'+corFotoHTML(p)+'</div><div id="tamanhos">'+tamanhosHTML(p)+'</div>'+
          (REP_SOVER?'<div class="nv-aviso">'+(CONSULTA_COD?'Catálogo para consulta. Para comprar, fale com o seu representante.':'Só visualização. Para montar o pedido, volte e escolha um cliente.')+'</div>':
            LIBERADO?'<div class="nv-comprar"><div class="resumo" id="resumo">'+resumoHTML(p)+'</div><button class="addcart" id="addcart">Adicionar ao carrinho</button></div>':
            '<div class="nv-comprar"><button type="button" class="addcart" id="nvEntrar">Entrar para ver preços e comprar</button></div>')+'</div>'+
          Object.keys(blocos).map(function(k,i){ var t=String(blocos[k]||"").trim(); return t?dobra(k, itensDoTexto(t), i===0):""; }).join("")+
        '</div></div>';
      ligarDetalhe(); pintarGaleria(); marcarEsgotado();
      if(v.i<0){ var pb=$("sheet").querySelector(".nv-pbar"); [].forEach.call(pb.querySelectorAll(":scope>span,.nv-viz"),function(x){ x.remove(); }); }
      var e=$("nvEntrar"); if(e) e.onclick=function(){ mostrarEnt(); abrirEntrada(); };
      $("nvShare").onclick=function(){ copiarLink("#/p/"+encodeURIComponent(p.id)); };
      $("sheet").querySelector(".nv-volta").onclick=function(){ window.__fechar(); };
      [].forEach.call($("sheet").querySelectorAll("[data-ir]"),function(b){ b.onclick=function(){ semPerder(function(){ ir("#/p/"+encodeURIComponent(b.getAttribute("data-ir")), true); }); }; });
    }
    // aberto por link direto ou zerou com a tela aberta: só o aviso, sem cor, tamanho nem compra
    function marcarEsgotado(){ var i=$("sheet").querySelector(".nv-info"); if(i&&sel.prod){ i.classList.toggle("nv-fora", esgotado(sel.prod)); var av=i.querySelector(".nv-esg"); /* estoque ainda chegando (F5): não afirma "sem estoque" */ if(av) av.textContent=(EST_AGUARDA&&temLimiteEstoque(sel.prod))?"Carregando o estoque…":"Produto sem estoque no momento."; } }
    renderDetalhe=telaProduto;
    var corArea=atualizarCorArea; atualizarCorArea=function(){ corArea(); if(atualizarCorArea.cor!==sel.corId){ atualizarCorArea.cor=sel.corId; MIDIA=0; } pintarGaleria(); marcarEsgotado(); };
    function pendentes(){ return Object.keys(sel.qtd).reduce(function(s,k){ return s+(Number(sel.qtd[k])||0); },0); }
    function semPerder(seguir){
      var n=pendentes(); if(!n){ seguir(); return; }
      btConfirma({titulo:"Peças não adicionadas", msg:"Você escolheu "+n+(n===1?" peça":" peças")+" e ainda não colocou no carrinho. Sair mesmo assim?", okTxt:"Sair sem adicionar"}, function(){ sel.qtd={}; seguir(); });
    }
    function ir(hash, trocar){ if(trocar){ history.replaceState(history.state,"",location.pathname+location.search+hash); rota(); } else location.hash=hash; }
    var abrirAntigo=abrir;
    function mostrarProduto(id){
      if(!findProd(id)){ ir("#/",true); return; }
      MIDIA=0; abrirAntigo(id); atualizarCorArea.cor=sel.corId; $("modal").classList.add("pg"); document.body.classList.add("nv-aberto"); document.body.style.overflow="hidden"; medirTopo(); $("sheet").scrollTop=0; $("modal").scrollTop=0;
    }
    function fecharProduto(){ document.body.classList.remove("nv-aberto"); $("modal").classList.remove("show"); document.body.style.overflow=""; sel.qtd={}; }
    abrir=function(id){ var h="#/p/"+encodeURIComponent(id); if(location.hash===h) mostrarProduto(id); else location.hash=h; };
    window.__fechar=function(){ semPerder(function(){ fecharProduto(); var h=ORIGEM.hash||"#/"; history.replaceState(null,"",location.pathname+location.search+h); rota(); }); };
    var rotaAtual="";
    function rota(){
      var h=location.hash||"#/", m=h.match(/^#\/p\/(.+)$/);
      gaveta.classList.remove("show");
      if(m){ if(rotaAtual.indexOf("#/p/")!==0) rolagem[rotaAtual||"#/"]=window.pageYOffset; mostrarProduto(decodeURIComponent(m[1])); }
      else {
        var voltando=rotaAtual.indexOf("#/p/")===0 && h===BASE;
        if($("modal").classList.contains("show")) fecharProduto();
        if(!voltando){ if(filtroTxt){ filtroTxt=""; campo.value=""; } desenhar(); window.scrollTo(0,0); }
        else { menu(); var y=rolagem[h]||0; window.scrollTo(0,y); requestAnimationFrame(function(){ window.scrollTo(0,y); }); }
      }
      rotaAtual=h;
    }
    window.addEventListener("hashchange",rota);
    // o estoque chega depois da vitrine desenhada: quando muda, redesenha para a cor zerada sair das bolinhas e do filtro
    var estVisto=JSON.stringify(EST), lerEstoque=atualizarDisponibilidade;
    atualizarDisponibilidade=function(){ return Promise.resolve(lerEstoque()).then(function(){ var a=JSON.stringify(EST); if(a===estVisto) return; estVisto=a; if(!aberto()) desenhar(); }); };
    campo.addEventListener("input",function(){ if($("modal").classList.contains("show")){ fecharProduto(); history.replaceState(null,"",location.pathname+location.search+"#/"); rotaAtual="#/"; desenhar(); } window.scrollTo(0,0); });

    // ---------- representante / equipe: entrar e sair do catálogo ----------
    // cada vez que escolhe um cliente (ou só ver produtos) o catálogo começa na página inicial, sem nada do anterior
    function aoInicio(){
      if(aberto()) fecharProduto();
      filtroTxt=""; campo.value=""; BASE="#/"; rotaAtual="#/"; rolagem={}; LISTA=[]; desenhar.ultima=""; FILTRO={cor:"",tam:"",pronta:"",ordem:"sugerida",q:""};
      if(location.hash&&location.hash!=="#/") history.replaceState(null,"",location.pathname+location.search+"#/");
    }
    var pedidoRep=iniciarPedidoRep; iniciarPedidoRep=function(cli){ aoInicio(); pedidoRep(cli); atualizarDisponibilidade(); salvarPos(); };
    var verRep=iniciarRepVerProdutos; iniciarRepVerProdutos=function(){ aoInicio(); try{ verRep(); }finally{ atualizarDisponibilidade(); salvarPos(); } };   // finally: a função antiga termina com um erro (cli não existe) depois de abrir o catálogo; o salvar tem que rodar mesmo assim
    var sairCat=window.__repVoltarArea;
    window.__repVoltarArea=function(){ if(!aberto()){ sairCat(); salvarPos(); return; } semPerder(function(){ fecharProduto(); aoInicio(); desenhar(); sairCat(); salvarPos(); }); };

    // primeira exibição: depois que o resto da loja terminou de iniciar
    // ---------- atualizar a página (F5): volta exatamente onde estava ----------
    // Guarda no navegador (só desta aba): o cliente aberto, a categoria/produto (o #) e a posição da rolagem.
    var POS_K="bt_pos", rolouSozinho=false, restaurando=false, restauradoRep=false, tPos=0;
    try{ history.scrollRestoration="manual"; }catch(e){}
    function lerPos(){ try{ return JSON.parse(sessionStorage.getItem(POS_K)||"null"); }catch(e){ return null; } }
    function semPos(){ return window.__SIM__===true || window.__CAT_INTERNO__===true; }
    function salvarPos(){
      if(restaurando || semPos()) return;
      try{
        var m=REP_CLIENTE?"cli":((REP_SOVER&&REP)?"sover":"");
        if(REP && !m){ sessionStorage.setItem(POS_K,JSON.stringify({m:"",area:1,rep:String(REP.id||""),t:Date.now()})); return; }   // está na área do representante
        if(!REP && PORTAL) return;                                                                                                      // ainda entrando (login do representante)
        sessionStorage.setItem(POS_K,JSON.stringify({m:m, rep:REP?String(REP.id||""):"", cli:(m==="cli"&&REP_CLIENTE)?String(REP_CLIENTE.id):"", h:location.hash||"#/", base:BASE, y:Math.round(window.pageYOffset||0), t:Date.now()}));
      }catch(e){}
    }
    function restaurarPos(s){
      restaurando=true; rolouSozinho=false;
      var h=s.h||"#/"; BASE=/^#\/p\//.test(s.base||"")?"#/":(s.base||"#/");
      try{ history.replaceState(history.state,"",location.pathname+location.search+h); }catch(e){}
      var prod=/^#\/p\//.test(h);
      rotaAtual=prod?"":h; desenhar();
      if(prod) rota();
      rolagem[BASE]=s.y||0;
      var y=s.y||0, n=0;
      (function tenta(){ if(rolouSozinho){ restaurando=false; return; } window.scrollTo(0,y); if(++n<8) setTimeout(tenta, n<3?120:350); else { restaurando=false; salvarPos(); } })();
    }
    ["wheel","touchstart","mousedown","keydown"].forEach(function(ev){ window.addEventListener(ev,function(){ rolouSozinho=true; },{passive:true}); });
    window.addEventListener("scroll",function(){ if(restaurando) return; clearTimeout(tPos); tPos=setTimeout(salvarPos,200); },{passive:true});
    window.addEventListener("hashchange",function(){ setTimeout(salvarPos,0); });
    window.addEventListener("pagehide",salvarPos);
    document.addEventListener("visibilitychange",function(){ if(document.hidden) salvarPos(); });
    // representante: depois de entrar, reabre o cliente (ou "só ver produtos") em que estava
    var aplicarRepOrig=aplicarRep;
    aplicarRep=function(rep,clientes){
      aplicarRepOrig(rep,clientes);
      if(restauradoRep||!rep||semPos()) return; restauradoRep=true;
      var s=lerPos(); if(!s||!s.m||String(s.rep)!==String(rep.id||"")||Date.now()-(s.t||0)>8*3600*1000) return;
      try{
        if(s.m==="cli"){ var cli=null; for(var i=0;i<REP_CLIENTES.length;i++){ if(String(REP_CLIENTES[i].id)===s.cli){ cli=REP_CLIENTES[i]; break; } } if(!cli) return; iniciarPedidoRep(cli); }
        else iniciarRepVerProdutos();
        restaurarPos(s);
      }catch(e){ restaurando=false; console.warn("restaurar",e); }
    };
    // cliente (loja normal): o # já guarda categoria/produto; aqui volta também a rolagem
    setTimeout(function(){
      var s=lerPos();
      if(!PORTAL && !semPos() && s && !s.m && !s.area && s.h && Date.now()-(s.t||0)<8*3600*1000){ restaurarPos(s); return; }
      rotaAtual=location.hash||"#/"; if(/^#\/p\//.test(location.hash)){ rotaAtual=""; rota(); }
    },0);
  }
