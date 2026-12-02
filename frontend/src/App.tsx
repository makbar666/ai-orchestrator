import { AIActivity } from "./components/AIActivity";
import { Studio } from "./components/Studio";
import { NewsMonitor } from "./features/NewsMonitor";
import { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Activity, Bot, Boxes, Check, ChevronDown, GitBranch, Image, LayoutDashboard, LogOut, Menu, Search, Settings, Ticket, WandSparkles, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, setCsrf } from "./lib/api";
import { Button, Card } from "./components/ui";
import { Login } from "./features/Login";
import { Projects, Tickets, TicketEditor } from "./features/ProjectsTickets";
import { Research } from "./features/Research";
import { ResearchDiscovery } from "./features/ResearchDiscovery";
import { Content } from "./features/Content";
import { Images } from "./features/Images";
import { ResearchResultPage, ContentResultPage, ImageResultPage } from "./features/ResultPages";
import { Controls } from "./features/Controls";
import { TelegramSettings } from "./features/TelegramSettings";

const mainLinks = [["/news","Pantauan Berita",Search],["/","Dasbor",LayoutDashboard],["/projects","Proyek",Boxes],["/tickets","Tiket",Ticket]] as const;
const controlLinks = [["/ai","Kontrol AI",Bot],["/logs","Log",Activity],["/settings/telegram","Pengaturan Telegram",Settings]] as const;
const researchLinks = [["/research/ideas","Bank Ide",Search],["/research/queue","Antrean Riset",Activity],["/research/results","Hasil Riset",Check],["/research/approved","Riset Disetujui",Check]] as const;
const contentLinks = [["/content/create","Daftar Konten",WandSparkles],["/content/queue","Antrean Konten",Activity],["/content/results","Hasil Konten",Check],["/content/approved","Konten Disetujui",Check]] as const;
const imageLinks = [["/images/create","Daftar Gambar",Image],["/images/queue","Antrean Gambar",Activity],["/images/results","Hasil Gambar",Image],["/images/approved","Gambar Disetujui",Check],["/images/templates","Master Referensi",Image]] as const;
const gitLinks = [["/git","Tinjauan & Persetujuan",GitBranch]] as const;
type SidebarLinks = ReadonlyArray<readonly [string,string,typeof Search]>;

function SidebarGroup({label,Icon,links,open,onToggle,onNavigate}:{label:string;Icon:typeof Search;links:SidebarLinks;open:boolean;onToggle:()=>void;onNavigate:()=>void}) {
 return <div className="sidebar-group"><button type="button" className="nav sidebar-toggle" aria-expanded={open} onClick={onToggle}><Icon size={17}/>{label}<ChevronDown className="sidebar-chevron" size={15}/></button>{open&&<div className="sidebar-submenu">{links.map(([href,text,LinkIcon])=><NavLink key={href} to={href} onClick={onNavigate} className={({isActive})=>"nav "+(isActive?"is-active":"")}><LinkIcon size={16}/>{text}</NavLink>)}</div>}</div>;
}

