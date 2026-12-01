export type ToastKind = "success" | "error";
export type ToastMessage = { kind: ToastKind; text: string };

type ToastHandler = (toast: ToastMessage) => void;
let handler: ToastHandler | undefined;

export function registerToastHandler(next: ToastHandler) {
  handler = next;
  return () => { if (handler === next) handler = undefined; };
}

export function showToast(kind: ToastKind, text: string) {
  handler?.({ kind, text });
}
