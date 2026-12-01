import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Pencil } from "lucide-react";
import { api } from "../lib/api";
import { localDateTimeToIso } from "../lib/time";
import { Button, Card, ErrorNotice, Field, PageTitle } from "../components/ui";

export function Projects(){const q=useQuery({queryKey:["overview"],queryFn:()=>api<any>("/api/overview")});return <Card><PageTitle title="Daftar Proyek"/><div className="table-container"><table className="data-table"><thead><tr><th>Repository</th><th>Status</th></tr></thead><tbody>{(q.data?.projects||[]).map((p:any)=><tr key={p.id||p.full_name}><td>{p.full_name}</td><td>Diizinkan</td></tr>)}</tbody></table></div></Card>}
type TicketForm = {repository:string;number?:number;title:string;body:string;priority:string;ready:boolean;mode:"run_now"|"scheduled"|"backlog";at?:string};

export function Tickets() {
 const q=useQuery({queryKey:["overview"],queryFn:()=>api<any>("/api/overview")});
 return <Card>
  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
   <PageTitle title="Tiket GitHub" note="Kelola issue repository yang diizinkan dan jadwalkan tugas."/>
   <Link className="primary" to="/tickets/new">+ Tambah Tiket</Link>
  </div>
  <div className="table-container"><table className="data-table">
   <thead><tr><th>Repository</th><th>#</th><th>Judul</th><th>Status</th><th>Aksi</th></tr></thead>
   <tbody>{(q.data?.tasks||[]).map((t:any)=><tr key={t.repository+"-"+t.number}>
    <td>{t.repository}</td><td>{t.number}</td><td>{t.title}</td><td>{t.status||"Terbuka"}</td>
    <td><Link className="secondary icon-action" to={"/tickets/edit?"+new URLSearchParams({repository:t.repository,number:String(t.number)}).toString()} aria-label={"Edit tiket "+t.title} title="Edit tiket"><Pencil size={16}/></Link></td>
   </tr>)}</tbody>
  </table></div>
  <ErrorNotice error={q.error}/>
 </Card>;
}

export function TicketEditor({editing}:{editing:boolean}) {
 const client=useQueryClient(),navigate=useNavigate(),[params]=useSearchParams();
 const q=useQuery({queryKey:["overview"],queryFn:()=>api<any>("/api/overview")});
 const f=useForm<TicketForm>({defaultValues:{repository:"",title:"",body:"",priority:"medium",ready:false,mode:"run_now"}});
 const initialized=useRef("");
 const [error,setError]=useState<unknown>(),[confirmation,setConfirmation]=useState("");
 const repositoryParam=params.get("repository")||"",numberParam=Number(params.get("number"));
 const selected=editing?(q.data?.tasks||[]).find((t:any)=>t.repository===repositoryParam&&t.number===numberParam):undefined;
 useEffect(()=>{
  const identity=editing?repositoryParam+":"+numberParam:"new";
  if(initialized.current===identity)return;
  if(editing){if(!selected)return;f.reset({repository:selected.repository,number:selected.number,title:selected.title||"",body:selected.body||"",priority:selected.priority||"medium",ready:!!selected.ready,mode:"run_now"});}
  else {const repository=q.data?.projects?.[0]?.full_name;if(!repository)return;f.reset({repository,title:"",body:"",priority:"medium",ready:false,mode:"run_now"});}
  initialized.current=identity;
 },[editing,repositoryParam,numberParam,selected,q.data?.projects,f]);
 const submit=f.handleSubmit(async(ticket)=>{
  try {
   const result=await api<any>("/api/ticket",{action:editing?"edit":"create",ticket:{...ticket,repository:editing?repositoryParam:ticket.repository,number:editing?numberParam:undefined,at:ticket.mode==="scheduled"?localDateTimeToIso(ticket.at||"","Asia/Makassar"):undefined}});
   setConfirmation(result.confirmation);setError(undefined);
  } catch(e){setError(e)}
 });
 const confirm=async()=>{
  try {await api("/api/ticket/confirm",{confirmation});setConfirmation("");await client.invalidateQueries({queryKey:["overview"]});navigate("/tickets");}
  catch(e){setError(e)}
 };
 if(editing&&!q.data)return <Card><PageTitle title="Memuat tiket"/><ErrorNotice error={q.error}/></Card>;
 if(editing&&!selected)return <Card><PageTitle title="Tiket tidak ditemukan"/><Link className="secondary" to="/tickets">Kembali ke daftar</Link></Card>;
 return <Card>
  <div className="mb-4 flex flex-wrap items-start justify-between gap-3"><PageTitle title={editing?"Edit tiket":"Buat tiket baru"}/><Link className="secondary" to="/tickets">Kembali ke daftar</Link></div>
  <form onSubmit={submit} className="grid gap-3">
   <label className="field">Repository<select className="input" required disabled={editing} {...f.register("repository",{required:true})}>{(q.data?.projects||[]).map((p:any)=><option key={p.full_name} value={p.full_name}>{p.full_name}</option>)}</select></label>
   {editing&&<Field label="Nomor issue" type="number" readOnly {...f.register("number",{valueAsNumber:true})}/>}
   <Field label="Judul" required maxLength={256} {...f.register("title",{required:true})}/>
   <label className="field">Deskripsi<textarea className="input" maxLength={20000} {...f.register("body")}/></label>
   <label className="field">Prioritas<select className="input" {...f.register("priority")}>{["urgent","high","medium","low","none"].map(x=><option key={x} value={x}>{x}</option>)}</select></label>
   <label className="settings-option"><input type="checkbox" {...f.register("ready")}/> Tandai Ready</label>
   <label className="field">Penjadwalan<select className="input" {...f.register("mode")}>{[["run_now","Jalankan sekarang"],["scheduled","Jadwalkan"],["backlog","Backlog"]].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
   {f.watch("mode")==="scheduled"&&<Field label="Waktu" type="datetime-local" required {...f.register("at")}/>}
   <Button className="primary w-fit">Lanjutkan ke konfirmasi</Button>
  </form>
  {confirmation&&<div className="mt-4"><p>{confirmation}</p><Button className="primary mt-2" onClick={confirm}>Konfirmasi aksi GitHub</Button></div>}
  <ErrorNotice error={error||q.error}/>
 </Card>;
}
