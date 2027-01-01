(() => {
  const params = new URLSearchParams(window.location.search);
  const isScreenshot = params.get("screenshot") === "1";
  const reducedMotion =
    params.get("reducedMotion") === "1" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // OS detection for hero & finale CTA labels (Microsoft Store default on Windows)
  const ua = navigator.userAgent || "";
  const isMac = /Mac/i.test(ua);
  const isLinux = /Linux/i.test(ua) && !/Android/i.test(ua);
  const storeUrl = "https://apps.microsoft.com/detail/9NNQD7L8316D";
  const label = isMac
    ? "Download for macOS"
    : isLinux
    ? "Download for Linux"
    : "Get on Microsoft Store";

  const dlUrl = isMac
    ? "https://github.com/StudioEaZY/Visionary-Vault/releases/download/v0.5.5/Visionary.Vault_0.5.5_universal.dmg"
    : isLinux
    ? "https://github.com/StudioEaZY/Visionary-Vault/releases/download/v0.5.5/Visionary.Vault_0.5.5_amd64.AppImage"
    : storeUrl;

  const heroBtn = document.getElementById("heroDownloadBtn");
  const heroDlLabel = document.getElementById("heroDownloadLabel");
  const finaleLabel = document.getElementById("finalePrimaryLabel");
  const finaleBtn = document.getElementById("finalePrimaryBtn");
  if (heroDlLabel) heroDlLabel.textContent = label;
  if (heroBtn) heroBtn.href = dlUrl;
  if (finaleLabel) finaleLabel.textContent = label;
  if (finaleBtn) finaleBtn.href = dlUrl;

  // Reveal corner header after scrolling past p = 0 cover + drive gentle scroll parallax
  const cornerHeader = document.getElementById("cornerHeader");
  const coverStage = document.getElementById("coverStage");
  const parallaxBands = Array.from(document.querySelectorAll(".band-bg[data-parallax]"));

  const onScroll = () => {
    const y = window.scrollY || 0;
    const vh = Math.max(window.innerHeight, 1);
    const show = y > Math.min(140, vh * 0.16);
    if (cornerHeader) {
      cornerHeader.classList.toggle("is-visible", show);
      if (show) cornerHeader.removeAttribute("inert");
      else cornerHeader.setAttribute("inert", "");
    }
    if (reducedMotion) return;
    if (coverStage && y < vh * 1.4) {
      coverStage.style.setProperty("--scroll-y", `${y.toFixed(1)}px`);
    }
    for (const bg of parallaxBands) {
      const parent = bg.parentElement;
      if (!parent) continue;
      const r = parent.getBoundingClientRect();
      if (r.bottom < -120 || r.top > vh + 120) continue;
      const speed = Number(bg.dataset.parallax || 0.12);
      const offset = (r.top - vh * 0.5) * speed * -0.5;
      bg.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;
    }
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // Gentle fine-pointer parallax on cover stage
  const cover = document.getElementById("cover");
  if (!reducedMotion && finePointer && cover && coverStage) {
    let tx = 0, ty = 0, cx = 0, cy = 0, raf = 0;
    const step = () => {
      cx += (tx - cx) * 0.08;
      cy += (ty - cy) * 0.08;
      coverStage.style.setProperty("--px", cx.toFixed(4));
      coverStage.style.setProperty("--py", cy.toFixed(4));
      if (Math.abs(tx - cx) > 0.001 || Math.abs(ty - cy) > 0.001) raf = requestAnimationFrame(step);
      else raf = 0;
    };
    cover.addEventListener("pointermove", (e) => {
      const r = cover.getBoundingClientRect();
      tx = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1);
      ty = clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1, 1);
      if (!raf) raf = requestAnimationFrame(step);
    }, { passive: true });
    cover.addEventListener("pointerleave", () => {
      tx = 0; ty = 0;
      if (!raf) raf = requestAnimationFrame(step);
    });
  }

  // Beat 1: Visual discipline switcher
  const craftImg = document.getElementById("craftStageImg");
  const craftCaption = document.getElementById("craftCaption");
  const CRAFTS = {
    design: {
      src: "/assets/app/bento-custom-system.webp?v=055b",
      alt: "Visionary Vault pinned custom fields filter bar above mobile UI screen references",
      caption: "Pin custom fields to the filter bar and build your own searchable UI pattern library.",
    },
    illustrate: {
      src: "/assets/app/relations-canvas.webp?v=055b",
      alt: "Reference Canvas showing linked concept art, source master, and process sequence",
      caption: "Float lighting references beside your painting app and keep master files linked to every export.",
    },
    creators: {
      src: "/assets/app/waterfall-dark-2560.webp",
      alt: "Visionary Vault Waterfall Dark gallery showing fast visual browsing with Inspector",
      caption: "Scroll through thousands of thumbnails, clips, and saved screenshots with zero lag.",
    },
    code: {
      src: "/assets/app/bento-mcp-agent.webp?v=055b",
      alt: "Visionary Vault MCP agent panel saving web screenshots, adding flat tags, and linking relations",
      caption: "Keep UI inspiration, diagrams, code snippets, and docs together, or let your AI coding agent save and link references for you over MCP.",
    },
  };
  document.querySelectorAll("[data-craft]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = CRAFTS[btn.dataset.craft];
      if (!item) return;
      document.querySelectorAll("[data-craft]").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      if (craftImg) {
        craftImg.src = item.src;
        craftImg.alt = item.alt;
      }
      if (craftCaption) craftCaption.textContent = item.caption;
    });
  });

  // Beat 2: Pixel-aligned Dark vs Light Waterfall & River split scrubber + single-view tabs
  const splitStage = document.getElementById("splitStage");
  const splitBaseImg = document.getElementById("splitBaseImg");
  const splitTopImg = document.getElementById("splitTopImg");
  const capLeft = document.getElementById("capLeft");
  const capRight = document.getElementById("capRight");
  const singleStage = document.getElementById("singleStage");
  const singleStageImg = document.getElementById("singleStageImg");
  const splitDivider = document.getElementById("splitDivider");

  const setSplit = (pct) => {
    const v = clamp(Math.round(pct), 0, 100);
    splitStage?.style.setProperty("--split-pct", `${v}%`);
    splitDivider?.setAttribute("aria-valuenow", String(v));
  };
  setSplit(50);

  if (splitDivider && splitStage) {
    let dragging = false;
    const move = (x) => {
      const r = splitStage.getBoundingClientRect();
      setSplit(((x - r.left) / Math.max(r.width, 1)) * 100);
    };
    splitDivider.addEventListener("pointerdown", (e) => {
      dragging = true;
      splitDivider.setPointerCapture(e.pointerId);
      move(e.clientX);
    });
    splitDivider.addEventListener("pointermove", (e) => { if (dragging) move(e.clientX); });
    splitDivider.addEventListener("pointerup", () => { dragging = false; });
    splitDivider.addEventListener("pointercancel", () => { dragging = false; });
    splitDivider.addEventListener("keydown", (e) => {
      const cur = Number(splitDivider.getAttribute("aria-valuenow") || "50");
      if (e.key === "ArrowLeft") { e.preventDefault(); setSplit(cur - 5); }
      if (e.key === "ArrowRight") { e.preventDefault(); setSplit(cur + 5); }
    });
  }

  const SPLITS = {
    "waterfall-split": {
      dark: "/assets/app/waterfall-dark-2560.webp",
      light: "/assets/app/waterfall-light-2560.webp",
      left: "Waterfall Dark",
      right: "Waterfall Light",
    },
    "river-split": {
      dark: "/assets/app/river-dark-2560.webp",
      light: "/assets/app/river-light-2560.webp",
      left: "River Dark",
      right: "River Light",
    },
  };
  const SINGLES = {
    "waterfall-dark": "/assets/app/waterfall-dark-2560.webp",
    "river-light": "/assets/app/river-light-2560.webp",
  };

  document.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.mode;
      document.querySelectorAll("[data-mode]").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      if (SPLITS[m]) {
        const s = SPLITS[m];
        if (splitTopImg) splitTopImg.src = s.dark;
        if (splitBaseImg) splitBaseImg.src = s.light;
        if (capLeft) capLeft.textContent = s.left;
        if (capRight) capRight.textContent = s.right;
        splitStage.hidden = false;
        singleStage.hidden = true;
      } else if (SINGLES[m]) {
        if (singleStageImg) singleStageImg.src = SINGLES[m];
        splitStage.hidden = true;
        singleStage.hidden = false;
      }
    });
  });

  // Beat 3: Interactive 3-Type Relations & Canvas stage
  const relStageImg = document.getElementById("relStageImg");
  const REL_VIEWS = {
    inspector: {
      src: "/assets/app/relations-inspector.webp?v=055b",
      alt: "Gallery context menu and Inspector showing Sequence, Source / Variant, and Reference strips",
    },
    canvas: {
      src: "/assets/app/relations-canvas.webp?v=055b",
      alt: "Reference Canvas showing Sequence arrows, Source / Variant dashed teal connector, and Reference dotted amber curves",
    },
    lightbox: {
      src: "/assets/app/relations-lightbox.webp?v=055b",
      alt: "Lightbox Sequence Stepper dock showing step 2 of 4 with markup note and Source jump pill",
    },
  };
  const setRelView = (key) => {
    const v = REL_VIEWS[key];
    if (!v) return;
    document.querySelectorAll("[data-rel-view]").forEach((b) => {
      const active = b.dataset.relView === key;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });
    if (relStageImg) {
      relStageImg.src = v.src;
      relStageImg.alt = v.alt;
    }
  };
  document.querySelectorAll("[data-rel-view]").forEach((btn) => {
    btn.addEventListener("click", () => setRelView(btn.dataset.relView));
  });
  document.querySelectorAll("[data-rel-target]").forEach((btn) => {
    btn.addEventListener("click", () => setRelView(btn.dataset.relTarget));
  });

  // Beat 6: Color, Shape & Mood wall
  const colorBand = document.getElementById("colors");
  const swatchStrip = document.getElementById("swatchStrip");
  const hexNote = document.getElementById("hexNote");
  const items = Array.from(document.querySelectorAll("#masonryWall .masonry-item"));

  const TINTS = {
    default: "217, 154, 78",
    amber: "217, 154, 78",
    plum: "138, 75, 145",
    teal: "62, 110, 120",
    indigo: "92, 104, 166",
    mono: "176, 186, 204",
  };

  let lockedTint = "default";
  const applyTint = (t) => {
    if (colorBand && TINTS[t]) colorBand.style.setProperty("--tint-rgb", TINTS[t]);
  };

  document.querySelectorAll("[data-shape-choice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      swatchStrip?.setAttribute("data-shape", btn.dataset.shapeChoice);
      document.querySelectorAll("[data-shape-choice]").forEach((b) => b.classList.toggle("is-active", b === btn));
    });
  });

  document.querySelectorAll(".mood-swatch").forEach((btn) => {
    if (finePointer) {
      btn.addEventListener("pointerenter", () => applyTint(btn.dataset.tint || "default"));
      btn.addEventListener("pointerleave", () => applyTint(lockedTint));
    }
    btn.addEventListener("click", () => {
      const fam = btn.dataset.family;
      const hex = btn.dataset.hex;
      lockedTint = btn.dataset.tint || "default";
      applyTint(lockedTint);
      document.querySelectorAll(".mood-swatch").forEach((b) => b.classList.toggle("is-active", b === btn));
      for (const el of items) {
        if (fam === "all") el.classList.remove("is-dimmed");
        else el.classList.toggle("is-dimmed", !(el.dataset.families || "").split(/\s+/).includes(fam));
      }
      if (hex && hexNote) {
        if (navigator.clipboard) navigator.clipboard.writeText(hex).catch(() => {});
        hexNote.textContent = `Copied ${hex}`;
      } else if (hexNote) {
        hexNote.textContent = "";
      }
    });
  });

  // Beat 7: Infinite format word puzzle click highlight
  const puzzleTokens = Array.from(document.querySelectorAll("#formatPuzzle .fmt-token"));
  const puzzleNote = document.getElementById("puzzleNote");
  const FORMAT_NOTES = {
    PSD: "PSD: 1-to-1 craft-psd composite and layer solo preview in Labs, plus fast thumbnails and palettes.",
    PSB: "PSB: Large document format support via craft-psd without suppressing big layered files.",
    AFPHOTO: "AFPHOTO: O(1) embedded preview extraction for Affinity Photo masters.",
    AFDESIGN: "AFDESIGN: O(1) embedded preview extraction for Affinity Designer files.",
    AFPUB: "AFPUB: O(1) embedded preview extraction for Affinity Publisher layouts.",
    FIG: "FIG: O(1) embedded thumbnail extraction for Figma design files.",
    SKETCH: "SKETCH: O(1) embedded preview extraction for Sketch documents.",
    KRA: "KRA: O(1) merged preview extraction for Krita paintings.",
    ORA: "ORA: O(1) merged preview extraction for OpenRaster files.",
    PROCREATE: "PROCREATE: O(1) QuickLook preview extraction for Procreate canvases.",
    ZIP: "ZIP: O(1) central-directory card previews and collapsible Lightbox archive trees.",
    TTF: "TTF: Live FontFace specimens rendered on a drafting dot-grid.",
    OTF: "OTF: Live FontFace specimens rendered on a drafting dot-grid.",
    WOFF2: "WOFF2: Live web font previews synced between Gallery and Inspector.",
    MP4: "MP4: Hover scrubbing, PiP, frame annotations, and jump-to-moment keyframe search.",
    GLB: "GLB: Interactive offline 3D viewer directly inside Lightbox.",
    FBX: "FBX: Interactive offline 3D viewer directly inside Lightbox.",
    EAGLE: "EAGLE: Inspect existing Eagle libraries safely before deciding what to bring over.",
    "+ MORE COMING": "Format support grows every release based on what real creatives store.",
  };

  let activeFmt = null;
  for (const tok of puzzleTokens) {
    tok.addEventListener("click", () => {
      const key = (tok.textContent || "").trim();
      if (activeFmt === key) {
        activeFmt = null;
        for (const t of puzzleTokens) t.classList.remove("is-selected");
        if (puzzleNote) puzzleNote.textContent = "";
        return;
      }
      activeFmt = key;
      for (const t of puzzleTokens) {
        t.classList.toggle("is-selected", (t.textContent || "").trim() === key);
      }
      if (puzzleNote) {
        puzzleNote.textContent = FORMAT_NOTES[key] || `${key}: Previewed and indexed cleanly in open SQLite vaults.`;
      }
    });
  }

  // Beat 9: Collapsible comparison table toggle
  const compareToggleBtn = document.getElementById("compareToggleBtn");
  const compareExtraRows = Array.from(document.querySelectorAll(".compare-extra"));
  if (compareToggleBtn && compareExtraRows.length > 0) {
    compareToggleBtn.addEventListener("click", () => {
      const expanded = compareToggleBtn.getAttribute("aria-expanded") === "true";
      const next = !expanded;
      compareToggleBtn.setAttribute("aria-expanded", String(next));
      compareToggleBtn.textContent = next ? "Show less" : "View more";
      for (const row of compareExtraRows) {
        row.hidden = !next;
      }
    });
  }

  // Deterministic QA readiness hook
  const markReady = () => {
    document.body.id = "screenshot-ready";
    if (isScreenshot && params.get("p")) {
      const p = clamp(Number(params.get("p")), 0, 1);
      const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo(0, maxY * p);
      onScroll();
    }
  };
  const init = async () => {
    if (document.fonts?.ready) { try { await document.fonts.ready; } catch {} }
    requestAnimationFrame(() => requestAnimationFrame(markReady));
  };
  if (document.readyState === "complete") init();
  else window.addEventListener("load", init, { once: true });
})();
