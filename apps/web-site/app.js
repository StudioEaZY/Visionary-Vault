(() => {
  const params = new URLSearchParams(window.location.search);
  const isScreenshot = params.get("screenshot") === "1";
  const reducedMotion =
    params.get("reducedMotion") === "1" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const coarsePointer = window.matchMedia("(hover: none) and (pointer: coarse)").matches;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // OS detection for hero CTA label
  const heroCtaLabel = document.getElementById("heroCtaLabel");
  if (heroCtaLabel) {
    const ua = navigator.userAgent || "";
    if (/Win/i.test(ua)) heroCtaLabel.textContent = "Download for Windows";
    else if (/Mac/i.test(ua)) heroCtaLabel.textContent = "Download for macOS";
    else if (/Linux/i.test(ua)) heroCtaLabel.textContent = "Download for Linux";
  }

  // Reveal corner header after scrolling past p = 0 cover
  const cornerHeader = document.getElementById("cornerHeader");
  const heroEl = document.getElementById("hero");
  const heroLayers = document.getElementById("heroLayers");
  const updateScroll = () => {
    const y = window.scrollY || 0;
    const vh = Math.max(window.innerHeight, 1);
    const show = y > Math.min(120, vh * 0.14);
    if (cornerHeader) {
      cornerHeader.classList.toggle("is-visible", show);
      if (show) cornerHeader.removeAttribute("inert");
      else cornerHeader.setAttribute("inert", "");
    }
    if (!reducedMotion && heroLayers && y < vh * 1.4) {
      heroLayers.style.setProperty("--scroll-y", `${y.toFixed(1)}px`);
    }
  };
  window.addEventListener("scroll", updateScroll, { passive: true });
  updateScroll();

  // Desktop fine-pointer parallax on hero stage
  if (!reducedMotion && finePointer && heroLayers && heroEl) {
    let tx = 0, ty = 0, cx = 0, cy = 0, raf = 0;
    const step = () => {
      cx += (tx - cx) * 0.08;
      cy += (ty - cy) * 0.08;
      heroLayers.style.setProperty("--tilt-x", cx.toFixed(4));
      heroLayers.style.setProperty("--tilt-y", cy.toFixed(4));
      if (Math.abs(tx - cx) > 0.001 || Math.abs(ty - cy) > 0.001) {
        raf = requestAnimationFrame(step);
      } else {
        raf = 0;
      }
    };
    heroEl.addEventListener("pointermove", (e) => {
      const r = heroEl.getBoundingClientRect();
      tx = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1);
      ty = clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1, 1);
      if (!raf) raf = requestAnimationFrame(step);
    }, { passive: true });
    heroEl.addEventListener("pointerleave", () => {
      tx = 0; ty = 0;
      if (!raf) raf = requestAnimationFrame(step);
    });
  }

  // Restraint-Gated Gyroscope Tilt ONLY on the 2.5D hero depth stage (platform-native-webdev)
  const tiltBtn = document.getElementById("tiltToggleBtn");
  const tiltText = document.getElementById("tiltToggleText");
  let stopGyro = null;

  function attachGyro() {
    if (reducedMotion || !heroLayers) return null;
    let baseBeta = null, baseGamma = null;
    let targetX = 0, targetY = 0, curX = 0, curY = 0, rafId = 0;
    const maxAngle = 18;

    const onOrient = (e) => {
      if (e.beta == null || e.gamma == null) return;
      if (baseBeta === null) { baseBeta = e.beta; baseGamma = e.gamma; }
      baseBeta += (e.beta - baseBeta) * 0.005;
      baseGamma += (e.gamma - baseGamma) * 0.005;
      targetX = clamp((e.gamma - baseGamma) / maxAngle, -1, 1);
      targetY = clamp((e.beta - baseBeta) / maxAngle, -1, 1);
    };

    const tick = () => {
      if (!document.hidden) {
        curX += (targetX - curX) * 0.08;
        curY += (targetY - curY) * 0.08;
        heroLayers.style.setProperty("--tilt-x", curX.toFixed(4));
        heroLayers.style.setProperty("--tilt-y", curY.toFixed(4));
      }
      rafId = requestAnimationFrame(tick);
    };

    window.addEventListener("deviceorientation", onOrient, { passive: true });
    rafId = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener("deviceorientation", onOrient);
      if (rafId) cancelAnimationFrame(rafId);
      heroLayers.style.setProperty("--tilt-x", "0");
      heroLayers.style.setProperty("--tilt-y", "0");
    };
  }

  if (coarsePointer && !reducedMotion && "DeviceOrientationEvent" in window && tiltBtn) {
    tiltBtn.hidden = false;
    tiltBtn.addEventListener("click", async () => {
      if (stopGyro) {
        stopGyro();
        stopGyro = null;
        tiltBtn.classList.remove("is-active");
        if (tiltText) tiltText.textContent = "Enable Tilt";
        return;
      }
      if (typeof DeviceOrientationEvent.requestPermission === "function") {
        try {
          const res = await DeviceOrientationEvent.requestPermission();
          if (res !== "granted") return;
        } catch {
          return;
        }
      }
      stopGyro = attachGyro();
      tiltBtn.classList.add("is-active");
      if (tiltText) tiltText.textContent = "Tilt Active";
    });
  }

  // Zero-re-render pointerless gaze hover (80ms dwell filter)
  if (coarsePointer && !reducedMotion) {
    const cards = Array.from(document.querySelectorAll(".interactive-card"));
    const dwellTimers = new WeakMap();
    let gazeRaf = 0;

    const evalGaze = () => {
      gazeRaf = 0;
      const vh = window.innerHeight || 1;
      const anchor = vh * 0.42;
      const band = vh * 0.34;
      for (const el of cards) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -40 || r.top > vh + 40) {
          el.style.setProperty("--hs-strength", "0");
          el.style.setProperty("--hs-scale", "1");
          el.style.setProperty("--hs-translate-y", "0px");
          el.removeAttribute("data-hs-engaged");
          continue;
        }
        const center = (r.top + r.bottom) * 0.5;
        const s = clamp(1 - Math.abs(center - anchor) / band, 0, 1);
        el.style.setProperty("--hs-strength", s.toFixed(3));
        el.style.setProperty("--hs-scale", (1 + s * 0.015).toFixed(4));
        el.style.setProperty("--hs-translate-y", `${(-s * 2).toFixed(2)}px`);

        if (s > 0.72) {
          if (!dwellTimers.has(el)) {
            dwellTimers.set(el, setTimeout(() => {
              el.setAttribute("data-hs-engaged", "true");
            }, 80));
          }
        } else {
          const t = dwellTimers.get(el);
          if (t) { clearTimeout(t); dwellTimers.delete(el); }
          el.removeAttribute("data-hs-engaged");
        }
      }
    };

    const scheduleGaze = () => { if (!gazeRaf) gazeRaf = requestAnimationFrame(evalGaze); };
    window.addEventListener("scroll", scheduleGaze, { passive: true });
    scheduleGaze();
  }

  // Workspace view switcher & Dark/Light split scrubber
  const splitViewer = document.getElementById("splitViewer");
  const singleViewer = document.getElementById("singleViewer");
  const singleViewerImg = document.getElementById("singleViewerImg");
  const splitHandle = document.getElementById("splitHandle");
  const splitPresets = document.getElementById("splitPresets");

  const setSplitPct = (pct) => {
    const v = clamp(Math.round(pct), 0, 100);
    if (splitViewer) splitViewer.style.setProperty("--split-pct", `${v}%`);
    if (splitHandle) splitHandle.setAttribute("aria-valuenow", String(v));
    document.querySelectorAll("[data-split-preset]").forEach((b) => {
      b.classList.toggle("is-active", Number(b.dataset.splitPreset) === v);
    });
  };
  setSplitPct(50);

  const MODE_IMAGES = {
    "waterfall-dark": "/assets/app/screenshot-waterfall-dark-2560.webp",
    "river-dark": "/assets/app/screenshot-river-dark-2560.webp",
    "river-light": "/assets/app/screenshot-river-light-2560.webp",
  };

  document.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.mode;
      document.querySelectorAll("[data-mode]").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      if (mode === "split") {
        splitViewer.hidden = false;
        singleViewer.hidden = true;
        splitPresets.hidden = false;
      } else {
        splitViewer.hidden = true;
        singleViewer.hidden = false;
        splitPresets.hidden = true;
        if (singleViewerImg && MODE_IMAGES[mode]) singleViewerImg.src = MODE_IMAGES[mode];
      }
    });
  });

  document.querySelectorAll("[data-split-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setSplitPct(Number(btn.dataset.splitPreset));
      if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
    });
  });

  if (splitHandle && splitViewer) {
    let dragging = false;
    const fromClientX = (clientX) => {
      const r = splitViewer.getBoundingClientRect();
      setSplitPct(((clientX - r.left) / Math.max(r.width, 1)) * 100);
    };
    splitHandle.addEventListener("pointerdown", (e) => {
      dragging = true;
      splitHandle.setPointerCapture(e.pointerId);
      fromClientX(e.clientX);
    });
    splitHandle.addEventListener("pointermove", (e) => {
      if (dragging) fromClientX(e.clientX);
    });
    splitHandle.addEventListener("pointerup", () => { dragging = false; });
    splitHandle.addEventListener("pointercancel", () => { dragging = false; });
    splitHandle.addEventListener("keydown", (e) => {
      const cur = Number(splitHandle.getAttribute("aria-valuenow") || "50");
      if (e.key === "ArrowLeft") { e.preventDefault(); setSplitPct(cur - 5); }
      if (e.key === "ArrowRight") { e.preventDefault(); setSplitPct(cur + 5); }
    });
  }

  // Analogy switcher
  document.querySelectorAll("[data-analogy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.analogy;
      document.querySelectorAll("[data-analogy]").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      document.querySelectorAll("[data-analogy-card]").forEach((card) => {
        card.classList.toggle("is-highlighted", card.dataset.analogyCard === target);
      });
    });
  });

  // OKLab Color DNA & Material 3 Expressive Swatch Playground
  const swatchRow = document.getElementById("swatchRow");
  const hexReadout = document.getElementById("hexReadout");
  const artCards = Array.from(document.querySelectorAll("#artGrid .art-card"));
  if (swatchRow) swatchRow.setAttribute("data-shape-mode", "pixel");

  document.querySelectorAll("[data-shape]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.shape;
      if (swatchRow) swatchRow.setAttribute("data-shape-mode", mode);
      document.querySelectorAll("[data-shape]").forEach((b) => b.classList.toggle("is-active", b === btn));
    });
  });

  document.querySelectorAll(".exp-swatch").forEach((btn) => {
    btn.addEventListener("click", () => {
      const color = btn.dataset.color;
      const hex = btn.dataset.hex;
      document.querySelectorAll(".exp-swatch").forEach((b) => b.classList.toggle("is-selected", b === btn));
      for (const card of artCards) {
        if (color === "all") card.classList.remove("is-dimmed");
        else {
          const fams = (card.dataset.families || "").split(/\s+/);
          card.classList.toggle("is-dimmed", !fams.includes(color));
        }
      }
      if (hex && hexReadout) {
        if (navigator.clipboard) navigator.clipboard.writeText(hex).catch(() => {});
        hexReadout.textContent = `Filtered & copied ${hex}`;
        if (navigator.vibrate) try { navigator.vibrate(10); } catch {}
      } else if (hexReadout) {
        hexReadout.textContent = "Showing all artworks";
      }
    });
  });

  // Automation code snippet tabs
  const SNIPPETS = {
    cli: `vvault serve --vault "D:\\ReferenceVault" --port 3400\nvvault search "crimson pagoda" --mode auto\nvvault color "#D99A4E" --strictness 33`,
    api: `curl -s "http://127.0.0.1:3400/api/search?q=pagoda&mode=auto"\ncurl -s "http://127.0.0.1:3400/api/entries?color=D99A4E&limit=20"`,
    mcp: `{\n  "mcpServers": {\n    "vvault": {\n      "command": "vvault",\n      "args": ["mcp", "--vault", "D:\\\\ReferenceVault"]\n    }\n  }\n}`,
  };
  const codeDisplay = document.getElementById("codeDisplay");
  const copyCodeBtn = document.getElementById("copyCodeBtn");
  document.querySelectorAll("[data-code]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.code;
      document.querySelectorAll("[data-code]").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      if (codeDisplay && SNIPPETS[k]) codeDisplay.textContent = SNIPPETS[k];
      if (copyCodeBtn) copyCodeBtn.textContent = "Copy snippet";
    });
  });
  if (copyCodeBtn && codeDisplay) {
    copyCodeBtn.addEventListener("click", () => {
      if (navigator.clipboard) navigator.clipboard.writeText(codeDisplay.textContent || "").catch(() => {});
      copyCodeBtn.textContent = "Copied";
      setTimeout(() => { copyCodeBtn.textContent = "Copy snippet"; }, 1800);
    });
  }

  // Deterministic QA readiness hook
  const markReady = () => {
    document.body.id = "screenshot-ready";
    if (isScreenshot && params.get("p")) {
      const p = clamp(Number(params.get("p")), 0, 1);
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo(0, maxScroll * p);
      updateScroll();
    }
  };
  const initReady = async () => {
    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch {}
    }
    requestAnimationFrame(() => requestAnimationFrame(markReady));
  };
  if (document.readyState === "complete") initReady();
  else window.addEventListener("load", initReady, { once: true });
})();
