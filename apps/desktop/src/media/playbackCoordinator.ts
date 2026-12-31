import { useCallback, useRef } from 'react';

type MediaOwner = 'gallery-hover' | 'inspector' | 'lightbox' | 'canvas';

interface ManagedEntry {
  id: string;
  owner: MediaOwner;
  entryId: number;
  element: HTMLMediaElement;
}

const entries = new Map<string, ManagedEntry>();
let activeId: string | null = null;
let listenersInstalled = false;
let autoPip: { id: string; userDismissed: boolean } | null = null;
let exitingForForeground = false;
let pipRequestedAt = 0;

async function exitPictureInPictureFor(element: HTMLMediaElement): Promise<void> {
  if (document.pictureInPictureElement !== element) return;
  try {
    await document.exitPictureInPicture();
  } catch {
    // PiP may already have been closed by the user.
  }
}

function claimMedia(id: string): void {
  const next = entries.get(id);
  if (!next) return;
  for (const [otherId, other] of entries) {
    if (otherId === id) continue;
    if (!other.element.paused) other.element.pause();
    if (document.pictureInPictureElement === other.element) {
      void exitPictureInPictureFor(other.element);
    }
  }
  activeId = id;
}

export function registerManagedMedia(
  id: string,
  owner: MediaOwner,
  entryId: number,
  element: HTMLMediaElement,
): () => void {
  entries.set(id, { id, owner, entryId, element });
  const onPlay = () => claimMedia(id);
  const onPause = () => {
    // Do not drop activeId when exiting PiP for foreground restoration causes a transient pause.
    if (exitingForForeground) return;
    if (activeId === id && element.paused) activeId = null;
  };
  element.addEventListener('play', onPlay);
  element.addEventListener('pause', onPause);
  if (!element.paused) claimMedia(id);

  return () => {
    element.removeEventListener('play', onPlay);
    element.removeEventListener('pause', onPause);
    const current = entries.get(id);
    if (current?.element === element) entries.delete(id);
    if (activeId === id) activeId = null;
    element.pause();
    if (document.pictureInPictureElement === element) {
      void exitPictureInPictureFor(element);
    }
  };
}

/**
 * Registers a media element with the single VVault playback authority.
 * The callback is stable per owner/entry pair and automatically unregisters on unmount.
 */
export function useManagedMediaRef(
  owner: MediaOwner,
  entryId: number,
): (element: HTMLMediaElement | null) => void {
  const instanceRef = useRef(`${owner}:${entryId}:${Math.random().toString(36).slice(2)}`);
  const cleanupRef = useRef<(() => void) | null>(null);
  return useCallback(
    (element: HTMLMediaElement | null) => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      if (!element) return;
      cleanupRef.current = registerManagedMedia(instanceRef.current, owner, entryId, element);
    },
    [owner, entryId],
  );
}

async function requestAutoPictureInPicture(): Promise<void> {
  if (autoPip?.userDismissed && !document.pictureInPictureElement) {
    autoPip = null;
  }
  if (!activeId || autoPip || document.pictureInPictureElement) return;
  const now = performance.now();
  if (now - pipRequestedAt < 250) return;
  const active = entries.get(activeId);
  if (!active || (active.owner !== 'lightbox' && active.owner !== 'inspector')) return;
  if (!(active.element instanceof HTMLVideoElement)) return;
  if (active.element.paused || !active.element.videoWidth) return;
  if (!document.pictureInPictureEnabled || typeof active.element.requestPictureInPicture !== 'function') {
    return;
  }
  pipRequestedAt = now;
  try {
    await active.element.requestPictureInPicture();
    autoPip = { id: active.id, userDismissed: false };
    const videoEl = active.element;
    const onLeavePip = () => {
      if (exitingForForeground) {
        exitingForForeground = false;
        autoPip = null;
        // Keep activeId bound and restore playback if the WebView auto-paused on PiP exit.
        if (entries.has(active.id)) {
          activeId = active.id;
          if (videoEl.paused && document.visibilityState === 'visible') {
            void videoEl.play().catch(() => {});
          }
        }
        return;
      }
      // Reset cleanly so switching away again on the same Lightbox can re-enter PiP.
      autoPip = null;
      if (!videoEl.paused && entries.has(active.id)) {
        activeId = active.id;
      }
    };
    videoEl.addEventListener('leavepictureinpicture', onLeavePip, { once: true });
  } catch {
    autoPip = null;
    // Browsers may reject PiP without a fresh user gesture; native controls still work.
  }
}

async function restoreFromAutoPictureInPicture(): Promise<void> {
  const element = document.pictureInPictureElement;
  if (element && autoPip && !autoPip.userDismissed) {
    const restoreId = autoPip.id;
    exitingForForeground = true;
    try {
      await document.exitPictureInPicture();
    } catch {
      exitingForForeground = false;
    } finally {
      autoPip = null;
      const entry = entries.get(restoreId);
      if (entry && entry.element === element) {
        activeId = restoreId;
        if (entry.element.paused && document.visibilityState === 'visible') {
          void entry.element.play().catch(() => {});
        }
      }
    }
    return;
  }
  autoPip = null;
  exitingForForeground = false;
}

export function installPlaybackCoordinator(): void {
  if (listenersInstalled || typeof document === 'undefined') return;
  listenersInstalled = true;
  const onVisibility = () => {
    if (document.hidden) void requestAutoPictureInPicture();
    else void restoreFromAutoPictureInPicture();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('blur', () => void requestAutoPictureInPicture());
  window.addEventListener('focus', () => void restoreFromAutoPictureInPicture());
}
