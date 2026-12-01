import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Activity, ArrowRight, Bot, Check, CircleX, FileText, GitBranch, List, MessageSquare, Pause, Play, RefreshCw, Save, Square, Upload, Zap, type LucideIcon } from "lucide-react";
import { api } from "../lib/api";
import { Button, Card, ErrorNotice, PageTitle } from "../components/ui";

const actions = {
  ai: [["status","Status"],["ai","Status AI"],["models","Lihat model"],["run","Jalankan scheduler"],["pause","Jeda"],["resume","Lanjutkan"],["stop","Hentikan"],["execute","Jalankan issue"],["queue","Antrean"],["next","Berikutnya"]],
  git: [["git","Tinjauan Git"],["diff","Diff"],["commit","Commit"],["push","Push"],["pr","Pull Request"],["close","Tutup issue"]],
  logs: [["logs","Muat log"],["result","Hasil terakhir"]],
} as const;
const icons: Record<string,LucideIcon> = {
  status:Activity,ai:Bot,models:List,run:Play,pause:Pause,resume:RefreshCw,stop:Square,execute:Zap,queue:List,next:ArrowRight,
  git:GitBranch,diff:FileText,commit:Check,push:Upload,pr:GitBranch,close:CircleX,logs:Activity,result:FileText,
};
const approvals = [["git:commit_push","Setujui & Push",Check],["git:save","Simpan untuk nanti",Save],["git:revision","Minta revisi",MessageSquare]] as const;

export function Controls({kind}:{kind:"ai"|"git"|"logs"}) {
  const client=useQueryClient();
  const [error,setError]=useState<unknown>(),[response,setResponse]=useState<any>();
  const form=useForm<{value:string;text:string}>();
  const run=async(name:string,value?:string)=>{
    try {const result=await api<any>("/api/command",{name,...(value?{value}:{})});setResponse(result);await client.invalidateQueries();setError(undefined)}
    catch(cause){setError(cause)}
  };
  const callback=async(data:string)=>{
    try {setResponse(await api("/api/callback",{data}));await client.invalidateQueries();setError(undefined)}
    catch(cause){setError(cause)}
  };
  const title=kind==="ai"?"Kontrol AI":kind==="git"?"Pengelola Git":"Log eksekusi";
  return <div className="space-y-5">
    <Card><PageTitle title={title} note="Perintah diteruskan ke kontrol yang sudah berjalan; scheduler dan poller tetap tunggal."/>
      <div className="table-container"><table className="data-table"><thead><tr><th>Perintah</th><th>Aksi</th></tr></thead><tbody>{actions[kind].map(([name,label])=>{const Icon=icons[name];return <tr key={name}><td>{label}</td><td><Button className="secondary icon-action" aria-label={label} title={label} onClick={()=>run(name)}><Icon size={16}/></Button></td></tr>})}</tbody></table></div>
      {kind==="ai"&&<form className="mt-4 flex gap-2" onSubmit={form.handleSubmit(({value})=>run("model",value))}><input className="input" placeholder="ID Model" aria-label="ID Model" {...form.register("value")}/><Button className="primary">Pilih model</Button></form>}
    </Card>
    {kind==="git"&&<Card><PageTitle title="Persetujuan Git"/><div className="table-container"><table className="data-table"><thead><tr><th>Keputusan</th><th>Aksi</th></tr></thead><tbody>{approvals.map(([data,label,Icon])=><tr key={data}><td>{label}</td><td><Button className={(data==="git:commit_push"?"primary":"secondary")+" icon-action"} aria-label={label} title={label} onClick={()=>callback(data)}><Icon size={16}/></Button></td></tr>)}</tbody></table></div></Card>}
    <Card><div className="flex flex-wrap items-start justify-between gap-3"><PageTitle title="Respons"/><Button className="secondary icon-action" aria-label="Muat ulang respons" title="Muat ulang respons" onClick={()=>run(kind==="logs"?"logs":kind)}><RefreshCw size={16}/></Button></div>
      <div className="table-container"><table className="data-table"><thead><tr><th>Respons</th><th>Aksi</th></tr></thead><tbody>{(response?.cards||[]).length?(response.cards as any[]).map((card:any,index:number)=><tr key={index}><td><pre className="max-w-xl whitespace-pre-wrap break-words">{card.text}</pre></td><td><div className="flex flex-wrap gap-2">{card.buttons?.map((button:any)=><Button className="secondary icon-action" key={button.data} aria-label={button.text} title={button.text} onClick={()=>callback(button.data)}><ArrowRight size={16}/></Button>)}</div></td></tr>):<tr><td colSpan={2}><pre className="whitespace-pre-wrap break-words">{JSON.stringify(response||"Pilih perintah untuk memuat data.",null,2)}</pre></td></tr>}</tbody></table></div>
    </Card>
    {kind==="git"&&<Card><PageTitle title="Instruksi revisi"/><form className="grid gap-3" onSubmit={form.handleSubmit(async({text})=>{try{setResponse(await api("/api/revision",{text}));setError(undefined)}catch(cause){setError(cause)}})}><textarea className="input min-h-24" maxLength={1200} aria-label="Instruksi revisi" {...form.register("text")}/><Button className="primary w-fit">Tinjau revisi</Button></form></Card>}
    <ErrorNotice error={error}/>
  </div>;
}