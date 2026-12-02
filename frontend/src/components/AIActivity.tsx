import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAIRequests } from "../lib/ai-activity";
import "./ai-activity.css";

export function AIActivity() {
  const requests = useAIRequests();
  const [paused, setPaused] = useState(false);
  const query = useQuery({ queryKey: ["all-ai-activity"], queryFn: () => Promise.all([
    api<any>("/api/overview"), api<any>("/api/content-research"), api<any>("/api/content-generator"), api<any>("/api/image-generator"),
  ]), refetchInterval: 5000 });
  const items = requests.map(item=>({id:item.id,label:item.label}));
  if (!query.isError && query.data) {
    if (query.data[0].active) items.push({id:"controller",label:"Kontrol AI sedang menjalankan tugas"});
    query.data.slice(1).forEach((state,index) => (state.ideas ?? state.jobs ?? []).filter((job:any)=>job.status === "running").forEach((job:any)=>items.push({id:`${index}:${job.id}`,label:`${["Riset", "Produksi konten", "Generator gambar"][index]}: ${job.title}`})));
  }
  return <section className={`all-ai-activity ${paused ? "paused" : ""}`} aria-label="Aktivitas seluruh AI"><header><strong>Aktivitas AI</strong><span role="status">{items.length ? `${items.length} proses aktif` : query.isError ? "Status eksekusi tidak tersedia" : query.isPending ? "Memuat status…" : "Tidak ada AI berjalan"}</span>{items.length > 0 && <button type="button" aria-pressed={paused} onClick={()=>setPaused(value=>!value)}>{paused ? "Aktifkan animasi" : "Jeda animasi"}</button>}</header>{items.map(item=><div className="all-ai-item" key={item.id}><span className="all-ai-wave" aria-hidden="true"><i/><i/><i/><i/></span><span>{item.label}</span></div>)}{query.isError && <p role="alert">Status backend gagal dimuat; permintaan dari tab ini tetap ditampilkan.</p>}</section>;
}
