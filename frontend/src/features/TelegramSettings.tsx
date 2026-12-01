import { useEffect } from "react";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { api } from "../lib/api";
import { ConfirmationCancelled } from "../lib/confirm";
import { Button,Card,ErrorNotice,PageTitle } from "../components/ui";

type Settings=Record<string,Record<string,boolean>>;
const groups=["commands","buttons","notifications"] as const;
const groupLabels={commands:"Perintah",buttons:"Tombol",notifications:"Notifikasi"};

export function TelegramSettings(){
  const client=useQueryClient();
  const query=useQuery({queryKey:["telegram-settings"],queryFn:()=>api<any>("/api/telegram-settings")});
  const form=useForm<Settings>();
  useEffect(()=>{if(query.data)form.reset(query.data.settings)},[query.data]);
  const preset=(full:boolean)=>{
    const values:Settings={};
    for(const group of groups){
      values[group]={};
      for(const [key] of query.data?.definitions?.[group]||[])values[group][key]=full||group==="notifications";
    }
    form.reset(values);
  };
  const save=form.handleSubmit(async(settings)=>{
    try {await api("/api/telegram-settings",settings);await client.invalidateQueries({queryKey:["telegram-settings"]})}
    catch(cause){if(cause instanceof ConfirmationCancelled)return;form.setError("root",{message:cause instanceof Error?cause.message:"Gagal menyimpan."})}
  });
  return <Card>
    <PageTitle title="Pengaturan Telegram" note="Pengaturan bot yang sedang berjalan. Menyimpan akan langsung menerapkan perubahan."/>
    <div className="mb-4 flex flex-wrap gap-2"><Button className="secondary" onClick={()=>preset(false)}>Hanya notifikasi</Button><Button className="secondary" onClick={()=>preset(true)}>Kontrol penuh</Button></div>
    <form className="grid gap-4" onSubmit={save}>
      <div className="table-container"><table className="data-table"><thead><tr><th>Jenis</th><th>Pengaturan</th><th>Aktif</th></tr></thead><tbody>{groups.flatMap(group=>(query.data?.definitions?.[group]||[]).map(([key,label]:[string,string])=><tr key={group+":"+key}><td>{groupLabels[group]}</td><td>{group==="commands"?"/"+key+" · "+label:label}</td><td><input type="checkbox" aria-label={"Aktifkan "+(group==="commands"?"/"+key+" · "+label:label)} {...form.register(group+"."+key)}/></td></tr>))}{!groups.some(group=>(query.data?.definitions?.[group]||[]).length)&&<tr><td colSpan={3}>Belum ada pengaturan Telegram.</td></tr>}</tbody></table></div>
      <Button className="primary w-fit">Simpan pengaturan</Button>
    </form>
    <ErrorNotice error={form.formState.errors.root?.message||query.error}/>
  </Card>;
}
