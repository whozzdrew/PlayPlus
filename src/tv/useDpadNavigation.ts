import { useEffect, useState } from 'react';

const FOCUS_SELECTOR = '[data-tv-focus="true"]:not([disabled])';
const SCOPE_SELECTOR = '[data-tv-scope="true"]';

type Dir = 'up' | 'down' | 'left' | 'right';

/** Remembers the last focused element key per screen so Back restores the cursor position. */
const lastFocusByRoute = new Map<string, string>();
let lastKeyboardAt = 0;

/**
 * Only the most recently mounted hook instance handles input. Nested screens
 * (e.g. GUIA TV inside the TV app) would otherwise move focus twice per key press.
 */
const instanceStack: number[] = [];
let nextInstanceId = 1;
const isTopInstance = (id: number) => instanceStack[instanceStack.length - 1] === id;

const ROW_CONTAINER_SELECTOR =
  '.tv-row-scroll, .tv-row, .tv-hero, .tv-rail, .tv-grid, .tv-search-grid, .tv-kbd-grid, .tv-kbd-top, .tv-suggest-list, .pp-player-header, .pp-video-controls, [data-tv-row]';

function isVisible(el: HTMLElement, rect?: DOMRect): boolean {
  if (!el.isConnected) return false;
  if (rect) return rect.width > 0 && rect.height > 0;
  if (el.offsetWidth > 0 || el.offsetHeight > 0) return true;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/** Topmost active focus scope (player modal, exit popup, etc.). Elements outside it are ignored. */
function activeRoot(): ParentNode {
  const scopes = document.querySelectorAll<HTMLElement>(SCOPE_SELECTOR);
  return scopes.length ? scopes[scopes.length - 1] : document;
}

function focusables(root: ParentNode = activeRoot()): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUS_SELECTOR)].filter((el) => isVisible(el));
}

function isInRoot(el: Element | null, root: ParentNode): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement) || !el.matches(FOCUS_SELECTOR)) return false;
  return root === document || (root as HTMLElement).contains(el);
}

function focusEl(el: HTMLElement | null | undefined, scroll = true) {
  if (!el) return false;
  el.focus({ preventScroll: true });
  if (scroll) {
    if (el.closest('.tv-hero')) {
      const stage = el.closest('.tv-stage');
      if (stage) stage.scrollTo({ top: 0, behavior: 'auto' });
    } else if (!el.closest('.tv-rail')) {
      el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' });
    }
  }
  return document.activeElement === el;
}

function preferredTarget(root: ParentNode, routeKey?: string): HTMLElement | null {
  if (routeKey && root === document) {
    const key = lastFocusByRoute.get(routeKey);
    if (key) {
      const remembered = root.querySelector<HTMLElement>(`[data-tv-key="${CSS.escape(key)}"]`);
      if (remembered && isVisible(remembered)) return remembered;
    }
  }
  const auto = [...root.querySelectorAll<HTMLElement>('[data-tv-autofocus="true"]')].find((el) => isVisible(el));
  if (auto) return auto;
  // Prefer content over the navigation rail
  const all = focusables(root);
  return all.find((el) => !el.closest('.tv-rail')) ?? all[0] ?? null;
}

function collectScopedCandidates(current: HTMLElement, dir: Dir, root: ParentNode): HTMLElement[] | null {
  // Horizontal movement inside a row/bar/grid: stay within the same container first
  if (dir === 'left' || dir === 'right') {
    const row = current.closest<HTMLElement>(ROW_CONTAINER_SELECTOR);
    if (row && (root === document || (root as HTMLElement).contains(row))) {
      return [...row.querySelectorAll<HTMLElement>(FOCUS_SELECTOR)].filter((el) => el !== current && isVisible(el));
    }
    return null;
  }

  // Vertical movement inside a TV section (.tv-row or .tv-hero): only measure current + adjacent sibling sections
  const section = current.closest<HTMLElement>('.tv-row, .tv-hero, [data-tv-row]');
  if (section && section.parentElement && (root === document || (root as HTMLElement).contains(section))) {
    const local: HTMLElement[] = [];
    const addFrom = (node: Element | null) => {
      if (!node) return;
      for (const el of node.querySelectorAll<HTMLElement>(FOCUS_SELECTOR)) {
        if (el !== current && isVisible(el)) local.push(el);
      }
    };
    addFrom(section);
    let sibling = dir === 'down' ? section.nextElementSibling : section.previousElementSibling;
    let steps = 0;
    while (sibling && steps < 2) {
      addFrom(sibling);
      sibling = dir === 'down' ? sibling.nextElementSibling : sibling.previousElementSibling;
      steps += 1;
    }
    if (local.length > 0) return local;
  }

  // Vertical movement inside the rail stays in the rail
  const rail = current.closest<HTMLElement>('.tv-rail');
  if (rail) {
    return [...rail.querySelectorAll<HTMLElement>(FOCUS_SELECTOR)].filter((el) => el !== current && isVisible(el));
  }

  return null;
}

