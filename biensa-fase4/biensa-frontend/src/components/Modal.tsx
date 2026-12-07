"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";

/** <dialog> nativo: foco atrapado, Esc y fondo inerte gestionados por el navegador. `persistent` impide cerrar con Esc (datos de un solo uso). */
export function Modal({ open, title, onClose, persistent = false, children }: { open: boolean; title: string; onClose: () => void; persistent?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="modal print-area" aria-labelledby={id} onClose={onClose} onCancel={(e) => { if (persistent) e.preventDefault(); }}>
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  );
}
