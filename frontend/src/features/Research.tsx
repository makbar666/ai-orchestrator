import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { localDateTimeToIso } from "../lib/time";
import { Button, Card, ErrorNotice, Field, PageTitle } from "../components/ui";

export function Research() {
  const loc = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["research"], queryFn: () => api<any>("/api/content-research") });
  const models = useQuery({ queryKey: ["research-models"], queryFn: () => api<any>("/api/content-research/models") });
  const form = useForm<any>();
  const settingsForm = useForm<any>();
  const [error, setError] = useState<unknown>(), [editing, setEditing] = useState<any>();
  useEffect(() => { if (query.data) settingsForm.reset({ enabled: query.data.enabled, timeZone: query.data.timeZone }); }, [query.data?.enabled, query.data?.timeZone]);
  const page = loc.pathname.split("/").pop();
  const ideas = query.data?.ideas || [];
  const visibleIdeas = ideas.filter((idea: any) => page === "ideas" || (page === "queue" && ["queued", "backlog", "running"].includes(idea.status)) || (page === "results" && idea.versions?.length) || (page === "approved" && idea.versions?.some((version: any) => version.review === "approved")));
  const invoke = async (input: any) => {
    try { await api("/api/content-research", input); await client.invalidateQueries({ queryKey: ["research"] }); setError(undefined); return true; }
    catch (cause) { setError(cause); return false; }
  };
  const saveIdea = form.handleSubmit(async (v) => {
    const saved = await invoke({ action: editing ? "edit" : "create", ...(editing ? { id: editing.id } : {}), idea: { title:v.title, description:v.description, category:v.category, priority:v.priority, targetAudience:v.targetAudience, customPrompt:v.customPrompt || "", model:v.model, referenceText:v.referenceText || "", maxOutputTokens:Number(v.maxOutputTokens) } });
    if (saved) { form.reset(); setEditing(undefined); }
  });
  const title = page === "queue" ? "Antrean Riset" : page === "results" ? "Hasil Riset" : page === "approved" ? "Riset Disetujui" : "Bank Ide";
  return <div className="space-y-5">
    <Card><PageTitle title={title} note="Riset berbasis masukan administrator; setiap hasil dapat ditinjau sebelum digunakan."/>
      {page === "ideas" && <form className="grid gap-3" onSubmit={saveIdea}>
        <Field label="Judul" maxLength={256} required {...form.register("title",{required:true})}/><label className="field">Deskripsi<textarea className="input min-h-28" maxLength={5000} required {...form.register("description",{required:true})}/></label>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Kategori" maxLength={100} required {...form.register("category",{required:true})}/><label className="field">Prioritas<select className="input" {...form.register("priority")}><option value="medium">Sedang</option><option value="urgent">Mendesak</option><option value="high">Tinggi</option><option value="low">Rendah</option></select></label></div>
        <Field label="Target audiens" maxLength={1000} required {...form.register("targetAudience",{required:true})}/><label className="field">Prompt riset khusus<textarea className="input" maxLength={3000} {...form.register("customPrompt")}/></label>
        <div className="grid gap-3 sm:grid-cols-2"><label className="field">Model 9Router<select className="input" required {...form.register("model",{required:true})}><option value="">Pilih model</option>{(models.data?.ids||[]).map((id:string)=><option key={id}>{id}</option>)}</select></label><Field label="Batas token keluaran" type="number" min={128} max={8192} defaultValue={2048} required {...form.register("maxOutputTokens",{valueAsNumber:true,min:128,max:8192})}/></div>
        <label className="field">Bahan referensi<textarea className="input" maxLength={5000} {...form.register("referenceText")}/></label>
        <Button className="primary w-fit">Simpan ide</Button>
        {editing && <Button className="secondary w-fit" type="button" onClick={() => { setEditing(undefined); form.reset(); }}>Batal edit</Button>}
      </form>}
      {page === "queue" && <form className="grid gap-3 border-t border-white/10 pt-4" onSubmit={settingsForm.handleSubmit((v) => invoke({ action: "settings", enabled: v.enabled, timeZone: v.timeZone }))}>
        <label className="settings-option"><input type="checkbox" {...settingsForm.register("enabled")}/> Aktifkan jadwal riset</label><Field label="Zona waktu IANA" {...settingsForm.register("timeZone")}/><Button className="secondary w-fit">Simpan pengaturan</Button>
      </form>}
    </Card>
    {visibleIdeas.map((idea: any) => <Card key={idea.id}><h4 className="font-semibold">{idea.title}</h4><p className="mt-1 text-sm text-muted">{({draft:"Draf",backlog:"Backlog",queued:"Terjadwal",running:"Berjalan",review:"Perlu tinjauan",failed:"Gagal"} as Record<string,string>)[idea.status]||idea.status} · {idea.targetAudience}{idea.scheduledAt?` · ${new Date(idea.scheduledAt).toLocaleString("id-ID",{timeZone:query.data?.timeZone||"Asia/Makassar"})} ${query.data?.timeZone||"Asia/Makassar"}`:""}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {page === "ideas" && <><Button className="secondary" onClick={() => { setEditing(idea); form.reset(idea); }}>Edit</Button><Button className="secondary" onClick={() => invoke({ action: "run_now", id: idea.id })}>Riset sekarang</Button><Button className="secondary" onClick={() => invoke({ action: "backlog", id: idea.id })}>Backlog</Button><Button className="secondary" onClick={() => { const value = prompt(`Waktu jadwal (${query.data?.timeZone || "Asia/Makassar"}, YYYY-MM-DD HH:mm)`); if (value) try { void invoke({ action: "schedule", id: idea.id, scheduledAt: localDateTimeToIso(value, query.data?.timeZone || "Asia/Makassar") }); } catch (cause) { setError(cause); } }}>Jadwalkan</Button><Button className="secondary" onClick={() => { if (window.confirm(`Hapus ${idea.title} dan seluruh riwayatnya?`)) void invoke({ action: "delete", id: idea.id }); }}>Hapus</Button></>}
        {page === "queue" && <><Button className="secondary" onClick={() => invoke({ action: "run_now", id: idea.id })}>Jalankan sekarang</Button><Button className="secondary" onClick={() => invoke({ action: "cancel", id: idea.id })}>Batalkan</Button></>}
      </div>
      {idea.versions?.map((version: any) => {
        if (page !== "results" && !(page === "approved" && version.review === "approved")) return null;
        return <article className="response-card mt-3" key={version.number}><p className="mb-2 text-xs text-muted">{version.model} · {new Date(version.createdAt).toLocaleString("id-ID", { timeZone: query.data?.timeZone || "Asia/Makassar" })} {query.data?.timeZone || "Asia/Makassar"}</p><details><summary>Versi {version.number} · {({pending:"Menunggu tinjauan",approved:"Disetujui",rejected:"Ditolak",revision_requested:"Revisi diminta"} as Record<string,string>)[version.review]||version.review}</summary><pre className="mt-3 whitespace-pre-wrap">{JSON.stringify(version.result, null, 2)}</pre></details><Button className="mt-2" onClick={async()=>{try{await navigator.clipboard.writeText(JSON.stringify(version.result,null,2))}catch(e){setError(e)}}}>Salin hasil</Button>{version.revisionRequest && <p className="mt-2 text-sm">Permintaan revisi: {version.revisionRequest}</p>}
          {version.review === "pending" && <div className="mt-2 flex gap-2"><Button className="primary" onClick={() => invoke({ action: "review", id: idea.id, number: version.number, decision: "approved" })}>Setujui</Button><Button className="secondary" onClick={() => invoke({ action: "review", id: idea.id, number: version.number, decision: "rejected" })}>Tolak</Button><Button className="secondary" onClick={() => { const revisionRequest = prompt("Instruksi revisi"); if (revisionRequest?.trim()) void invoke({ action: "review", id: idea.id, number: version.number, decision: "revision_requested", revisionRequest }); }}>Minta revisi</Button></div>}
          {version.review === "revision_requested" && idea.versions.at(-1)?.number === version.number && <Button className="mt-2" onClick={() => invoke({ action: "run_now", id: idea.id })}>Jalankan revisi</Button>}{page === "approved" && version.review === "approved" && <Button className="mt-2" onClick={() => navigate(`/content/create?source=${idea.id}:${version.number}`)}>Buat Konten</Button>}</article>;
      })}
    </Card>)}
    {!visibleIdeas.length && <Card>{page === "queue" ? "Antrean dan backlog kosong." : page === "results" ? "Belum ada hasil riset." : page === "approved" ? "Belum ada hasil yang disetujui." : "Belum ada ide."}</Card>}<ErrorNotice error={error}/>
  </div>;
}
