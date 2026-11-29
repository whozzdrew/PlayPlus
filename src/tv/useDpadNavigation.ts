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

function isVisible(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
}

/** Topmost active focus scope (player modal, exit popup, etc.). Elements outside it are ignored. */
function activeRoot(): ParentNode {
  const scopes = document.querySelectorAll<HTMLElement>(SCOPE_SELECTOR);
  return scopes.length ? scopes[scopes.length - 1] : document;
}

function focusables(root: ParentNode = activeRoot()): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUS_SELECTOR)].filter(isVisible);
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
  const auto = [...root.querySelectorAll<HTMLElement>('[data-tv-autofocus="true"]')].find(isVisible);
  if (auto) return auto;
  // Prefer content over the navigation rail
  const all = focusables(root);
  return all.find((el) => !el.closest('.tv-rail')) ?? all[0] ?? null;
}

function findNextElement(current: HTMLElement, dir: Dir): HTMLElement | null {
  const all = focusables();
  if (dir === 'right' && current.closest('.tv-rail')) {
    const stageCandidates = all.filter((el) => !el.closest('.tv-rail'));
    if (stageCandidates.length) {
      const auto = stageCandidates.find((el) => el.getAttribute('data-tv-autofocus') === 'true');
      return auto ?? stageCandidates[0];
    }
  }
  const inRail = Boolean(current.closest('.tv-rail'));
  const candidates = all.filter((el) => {
    if (el === current) return false;
    if (!inRail && (dir === 'up' || dir === 'down') && el.closest('.tv-rail')) return false;
    return true;
  });
  if (!candidates.length) return null;

  const cur = current.getBoundingClientRect();

  // If moving left from .tv-stage and no non-rail element lies to the left, jump straight to the active .tv-rail tab
  if (dir === 'left' && !inRail) {
    const stageLeftCandidates = candidates.filter((el) => {
      if (el.closest('.tv-rail')) return false;
      const r = el.getBoundingClientRect();
      return cur.left - r.right >= -cur.width / 2;
    });
    if (stageLeftCandidates.length === 0) {
      const activeRail =
        all.find((el) => el.closest('.tv-rail') && el.classList.contains('is-active')) ??
        all.find((el) => el.closest('.tv-rail'));
      if (activeRail) return activeRail;
    }
  }

  let best: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const el of candidates) {
    const r = el.getBoundingClientRect();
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
    const cx = cur.left + cur.width / 2;
    const cy = cur.top + cur.height / 2;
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

  // Autofocus on screen change; keep retrying while content loads, and recover lost focus or scope changes
  useEffect(() => {
    let settled = false;
    let lastRoot: ParentNode = activeRoot();

    const tryFocus = (force: boolean) => {
      if (!isTopInstance(instanceId)) return;
      const root = activeRoot();
      const active = document.activeElement;
      if (active?.tagName === 'IFRAME') return;
      const lost = !isInRoot(active, root) || !isVisible(active as HTMLElement);
      const onRail = active instanceof HTMLElement && Boolean(active.closest('.tv-rail'));
      if (!force && !lost) return;
      if (force && !lost && !onRail && settled) return;
      const target = preferredTarget(root, routeKey);
      if (target && (lost || (force && !settled && onRail && !target.closest('.tv-rail')))) {
        focusEl(target);
        if (!target.closest('.tv-rail')) settled = true;
      }
    };

    // Retry while the screen's data loads
    const started = Date.now();
    const interval = window.setInterval(() => {
      tryFocus(true);
      if (settled || Date.now() - started > 8000) window.clearInterval(interval);
    }, 120);
    tryFocus(true);

    // Recover whenever the focused element is removed OR a modal scope ([data-tv-scope="true"]) opens/closes
    const observer = new MutationObserver(() => {
      const currentRoot = activeRoot();
      const scopeChanged = currentRoot !== lastRoot;
      lastRoot = currentRoot;
      const active = document.activeElement;
      if (active?.tagName === 'IFRAME' && !scopeChanged) return;
      if (scopeChanged || !active || active === document.body || !active.isConnected || !isInRoot(active, currentRoot)) {
        window.requestAnimationFrame(() => tryFocus(false));
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      window.clearInterval(interval);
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
