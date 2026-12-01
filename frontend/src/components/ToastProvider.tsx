import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, CircleX, X } from "lucide-react";
import { registerToastHandler, type ToastMessage } from "../lib/toast";

type VisibleToast = ToastMessage & { id: number };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<VisibleToast[]>([]);
  const nextId = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);
  const add = useCallback((message: ToastMessage) => {
    const id = ++nextId.current;
    setToasts((current) => [...current.slice(-2), { ...message, id }]);
    timers.current.set(id, setTimeout(() => dismiss(id), message.kind === "error" ? 7000 : 4500));
  }, [dismiss]);

  useEffect(() => registerToastHandler(add), [add]);
  useEffect(() => () => { timers.current.forEach(clearTimeout); timers.current.clear(); }, []);

  return <>
    {children}
    {createPortal(<div className="toast-stack" aria-label="Notifikasi">
      {toasts.map((toast) => <div key={toast.id} className={`app-toast app-toast-${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"}>
        {toast.kind === "success" ? <CheckCircle2 size={18} aria-hidden="true"/> : <CircleX size={18} aria-hidden="true"/>}
        <span>{toast.text}</span>
        <button type="button" aria-label="Tutup notifikasi" onClick={() => dismiss(toast.id)}><X size={16} aria-hidden="true"/></button>
      </div>)}
    </div>, document.body)}
  </>;
}
