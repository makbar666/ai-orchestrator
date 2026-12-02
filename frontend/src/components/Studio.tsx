import { AIActivity } from "./AIActivity";
import { Lightbulb, Search, ClipboardCheck, FileText, Image, CheckCircle } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import "./studio.css";

const stages = [
  { key: "research", name: "Riset konten", note: "Temukan sudut pandang", route: "/research/ideas", endpoint: "/api/content-research" },
  { key: "content", name: "Produksi konten", note: "Bangun cerita dari riset", route: "/content/create", endpoint: "/api/content-generator" },
  { key: "images", name: "Generator gambar", note: "Wujudkan arah visual", route: "/images/create", endpoint: "/api/image-generator" },
];

const workflowNodes = [
  {name:"Bank ide",note:"Masukan & tujuan",route:"/research/ideas",x:340,y:35,Icon:Lightbulb},
  {name:"Jalankan riset",note:"Antrean & penjadwalan",route:"/research/queue",x:340,y:185,Icon:Search},
  {name:"Tinjau riset",note:"Versi & persetujuan",route:"/research/results",x:340,y:335,Icon:ClipboardCheck},
  {name:"Produksi konten",note:"Naskah dari riset disetujui",route:"/content/create",x:60,y:485,Icon:FileText},
  {name:"Tinjau konten",note:"Persetujuan naskah",route:"/content/results",x:60,y:635,Icon:ClipboardCheck},
  {name:"Generator gambar",note:"Visual dari konten disetujui",route:"/images/create",x:620,y:635,Icon:Image},
  {name:"Tinjau gambar",note:"Variasi & hasil akhir",route:"/images/results",x:620,y:785,Icon:CheckCircle},
];
export function Studio({ children }: { children: ReactNode }) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = dialogRef.current; if (!dialogOpen || !dialog) return; dialog.showModal(); const previous = document.body.style.overflow; document.body.style.overflow = "hidden"; return () => { dialog.close(); document.body.style.overflow = previous; }; }, [dialogOpen]);
  const [motionEnabled, setMotionEnabled] = useState(true);

  const location = useLocation();
  const active = stages.findIndex(stage => location.pathname.startsWith(`/${stage.key}/`));
  const query = useQuery({ queryKey: ["studio-overview"], enabled: active >= 0, queryFn: () => Promise.all(stages.map(stage => api<any>(stage.endpoint))), refetchInterval: 5000 });
  if (active < 0) return <>{children}</>;
  const rows = query.data?.map(data => data.ideas ?? data.jobs ?? []) as any[][] | undefined;
  const current = rows?.[active];
  const runningForNode = (index: number) => query.isError || ![1,3,5].includes(index) ? [] : (rows?.[index === 1 ? 0 : index === 3 ? 1 : 2] ?? []).filter(row => row.status === "running");
  const runningJobs = query.isError ? [] : (rows ?? []).flatMap((items,index)=>items.filter(row=>row.status === "running").map(row=>({...row, moduleName:stages[index].name})));
  function nodeStatus(index: number): { label: string; kind: string } {
    if (query.isError) return { label: "Status tidak tersedia", kind: "unavailable" };
    if (!rows) return { label: "Memuat status…", kind: "loading" };
    const items = rows[index < 3 ? 0 : index < 5 ? 1 : 2] ?? [];
    if (index === 0) return { label: `${items.length} ide tersimpan`, kind: "idle" };
    if ([2,4,6].includes(index)) {
      const pending = items.filter(row => row.versions?.some((version: any)=>version.review === "pending" || version.review === "revision_requested")).length;
      return { label: pending ? `${pending} pekerjaan perlu tinjauan / revisi` : "Tidak ada tinjauan tertunda", kind: pending ? "waiting" : "idle" };
    }
    const running = items.filter(row=>row.status === "running").length;
    const queued = items.filter(row=>row.status === "queued").length;
    const failed = items.filter(row=>row.status === "failed").length;
    if (running) return { label: `${running} dikerjakan${queued ? ` · ${queued} antre` : ""}`, kind: "running" };
    if (queued) return { label: `${queued} terjadwal / antre`, kind: "waiting" };
    if (failed) return { label: `Tidak berjalan · ${failed} gagal`, kind: "failed" };
    return { label: "Tidak ada pekerjaan berjalan", kind: "idle" };
  }

  const tabs = active === 0 ? [["ideas","Bank ide"],["discover","Temukan ide"],["queue","Antrean"],["results","Hasil riset"],["approved","Disetujui"]] : [["create",active === 1 ? "Daftar konten" : "Daftar gambar"],["queue","Antrean"],["results","Hasil"],["approved","Disetujui"],...(active === 2 ? [["templates","Referensi visual"]] : [])];
  const statuses: Record<string,string> = {draft:"Draf",backlog:"Backlog",queued:"Terjadwal",running:"Sedang diproses",review:"Perlu tinjauan",failed:"Gagal"};

  return <section className={`studio studio-${stages[active].key} ${motionEnabled ? "workflow-motion" : "workflow-motion-paused"}`}>
    <header className="studio-heading"><div><span className="studio-kicker">STUDIO KONTEN / 0{active + 1}</span><h1>{stages[active].name}</h1><p>{stages[active].note}. Kelola proses dari masukan hingga hasil yang disetujui.</p></div><Link onClick={()=>setDialogOpen(true)} className="studio-open" to={stages[active].route}>Daftar pekerjaan</Link></header>
    {runningJobs.length > 0 && <div className="workflow-ai-banner" role="status"><span className="workflow-ai-bars" aria-hidden="true"><i/><i/><i/><i/></span><div><strong>{runningJobs.length} pekerjaan AI sedang berjalan</strong><p>{runningJobs.map(row=>`${row.moduleName}: ${row.title}`).join(" · ")}</p></div></div>}
    <div className="studio-desk workflow-layout"><div className="workflow-main"><div className="workflow-canvas"><div className="workflow-canvas-heading"><span>ALUR PRODUKSI · Pilih tahap untuk mengelola</span><button className="workflow-motion-toggle" type="button" aria-pressed={motionEnabled} onClick={()=>setMotionEnabled(value=>!value)}>{motionEnabled ? "Jeda animasi" : "Aktifkan animasi"}</button></div><div className="workflow-map-scroll"><nav className="workflow-map" aria-label="Alur produksi"><svg className="workflow-wires" viewBox="0 0 900 930" aria-hidden="true"><path d="M450 145V185 M450 295V335 M450 445V455Q450 465 420 465H200Q170 465 170 485 M170 595V635 M280 690H620 M730 745V785"/></svg>{workflowNodes.map((node,index)=><article key={node.route} className={`workflow-node workflow-kind-${index} ${location.pathname === node.route ? "selected" : ""} ${runningForNode(index).length > 0 ? "is-running" : ""}`} style={{left:node.x,top:node.y}}><div className="workflow-node-heading"><span className="workflow-number"><node.Icon size={20} strokeWidth={1.6}/></span><span><strong>{node.name}</strong><small>{node.note}</small></span></div>{runningForNode(index).length > 0 && <div className="workflow-ai-state" role="status"><span className="workflow-ai-bars" aria-hidden="true"><i/><i/><i/><i/></span><span>AI sedang bekerja · {runningForNode(index).length}</span></div>}<div className={`workflow-node-status status-${nodeStatus(index).kind}`} role="status"><span aria-hidden="true"/>{nodeStatus(index).label}</div><div className="workflow-node-actions">{[0,3,5].includes(index)&&<Link onClick={()=>setDialogOpen(true)} to={index===0 ? "/research/new" : index===3 ? "/content/new" : "/images/new"} aria-label={`Tambah ${node.name.toLowerCase()}`}>+ Tambah</Link>}<Link onClick={()=>setDialogOpen(true)} to={node.route} aria-label={`Lihat daftar ${node.name.toLowerCase()}`}>List ↗</Link></div></article>)}</nav></div><p className="workflow-canvas-note">Riset disetujui → Produksi konten → Konten disetujui → Generator gambar</p></div><section className="workflow-console"><header>Aktivitas pekerjaan <small>Status aktual · 5 detik</small></header>{query.isError ? <p role="alert">Aktivitas belum tersedia.</p> : current?.length ? current.slice().reverse().slice(0,6).map(row=><div key={row.id}><span className={`workflow-dot ${row.status}`}/><span>{statuses[row.status] ?? row.status}</span><strong>{row.title}</strong></div>) : <p>{query.isPending ? "Memuat aktivitas…" : "Belum ada pekerjaan pada modul ini."}</p>}</section></div>
    </div>
    {dialogOpen && <dialog ref={dialogRef} className={`workflow-dialog studio studio-${stages[active].key}`} aria-labelledby="workflow-dialog-title" onCancel={()=>setDialogOpen(false)} onClose={()=>setDialogOpen(false)}><header className="workflow-dialog-header"><h2 id="workflow-dialog-title">{stages[active].name} · {tabs.find(([path])=>location.pathname.endsWith(`/${path}`))?.[1] ?? "Editor"}</h2><button type="button" autoFocus onClick={()=>setDialogOpen(false)} aria-label="Tutup dialog">Tutup ×</button></header><nav className="workflow-dialog-tabs" aria-label="Kelola modul">{tabs.map(([path,label])=><Link key={path} to={`/${stages[active].key}/${path}`} aria-current={location.pathname.endsWith(`/${path}`) ? "page" : undefined}>{label}</Link>)}</nav><div className="studio-work"><AIActivity/>{children}</div></dialog>}
  </section>;
}
