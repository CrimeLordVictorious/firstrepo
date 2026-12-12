(() => {
  "use strict";

  const root = document.documentElement;
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };

  /* ---------- Device capability: decide Full vs Lite ---------- */
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const saveData = !!(navigator.connection && navigator.connection.saveData);
  const cores = navigator.hardwareConcurrency || 8;
  const memory = navigator.deviceMemory || 8; // undefined on Firefox/Safari
  const weak = cores <= 4 || memory <= 4 || saveData || reduceMotion;
  const isChromium = (navigator.userAgentData?.brands || []).some(b => /Chromium/i.test(b.brand));
  // SVG displacement as a backdrop-filter only works in Chromium, so it's Chromium-only.
  const canRefract = isChromium;

  let lite = store.get("lite");
  lite = lite === null ? weak : lite === "1";

  /* ---------- Refraction map (built once, only if used) ---------- */
  let mapBuilt = false;
  function buildRefractionMap() {
    if (mapBuilt) return;
    mapBuilt = true;
    const W = 128, H = 128, R = 44, BEZEL = 26;
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(W, H);

    // signed distance to a rounded rectangle (negative inside)
    const sdf = (x, y) => {
      const qx = Math.abs(x - W / 2) - (W / 2 - R);
      const qy = Math.abs(y - H / 2) - (H / 2 - R);
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - R;
    };

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const px = x + 0.5, py = y + 0.5;
        const depth = -sdf(px, py);          // distance in from the edge
        let dx = 0, dy = 0;
        if (depth >= 0 && depth < BEZEL) {
          const t = 1 - depth / BEZEL;
          const mag = t * t * (3 - 2 * t);   // strongest right at the rim
          let nx = sdf(px + 1, py) - sdf(px - 1, py);
          let ny = sdf(px, py + 1) - sdf(px, py - 1);
          const len = Math.hypot(nx, ny) || 1;
          nx /= len; ny /= len;
          dx = -nx * mag; dy = -ny * mag;    // bend toward the centre
        }
        const i = (y * W + x) * 4;
        img.data[i]     = 128 + dx * 127;
        img.data[i + 1] = 128 + dy * 127;
        img.data[i + 2] = 128;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const url = c.toDataURL("image/png");
    const fe = $("#lg-map");
    fe.setAttribute("href", url);
    fe.setAttributeNS("http://www.w3.org/1999/xlink", "href", url);
  }

  function applyFx() {
    root.dataset.fx = lite ? "lite" : "full";
    const refract = !lite && canRefract;
    if (refract) buildRefractionMap();
    root.classList.toggle("refract", refract);
    const btn = $("#liteBtn");
    btn.setAttribute("aria-pressed", String(lite));
  }

  /* ---------- Theme slider ---------- */
  const sw = $("#themeSwitch");
  function setTheme(t, save) {
    root.dataset.theme = t;
    sw.setAttribute("aria-checked", String(t === "dark"));
    $('meta[name="theme-color"]').setAttribute("content", t === "dark" ? "#05060b" : "#e8ecf5");
    if (save) store.set("theme", t);
  }
  sw.addEventListener("click", () => setTheme(root.dataset.theme === "dark" ? "light" : "dark", true));
  setTheme(root.dataset.theme || "dark", false);

  /* ---------- Color themes ---------- */
  const swatches = $$(".sw");
  function setAccent(a, save) {
    root.dataset.accent = a;
    swatches.forEach(b => b.setAttribute("aria-checked", String(b.dataset.accent === a)));
    if (save) store.set("accent", a);
  }
  swatches.forEach(b => b.addEventListener("click", () => setAccent(b.dataset.accent, true)));
  // arrow keys move between swatches like a native radio group
  $(".swatches").addEventListener("keydown", e => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const i = swatches.findIndex(b => b.getAttribute("aria-checked") === "true");
    const n = (i + (e.key === "ArrowRight" ? 1 : -1) + swatches.length) % swatches.length;
    swatches[n].focus(); swatches[n].click(); e.preventDefault();
  });
  setAccent(root.dataset.accent || "aurora", false);

  /* ---------- Lite mode toggle ---------- */
  $("#liteBtn").addEventListener("click", () => {
    lite = !lite;
    store.set("lite", lite ? "1" : "0");
    applyFx();
  });
  applyFx();

  /* ---------- Pointer dynamics: specular light, tilt, magnetic buttons ---------- */
  const finePointer = matchMedia("(pointer: fine)").matches;
  if (finePointer) {
    let raf = 0, target = null, mx = 0, my = 0;

    const update = () => {
      raf = 0;
      if (!target) return;
      const r = target.getBoundingClientRect();
      const x = mx - r.left, y = my - r.top;
      target.style.setProperty("--mx", x + "px");
      target.style.setProperty("--my", y + "px");
      if (!lite && target.hasAttribute("data-tilt")) {
        target.style.setProperty("--ry", ((x / r.width - 0.5) * 7).toFixed(2) + "deg");
        target.style.setProperty("--rx", ((0.5 - y / r.height) * 7).toFixed(2) + "deg");
      }
      if (!lite && target.hasAttribute("data-magnetic")) {
        target.style.setProperty("--tx", ((x / r.width - 0.5) * 10).toFixed(1) + "px");
        target.style.setProperty("--ty", ((y / r.height - 0.5) * 8).toFixed(1) + "px");
      }
    };

    document.addEventListener("pointermove", e => {
      const el = e.target.closest && e.target.closest(".glass");
      if (!el) return;
      target = el; mx = e.clientX; my = e.clientY;
      if (!raf) raf = requestAnimationFrame(update);
    }, { passive: true });

    $$("[data-tilt], [data-magnetic]").forEach(el => {
      el.addEventListener("pointerleave", () => {
        ["--rx", "--ry", "--tx", "--ty"].forEach(p => el.style.removeProperty(p));
      });
    });
  }

  /* ---------- Scroll reveal ---------- */
  const reveals = $$(".reveal");
  if ("IntersectionObserver" in window && !reduceMotion) {
    const io = new IntersectionObserver(entries => {
      entries.forEach(en => {
        if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
    reveals.forEach(el => io.observe(el));
  } else {
    reveals.forEach(el => el.classList.add("in"));
  }

  /* ---------- Nav tightens after leaving the hero ---------- */
  const nav = $("#nav");
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([en]) => nav.classList.toggle("compact", !en.isIntersecting))
      .observe($("#sentinel"));
  }

  /* ---------- Copy buttons (Discord handle) ---------- */
  $$("[data-copy]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const text = btn.dataset.copy;
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        // fallback for pages without clipboard permission
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try { ok = document.execCommand("copy"); } catch {}
        ta.remove();
      }
      const old = btn.textContent;
      btn.textContent = ok ? "Copied!" : "Copy manually";
      btn.classList.toggle("done", ok);
      setTimeout(() => { btn.textContent = old; btn.classList.remove("done"); }, 1600);
    });
  });

  $("#year").textContent = new Date().getFullYear();
})();
