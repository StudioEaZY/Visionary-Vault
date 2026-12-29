import { useCallback, useRef } from 'react';

type MediaOwner = 'gallery-hover' | 'inspector' | 'lightbox';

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
  if (!activeId || autoPip || document.pictureInPictureElement) return;
  const active = entries.get(activeId);
  if (!active || (active.owner !== 'lightbox' && active.owner !== 'inspector')) return;
  if (!(active.element instanceof HTMLVideoElement)) return;
  if (active.element.paused || !active.element.videoWidth) return;
  if (!document.pictureInPictureEnabled || typeof active.element.requestPictureInPicture !== 'function') {
    return;
  }
  try {
    await active.element.requestPictureInPicture();
    autoPip = { id: active.id, userDismissed: false };
    active.element.addEventListener(
      'leavepictureinpicture',
      () => {
        if (exitingForForeground) {
          exitingForForeground = false;
          autoPip = null;
          return;
        }
        if (autoPip?.id === active.id) autoPip.userDismissed = true;
      },
      { once: true },
    );
  } catch {
    // Browsers may reject PiP without a fresh user gesture; native controls still work.
  }
}

async function restoreFromAutoPictureInPicture(): Promise<void> {
  if (!autoPip || autoPip.userDismissed) {
    autoPip = null;
    return;
  }
  const element = document.pictureInPictureElement;
  if (element) {
    exitingForForeground = true;
    try {
      await document.exitPictureInPicture();
    } catch {
      exitingForForeground = false;
    }
  }
  autoPip = null;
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
