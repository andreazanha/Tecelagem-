// Dados e ações de VISIBILIDADE dos produtos (compartilhados pelas abas da Gestão de Catálogos).
// Mesma regra e mesmas rotas de sempre (/api/visibilidade); alterar o modelo inteiro exige confirmação.
import { useCallback, useEffect, useState } from "react";
import { api, type VisItem } from "../api";
import { dialog } from "../ds/dialog";
import { ROTULO_VIS, type GrupoModelo, type Vis } from "./ModelosAgrupados";

export function useVisibilidade() {
  const [itens, setItens] = useState<VisItem[] | null>(null);
  const [fotosBase, setFotosBase] = useState("");
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState("");

  const carregar = useCallback(() => {
    setErro("");
    api.visibilidadeListar().then((r) => { setItens(r.itens || []); setFotosBase(r.fotos_base || ""); }).catch((e) => setErro((e as Error).message || "Não consegui carregar."));
  }, []);
  useEffect(carregar, [carregar]);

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

  return { itens, fotosBase, erro, busy, carregar, mudar, mudarLote };
}
