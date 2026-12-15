// Dados e ações da GESTÃO DE CATÁLOGOS (compartilhados pelas abas): visibilidade dos produtos, produtos novos
// aguardando liberação, ficha comercial por modelo e categorias/coleções. Mesmas rotas /api/visibilidade.
import { useCallback, useEffect, useState } from "react";
import { api, type VisItem, type VisFicha, type VisOpcao, type PonteProdutos, type VisGrupoCfg, type VisDono } from "../api";
import { dialog } from "../ds/dialog";
import { ROTULO_VIS, type GrupoModelo, type Vis } from "./ModelosAgrupados";

// MODELO = número do modelo no código do Syntech (igual ao servidor): 1092A / ED1092-A / KC1092-1 → "1092".
export const modeloDe = (ref: string) => { if (!/^(ED|KT|PE|KC|KA|QC|QA|MC|MA)?\d/i.test(String(ref || "").trim())) return String(ref || "").trim().toLowerCase(); const m = String(ref || "").trim().match(/^[A-Za-z]{0,2}(\d{3,6})/); return m ? m[1] : String(ref || "").trim().toLowerCase(); };

export function useVisibilidade() {
  const [itens, setItens] = useState<VisItem[] | null>(null);
  const [fotosBase, setFotosBase] = useState("");
  const [fichas, setFichas] = useState<Record<string, VisFicha>>({});
  const [grupoCfg, setGrupoCfg] = useState<VisGrupoCfg[]>([]);
  const [donos, setDonos] = useState<VisDono[]>([]);
  const [esconde, setEsconde] = useState<Set<string>>(new Set()); // "público:código" escondidos só para aquele público
  const [regraNova, setRegraNova] = useState(false);
  const [efetiva, setEfetiva] = useState<Record<string, string>>({}); // código → "IRC" (1 = aparece), só leitura
  const [situacao, setSituacao] = useState<Record<string, "fora_de_linha" | "futuro">>({}); // código → situação comercial (sem marca = em linha)
  const [semEstoque, setSemEstoque] = useState<Set<string>>(new Set()); // fora de linha SEM saldo livre
  const [categorias, setCategorias] = useState<VisOpcao[]>([]);
  const [catSyntech, setCatSyntech] = useState<{ key: string; nome: string; id: number | null }[]>([]);
  const [colecoes, setColecoes] = useState<VisOpcao[]>([]);
  const [ponte, setPonte] = useState<PonteProdutos | null>(null);
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState("");

  const carregar = useCallback(() => {
    setErro("");
    const lista = api.visibilidadeListar().then((r) => {
      setItens(r.itens || []); setFotosBase(r.fotos_base || ""); setFichas(r.fichas || {}); setGrupoCfg(r.grupo_cfg || []); setDonos(r.donos || []); setCategorias(r.categorias || []); setCatSyntech(r.categorias_syntech || []); setColecoes(r.colecoes || []); setPonte(r.ponte || null);
    }).catch((e) => setErro((e as Error).message || "Não consegui carregar."));
    const vale = api.visibilidadeEfetiva().then((r) => { setEfetiva(r.nova || r.por || {}); setRegraNova(!!r.regra_nova); }).catch(() => setEfetiva({}));
    api.visibilidadeSituacao().then((r) => { setSituacao(r.linha || {}); setSemEstoque(new Set(r.sem_estoque || [])); }).catch(() => { setSituacao({}); setSemEstoque(new Set()); });
    api.visibilidadeAlvo().then((r) => setEsconde(new Set((r.esconde || []).map((x) => x.alvo + ":" + x.chave)))).catch(() => setEsconde(new Set()));
    return Promise.all([lista, vale]); // quem acabou de gravar pode esperar a tela se atualizar
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  async function mudar(x: VisItem, vis: Vis, obs: string) {
    if (vis !== "publico" && x.visibilidade === "publico" && !(await dialog.confirmar({
      titulo: `Esconder "${x.nome}" dos catálogos?`,
      texto: "O produto some dos catálogos de clientes e representantes, dos preços e dos pedidos (inclusive por link direto). A equipe interna continua vendendo normalmente.",
      okLabel: "Esconder",
    }))) return;
    setBusy(x.base);
    try {
      const r = await api.visibilidadeSalvar(x.base, vis, obs);
      if (r.ok) carregar(); else dialog.erro("Não consegui salvar.", r.msg || r.error || "");
    } catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    finally { setBusy(""); }
  }

  // Altera TODAS as variações do modelo de uma vez — só depois de confirmar (avisando quantas têm ajuste próprio).
  async function mudarLote(g: GrupoModelo, vis: Vis) {
    const diferentes = g.itens.filter((i) => i.visibilidade !== vis);
    if (!diferentes.length) { dialog.avisar("Nada a alterar", `Todas as ${g.itens.length} variações de "${g.nome}" já estão como "${ROTULO_VIS[vis]}".`); return; }
    const proprias = diferentes.filter((i) => i.visibilidade !== "publico" || g.itens.some((o) => o.visibilidade === "publico")).length;
    if (!(await dialog.confirmar({
      titulo: `Alterar o modelo "${g.nome}" inteiro?`,
      texto: `${diferentes.length} de ${g.itens.length} variações vão ficar como "${ROTULO_VIS[vis]}". Isso substitui a configuração individual de ${proprias} delas. ${vis === "publico" ? "Produtos exclusivos automáticos do Syntech continuam escondidos (a regra vem do cadastro lá)." : "Elas somem dos catálogos de clientes e representantes."}`,
      okLabel: "Alterar todas",
    }))) return;
    setBusy("lote:" + g.modelo);
    try {
      for (const x of diferentes) {
        const obs = vis === "publico" || x.obs.startsWith("Automático") ? "" : x.obs;
        const r = await api.visibilidadeSalvar(x.base, vis, obs);
        if (!r.ok) { dialog.erro("Não consegui salvar tudo.", `Parou em ${x.base}: ${r.msg || r.error || ""}`); break; }
      }
    } catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    finally { setBusy(""); carregar(); }
  }

  // LIBERAR um produto novo (aguardando configuração) para os catálogos de Representante e Cliente.
  async function liberar(g: GrupoModelo, aguardar = false, semKt = false) {
    const f = fichas[g.modelo];
    // categoria vem do Syntech e coleção é opcional: não entram no aviso
    const falta = [!f?.foto && "foto enviada aqui", !f?.texto && "texto a mais"].filter(Boolean) as string[];
    const ok = await dialog.confirmar(aguardar
      ? { titulo: `Voltar "${g.nome}" para aguardando?`, texto: "O modelo some de todos os catálogos, inclusive o Interno, até ser liberado de novo.", okLabel: "Voltar a aguardar" }
      : semKt ? { titulo: `Liberar só os normais de "${g.nome}"?`, texto: "Os códigos normais passam a aparecer nos catálogos de Representante e Cliente. Os kits (KT) continuam aguardando e não aparecem.", okLabel: "Liberar os normais" }
      : { titulo: `Liberar "${g.nome}" nos catálogos?`, texto: (falta.length ? `A ficha ainda está incompleta (falta: ${falta.join(", ")}). ` : "") + "O modelo passa a aparecer nos catálogos de Representante e Cliente, conforme a visibilidade de cada variação.", okLabel: falta.length ? "Liberar mesmo assim" : "Liberar", perigo: falta.length > 0 });
    if (!ok) return;
    setBusy("lote:" + g.modelo);
    try {
      const r = await api.visibilidadeLiberar(g.modelo, aguardar, semKt);
      if (!r.ok) dialog.erro("Não consegui salvar.", r.msg || r.error || "");
    } catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    finally { setBusy(""); carregar(); }
  }

  async function salvarCfg(modelo: string, categoria_id: number | null, colecao_id: number | null) {
    try { const r = await api.visibilidadeModeloCfg(modelo, categoria_id, colecao_id); if (!r.ok) dialog.erro("Não consegui salvar.", r.error || ""); }
    catch (e) { dialog.erro("Não consegui salvar.", (e as Error).message); }
    carregar();
  }

  const agrupados = new Set((itens || []).filter((i) => i.agrupado).map((i) => i.modelo.toLowerCase()));
  return { situacao, semEstoque, agrupados, itens, ponte, fotosBase, fichas, grupoCfg, donos, efetiva, esconde, regraNova, categorias, catSyntech, colecoes, erro, busy, carregar, mudar, mudarLote, liberar, salvarCfg };
}
export type VisCtx = ReturnType<typeof useVisibilidade>;
