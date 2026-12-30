# Roadmap: Native Child-WebView Previews for `.url` Entries

## Problem
Currently, `.url` bookmark previews in `OfflineAssetViewer.tsx` (`UrlViewer`) fall back to an HTML `<iframe>` when the user clicks "Embed Preview". Most modern websites send `X-Frame-Options: DENY` or `Content-Security-Policy: frame-ancestors 'none'`, which blocks iframe rendering completely inside WebView2.

## Proposed Architecture
Replace the `<iframe>` embed mode on desktop (Tauri v2) with a sandboxed native **child WebView** (`tauri::WebviewBuilder` / `Webview` positioned over the Lightbox viewport rectangle):

1. **Isolation & Security:**
   - Dedicated Tauri label (`url-preview-<id>`), separate ephemeral browsing profile/data directory (no access to the app's `vault://` protocol or Tauri IPC commands).
   - Restrict capability JSON so the preview child WebView has zero Tauri permissions.
   - Only allow `http://` and `https://` URLs (block `file://`, `javascript://`, `tauri://`).
2. **Lifecycle & Idle Footprint:**
   - Created lazily only when the user opens a `.url` item in Lightbox (or clicks Preview).
   - Synchronized bounds via `ResizeObserver` inside the Lightbox stage.
   - Destroyed immediately on Lightbox close or entry switch so idle RAM stays near 0 MB.
3. **Controls:**
   - Back / Forward / Reload / Open in Default Browser / Capture Static Snapshot (saves thumbnail so Gallery cards show a real webpage screenshot).
4. **Fallback:**
   - Web runtime continues using the existing `UrlViewer` card + external link button.
