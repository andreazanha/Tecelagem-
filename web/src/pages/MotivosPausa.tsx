// CONFIGURAÇÕES › MOTIVOS DE PAUSA (exclusivo do Master).
// Cadastrar/editar motivos, ativar/desativar e escolher em quais setores cada um vale.
// Editar ou desativar NÃO altera o histórico de pausas já registrado (o nome é gravado como retrato).
import { useEffect, useState } from "react";
import { api } from "../api";
import { dialog } from "../ds/dialog";
import "./motivos-pausa.css";

type Motivo = { id: string; nome: string; ativo: boolean; setores: string[] };
const SETORES: { k: string; nome: string }[] = [
  { k: "tecelagem", nome: "Tecelagem" }, { k: "passadoria", nome: "Passadoria" }, { k: "corte", nome: "Corte" },
  { k: "costura", nome: "Costura" }, { k: "revisao", nome: "Revisão" }, { k: "expedicao", nome: "Expedição" },
];
const rotuloSetores = (s: string[]) => !s.length ? "Todos os setores" : s.map((k) => SETORES.find((x) => x.k === k)?.nome || k).join(", ");

const IcPen = () => <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>;
const IcCheck = () => <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round"><path d="M4 12l5 5L20 6" /></svg>;

export default function MotivosPausa() {
  const [lista, setLista] = useState<Motivo[] | null>(null);
  const [edit, setEdit] = useState<Motivo | null>(null); // motivo em edição (id "" = novo)
  const [nome, setNome] = useState("");
  const [setores, setSetores] = useState<string[]>([]);
  const [ativo, setAtivo] = useState(true);
  const [salvando, setSalvando] = useState(false);

  function carregar() {
    api.pausaMotivosTodos().then((l) => setLista(Array.isArray(l) ? l : [])).catch(() => setLista([]));
  }
  useEffect(carregar, []);

  function abrir(m: Motivo | null) {
    const base: Motivo = m || { id: "", nome: "", ativo: true, setores: [] };
    setEdit(base); setNome(base.nome); setSetores(base.setores); setAtivo(base.ativo);
  }
  function toggleSetor(k: string) {
    setSetores((s) => s.includes(k) ? s.filter((x) => x !== k) : [...s, k]);
  }

  async function salvar() {
    const n = nome.trim();
    if (!n) { dialog.avisar("Dê um nome ao motivo."); return; }
    setSalvando(true);
    try {
      const corpo = { nome: n, setores, ativo };
      const r = edit && edit.id ? await api.editarPausaMotivo(edit.id, corpo) : await api.criarPausaMotivo(corpo);
      if (r.error) { dialog.erro(r.msg || "Não consegui salvar."); setSalvando(false); return; }
      setEdit(null); carregar();
    } catch { dialog.erro("Não consegui salvar. Tente de novo."); }
    finally { setSalvando(false); }
  }

  async function alternarAtivo(m: Motivo) {
    try {
      const r = await api.editarPausaMotivo(m.id, { ativo: !m.ativo });
      if (r.error) { dialog.erro(r.msg || "Não consegui alterar."); return; }
      carregar();
      if (edit && edit.id === m.id) setAtivo(!m.ativo);
    } catch { dialog.erro("Não consegui alterar."); }
  }

  return (
    <div className="mp-wrap">
      <div className="mp-top">
        <div><h1 className="ds-title">Motivos de pausa</h1><div className="mp-sub">Motivos que aparecem ao pausar a produção. Só o Master cadastra. Desativar ou renomear não altera o histórico já gravado.</div></div>
      </div>

      <div className="mp-grid">
        {/* lista */}
        <div className="mp-lft">
          <div className="mp-ch">
            <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}><path d="M7 4h3v16H7zM14 4h3v16h-3z" /></svg>
            Motivos cadastrados
            <button className="mp-add" onClick={() => abrir(null)}>
              <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>Novo motivo
            </button>
          </div>
          {lista === null ? (
            <div className="mp-vaz">Carregando…</div>
          ) : lista.length === 0 ? (
            <div className="mp-vaz">Nenhum motivo cadastrado ainda. Clique em “Novo motivo”.</div>
          ) : lista.map((m, i) => (
            <div key={m.id} className={"mp-row" + (i % 2 ? " alt" : "") + (edit && edit.id === m.id ? " on" : "")}>
              <span className={"mp-nm" + (m.ativo ? "" : " off")}>{m.nome}</span>
              <span className="mp-set">{rotuloSetores(m.setores)}</span>
              <button className={"mp-sw" + (m.ativo ? "" : " off")} title={m.ativo ? "Ativo (clique p/ desativar)" : "Inativo (clique p/ ativar)"} onClick={() => alternarAtivo(m)} />
              <button className="mp-ed" title="editar" onClick={() => abrir(m)}><IcPen /></button>
            </div>
          ))}
        </div>

        {/* edição */}
        <div className="mp-rgt">
          {!edit ? (
            <div className="mp-help">Selecione um motivo para editar, ou clique em <b>Novo motivo</b>.</div>
          ) : (<>
            <h4 className="mp-h4">{edit.id ? "Editar motivo" : "Novo motivo"}</h4>
            <div className="mp-fld">
              <label>Nome do motivo</label>
              <input value={nome} maxLength={60} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Quebra de máquina" />
            </div>
            <div className="mp-fld">
              <label>Disponível nos setores</label>
              <div className="mp-chips">
                {SETORES.map((s) => {
                  const on = setores.includes(s.k);
                  return (
                    <button key={s.k} type="button" className={"mp-chip" + (on ? " on" : "")} onClick={() => toggleSetor(s.k)}>
                      <span className="ck">{on ? <IcCheck /> : null}</span>{s.nome}
                    </button>
                  );
                })}
              </div>
              <p className="mp-note">Nenhum marcado = vale para <b>todos os setores</b>.</p>
            </div>
            <div className="mp-fld">
              <label>Situação</label>
              <button type="button" className={"mp-situ" + (ativo ? " on" : "")} onClick={() => setAtivo((v) => !v)}>
                <span className="mp-sw2" />{ativo ? "Ativo" : "Inativo"}
              </button>
            </div>
            <p className="mp-note">Desativar ou renomear um motivo não altera as pausas já registradas no histórico.</p>
            <div className="mp-acts">
              <button className="ds-btn ds-sec" disabled={salvando} onClick={() => setEdit(null)}>Cancelar</button>
              <button className="ds-btn ds-pri" disabled={salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar"}</button>
            </div>
          </>)}
        </div>
      </div>
    </div>
  );
}