export default function App() {
 const [authed,setAuthed]=useState(false),[loading,setLoading]=useState(true),[menu,setMenu]=useState(false),[researchOpen,setResearchOpen]=useState(true),[contentOpen,setContentOpen]=useState(false),[imageOpen,setImageOpen]=useState(false),[gitOpen,setGitOpen]=useState(false);
 const client=useQueryClient(),loc=useLocation();
 useEffect(()=>{api<{csrf:string}>("/api/me").then(({csrf})=>{setCsrf(csrf);setAuthed(true)}).catch(()=>setAuthed(false)).finally(()=>setLoading(false))},[]);
 useEffect(()=>{if(loc.pathname.startsWith("/research/"))setResearchOpen(true);if(loc.pathname.startsWith("/content/"))setContentOpen(true);if(loc.pathname.startsWith("/images/"))setImageOpen(true);if(loc.pathname==="/git")setGitOpen(true)},[loc.pathname]);
 const overview=useQuery({queryKey:["overview"],queryFn:()=>api<any>("/api/overview"),enabled:authed,refetchInterval:30000});
 if(loading)return <div className="login-screen"><p className="text-muted">Memeriksa sesi…</p></div>;
 if(!authed)return <Login onLogin={async(code)=>{const result=await api<{csrf:string}>("/api/login",{code});setCsrf(result.csrf);setAuthed(true)}}/>;
 const logout=async()=>{await api("/api/logout",{});setCsrf("");setAuthed(false);await client.clear()};
 const title=loc.pathname==="/tickets/new"?"Buat Tiket Baru":loc.pathname==="/tickets/edit"?"Edit Tiket":loc.pathname==="/research/new"?"Buat Ide Baru":loc.pathname==="/research/edit"?"Edit Ide":loc.pathname==="/research/discover"?"Carikan Ide":loc.pathname==="/research/detail"?"Detail Hasil Riset":loc.pathname==="/content/detail"?"Detail Hasil Konten":loc.pathname==="/images/detail"?"Detail Hasil Gambar":loc.pathname==="/content/new"?"Buat Konten":loc.pathname==="/images/new"?"Buat Gambar":loc.pathname==="/images/templates/new"?"Tambah Master Referensi":loc.pathname==="/images/templates/edit"?"Edit Master Referensi":loc.pathname==="/git"?"Pengelola Git":[...mainLinks,...controlLinks,...researchLinks,...contentLinks,...imageLinks].find(([href])=>loc.pathname===href)?.[1]||"MageTask";
 const onNavigate=()=>setMenu(false);
 return <div className="app-shell">
  <aside className={"sidebar "+(menu?"sidebar-open":"")}>
   <div className="brand"><span className="brand-mark">M</span><span>MageTask<small>AI Orchestrator</small></span><button className="mobile-close" onClick={onNavigate} aria-label="Tutup navigasi"><X size={18}/></button></div>
   <NavLink className="nav sidebar-cta" to="/ai" onClick={onNavigate}><WandSparkles size={17}/>Kontrol AI <span>↗</span></NavLink>
   <p className="sidebar-label">MENU UTAMA</p>
   <nav className="nav-list" aria-label="Navigasi utama">
    {mainLinks.map(([href,label,Icon])=><NavLink key={href} to={href} end={href==="/"} onClick={onNavigate} className={({isActive})=>"nav "+(isActive?"is-active":"")}><Icon size={17}/>{label}</NavLink>)}
    <SidebarGroup label="Riset Konten" Icon={Search} links={researchLinks} open={researchOpen} onToggle={()=>setResearchOpen(v=>!v)} onNavigate={onNavigate}/>
    <SidebarGroup label="Produksi Konten" Icon={WandSparkles} links={contentLinks} open={contentOpen} onToggle={()=>setContentOpen(v=>!v)} onNavigate={onNavigate}/>
    <SidebarGroup label="Generator Gambar" Icon={Image} links={imageLinks} open={imageOpen} onToggle={()=>setImageOpen(v=>!v)} onNavigate={onNavigate}/>
    <NavLink to="/ai" onClick={onNavigate} className={({isActive})=>"nav "+(isActive?"is-active":"")}><Bot size={17}/>Kontrol AI</NavLink>
    <SidebarGroup label="Pengelola Git" Icon={GitBranch} links={gitLinks} open={gitOpen} onToggle={()=>setGitOpen(v=>!v)} onNavigate={onNavigate}/>
    {controlLinks.slice(1).map(([href,label,Icon])=><NavLink key={href} to={href} onClick={onNavigate} className={({isActive})=>"nav "+(isActive?"is-active":"")}><Icon size={17}/>{label}</NavLink>)}
   </nav>
   <div className="sidebar-foot"><div className="admin-avatar">A</div><p>Administrator<small>Akses privat</small></p><Button onClick={logout} title="Keluar" aria-label="Keluar"><LogOut size={17}/></Button></div>
  </aside>
  {menu&&<button className="sidebar-scrim" onClick={onNavigate} aria-label="Tutup navigasi"/>}
  <main className="main-content"><div className="content-wrap"><header className="page-header"><button className="mobile-menu" onClick={()=>setMenu(true)} aria-label="Buka navigasi"><Menu size={20}/></button><div><p className="eyebrow">MAGE TASK / RUANG KERJA</p><h2>{title}</h2></div><span className="connection-status">Terhubung</span><span className="header-avatar">A</span></header><AIActivity/><Studio><Routes><Route path="/news" element={<NewsMonitor/>}/><Route path="/" element={<Overview data={overview.data}/>}/><Route path="/projects" element={<Projects/>}/><Route path="/tickets" element={<Tickets/>}/><Route path="/tickets/new" element={<TicketEditor editing={false}/>}/><Route path="/tickets/edit" element={<TicketEditor editing/>}/><Route path="/research/discover" element={<ResearchDiscovery/>}/><Route path="/research/detail" element={<ResearchResultPage/>}/><Route path="/content/detail" element={<ContentResultPage/>}/><Route path="/images/detail" element={<ImageResultPage/>}/><Route path="/research/*" element={<Research/>}/><Route path="/content/*" element={<Content/>}/><Route path="/images/*" element={<Images/>}/><Route path="/ai" element={<Controls kind="ai"/>}/><Route path="/git" element={<Controls kind="git"/>}/><Route path="/logs" element={<Controls kind="logs"/>}/><Route path="/settings/telegram" element={<TelegramSettings/>}/><Route path="*" element={<Navigate to="/" replace/>}/></Routes></Studio></div></main>
 </div>;
}function Overview({data}:{data:any}) { const metrics=[["Repository",data?.projects?.length??"–","Diizinkan"],["Tiket terbuka",data?.tasks?.length??"–","Dalam antrean"],["Scheduler",data?.scheduler??"–","Status saat ini"]]; return <div className="dashboard-grid"><section className="dashboard-hero card"><p className="eyebrow">RINGKASAN / ORKESTRATOR</p><h3>Selamat datang,<br/>Administrator.</h3><p className="hero-subtitle">Pantau proyek, tiket, dan eksekusi AI dari satu ruang kerja.</p><div className="metrics-grid">{metrics.map(([label,value,note])=><div className="metric-card" key={label}><p className="label">{label}</p><p className="metric">{String(value)}</p><span>{note}</span></div>)}</div><div className="hero-footer">Kontrol eksekusi tersedia di menu Kontrol AI</div></section><div className="dashboard-side"><Card><p className="eyebrow">MODEL AKTIF</p><p className="model-name">{data?.model||"–"}</p></Card><Card><div className="section-heading">AKTIVITAS <span>TERBARU</span></div><pre className="activity-log">{data?.activity?.length?JSON.stringify(data.activity,null,2):"Belum ada aktivitas."}</pre></Card></div></div> }
