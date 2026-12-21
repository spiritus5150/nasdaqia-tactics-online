import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/** Module-level stack of open dialog tokens so only the topmost dialog traps Tab / handles Escape. */
const openDialogStack: symbol[] = [];

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

export interface UseDialogA11yOptions {
  open: boolean;
  onClose?: () => void;
  containerRef: RefObject<HTMLElement | null>;
  /** Set true when a nested confirmation or sub-dialog should handle Escape instead. */
  disableEscape?: boolean;
  /** Skip auto-focusing the first focusable element on open (useful when a specific input manages autoFocus). */
  disableAutoFocus?: boolean;
}

/**
 * Shared accessibility hook for modal dialogs and drawers (UX-06):
 * - Traps Tab / Shift+Tab focus within the topmost open dialog
 * - Handles Escape on the topmost dialog without leaking to background handlers
 * - Restores focus to the previously focused trigger element when closed
 */
export function useDialogA11y({
  open,
  onClose,
  containerRef,
  disableEscape = false,
  disableAutoFocus = false,
}: UseDialogA11yOptions): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const disableEscapeRef = useRef(disableEscape);
  disableEscapeRef.current = disableEscape;

  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const token = Symbol('dialog');
    openDialogStack.push(token);
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    let rafId = 0;
    if (!disableAutoFocus) {
      rafId = window.requestAnimationFrame(() => {
        const container = containerRef.current;
        if (!container) return;
        const active = document.activeElement;
        if (active && container.contains(active)) return;
        const focusables = getFocusableElements(container);
        if (focusables.length > 0) {
          focusables[0].focus({ preventScroll: true });
        } else {
          if (!container.hasAttribute('tabindex')) {
            container.setAttribute('tabindex', '-1');
          }
          container.focus({ preventScroll: true });
        }
      });
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (openDialogStack[openDialogStack.length - 1] !== token) return;
      const container = containerRef.current;
      if (!container) return;

      if (e.key === 'Escape') {
        if (!disableEscapeRef.current && onCloseRef.current) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          onCloseRef.current();
        }
        return;
      }

      if (e.key === 'Tab') {
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || !container.contains(active) || active === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || !container.contains(active) || active === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    // Capture phase so topmost dialog intercepts Escape/Tab before window-level shortcuts
    document.addEventListener('keydown', onKeyDown, true);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', onKeyDown, true);
      const idx = openDialogStack.lastIndexOf(token);
      if (idx !== -1) openDialogStack.splice(idx, 1);

      const prev = prevFocusRef.current;
      prevFocusRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        window.requestAnimationFrame(() => {
          if (prev.isConnected) {
            prev.focus({ preventScroll: true });
          }
        });
      }
    };
  }, [open, containerRef, disableAutoFocus]);
}
