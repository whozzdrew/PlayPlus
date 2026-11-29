import { useEffect } from 'react';

const FOCUS_SELECTOR = '[data-tv-focus="true"]:not([disabled])';

function isVisible(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
}

function findNextElement(current: HTMLElement, dir: 'up' | 'down' | 'left' | 'right'): HTMLElement | null {
  const candidates = [...document.querySelectorAll<HTMLElement>(FOCUS_SELECTOR)].filter(
    (el) => el !== current && isVisible(el),
  );
  if (!candidates.length) return null;

  const cur = current.getBoundingClientRect();
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const el of candidates) {
    const r = el.getBoundingClientRect();
    const ex = r.left + r.width / 2;
    const ey = r.top + r.height / 2;
    const dx = ex - cx;
    const dy = ey - cy;

    if (dir === 'right' && dx <= 4) continue;
    if (dir === 'left' && dx >= -4) continue;
    if (dir === 'down' && dy <= 4) continue;
    if (dir === 'up' && dy >= -4) continue;

    // Weight cross-axis distance heavily so D-pad stays on the intended row/column
    const primary = dir === 'left' || dir === 'right' ? Math.abs(dx) : Math.abs(dy);
    const secondary = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
    const score = primary + secondary * 2.4;

    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return best;
}

/**
 * Spatial D-pad / TV remote navigation hook.
 * Supports Arrow keys, Fire TV / Android TV remote keycodes, Enter/Select, and Back.
 */
export function useDpadNavigation(onBack?: () => void, routeKey?: string) {
  // Auto-focus first focusable element when route/modal changes
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const active = document.activeElement as HTMLElement | null;
      if (active && active.matches(FOCUS_SELECTOR) && isVisible(active)) return;
      const preferred =
        document.querySelector<HTMLElement>('[data-tv-autofocus="true"]') ??
        document.querySelector<HTMLElement>(FOCUS_SELECTOR);
      preferred?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [routeKey]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key;
      const kc = e.keyCode;
      const dirMap: Record<string, 'up' | 'down' | 'left' | 'right'> = {
        ArrowUp: 'up',
        ArrowDown: 'down',
        ArrowLeft: 'left',
        ArrowRight: 'right',
      };

      let dir = dirMap[key];
      if (!dir) {
        if (kc === 19) dir = 'up';
        else if (kc === 20) dir = 'down';
        else if (kc === 21) dir = 'left';
        else if (kc === 22) dir = 'right';
      }

      if (dir) {
        e.preventDefault();
        const current = document.activeElement as HTMLElement | null;
        if (!current || !current.matches(FOCUS_SELECTOR)) {
          const first = document.querySelector<HTMLElement>(FOCUS_SELECTOR);
          first?.focus({ preventScroll: true });
          return;
        }
        const next = findNextElement(current, dir);
        if (next) {
          next.focus({ preventScroll: true });
          next.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
        }
        return;
      }

      if (key === 'Enter' || key === ' ' || key === 'Select' || kc === 23 || kc === 66) {
        const current = document.activeElement as HTMLElement | null;
        if (current && current.matches(FOCUS_SELECTOR) && current.tagName !== 'INPUT') {
          e.preventDefault();
          current.click();
        }
        return;
      }

      if (key === 'Escape' || key === 'Backspace' || key === 'GoBack' || key === 'BrowserBack' || kc === 4 || kc === 10009) {
        const current = document.activeElement as HTMLElement | null;
        if (current?.tagName === 'INPUT' && key === 'Backspace') return;
        if (onBack) {
          e.preventDefault();
          onBack();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);
}
