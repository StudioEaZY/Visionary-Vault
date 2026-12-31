# Infinite Canvas Mode

> **Status: Shipped in 0.5.5 behind the Labs flag (`Settings -> Labs -> Reference Canvas Mode`).** Tracked in [`../BACKLOG.md`](../BACKLOG.md).

## Original concept (verbatim)

> A `Always on top, Always on Top OF X` the idea is it'd be an infinite cansvas with our feedback tool and the left sidebar only basically smt like pureref am thinking the whole app could become it or it just have the capability meaning u have 2 things but taking from existing data and somethings will be rigid like grouping because we still have to follow our rules

## 0.5.5 Labs Implementation

- Dual-mode experience reusing existing vVault stores, thumbnails, media renderers, and `entry_annotations` SQLite markup:
  1. **Morphed Full App**: replaces the workspace shell with the infinite canvas and a one-click return button.
  2. **Mini Pop-Out Instance (`canvas-mini`)**: separate frameless, transparent, always-on-top reference window with its own left drawer and vault switcher.
- Per-vault Canvas boards backed by `canvas_boards` linked 1-to-1 to special `folders` (`icon = 'canvas'`) so dropping assets onto a Canvas folder or the floating Gallery Drop Zone adds them immediately.
- Always on Top, Always on Top of Specific Window (Win32 foreground watcher), full window opacity, Overlay-Only mode (all or selected items floating with no chrome), click-through mouse transparency with 4-way recovery (Taskbar focus, System Tray, `Ctrl+Alt+Shift+T`, main-app banner).
- Hover-revealed minimal titlebar, right-click drag window movement, editable Canvas keybindings, grouping, sticky notes, z-index/layer management, optimal packing, alignment snap guides, grayscale/flip/lock, eyedropper, and on-hover timeline/interactable media controls.

