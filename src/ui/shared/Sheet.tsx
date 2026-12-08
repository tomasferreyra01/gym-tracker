import { useEffect, useRef, type ReactNode } from 'react';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** Number of sheets open: the page behind stays locked until the last one closes. */
let openSheets = 0;

/**
 * Modal bottom sheet. While open: the page behind cannot scroll, Tab stays inside, Escape closes
 * it, and the sheet is fitted to the visible viewport so the on-screen keyboard never covers it
 * (iOS does not shrink a fixed layer for the keyboard). Focus returns to whatever opened it.
 */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const backdrop = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openSheets += 1;
    document.documentElement.classList.add('sheet-open');

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab' || !sheet.current) return;
      const items = [...sheet.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const inside = sheet.current.contains(document.activeElement);
      if (e.shiftKey && (!inside || document.activeElement === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);

    const viewport = window.visualViewport;
    const fit = () => {
      if (!viewport || !backdrop.current) return;
      backdrop.current.style.top = `${viewport.offsetTop}px`;
      backdrop.current.style.height = `${viewport.height}px`;
    };
    fit();
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);

    return () => {
      window.removeEventListener('keydown', onKey);
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
      openSheets -= 1;
      if (openSheets === 0) document.documentElement.classList.remove('sheet-open');
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div ref={backdrop} className="sheet-backdrop" onClick={onClose}>
      <div ref={sheet} className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="ghost" onClick={onClose}>
            Cancelar
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
