import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { registerConfirmationHandler, type ConfirmationRequest } from "../lib/confirm";

type Pending = { request: ConfirmationRequest; resolve: (approved: boolean) => void };

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const waiting = useRef<Pending[]>([]);
  const current = useRef<Pending | null>(null);
  const [active, setActive] = useState<Pending | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);

  const showNext = useCallback(() => {
    const next = waiting.current.shift() || null;
    current.current = next;
    setActive(next);
  }, []);
  const finish = useCallback((approved: boolean) => {
    const pending = current.current;
    if (!pending) return;
    current.current = null;
    pending.resolve(approved);
    showNext();
  }, [showNext]);
  const enqueue = useCallback((request: ConfirmationRequest) => new Promise<boolean>((resolve) => {
    waiting.current.push({ request, resolve });
    if (!current.current) showNext();
  }), [showNext]);

  useEffect(() => registerConfirmationHandler(enqueue), [enqueue]);
  useEffect(() => () => {
    current.current?.resolve(false);
    waiting.current.forEach((pending) => pending.resolve(false));
    current.current = null;
    waiting.current = [];
  }, []);
  useEffect(() => {
    if (!active) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    cancelButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      } else if (event.key === "Tab") {
        const first = cancelButton.current;
        const last = confirmButton.current;
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [active, finish]);

  return <>
    {children}
    {active && createPortal(
      <div className="confirm-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) finish(false);
      }}>
        <div className="confirm-panel" role={active.request.destructive ? "alertdialog" : "dialog"} aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-description">
          <h2 id="confirm-title">{active.request.title}</h2>
          <p id="confirm-description">{active.request.description}</p>
          <div className="confirm-actions">
            <button ref={cancelButton} type="button" className="secondary" onClick={() => finish(false)}>Batal</button>
            <button ref={confirmButton} type="button" className={active.request.destructive ? "primary confirm-danger" : "primary"} onClick={() => finish(true)}>{active.request.confirmLabel}</button>
          </div>
        </div>
      </div>, document.body)}
  </>;
}
