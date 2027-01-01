# Infinite Canvas Mode

> **Status: Shipped in 0.5.5 behind the Labs flag (`Settings -> Labs -> Reference Canvas Mode`).** Tracked in [`../BACKLOG.md`](../BACKLOG.md).

## Original concept (verbatim)

> An always-on-top infinite reference canvas with our feedback tool and collapsible left sidebar, supporting both morphing the full app and running a compact pop-out window backed by existing vault data.

## 0.5.5 Labs Implementation

- Dual-mode experience reusing existing vVault stores, thumbnails, media renderers, and `entry_annotations` SQLite markup:
  1. **Morphed Full App**: replaces the workspace shell with the infinite canvas and a one-click return button.
  2. **Mini Pop-Out Instance (`canvas-mini`)**: separate frameless, transparent, always-on-top reference window with its own left drawer and vault switcher.
- Per-vault Canvas boards backed by `canvas_boards` linked 1-to-1 to special `folders` (`icon = 'canvas'`) so dropping assets onto a Canvas folder or the floating Gallery Drop Zone adds them immediately.
- Always on Top, Always on Top of Specific Window (Win32 foreground watcher), full window opacity, Overlay-Only mode (all or selected items floating with no chrome), click-through mouse transparency with 4-way recovery (Taskbar focus, System Tray, `Ctrl+Alt+Shift+T`, main-app banner).
- Hover-revealed minimal titlebar, right-click drag window movement, editable Canvas keybindings, grouping, sticky notes, z-index/layer management, optimal packing, alignment snap guides, grayscale/flip/lock, eyedropper, and on-hover timeline/interactable media controls.

