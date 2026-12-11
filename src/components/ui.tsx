"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import type { BlockStatus } from "@/lib/contracts";
import { statusLabel } from "@/lib/client/format";

export function Icon({ name }: { name: "today" | "history" | "program" | "review" | "back" | "close" | "check" }) {
  const paths = { today: <><path d="M7 3v4m10-4v4M4 10h16" /><rect x="4" y="5" width="16" height="16" rx="2" /><path d="m8 15 2 2 5-5" /></>, history: <><path d="M3 11a9 9 0 1 1 2.5 7M3 5v6h6" /><path d="M12 7v5l3 2" /></>, program: <><path d="M5 4h14v17H5zM9 4V2m6 2V2M9 9h6M9 13h6M9 17h4" /></>, review: <><path d="M5 3h10l4 4v14H5zM14 3v5h5M9 12h6M9 16h6" /></>, back: <path d="m14 6-6 6 6 6" />, close: <path d="m6 6 12 12M18 6 6 18" />, check: <path d="m5 12 4 4L19 6" /> };
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
export function Navigation() {
  const path = usePathname();
  return <nav className="bottom-nav" aria-label="Main navigation"><div className="bottom-nav-inner">{([{ href: "/", name: "Today" }, { href: "/history", name: "History" }, { href: "/program", name: "Program" }, { href: "/review", name: "Review" }] as const).map((item) => { const active = item.href === "/" ? path === "/" : path.startsWith(item.href); return <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={`nav-link${active ? " active" : ""}`}>{item.name}</Link>; })}</div></nav>;
}
export function PageShell({ children, title, subtitle, focus, wide = false, action }: { children: ReactNode; title: string; subtitle?: string; focus?: string; wide?: boolean; action?: ReactNode }) { return <><main className={`app-shell${wide ? " wide" : ""}`}><header className="page-heading"><div><h1>{title}</h1>{focus && <p className="day-focus" aria-label="Training focus">{focus}</p>}{subtitle && <p>{subtitle}</p>}</div>{action}</header>{children}</main><Navigation /></>; }
export function Loading({ label = "Loading your training…" }: { label?: string }) { return <div className="loading" role="status"><span className="loading-dot" aria-hidden="true" />{label}</div>; }
export function ErrorNotice({ message, retry }: { message: string; retry?: () => void }) { return <div className="notice error" role="alert"><p>{message}</p>{retry && <button className="text-button" onClick={retry}>Try again</button>}</div>; }
/** A failed page load. A profile with no plan yet is an expected state, not an error, and gets its own message. */
/** Expected states the API reports as errors, shown calmly instead of as failures. */
const EMPTY_STATES: Record<string, { label: string; body: string }> = {
  NO_PROGRAM: { label: "No plan yet", body: "A training plan has not been saved for your profile. Once one is saved, your workouts appear here." },
  BEFORE_PROGRAM_START: { label: "Plan not started", body: "Your plan starts on a later date. Its workouts appear here from its first day." },
};

export function ResourceError({ message, code, retry }: { message: string; code?: string; retry?: () => void }) {
  const empty = code ? EMPTY_STATES[code] : undefined;
  if (!empty) return <ErrorNotice message={message} retry={retry} />;
  return <div className="empty-plan" role="status"><p className="empty-plan-label">{empty.label}</p><p>{empty.body}</p></div>;
}
export function Status({ status }: { status: BlockStatus }) { return <span className={`status ${status.replaceAll("_", "-")}`}>{status === "complete" && <span aria-hidden="true">✓</span>}{statusLabel(status)}</span>; }
export function Modal({ title, children, onClose, className, busy = false, initialFocus, containScroll = false }: { title: string; children: ReactNode; onClose: () => void; className?: string; busy?: boolean; initialFocus?: RefObject<HTMLElement | null>; containScroll?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    if (containScroll) document.body.style.overflow = "hidden";
    dialog?.showModal();
    initialFocus?.current?.focus({ preventScroll: true });
    return () => {
      dialog?.close();
      if (containScroll) document.body.style.overflow = overflow;
      trigger?.focus({ preventScroll: true });
    };
  }, [containScroll, initialFocus]);
  return <dialog ref={ref} className={className} aria-label={title} onKeyDown={(event) => {
    if (event.key !== "Tab") return;
    const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }} onClick={(event) => {
    if (!busy && event.target === event.currentTarget) {
      const r = event.currentTarget.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onClose();
    }
  }}><div className="dialog-heading"><h2 id={titleId}>{title}</h2><button className="text-button" onClick={onClose} disabled={busy} aria-label="Close"><Icon name="close" /></button></div>{children}</dialog>;
}
