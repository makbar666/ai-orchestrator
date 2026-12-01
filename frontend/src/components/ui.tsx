import type { ButtonHTMLAttributes, ReactNode } from "react";
import { ConfirmationCancelled } from "../lib/confirm";

export function Button({ className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement>) { return <button className={`${className || "secondary"} focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400 disabled:opacity-50`} {...props}/>; }
export function Card({ children, className = "" }: { children: ReactNode; className?: string }) { return <section className={`card ${className}`}>{children}</section>; }
export function Field({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) { return <label className="field">{label}<input className="input" {...props}/></label>; }
export function PageTitle({ title, note }: {title:string;note?:string}) { return <div className="mb-4"><h3 className="font-semibold">{title}</h3>{note&&<p className="mt-1 text-sm text-muted">{note}</p>}</div>; }
export function Status({ children }: {children:ReactNode}) { return <span className="connection-status">{children}</span>; }
export function ErrorNotice({ error }: {error:unknown}) { return error && !(error instanceof ConfirmationCancelled) ? <p role="alert" className="mt-3 text-sm text-amber-400">{error instanceof Error?error.message:"Permintaan gagal."}</p> : null; }
