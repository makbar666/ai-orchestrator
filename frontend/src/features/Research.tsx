import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { CalendarClock, CalendarX, Check, Copy, FilePlus2, Inbox, MessageSquare, Pencil, Play, RotateCcw, Trash2, X } from "lucide-react";
import { api } from "../lib/api";
import { localDateTimeToIso } from "../lib/time";
import { Button, Card, ErrorNotice, Field, PageTitle } from "../components/ui";

export function Research() {
  const loc = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["research"], queryFn: () => api<any>("/api/content-research") });
  const models = useQuery({ queryKey: ["research-models"], queryFn: () => api<any>("/api/content-research/models") });
  const settingsForm = useForm<any>();
  const [error, setError] = useState<unknown>();
  useEffect(() => { if (query.data) settingsForm.reset({ enabled: query.data.enabled, timeZone: query.data.timeZone }); }, [query.data?.enabled, query.data?.timeZone]);
  const page = loc.pathname.split("/").pop();
  const ideas = query.data?.ideas || [];
  const visibleIdeas = ideas.filter((idea: any) => page === "ideas" || (page === "queue" && ["queued", "backlog", "running"].includes(idea.status)) || (page === "results" && idea.versions?.length) || (page === "approved" && idea.versions?.some((version: any) => version.review === "approved")));
  const invoke = async (input: any) => {
    try { await api("/api/content-research", input); await client.invalidateQueries({ queryKey: ["research"] }); setError(undefined); return true; }
    catch (cause) { setError(cause); return false; }
  };
  if (page === "new" || page === "edit") {
    const idea = page === "edit" ? ideas.find((item: any) => item.id === new URLSearchParams(loc.search).get("id")) : undefined;
    if (page === "edit" && !query.data) return <Card><PageTitle title="Memuat ide"/><ErrorNotice error={query.error}/></Card>;
    if (page === "edit" && !idea) return <Card><PageTitle title="Ide tidak ditemukan"/><Link className="secondary" to="/research/ideas">Kembali ke Bank Ide</Link></Card>;
    return <IdeaEditor key={idea?.id || "new"} idea={idea} models={models.data?.ids || []} error={error} onSave={async (value) => {
      const saved = await invoke({ action: idea ? "edit" : "create", ...(idea ? { id: idea.id } : {}), idea: value });
      if (saved) navigate("/research/ideas");
    }}/>
  }
  const title = page === "queue" ? "Antrean Riset" : page === "results" ? "Hasil Riset" : page === "approved" ? "Riset Disetujui" : "Bank Ide";
  const statusLabels: Record<string,string> = {draft:"Draf",backlog:"Backlog",queued:"Terjadwal",running:"Berjalan",review:"Perlu tinjauan",failed:"Gagal"};
  const reviewLabels: Record<string,string> = {pending:"Menunggu tinjauan",approved:"Disetujui",rejected:"Ditolak",revision_requested:"Revisi diminta"};
  const resultRows = visibleIdeas.flatMap((idea:any) => (idea.versions || [])
    .filter((version:any) => page === "results" || version.review === "approved")
    .map((version:any) => ({idea,version})));
  const timeZone = query.data?.timeZone || "Asia/Makassar";
  return <Card>
    <div className="flex flex-wrap items-start justify-between gap-3"><PageTitle title={title} note="Riset berbasis masukan administrator; setiap hasil dapat ditinjau sebelum digunakan."/>{page === "ideas" && <Link className="primary" to="/research/new">+ Tambah Ide</Link>}</div>
    {page === "ideas" && <div className="table-container"><table className="data-table">
      <thead><tr><th>Judul</th><th>Kategori</th><th>Target audiens</th><th>Prioritas</th><th>Status</th><th>Aksi</th></tr></thead>
      <tbody>{ideas.map((idea:any) => <tr key={idea.id}>
        <td>{idea.title}</td><td>{idea.category}</td><td>{idea.targetAudience}</td><td>{({urgent:"Mendesak",high:"Tinggi",medium:"Sedang",low:"Rendah"} as Record<string,string>)[idea.priority]||idea.priority}</td><td>{statusLabels[idea.status]||idea.status}</td>
        <td><div className="flex flex-wrap gap-2">
          <Link className="secondary icon-action" to={"/research/edit?id="+encodeURIComponent(idea.id)} aria-label={"Edit ide "+idea.title} title="Edit ide"><Pencil size={16}/></Link>
          <Button className="secondary icon-action" aria-label={"Riset sekarang: "+idea.title} title="Riset sekarang" onClick={() => invoke({action:"run_now",id:idea.id})}><Play size={16}/></Button>
          <Button className="secondary icon-action" aria-label={"Simpan ke backlog: "+idea.title} title="Backlog" onClick={() => invoke({action:"backlog",id:idea.id})}><Inbox size={16}/></Button>
          <Button className="secondary icon-action" aria-label={"Jadwalkan riset: "+idea.title} title="Jadwalkan" onClick={() => {const value=prompt("Waktu jadwal ("+timeZone+", YYYY-MM-DD HH:mm)");if(value)try{void invoke({action:"schedule",id:idea.id,scheduledAt:localDateTimeToIso(value,timeZone)})}catch(cause){setError(cause)}}}><CalendarClock size={16}/></Button>
          <Button className="secondary icon-action" aria-label={"Hapus ide "+idea.title} title="Hapus" onClick={() => {if(window.confirm("Hapus "+idea.title+" dan seluruh riwayatnya?"))void invoke({action:"delete",id:idea.id})}}><Trash2 size={16}/></Button>
        </div></td>
      </tr>)}{!ideas.length&&<tr><td colSpan={6}>Belum ada ide.</td></tr>}</tbody>
    </table></div>}
    {page === "queue" && <>
      <form className="grid gap-3 border-t border-white/10 pt-4" onSubmit={settingsForm.handleSubmit((v) => invoke({action:"settings",enabled:v.enabled,timeZone:v.timeZone}))}>
        <label className="settings-option"><input type="checkbox" {...settingsForm.register("enabled")}/> Aktifkan jadwal riset</label><Field label="Zona waktu IANA" {...settingsForm.register("timeZone")}/><Button className="secondary w-fit">Simpan pengaturan</Button>
      </form>
      <div className="table-container mt-4"><table className="data-table">
        <thead><tr><th>Judul</th><th>Target audiens</th><th>Status</th><th>Jadwal</th><th>Aksi</th></tr></thead>
        <tbody>{visibleIdeas.map((idea:any) => <tr key={idea.id}>
          <td>{idea.title}</td><td>{idea.targetAudience}</td><td>{statusLabels[idea.status]||idea.status}</td><td>{idea.scheduledAt?new Date(idea.scheduledAt).toLocaleString("id-ID",{timeZone})+" "+timeZone:"—"}</td>
          <td><div className="flex flex-wrap gap-2"><Button className="secondary icon-action" aria-label={"Jalankan riset sekarang: "+idea.title} title="Jalankan sekarang" onClick={() => invoke({action:"run_now",id:idea.id})}><Play size={16}/></Button><Button className="secondary icon-action" aria-label={"Batalkan jadwal: "+idea.title} title="Batalkan jadwal" onClick={() => invoke({action:"cancel",id:idea.id})}><CalendarX size={16}/></Button></div></td>
        </tr>)}{!visibleIdeas.length&&<tr><td colSpan={5}>Antrean dan backlog kosong.</td></tr>}</tbody>
      </table></div>
    </>}
    {(page === "results" || page === "approved") && <div className="table-container"><table className="data-table">
      <thead><tr><th>Judul</th><th>Target audiens</th><th>Versi</th><th>Tinjauan</th><th>Model / waktu</th><th>Hasil</th><th>Aksi</th></tr></thead>
      <tbody>{resultRows.map(({idea,version}:any) => <tr key={idea.id+":"+version.number}>
        <td>{idea.title}</td><td>{idea.targetAudience}</td><td>{version.number}</td><td>{reviewLabels[version.review]||version.review}</td>
        <td>{version.model}<br/><span className="text-muted">{new Date(version.createdAt).toLocaleString("id-ID",{timeZone})} {timeZone}</span></td>
        <td><details><summary className="cursor-pointer">Lihat hasil</summary><pre className="mt-3 whitespace-pre-wrap">{JSON.stringify(version.result,null,2)}</pre>{version.revisionRequest&&<p className="mt-2 text-sm">Permintaan revisi: {version.revisionRequest}</p>}</details></td>
        <td><div className="flex flex-wrap gap-2">
          <Button className="secondary icon-action" aria-label={"Salin hasil riset "+idea.title+" versi "+version.number} title="Salin hasil" onClick={async()=>{try{await navigator.clipboard.writeText(JSON.stringify(version.result,null,2))}catch(cause){setError(cause)}}}><Copy size={16}/></Button>
          {version.review === "pending" && <><Button className="primary icon-action" aria-label={"Setujui hasil riset "+idea.title+" versi "+version.number} title="Setujui" onClick={() => invoke({action:"review",id:idea.id,number:version.number,decision:"approved"})}><Check size={16}/></Button><Button className="secondary icon-action" aria-label={"Tolak hasil riset "+idea.title+" versi "+version.number} title="Tolak" onClick={() => invoke({action:"review",id:idea.id,number:version.number,decision:"rejected"})}><X size={16}/></Button><Button className="secondary icon-action" aria-label={"Minta revisi hasil riset "+idea.title+" versi "+version.number} title="Minta revisi" onClick={() => {const revisionRequest=prompt("Instruksi revisi");if(revisionRequest?.trim())void invoke({action:"review",id:idea.id,number:version.number,decision:"revision_requested",revisionRequest})}}><MessageSquare size={16}/></Button></>}
          {version.review === "revision_requested" && idea.versions.at(-1)?.number === version.number && <Button className="secondary icon-action" aria-label={"Jalankan revisi riset "+idea.title} title="Jalankan revisi" onClick={() => invoke({action:"run_now",id:idea.id})}><RotateCcw size={16}/></Button>}
          {page === "approved" && version.review === "approved" && <Button className="secondary icon-action" aria-label={"Buat konten dari hasil riset "+idea.title+" versi "+version.number} title="Buat Konten" onClick={() => navigate("/content/new?source="+encodeURIComponent(idea.id+":"+version.number))}><FilePlus2 size={16}/></Button>}
        </div></td>
      </tr>)}{!resultRows.length&&<tr><td colSpan={7}>{page==="results"?"Belum ada hasil riset.":"Belum ada hasil yang disetujui."}</td></tr>}</tbody>
    </table></div>}
    <ErrorNotice error={error||query.error}/>
  </Card>;
}
function IdeaEditor({idea,models,error,onSave}:{idea?:any;models:string[];error:unknown;onSave:(value:any)=>Promise<void>}) {
  const form = useForm<any>({defaultValues:{priority:"medium",maxOutputTokens:2048,...idea}});
  const submit = form.handleSubmit(async (v) => onSave({title:v.title,description:v.description,category:v.category,priority:v.priority,targetAudience:v.targetAudience,customPrompt:v.customPrompt||"",model:v.model,referenceText:v.referenceText||"",maxOutputTokens:Number(v.maxOutputTokens)}));
  return <Card>
    <div className="flex flex-wrap items-start justify-between gap-3"><PageTitle title={idea?"Edit ide":"Buat ide baru"} note="Riset berbasis masukan administrator; setiap hasil dapat ditinjau sebelum digunakan."/><Link className="secondary" to="/research/ideas">Kembali ke Bank Ide</Link></div>
    <form className="grid gap-3" onSubmit={submit}>
      <Field label="Judul" maxLength={256} required {...form.register("title",{required:true})}/><label className="field">Deskripsi<textarea className="input min-h-28" maxLength={5000} required {...form.register("description",{required:true})}/></label>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Kategori" maxLength={100} required {...form.register("category",{required:true})}/><label className="field">Prioritas<select className="input" {...form.register("priority")}><option value="medium">Sedang</option><option value="urgent">Mendesak</option><option value="high">Tinggi</option><option value="low">Rendah</option></select></label></div>
      <Field label="Target audiens" maxLength={1000} required {...form.register("targetAudience",{required:true})}/><label className="field">Prompt riset khusus<textarea className="input" maxLength={3000} {...form.register("customPrompt")}/></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="field">Model 9Router<select className="input" required {...form.register("model",{required:true})}><option value="">Pilih model</option>{idea?.model&&!models.includes(idea.model)&&<option value={idea.model}>{idea.model}</option>}{models.map((id:string)=><option key={id} value={id}>{id}</option>)}</select></label><Field label="Batas token keluaran" type="number" min={128} max={8192} required {...form.register("maxOutputTokens",{valueAsNumber:true,min:128,max:8192})}/></div>
      <label className="field">Bahan referensi<textarea className="input" maxLength={5000} {...form.register("referenceText")}/></label>
      <Button className="primary w-fit">Simpan ide</Button>
    </form><ErrorNotice error={error}/>
  </Card>;
}