function pickBestCandidate(
  cur: DOMRect,
  candidates: HTMLElement[],
  dir: Dir,
  rectCache: Map<HTMLElement, DOMRect>,
): HTMLElement | null {
  const getRect = (el: HTMLElement) => {
    let r = rectCache.get(el);
    if (!r) {
      r = el.getBoundingClientRect();
      rectCache.set(el, r);
    }
    return r;
  };

  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;

  for (const el of candidates) {
    const r = getRect(el);
    if (r.width <= 0 || r.height <= 0) continue;
    let primary: number;
    let overlap: number;
    if (dir === 'right' || dir === 'left') {
      primary = dir === 'right' ? r.left - cur.right : cur.left - r.right;
      if (primary < -cur.width / 2) continue;
      overlap = Math.min(cur.bottom, r.bottom) - Math.max(cur.top, r.top);
    } else {
      primary = dir === 'down' ? r.top - cur.bottom : cur.top - r.bottom;
      if (primary < -cur.height / 2) continue;
      overlap = Math.min(cur.right, r.right) - Math.max(cur.left, r.left);
    }
    const ex = r.left + r.width / 2;
    const ey = r.top + r.height / 2;
    const cross = dir === 'left' || dir === 'right' ? Math.abs(ey - cy) : Math.abs(ex - cx);
    // Strongly prefer elements aligned in the same row/column
    const score = Math.max(0, primary) + (overlap > 0 ? cross * 0.3 : cross * 2.5 + 400);
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

function findNextElement(current: HTMLElement, dir: Dir): HTMLElement | null {
  const root = activeRoot();
  const inRail = Boolean(current.closest('.tv-rail'));

  if (dir === 'right' && inRail) {
    const stage = root === document ? document.querySelector<HTMLElement>('.tv-stage') : null;
    const stageRoot: ParentNode = stage ?? root;
    const auto = stageRoot.querySelector<HTMLElement>('[data-tv-autofocus="true"]');
    if (auto && isVisible(auto) && !auto.closest('.tv-rail')) return auto;
    const first = [...stageRoot.querySelectorAll<HTMLElement>(FOCUS_SELECTOR)].find(
      (el) => !el.closest('.tv-rail') && isVisible(el),
    );
    if (first) return first;
  }

  const cur = current.getBoundingClientRect();
  const rectCache = new Map<HTMLElement, DOMRect>();

  // Fast path: only measure elements in the current row / adjacent sibling rows
  const scoped = collectScopedCandidates(current, dir, root);
  if (scoped && scoped.length > 0) {
    const localBest = pickBestCandidate(cur, scoped, dir, rectCache);
    if (localBest) return localBest;
  }

  // If moving left from .tv-stage and no local element lies to the left, jump straight to the active .tv-rail tab
  if (dir === 'left' && !inRail && root === document) {
    const rail = document.querySelector<HTMLElement>('.tv-rail');
    if (rail && !current.closest('.tv-search-results-pane')) {
      const activeRail =
        rail.querySelector<HTMLElement>(`${FOCUS_SELECTOR}.is-active`) ??
        rail.querySelector<HTMLElement>(FOCUS_SELECTOR);
      if (activeRail && isVisible(activeRail)) return activeRail;
    }
  }

  // Fallback: scan remaining candidates in activeRoot using the shared rectCache
  const all = focusables(root);
  const candidates = all.filter((el) => {
    if (el === current) return false;
    if (!inRail && (dir === 'up' || dir === 'down') && el.closest('.tv-rail')) return false;
    return true;
  });
  if (!candidates.length) return null;

  if (dir === 'left' && !inRail) {
    const stageLeftCandidates = candidates.filter((el) => {
      if (el.closest('.tv-rail')) return false;
      let r = rectCache.get(el);
      if (!r) {
        r = el.getBoundingClientRect();
        rectCache.set(el, r);
      }
      return cur.left - r.right >= -cur.width / 2;
    });
    if (stageLeftCandidates.length === 0) {
      const activeRail =
        all.find((el) => el.closest('.tv-rail') && el.classList.contains('is-active')) ??
        all.find((el) => el.closest('.tv-rail'));
      if (activeRail) return activeRail;
    }
  }

  return pickBestCandidate(cur, candidates, dir, rectCache);
}

function moveFocus(dir: Dir, routeKey?: string) {
  const root = activeRoot();
  const current = document.activeElement;
  if (!isInRoot(current, root)) {
    focusEl(preferredTarget(root, routeKey));
    return;
  }
  focusEl(findNextElement(current, dir));
}

function activateFocused() {
  const current = document.activeElement as HTMLElement | null;
  if (isInRoot(current, activeRoot()) && current.tagName !== 'INPUT') current.click();
}

/**
 * Spatial D-pad / TV remote + Gamepad navigation hook.
 * - Fire TV / Android TV remotes (Arrow keys + keyCodes 19-23, 66, 4, 10009)
 * - Bluetooth / USB Gamepads (Xbox, PlayStation, generic) via Gamepad API
 * - Focus is scoped to the topmost `[data-tv-scope="true"]` (player, popups)
 * - Focus is restored when the focused element disappears or when returning to a screen
 */
export function useDpadNavigation(onBack?: () => void, routeKey?: string) {
  const [instanceId] = useState(() => nextInstanceId++);

  useEffect(() => {
    instanceStack.push(instanceId);
    const bridge = (window as unknown as { PlayPlusNative?: { setTvNavigation?: (a: boolean) => void } }).PlayPlusNative;
    bridge?.setTvNavigation?.(true);
    return () => {
      const idx = instanceStack.lastIndexOf(instanceId);
      if (idx >= 0) instanceStack.splice(idx, 1);
      if (instanceStack.length === 0) bridge?.setTvNavigation?.(false);
    };
  }, [instanceId]);

  // Remember focus per screen
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      if (!isTopInstance(instanceId)) return;
      const el = e.target as HTMLElement | null;
      const key = el?.getAttribute?.('data-tv-key');
      if (routeKey && key && !el?.closest(SCOPE_SELECTOR)) lastFocusByRoute.set(routeKey, key);
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [instanceId, routeKey]);

  // Autofocus on screen change; stop interval as soon as focus is achieved, and observe only the screen root
  useEffect(() => {
    let settled = false;
    let lastRoot: ParentNode = activeRoot();
    let interval: number | null = null;

    const stopInterval = () => {
      if (interval !== null) {
        window.clearInterval(interval);
        interval = null;
      }
    };

    const tryFocus = (force: boolean) => {
      if (!isTopInstance(instanceId)) return;
      const root = activeRoot();
      const active = document.activeElement;
      if (active?.tagName === 'IFRAME') return;
      const lost = !isInRoot(active, root) || !isVisible(active as HTMLElement);
      const onRail = active instanceof HTMLElement && Boolean(active.closest('.tv-rail'));
      if (!force && !lost) return;
      if (force && !lost && !onRail) {
        settled = true;
        stopInterval();
        return;
      }
      const target = preferredTarget(root, routeKey);
      if (target && (lost || (force && !settled && onRail && !target.closest('.tv-rail')))) {
        if (focusEl(target) && !target.closest('.tv-rail')) {
          settled = true;
          stopInterval();
        }
      }
    };

    tryFocus(true);

    // Retry briefly while the screen's async data loads; stops immediately once focus lands
    if (!settled) {
      const started = Date.now();
      interval = window.setInterval(() => {
        tryFocus(true);
        if (settled || Date.now() - started > 8000) stopInterval();
      }, 120);
    }

    // Observe only the current screen root (not document.body) to avoid unnecessary Fire Stick WebView overhead
    const observeTarget: Node =
      (lastRoot !== document ? (lastRoot as Node) : null) ??
      document.querySelector('.tv-root') ??
      document.getElementById('root') ??
      document.body;

    let rafPending = false;
    const observer = new MutationObserver(() => {
      const currentRoot = activeRoot();
      const scopeChanged = currentRoot !== lastRoot;
      lastRoot = currentRoot;
      const active = document.activeElement;
      if (active?.tagName === 'IFRAME' && !scopeChanged) return;
      if (scopeChanged || !active || active === document.body || !active.isConnected || !isInRoot(active, currentRoot)) {
        if (!rafPending) {
          rafPending = true;
          window.requestAnimationFrame(() => {
            rafPending = false;
            tryFocus(false);
          });
        }
      }
    });
    observer.observe(observeTarget, { childList: true, subtree: true });

    return () => {
      stopInterval();
      observer.disconnect();
    };
  }, [instanceId, routeKey]);

  // Keyboard / TV remote
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTopInstance(instanceId)) return;
      const key = e.key;
      const kc = e.keyCode;
      const dirMap: Record<string, Dir> = {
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
        lastKeyboardAt = Date.now();
        if (e.defaultPrevented) return;
        e.preventDefault();
        moveFocus(dir, routeKey);
        return;
      }

      if (key === 'Enter' || key === 'Select' || kc === 13 || kc === 23 || kc === 66) {
        lastKeyboardAt = Date.now();
        if (e.defaultPrevented) return;
        const current = document.activeElement as HTMLElement | null;
        if (isInRoot(current, activeRoot()) && current.tagName !== 'INPUT') {
          e.preventDefault();
          if (!e.repeat) current.click();
        } else {
          e.preventDefault();
          focusEl(preferredTarget(activeRoot(), routeKey));
        }
        return;
      }

      if (key === 'Escape' || key === 'Backspace' || key === 'GoBack' || key === 'BrowserBack' || kc === 4 || kc === 10009) {
        lastKeyboardAt = Date.now();
        if (e.defaultPrevented) return;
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
  }, [instanceId, onBack, routeKey]);

  // Gamepad API polling (only runs while a gamepad is actually connected)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    let rafId = 0;
    let lastRepeat = 0;
    const prevButtons: Record<number, boolean> = {};

    const hasConnectedPad = () =>
      [...navigator.getGamepads()].some((p) => p && p.connected && p.mapping === 'standard');

    const poll = (now: number) => {
      const pads = navigator.getGamepads();
      const pad = [...pads].find((p) => p && p.connected && p.mapping === 'standard');
      if (!pad) {
        rafId = 0;
        return;
      }
      const fromKeyboard = Date.now() - lastKeyboardAt < 400;
      const b = pad.buttons;
      const axX = pad.axes[0] ?? 0;
      const axY = pad.axes[1] ?? 0;

      const pressed = (idx: number) => Boolean(b[idx]?.pressed);
      const justPressed = (idx: number) => {
        const isDown = pressed(idx);
        const wasDown = Boolean(prevButtons[idx]);
        prevButtons[idx] = isDown;
        return isDown && !wasDown;
      };

      const a = justPressed(0);
      const back = justPressed(1);
      const up = justPressed(12);
      const down = justPressed(13);
      const left = justPressed(14);
      const right = justPressed(15);

      if (!fromKeyboard) {
        if (a) activateFocused();
        if (back) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
        }

        let dir: Dir | null = null;
        if (up) dir = 'up';
        else if (down) dir = 'down';
        else if (left) dir = 'left';
        else if (right) dir = 'right';
        else if (now - lastRepeat > 220) {
          if (pressed(12) || axY < -0.6) dir = 'up';
          else if (pressed(13) || axY > 0.6) dir = 'down';
          else if (pressed(14) || axX < -0.6) dir = 'left';
          else if (pressed(15) || axX > 0.6) dir = 'right';
        }
        if (dir) {
          lastRepeat = now;
          moveFocus(dir, routeKey);
        }
      }
      rafId = requestAnimationFrame(poll);
    };

    const startIfConnected = () => {
      if (!rafId && hasConnectedPad()) {
        rafId = requestAnimationFrame(poll);
      }
    };

    startIfConnected();
    window.addEventListener('gamepadconnected', startIfConnected);
    return () => {
      window.removeEventListener('gamepadconnected', startIfConnected);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [instanceId, routeKey]);
}
