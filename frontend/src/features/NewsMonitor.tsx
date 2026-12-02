import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { Button, Card, ErrorNotice, Field, PageTitle } from "../components/ui";
import type { NewsConfig } from "../../../src/news-config";
import type { NewsState } from "../../../src/news-store";
type View = { config: NewsConfig; state: NewsState | null; available: boolean; nextExecution: string | null; scheduleDelayed?: boolean; localTelegramReady?: boolean | null; error?: string };
const time = (value?: string | null) => value ? new Date(value).toLocaleString("id-ID") : "—";
const statuses: Record<string,string> = { fetching:"Mengambil berita", delivered:"Terkirim", uncertain:"Hasil tidak pasti — tidak dikirim ulang", preview:"Pratinjau", delivery_off:"Telegram nonaktif", no_new_articles:"Tidak ada berita baru", feed_error:"Sumber tidak tersedia", failed:"Gagal", configuration_changed:"Pengaturan berubah", cancelled_after_reservation:"Dibatalkan setelah reservasi" };
export function NewsMonitor() {
  const client = useQueryClient();
  const query = useQuery({queryKey:["news-monitor"],queryFn:()=>api<View>("/api/news-monitor"),refetchInterval:30000});
  const [draft,setDraft] = useState<NewsConfig | null>(null), [error,setError] = useState<unknown>(), [busy,setBusy] = useState(false), [notice,setNotice] = useState("");
  const data = query.data, config = draft ?? data?.config;
  const change = (patch: Partial<NewsConfig>) => config && setDraft({...config,...patch});
  async function act(action: string, settings?: NewsConfig) {
    setBusy(true); setError(undefined); setNotice("");
    try { await api("/api/news-monitor",{action,...(settings ? {config:settings} : {})}); if (action === "settings") setDraft(null); else setNotice(data?.config.executionMode === "local" ? "Eksekusi lokal selesai." : "Permintaan masuk antrean GitHub. Hasil akan muncul setelah workflow selesai."); await client.invalidateQueries({queryKey:["news-monitor"]}); }
    catch(e) { setError(e); } finally { setBusy(false); }
  }
  if (!config) return <ErrorNotice error={query.error}/>;
  const latest = data?.state?.history.at(-1);
  return <div className="space-y-5">
    <PageTitle title="Pantauan Berita" note="Pilih Instabox atau GitHub Actions untuk menjalankan satu penjadwal berita."/>
    <ErrorNotice error={error || query.error || (data?.error ? new Error(data.error) : undefined)}/>
    {notice && <p role="status">{notice}</p>}
    <Card><div className="flex flex-wrap gap-3 items-center"><strong>{data?.config.enabled && data.available ? "ON" : "OFF"}</strong>
      <Button disabled={busy || !data?.available} onClick={()=>act("settings",{...data!.config,enabled:!data!.config.enabled})}>{data?.config.enabled ? "Nonaktifkan" : "Aktifkan"}</Button>
      <Button disabled={busy || !data?.available || !data.config.enabled || !!draft} onClick={()=>act("fetch")}>Ambil Sekarang</Button>
      <Button disabled={busy || !data?.available || !data.config.enabled || !!draft} onClick={()=>act("preview")}>Pratinjau</Button></div>
      <p className="mt-3 text-sm text-muted">Terakhir: {time(data?.state?.lastExecution)} · Jadwal berikutnya: {time(data?.nextExecution)}{data?.scheduleDelayed ? " · Terlambat; menunggu eksekusi" : ""}</p>
      <p>Telegram berita: {config.telegram ? "aktif" : "nonaktif"} · Status eksekusi terakhir: {latest ? statuses[latest.status] ?? latest.status : "Belum dijalankan"}</p>
      {config.executionMode === "local" && <p>Kredensial Telegram lokal: {data?.localTelegramReady ? "siap" : "belum tersedia"}</p>}
      <p className="text-sm text-muted">{config.executionMode === "github" ? "Jadwal GitHub dapat terlambat atau terlewat. " : "Instabox menjalankan jadwal selama layanan aktif. "}Pratinjau tidak menandai artikel sebagai terkirim. Simpan perubahan sebelum mengambil berita.</p>
    </Card>
    <Card><PageTitle title="Pengaturan"/><div className="grid gap-4 sm:grid-cols-2">
      <label>Mode eksekusi<select value={config.executionMode} onChange={e=>change({executionMode:e.target.value as NewsConfig["executionMode"],intervalMinutes:e.target.value === "github" && config.intervalMinutes < 30 ? 30 : config.intervalMinutes})}><option value="local">Local Instabox</option><option value="github">GitHub Actions</option></select></label>
      <label>Interval pengambilan (menit)<select value={config.intervalMinutes} onChange={e=>change({intervalMinutes:Number(e.target.value)})}>{(config.executionMode === "local" ? [1,5,15,30,60] : [30,60]).map(value=><option key={value} value={value}>{value}</option>)}</select></label>
      <Field label="Maksimum artikel per digest (1–10)" type="number" min={1} max={10} value={config.maxArticles} onChange={e=>change({maxArticles:Number(e.target.value)})}/>
      <Field label="Usia berita maksimum (jam, 1–168)" type="number" min={1} max={168} value={config.maxAgeHours} onChange={e=>change({maxAgeHours:Number(e.target.value)})}/>
      <Field label="Terbit sejak tanggal (opsional, UTC)" type="date" value={config.publishedAfter.slice(0,10)} onChange={e=>change({publishedAfter:e.target.value ? `${e.target.value}T00:00:00.000Z` : ""})}/>
      <Field label="Kategori (pisahkan koma; kosong = semua)" value={config.categories.join(",")} onChange={e=>change({categories:e.target.value.split(",")})}/>
      <Field label="Kata kunci (salah satu cocok; pisahkan koma)" value={config.keywords.join(",")} onChange={e=>change({keywords:e.target.value.split(",")})}/>
      <label><input type="checkbox" checked={config.telegram} onChange={e=>change({telegram:e.target.checked})}/> Kirim digest Telegram ke administrator</label>
      <label><input type="checkbox" checked={config.ai} onChange={e=>change({ai:e.target.checked})}/> Ringkasan AI melalui 9Router (opsional)</label>
    </div><p className="text-sm text-muted mt-3">Interval 1 menit hanya untuk sumber Google News. Sumber lain memerlukan minimal 5 menit. Hanya judul dan deskripsi RSS dikirim ke AI saat opsi aktif.</p></Card>
    <Card><PageTitle title="Sumber RSS" note="Host yang diizinkan: news.google.com, www.antaranews.com, www.cna.id. Host baru memerlukan tinjauan keamanan."/>
      {config.sources.map((s,i)=><div key={s.id} className="grid gap-3 mb-5 sm:grid-cols-2">
        <Field label="Nama sumber" value={s.name} onChange={e=>change({sources:config.sources.map((v,j)=>j===i?{...v,name:e.target.value}:v)})}/>
        <Field label="URL RSS" value={s.url} onChange={e=>change({sources:config.sources.map((v,j)=>j===i?{...v,url:e.target.value}:v)})}/>
        <Field label="Kategori sumber" value={s.category} onChange={e=>change({sources:config.sources.map((v,j)=>j===i?{...v,category:e.target.value}:v)})}/>
        <div><label><input type="checkbox" checked={s.active} onChange={e=>change({sources:config.sources.map((v,j)=>j===i?{...v,active:e.target.checked}:v)})}/> Aktif</label> <Button onClick={()=>change({sources:config.sources.filter((_,j)=>i!==j)})}>Hapus</Button></div>
      </div>)}
      <Button disabled={config.sources.length>=15} onClick={()=>change({sources:[...config.sources,{id:crypto.randomUUID(),name:"Sumber baru",url:"",category:"umum",active:false}]})}>Tambah Sumber</Button>
    </Card>
    <div className="flex gap-3"><Button className="primary" disabled={busy || !data?.available || !draft} onClick={()=>act("settings",config)}>Simpan Pengaturan</Button><Button disabled={!draft || busy} onClick={()=>setDraft(null)}>Batalkan Perubahan</Button></div>
    <Card><PageTitle title="Pratinjau terbaru"/>{data?.state?.preview.map(a=><article key={a.url} className="mb-4"><h4>{a.title}</h4><p>{a.description}</p><small>{a.source} · {time(a.published)}</small><p><a href={/^https?:\/\//.test(a.url)?a.url:undefined} target="_blank" rel="noopener noreferrer">Buka tautan asli dari RSS</a></p></article>)}{!data?.state?.preview.length && <p>Belum ada artikel baru.</p>}</Card>
    <Card><PageTitle title="Riwayat eksekusi dan pengiriman"/><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>Waktu</th><th>Status</th><th>Artikel</th><th>Pesan Telegram</th></tr></thead><tbody>{data?.state?.history.slice().reverse().map(h=><tr key={h.id}><td>{time(h.at)}</td><td>{statuses[h.status]??h.status}</td><td>{h.count}</td><td>{h.messageId??"—"}</td></tr>)}</tbody></table></div></Card>
  </div>;
}
