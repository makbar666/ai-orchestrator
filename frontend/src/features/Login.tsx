import { useState } from "react";
import { useForm } from "react-hook-form";
import { api, setCsrf } from "../lib/api";
import { Button, ErrorNotice } from "../components/ui";

export function Login({onLogin}:{onLogin:(code:string)=>Promise<void>}) {
  const {register,handleSubmit}=useForm<{code:string}>(); const [message,setMessage]=useState(""); const [error,setError]=useState<unknown>();
  const send=async()=>{setError(undefined);try{setMessage((await api<{message:string}>("/api/code",{})).message)}catch(e){setError(e)}};
  return <section className="login-screen"><div className="login-panel"><div className="brand"><span className="brand-mark">M</span><span>MageTask<small>AI Orchestrator</small></span></div><p className="eyebrow mt-10">Akses administrator</p><h1 className="mt-2 text-3xl font-semibold">Masuk ke Dasbor</h1><p className="mt-3 text-sm text-muted">Kode masuk dikirim ke chat pribadi Telegram administrator.</p><Button className="primary mt-8 w-full" onClick={send}>Kirim kode masuk</Button><form className="mt-5 space-y-3" onSubmit={handleSubmit(async ({code})=>{setError(undefined);try{await onLogin(code)}catch(e){setError(e)}})}><label className="block text-sm font-medium">Kode 8 digit<input className="input mt-2" inputMode="numeric" maxLength={8} autoComplete="one-time-code" required {...register("code")}/></label><button className="secondary w-full">Masuk</button></form><p role="status" className="mt-4 text-sm text-muted">{message}</p><ErrorNotice error={error}/></div></section>;
}
