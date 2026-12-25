(function () {
  "use strict";

  const STORAGE_KEY = "saat_ayarlayici_prefs_v2";

  const defaults = {
    watch: "orient", // orient | hislon | classic
    mode: 60,        // 60 (:00), 30 (:00/:30), 15 (every 15s)
    sweep: true,     // true = smooth sweep, false = 1Hz tick
    offsetMs: 0,     // shift signal timing (-500..+500 ms)
    theme: "dark"    // dark | light
  };

  let prefs = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    prefs = { ...defaults, ...saved };
  } catch (_) {}

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  // DOM refs
  const canvas = document.getElementById("dialCanvas");
  const ctx = canvas.getContext("2d");
  const dialWrap = document.getElementById("dialWrap");
  const classicCenter = document.getElementById("classicCenter");
  const countdownNum = document.getElementById("countdownNum");
  const panelCountdown = document.getElementById("panelCountdown");
  const nowTime = document.getElementById("nowTime");
  const targetTime = document.getElementById("targetTime");
  const statusChip = document.getElementById("statusChip");
  const goPulse = document.getElementById("goPulse");

  const dialBtns = document.querySelectorAll(".dial-btn");
  const segBtns = document.querySelectorAll(".seg-btn");
  const audioToggle = document.getElementById("audioToggle");
  const audioLabel = document.getElementById("audioLabel");
  const vibeToggle = document.getElementById("vibeToggle");
  const vibeLabel = document.getElementById("vibeLabel");
  const wakeToggle = document.getElementById("wakeToggle");
  const wakeLabel = document.getElementById("wakeLabel");
  const themeToggle = document.getElementById("themeToggle");
  const themeMeta = document.getElementById("themeMeta");
  const offsetRange = document.getElementById("offsetRange");
  const offsetValue = document.getElementById("offsetValue");
  const sweepToggle = document.getElementById("sweepToggle");
  const installBanner = document.getElementById("installBanner");
  const installBtn = document.getElementById("installBtn");

  // Runtime state
  let audioEnabled = false;
  let audioCtx = null;
  let vibeEnabled = false;
  let wakeLock = null;
  let wakeEnabled = false;
  let deferredInstallPrompt = null;
  let lastCueEpochSec = -1;
  let flashUntil = 0;

  // Apply saved theme
  function applyTheme(theme) {
    prefs.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    themeMeta.setAttribute("content", theme === "light" ? "#f3f1ec" : "#0b0d10");
    savePrefs();
  }
  applyTheme(prefs.theme);

  themeToggle.addEventListener("click", () => {
    applyTheme(prefs.theme === "dark" ? "light" : "dark");
  });

  // Watch dial switcher
  function syncWatchUI() {
    dialBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.watch === prefs.watch);
    });
    const isCustom = prefs.watch !== "classic";
    dialWrap.classList.toggle("watch-custom", isCustom);
    classicCenter.classList.toggle("hidden", isCustom);
  }
  syncWatchUI();

  dialBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      prefs.watch = btn.dataset.watch;
      syncWatchUI();
      savePrefs();
    });
  });

  // Apply mode buttons
  function syncModeButtons() {
    segBtns.forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.mode) === prefs.mode);
    });
  }
  syncModeButtons();

  segBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      prefs.mode = Number(btn.dataset.mode);
      lastCueEpochSec = -1;
      syncModeButtons();
      savePrefs();
    });
  });

  // Offset calibration
  offsetRange.value = String(prefs.offsetMs);
  function updateOffsetUI() {
    const v = prefs.offsetMs;
    offsetValue.textContent = (v > 0 ? "+" : "") + v + " ms";
  }
  updateOffsetUI();

  offsetRange.addEventListener("input", () => {
    prefs.offsetMs = Number(offsetRange.value);
    lastCueEpochSec = -1;
    updateOffsetUI();
    savePrefs();
  });

  // Sweep vs 1Hz toggle
  function updateSweepUI() {
    sweepToggle.textContent = prefs.sweep ? "Akıcı (Otomatik)" : "Kademeli (Quartz)";
  }
  updateSweepUI();

  sweepToggle.addEventListener("click", () => {
    prefs.sweep = !prefs.sweep;
    updateSweepUI();
    savePrefs();
  });

  // Audio (Web Audio API radio-style pips)
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume();
    }
  }

  function playPip(isFinal) {
    if (!audioEnabled || !audioCtx) return;
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(isFinal ? 1046.5 : 880, t);
    const dur = isFinal ? 0.36 : 0.075;
    gain.gain.setValueAtTime(0.0008, t);
    gain.gain.linearRampToValueAtTime(isFinal ? 0.3 : 0.18, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  audioToggle.addEventListener("click", () => {
    audioEnabled = !audioEnabled;
    audioToggle.classList.toggle("active", audioEnabled);
    audioLabel.textContent = audioEnabled ? "Ses Açık" : "Ses Kapalı";
    if (audioEnabled) {
      ensureAudio();
      playPip(false);
    }
  });

  // Vibration (Android Chrome)
  const canVibrate = typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
  if (!canVibrate) {
    vibeToggle.disabled = true;
    vibeLabel.textContent = "Destek Yok";
  }

  vibeToggle.addEventListener("click", () => {
    if (!canVibrate) return;
    vibeEnabled = !vibeEnabled;
    vibeToggle.classList.toggle("active", vibeEnabled);
    vibeLabel.textContent = vibeEnabled ? "Titreşim Açık" : "Titreşim";
    if (vibeEnabled) navigator.vibrate(45);
  });

  // Screen Wake Lock
  const canWake = "wakeLock" in navigator;
  if (!canWake) {
    wakeToggle.disabled = true;
    wakeLabel.textContent = "Destek Yok";
  }

  async function requestWakeLock() {
    if (!canWake) return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeEnabled = true;
      wakeToggle.classList.add("active");
      wakeLabel.textContent = "Açık Kalıyor";
      wakeLock.addEventListener("release", () => {
        if (wakeEnabled && document.visibilityState === "hidden") return;
        wakeEnabled = false;
        wakeToggle.classList.remove("active");
        wakeLabel.textContent = "Ekran Açık";
      });
    } catch (_) {
      wakeEnabled = false;
      wakeToggle.classList.remove("active");
      wakeLabel.textContent = "Ekran Açık";
    }
  }

  async function releaseWakeLock() {
    wakeEnabled = false;
    wakeToggle.classList.remove("active");
    wakeLabel.textContent = "Ekran Açık";
    if (wakeLock) {
      try { await wakeLock.release(); } catch (_) {}
      wakeLock = null;
    }
  }

  wakeToggle.addEventListener("click", () => {
    if (!canWake) return;
    if (wakeEnabled) {
      releaseWakeLock();
    } else {
      requestWakeLock();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && wakeEnabled && canWake) {
      requestWakeLock();
    }
  });

  // Install prompt (Android Chrome)
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBanner.classList.remove("hidden");
  });

  installBtn.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch (_) {}
    deferredInstallPrompt = null;
    installBanner.classList.add("hidden");
  });

  window.addEventListener("appinstalled", () => {
    installBanner.classList.add("hidden");
  });

  // Service worker registration
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  // Helpers
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatHMS(date) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function triggerPulse() {
    goPulse.classList.add("show");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        goPulse.classList.remove("show");
      });
    });
  }

  // High-DPI canvas sizing
  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const size = Math.max(220, Math.round(rect.width * dpr));
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = size;
      canvas.height = size;
    }
  }
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();

  // Helper: draw subtle metallic starburst dial fill
  function drawSilverSunburst(cx, cy, r) {
    const g = ctx.createRadialGradient(cx - r * 0.2, cy - r * 0.28, r * 0.05, cx, cy, r * 1.15);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.32, "#efefe9");
    g.addColorStop(0.7, "#dfe1df");
    g.addColorStop(1, "#c9cdcb");
    ctx.fillStyle = g;
    ctx.fill();

    // Subtle conical sunburst rays
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      const sheen = ctx.createLinearGradient(0, 0, r * 0.9, r * 0.45);
      sheen.addColorStop(0, "rgba(255,255,255,0.22)");
      sheen.addColorStop(0.5, "rgba(180,185,190,0.06)");
      sheen.addColorStop(1, "rgba(255,255,255,0)");
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, -0.25, 0.35);
      ctx.closePath();
      ctx.fillStyle = sheen;
      ctx.fill();
    }
    ctx.restore();
  }

  // Helper: draw a rounded cushion/squircle path (for Hislon)
  function cushionPath(cx, cy, halfW, halfH, corner) {
    const x = cx - halfW;
    const y = cy - halfH;
    const w = halfW * 2;
    const h = halfH * 2;
    const r = corner;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.quadraticCurveTo(cx, y - halfH * 0.075, x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.quadraticCurveTo(x + w + halfW * 0.065, cy, x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.quadraticCurveTo(cx, y + h + halfH * 0.075, x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.quadraticCurveTo(x - halfW * 0.065, cy, x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // Helper: draw blued steel dauphine/alpha hand
  function drawBluedHand(cx, cy, angle, length, back, width, isLume = false) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    const grad = ctx.createLinearGradient(0, -width, 0, width);
    grad.addColorStop(0, "#4163d6");
    grad.addColorStop(0.48, "#1e3282");
    grad.addColorStop(1, "#0f1947");

    ctx.beginPath();
    ctx.moveTo(-back, 0);
    ctx.lineTo(length * 0.14, -width * 0.55);
    ctx.lineTo(length, 0);
    ctx.lineTo(length * 0.14, width * 0.55);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.shadowColor = "rgba(0,0,0,0.22)";
    ctx.shadowBlur = width * 0.8;
    ctx.shadowOffsetY = width * 0.25;
    ctx.fill();

    if (isLume) {
      ctx.shadowColor = "transparent";
      ctx.beginPath();
      ctx.moveTo(length * 0.25, 0);
      ctx.lineTo(length * 0.78, 0);
      ctx.strokeStyle = "rgba(255,255,255,0.6)";
      ctx.lineWidth = Math.max(1, width * 0.2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Helper: draw polished silver sword/baton hand (for Hislon)
  function drawSilverSwordHand(cx, cy, angle, length, back, width) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    ctx.beginPath();
    ctx.moveTo(-back, -width * 0.28);
    ctx.lineTo(length * 0.16, -width * 0.52);
    ctx.lineTo(length, 0);
    ctx.lineTo(length * 0.16, width * 0.52);
    ctx.lineTo(-back, width * 0.28);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, -width * 0.6, 0, width * 0.6);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.5, "#cfd3d7");
    grad.addColorStop(1, "#7b8087");
    ctx.fillStyle = grad;
    ctx.shadowColor = "rgba(0,0,0,0.28)";
    ctx.shadowBlur = width * 0.7;
    ctx.shadowOffsetY = width * 0.25;
    ctx.fill();

    ctx.shadowColor = "transparent";
    ctx.strokeStyle = "rgba(60,64,70,0.45)";
    ctx.lineWidth = Math.max(0.8, width * 0.08);
    ctx.stroke();

    // Fine white lume stripe
    ctx.beginPath();
    ctx.moveTo(length * 0.22, 0);
    ctx.lineTo(length * 0.76, 0);
    ctx.strokeStyle = "rgba(255,255,255,0.88)";
    ctx.lineWidth = Math.max(1.2, width * 0.26);
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.restore();
  }

  // =========================================================================
  // 1. ORIENT BAMBINO SUNBURST SILVER / ROMAN & BATON / BLUED HANDS
  // =========================================================================
  function drawOrientDial(nowDate, secDisplay, frac, isWarn, isGo) {
    const w = canvas.width;
    const cx = w / 2;
    const cy = w / 2;
    const outerR = w * 0.455;
    const dialR = w * 0.415;

    ctx.clearRect(0, 0, w, w);

    const accentColor = cssVar("--accent");
    const okColor = cssVar("--ok");
    const warnColor = cssVar("--warn");
    const activeColor = isGo ? okColor : isWarn ? warnColor : accentColor;

    // Outer subtle countdown bezel arc
    const arcR = w * 0.482;
    ctx.beginPath();
    ctx.arc(cx, cy, arcR, 0, Math.PI * 2);
    ctx.strokeStyle = cssVar("--dial-ring");
    ctx.lineWidth = Math.max(3, w * 0.013);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, arcR, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = Math.max(3.5, w * 0.014);
    ctx.lineCap = "round";
    ctx.stroke();

    // Target pips on outer countdown ring
    for (let s = 0; s < 60; s += prefs.mode) {
      const a = (s / 60) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * arcR, cy + Math.sin(a) * arcR, w * 0.011, 0, Math.PI * 2);
      ctx.fillStyle = isGo ? okColor : accentColor;
      ctx.fill();
    }

    // Polished stainless steel bezel
    const bezelGrad = ctx.createLinearGradient(cx - outerR, cy - outerR, cx + outerR, cy + outerR);
    bezelGrad.addColorStop(0, "#f5f6f7");
    bezelGrad.addColorStop(0.28, "#b7bcc1");
    bezelGrad.addColorStop(0.55, "#ffffff");
    bezelGrad.addColorStop(0.82, "#8e949a");
    bezelGrad.addColorStop(1, "#e2e5e8");
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.fillStyle = bezelGrad;
    ctx.fill();

    // Inner bezel lip shadow
    ctx.beginPath();
    ctx.arc(cx, cy, dialR + w * 0.008, 0, Math.PI * 2);
    ctx.fillStyle = "#595e63";
    ctx.fill();

    // Silver sunburst dial face
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, dialR, 0, Math.PI * 2);
    ctx.clip();
    drawSilverSunburst(cx, cy, dialR);

    // Outer seconds track (60 ticks + small numerals 05..55, 60)
    const trackOuter = dialR * 0.965;
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
      const isFive = i % 5 === 0;
      const inner = isFive ? trackOuter - dialR * 0.068 : trackOuter - dialR * 0.036;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * trackOuter, cy + Math.sin(a) * trackOuter);
      ctx.strokeStyle = "#34373b";
      ctx.lineWidth = isFive ? w * 0.0042 : w * 0.002;
      ctx.stroke();

      if (isFive) {
        const label = i === 0 ? "60" : pad2(i);
        const nr = trackOuter - dialR * 0.115;
        ctx.save();
        ctx.translate(cx + Math.cos(a) * nr, cy + Math.sin(a) * nr);
        ctx.fillStyle = "#41454a";
        ctx.font = `600 ${Math.round(w * 0.023)}px Georgia, serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, 0, 0);
        ctx.restore();
      }
    }

    // Subtle thin chapter ring inside minute track
    ctx.beginPath();
    ctx.arc(cx, cy, dialR * 0.965, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(45,48,52,0.28)";
    ctx.lineWidth = Math.max(0.8, w * 0.002);
    ctx.stroke();

    // Alternating Roman numerals & applied silver baton markers
    const romans = { 0: "XII", 2: "II", 4: "IIII", 6: "VI", 8: "VIII", 10: "X" };
    const idxR = dialR * 0.725;
    for (let h = 0; h < 12; h++) {
      if (h === 3) continue; // Date window sits here
      const a = (h / 12) * Math.PI * 2 - Math.PI / 2;
      if (romans[h]) {
        ctx.save();
        ctx.translate(cx + Math.cos(a) * idxR, cy + Math.sin(a) * idxR);
        ctx.rotate(a + Math.PI / 2);
        if (h === 4 || h === 6 || h === 8) {
          ctx.rotate(Math.PI);
        }
        ctx.fillStyle = "#62666b";
        ctx.font = `600 ${Math.round(w * 0.068)}px Georgia, "Times New Roman", serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(romans[h], 0, 0);
        ctx.restore();
      } else {
        // Applied polished silver baton marker
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(a);
        const bw = dialR * 0.036;
        const bx1 = dialR * 0.65;
        const bx2 = dialR * 0.805;
        const mg = ctx.createLinearGradient(0, -bw, 0, bw);
        mg.addColorStop(0, "#ffffff");
        mg.addColorStop(0.5, "#8b9096");
        mg.addColorStop(1, "#cfd3d6");
        ctx.fillStyle = mg;
        ctx.shadowColor = "rgba(0,0,0,0.22)";
        ctx.shadowBlur = w * 0.006;
        ctx.fillRect(bx1, -bw / 2, bx2 - bx1, bw);
        ctx.restore();
      }
    }

    // Left Subdial (~10 o'clock): Day of week (SUN..SAT)
    const dayCx = cx - dialR * 0.34;
    const dayCy = cy - dialR * 0.14;
    const dayR = dialR * 0.22;
    drawOrientSubdial(dayCx, dayCy, dayR);
    const days = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
    ctx.fillStyle = "#2c3035";
    ctx.font = `700 ${Math.round(w * 0.0175)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 - Math.PI / 2;
      ctx.save();
      ctx.translate(dayCx + Math.cos(a) * (dayR * 0.72), dayCy + Math.sin(a) * (dayR * 0.72));
      ctx.rotate(a + Math.PI / 2);
      ctx.fillText(days[i], 0, 0);
      ctx.restore();
    }
    const dayAngle = (nowDate.getDay() / 7) * Math.PI * 2 - Math.PI / 2;
    drawBluedHand(dayCx, dayCy, dayAngle, dayR * 0.62, dayR * 0.18, w * 0.009);
    drawPinion(dayCx, dayCy, w * 0.011, "#1f358a", "#9aa4c2");

    // Bottom Subdial (~5 o'clock): 24-hour
    const h24Cx = cx + dialR * 0.06;
    const h24Cy = cy + dialR * 0.33;
    const h24R = dialR * 0.225;
    drawOrientSubdial(h24Cx, h24Cy, h24R);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 - Math.PI / 2;
      const maj = i % 4 === 0;
      ctx.beginPath();
      ctx.moveTo(h24Cx + Math.cos(a) * (h24R * (maj ? 0.8 : 0.88)), h24Cy + Math.sin(a) * (h24R * (maj ? 0.8 : 0.88)));
      ctx.lineTo(h24Cx + Math.cos(a) * (h24R * 0.96), h24Cy + Math.sin(a) * (h24R * 0.96));
      ctx.strokeStyle = "#3a3d42";
      ctx.lineWidth = maj ? w * 0.003 : w * 0.0018;
      ctx.stroke();
    }
    ctx.fillStyle = "#2c3035";
    ctx.font = `600 ${Math.round(w * 0.019)}px sans-serif`;
    const hLabels = [
      { v: 0, t: "24" }, { v: 4, t: "4" }, { v: 8, t: "8" },
      { v: 12, t: "12" }, { v: 16, t: "16" }, { v: 20, t: "20" }
    ];
    hLabels.forEach((lbl) => {
      const a = (lbl.v / 24) * Math.PI * 2 - Math.PI / 2;
      ctx.fillText(lbl.t, h24Cx + Math.cos(a) * (h24R * 0.65), h24Cy + Math.sin(a) * (h24R * 0.65));
    });
    const hours24 = nowDate.getHours() + nowDate.getMinutes() / 60;
    const h24Angle = (hours24 / 24) * Math.PI * 2 - Math.PI / 2;
    drawBluedHand(h24Cx, h24Cy, h24Angle, h24R * 0.64, h24R * 0.18, w * 0.009);
    drawPinion(h24Cx, h24Cy, w * 0.011, "#1f358a", "#9aa4c2");

    // ORIENT logo & Automatic text (~upper right matching Bambino v8)
    const brandX = cx + dialR * 0.27;
    const brandY = cy - dialR * 0.30;
    // Tiny crest glyph
    ctx.fillStyle = "#4d5054";
    ctx.beginPath();
    ctx.arc(brandX, brandY - w * 0.042, w * 0.013, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(brandX - w * 0.036, brandY - w * 0.046, w * 0.02, w * 0.014);
    ctx.fillRect(brandX + w * 0.016, brandY - w * 0.046, w * 0.02, w * 0.014);
    ctx.fillStyle = "#2b2e33";
    ctx.font = `700 ${Math.round(w * 0.031)}px Georgia, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ORIENT", brandX, brandY - w * 0.01);
    ctx.font = `italic 500 ${Math.round(w * 0.021)}px Georgia, serif`;
    ctx.fillStyle = "#4a4d52";
    ctx.fillText("Automatic", brandX, brandY + w * 0.02);

    // Date window at 3 o'clock
    const dwW = dialR * 0.15;
    const dwH = dialR * 0.115;
    const dwX = cx + dialR * 0.65 - dwW / 2;
    const dwY = cy - dwH / 2;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(dwX, dwY, dwW, dwH);
    ctx.strokeStyle = "#7a7e84";
    ctx.lineWidth = Math.max(1.2, w * 0.004);
    ctx.strokeRect(dwX, dwY, dwW, dwH);
    ctx.fillStyle = "#181a1d";
    ctx.font = `700 ${Math.round(w * 0.042)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(nowDate.getDate()), dwX + dwW / 2, dwY + dwH / 2 + w * 0.002);

    // Main Blued Steel Hour & Minute Hands
    const mins = nowDate.getMinutes() + nowDate.getSeconds() / 60;
    const hrs = (nowDate.getHours() % 12) + mins / 60;
    const hrAngle = (hrs / 12) * Math.PI * 2 - Math.PI / 2;
    const minAngle = (mins / 60) * Math.PI * 2 - Math.PI / 2;
    const secAngle = (secDisplay / 60) * Math.PI * 2 - Math.PI / 2;

    drawBluedHand(cx, cy, hrAngle, dialR * 0.56, dialR * 0.09, w * 0.024);
    drawBluedHand(cx, cy, minAngle, dialR * 0.86, dialR * 0.09, w * 0.018);

    // Long slender sweeping center second hand (silver/blued feel)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(secAngle);
    ctx.shadowColor = "rgba(0,0,0,0.22)";
    ctx.shadowBlur = w * 0.008;
    ctx.beginPath();
    ctx.moveTo(-dialR * 0.24, 0);
    ctx.lineTo(dialR * 0.93, 0);
    ctx.strokeStyle = "#1f358a";
    ctx.lineWidth = Math.max(2, w * 0.0068);
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.restore();

    drawPinion(cx, cy, w * 0.021, "#20368a", "#c8d0ec");
    ctx.restore();
  }

  function drawOrientSubdial(cx, cy, r) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    const g = ctx.createRadialGradient(cx, cy, r * 0.05, cx, cy, r);
    g.addColorStop(0, "#ececeb");
    g.addColorStop(0.88, "#d5d7d6");
    g.addColorStop(1, "#bfc2c1");
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = "rgba(65,68,72,0.45)";
    ctx.lineWidth = Math.max(1, r * 0.028);
    ctx.stroke();
  }

  function drawPinion(cx, cy, r, outerColor, innerColor) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = outerColor;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = innerColor;
    ctx.fill();
  }

  // =========================================================================
  // 2. HISLON 1928 OPEN HEART (CUSHION CASE, RIGHT SMALL SECONDS SUBDIAL)
  // =========================================================================
  function drawHislonDial(nowDate, rawNowMs, secDisplay, frac, isWarn, isGo) {
    const w = canvas.width;
    const cx = w / 2;
    const cy = w / 2;

    ctx.clearRect(0, 0, w, w);

    const accentColor = cssVar("--accent");
    const okColor = cssVar("--ok");
    const warnColor = cssVar("--warn");
    const activeColor = isGo ? okColor : isWarn ? warnColor : accentColor;

    // Outer metallic cushion case bezel
    cushionPath(cx, cy, w * 0.445, w * 0.445, w * 0.165);
    const caseGrad = ctx.createLinearGradient(0, 0, w, w);
    caseGrad.addColorStop(0, "#f2f3f5");
    caseGrad.addColorStop(0.24, "#9ca1a8");
    caseGrad.addColorStop(0.5, "#ffffff");
    caseGrad.addColorStop(0.76, "#7b8087");
    caseGrad.addColorStop(1, "#e2e5e8");
    ctx.fillStyle = caseGrad;
    ctx.fill();

    // Dark polished bevel frame
    cushionPath(cx, cy, w * 0.408, w * 0.408, w * 0.145);
    ctx.fillStyle = "#2b2e33";
    ctx.fill();

    // Inner dial clip (cushion/square pearl-silver sunburst)
    ctx.save();
    cushionPath(cx, cy, w * 0.394, w * 0.394, w * 0.138);
    ctx.clip();
    drawSilverSunburst(cx, cy, w * 0.42);

    // Outer cushion minute ticks
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      // Superellipse perimeter distance approximation
      const p = 3.6;
      const denom = Math.pow(Math.pow(Math.abs(cosA), p) + Math.pow(Math.abs(sinA), p), 1 / p);
      const edgeR = (w * 0.382) / denom;
      const isFive = i % 5 === 0;
      const innerR = edgeR - (isFive ? w * 0.024 : w * 0.015);
      ctx.beginPath();
      ctx.moveTo(cx + cosA * innerR, cy + sinA * innerR);
      ctx.lineTo(cx + cosA * edgeR, cy + sinA * edgeR);
      ctx.strokeStyle = "#5b6066";
      ctx.lineWidth = isFive ? w * 0.0038 : w * 0.0019;
      ctx.stroke();
    }

    // Applied tapered silver baton hour indices (all 12)
    for (let h = 0; h < 12; h++) {
      const a = (h / 12) * Math.PI * 2 - Math.PI / 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const p = 3.5;
      const denom = Math.pow(Math.pow(Math.abs(cosA), p) + Math.pow(Math.abs(sinA), p), 1 / p);
      const outer = (w * 0.348) / denom;
      const isQuarter = h % 3 === 0;
      const len = isQuarter ? w * 0.095 : w * 0.075;
      const bw = isQuarter ? w * 0.022 : w * 0.016;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      const mg = ctx.createLinearGradient(0, -bw, 0, bw);
      mg.addColorStop(0, "#ffffff");
      mg.addColorStop(0.5, "#8f949a");
      mg.addColorStop(1, "#dcdfe2");
      ctx.beginPath();
      ctx.moveTo(outer - len, -bw * 0.36);
      ctx.lineTo(outer, -bw * 0.55);
      ctx.lineTo(outer, bw * 0.55);
      ctx.lineTo(outer - len, bw * 0.36);
      ctx.closePath();
      ctx.fillStyle = mg;
      ctx.shadowColor = "rgba(0,0,0,0.2)";
      ctx.shadowBlur = w * 0.006;
      ctx.fill();
      ctx.restore();
    }

    // Upper-left 24-hour subdial (~9:30 o'clock)
    const h24Cx = cx - w * 0.132;
    const h24Cy = cy - w * 0.01;
    const h24R = w * 0.12;
    ctx.beginPath();
    ctx.arc(h24Cx, h24Cy, h24R, 0, Math.PI * 2);
    ctx.fillStyle = "#e1e3e5";
    ctx.fill();
    ctx.strokeStyle = "#8a8f96";
    ctx.lineWidth = Math.max(1.2, w * 0.004);
    ctx.stroke();

    // 24h ticks & numerals (24, 04, 18, 22)
    ctx.fillStyle = "#3a3e44";
    ctx.font = `700 ${Math.round(w * 0.02)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    [
      { v: 0, t: "24" }, { v: 4, t: "04" }, { v: 18, t: "18" }, { v: 22, t: "22" }
    ].forEach((lbl) => {
      const a = (lbl.v / 24) * Math.PI * 2 - Math.PI / 2;
      ctx.fillText(lbl.t, h24Cx + Math.cos(a) * (h24R * 0.72), h24Cy + Math.sin(a) * (h24R * 0.72));
    });
    const h24Val = nowDate.getHours() + nowDate.getMinutes() / 60;
    drawBluedHand(h24Cx, h24Cy, (h24Val / 24) * Math.PI * 2 - Math.PI / 2, h24R * 0.66, h24R * 0.2, w * 0.01);
    drawPinion(h24Cx, h24Cy, w * 0.012, "#243b94", "#a8b4db");

    // RIGHT SMALL SECONDS SUBDIAL (~4:30 o'clock) — THE STAR OF HISLON!
    const ssCx = cx + w * 0.09;
    const ssCy = cy + w * 0.115;
    const ssR = w * 0.125;

    ctx.beginPath();
    ctx.arc(ssCx, ssCy, ssR, 0, Math.PI * 2);
    const ssGrad = ctx.createRadialGradient(ssCx - ssR * 0.2, ssCy - ssR * 0.2, ssR * 0.08, ssCx, ssCy, ssR);
    ssGrad.addColorStop(0, "#f5f6f7");
    ssGrad.addColorStop(0.85, "#d8dbde");
    ssGrad.addColorStop(1, "#bfc4c9");
    ctx.fillStyle = ssGrad;
    ctx.fill();
    ctx.strokeStyle = "#8a8f96";
    ctx.lineWidth = Math.max(1.2, w * 0.004);
    ctx.stroke();

    // Countdown progress arc right around the RIGHT small seconds subdial!
    ctx.beginPath();
    ctx.arc(ssCx, ssCy, ssR + w * 0.012, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = Math.max(3, w * 0.012);
    ctx.lineCap = "round";
    ctx.stroke();

    // Target dots on small seconds subdial
    for (let s = 0; s < 60; s += prefs.mode) {
      const a = (s / 60) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath();
      ctx.arc(ssCx + Math.cos(a) * (ssR + w * 0.012), ssCy + Math.sin(a) * (ssR + w * 0.012), w * 0.009, 0, Math.PI * 2);
      ctx.fillStyle = isGo ? okColor : accentColor;
      ctx.fill();
    }

    // Small seconds ticks & numerals (60, 10, 20, 30, 40, 50)
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
      const isTen = i % 10 === 0;
      const isFive = i % 5 === 0;
      const inn = ssR * (isTen ? 0.78 : isFive ? 0.84 : 0.89);
      ctx.beginPath();
      ctx.moveTo(ssCx + Math.cos(a) * inn, ssCy + Math.sin(a) * inn);
      ctx.lineTo(ssCx + Math.cos(a) * (ssR * 0.96), ssCy + Math.sin(a) * (ssR * 0.96));
      ctx.strokeStyle = "#3a3e44";
      ctx.lineWidth = isTen ? w * 0.003 : w * 0.0016;
      ctx.stroke();

      if (isTen) {
        const label = i === 0 ? "60" : String(i);
        ctx.fillStyle = "#2b2f35";
        ctx.font = `700 ${Math.round(w * 0.02)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, ssCx + Math.cos(a) * (ssR * 0.62), ssCy + Math.sin(a) * (ssR * 0.62));
      }
    }

    // Open-Heart Window (~7:30 o'clock) with oscillating balance wheel!
    const ohCx = cx - w * 0.082;
    const ohCy = cy + w * 0.145;
    const ohR = w * 0.112;

    ctx.save();
    ctx.beginPath();
    ctx.arc(ohCx, ohCy, ohR, 0, Math.PI * 2);
    ctx.fillStyle = "#484c52";
    ctx.fill();
    ctx.clip();

    // Inner movement recess
    const ohGrad = ctx.createRadialGradient(ohCx, ohCy, ohR * 0.1, ohCx, ohCy, ohR);
    ohGrad.addColorStop(0, "#70747b");
    ohGrad.addColorStop(0.7, "#3a3d42");
    ohGrad.addColorStop(1, "#222428");
    ctx.fillStyle = ohGrad;
    ctx.fillRect(ohCx - ohR, ohCy - ohR, ohR * 2, ohR * 2);

    // Subtle copper/gold oscillating balance wheel (~3Hz automatic beat)
    const beatOsc = Math.sin((rawNowMs / 1000) * Math.PI * 6) * 0.55;
    ctx.save();
    ctx.translate(ohCx, ohCy);
    ctx.rotate(beatOsc);
    ctx.beginPath();
    ctx.arc(0, 0, ohR * 0.72, 0, Math.PI * 2);
    ctx.strokeStyle = "#b8905a";
    ctx.lineWidth = w * 0.011;
    ctx.stroke();
    // Balance spokes
    ctx.beginPath();
    ctx.moveTo(-ohR * 0.72, 0);
    ctx.lineTo(ohR * 0.72, 0);
    ctx.strokeStyle = "#a37b48";
    ctx.lineWidth = w * 0.006;
    ctx.stroke();
    ctx.restore();

    // Brushed steel balance bridge & ruby jewel
    ctx.beginPath();
    ctx.moveTo(ohCx - ohR * 0.25, ohCy - ohR);
    ctx.lineTo(ohCx + ohR * 0.85, ohCy + ohR * 0.35);
    ctx.strokeStyle = "#cfd3d8";
    ctx.lineWidth = w * 0.022;
    ctx.lineCap = "round";
    ctx.stroke();

    // Ruby jewel center
    ctx.beginPath();
    ctx.arc(ohCx, ohCy, w * 0.018, 0, Math.PI * 2);
    ctx.fillStyle = "#d9dadd";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ohCx, ohCy, w * 0.0095, 0, Math.PI * 2);
    ctx.fillStyle = "#c72c5e";
    ctx.fill();
    ctx.restore();

    // Polished open-heart rim
    ctx.beginPath();
    ctx.arc(ohCx, ohCy, ohR, 0, Math.PI * 2);
    ctx.strokeStyle = "#adb2b8";
    ctx.lineWidth = Math.max(2, w * 0.0065);
    ctx.stroke();

    // Small seconds blued steel hand (drawn after open heart so it overlaps cleanly like the real watch!)
    const secAngle = (secDisplay / 60) * Math.PI * 2 - Math.PI / 2;
    drawBluedHand(ssCx, ssCy, secAngle, ssR * 0.94, ssR * 0.22, w * 0.011);
    drawPinion(ssCx, ssCy, w * 0.012, "#243b94", "#a8b4db");

    // HISLON 1928 monogram & logo
    const logoY = cy - w * 0.145;
    // Simple crisp HH monogram
    ctx.strokeStyle = "#2b2f35";
    ctx.lineWidth = w * 0.008;
    const mh = w * 0.024;
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.02, logoY - mh);
    ctx.lineTo(cx - w * 0.02, logoY + mh * 0.2);
    ctx.moveTo(cx + w * 0.02, logoY - mh);
    ctx.lineTo(cx + w * 0.02, logoY + mh * 0.2);
    ctx.moveTo(cx - w * 0.032, logoY - mh * 0.4);
    ctx.lineTo(cx + w * 0.032, logoY - mh * 0.4);
    ctx.moveTo(cx, logoY - mh * 0.9);
    ctx.lineTo(cx, logoY + mh * 0.15);
    ctx.stroke();

    ctx.fillStyle = "#2b2f35";
    ctx.font = `700 ${Math.round(w * 0.04)}px Georgia, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("HISLON", cx, logoY + w * 0.036);
    ctx.font = `700 ${Math.round(w * 0.023)}px Georgia, serif`;
    ctx.fillStyle = "#484c52";
    ctx.fillText("1928", cx, logoY + w * 0.068);

    // SAPPHIRE text at 6 o'clock
    ctx.fillStyle = "#5b6066";
    ctx.font = `600 ${Math.round(w * 0.018)}px sans-serif`;
    ctx.fillText("SAPPHIRE", cx, cy + w * 0.365);

    // Main silver sword Hour & Minute hands
    const mins = nowDate.getMinutes() + nowDate.getSeconds() / 60;
    const hrs = (nowDate.getHours() % 12) + mins / 60;
    drawSilverSwordHand(cx, cy, (hrs / 12) * Math.PI * 2 - Math.PI / 2, w * 0.23, w * 0.04, w * 0.028);
    drawSilverSwordHand(cx, cy, (mins / 60) * Math.PI * 2 - Math.PI / 2, w * 0.33, w * 0.045, w * 0.022);
    drawPinion(cx, cy, w * 0.02, "#b7bcc2", "#ffffff");

    ctx.restore();
  }

  // =========================================================================
  // 3. KLASİK KRONOMETRE
  // =========================================================================
  function drawClassicDial(secDisplay, frac, isWarn, isGo) {
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const r = w * 0.455;

    ctx.clearRect(0, 0, w, h);

    const textColor = cssVar("--text");
    const mutedColor = cssVar("--text-muted");
    const accentColor = cssVar("--accent");
    const handRed = cssVar("--hand-red");
    const okColor = cssVar("--ok");
    const warnColor = cssVar("--warn");
    const ringColor = cssVar("--dial-ring");
    const faceColor = cssVar("--dial-face");

    const grad = ctx.createRadialGradient(cx, cy - r * 0.25, r * 0.1, cx, cy, r * 1.1);
    if (prefs.theme === "dark") {
      grad.addColorStop(0, "rgba(255,255,255,0.045)");
      grad.addColorStop(1, "rgba(0,0,0,0.28)");
    } else {
      grad.addColorStop(0, "rgba(255,255,255,0.6)");
      grad.addColorStop(1, "rgba(0,0,0,0.05)");
    }
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.07, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    const trackR = r * 0.96;
    const trackW = Math.max(4, w * 0.018);
    ctx.beginPath();
    ctx.arc(cx, cy, trackR, 0, Math.PI * 2);
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = trackW;
    ctx.stroke();

    const activeColor = isGo ? okColor : isWarn ? warnColor : accentColor;
    ctx.beginPath();
    ctx.arc(cx, cy, trackR, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = trackW;
    ctx.lineCap = "round";
    ctx.stroke();

    for (let s = 0; s < 60; s += prefs.mode) {
      const a = (s / 60) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * trackR, cy + Math.sin(a) * trackR, trackW * 0.72, 0, Math.PI * 2);
      ctx.fillStyle = isGo ? okColor : accentColor;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, w * 0.006);
      ctx.strokeStyle = faceColor;
      ctx.stroke();
    }

    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
      const isQuarter = i % 15 === 0;
      const isFive = i % 5 === 0;
      const outer = r * 0.885;
      const inner = isQuarter ? r * 0.755 : isFive ? r * 0.785 : r * 0.835;

      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
      ctx.strokeStyle = isQuarter ? accentColor : isFive ? textColor : mutedColor;
      ctx.globalAlpha = isFive ? 0.95 : 0.45;
      ctx.lineWidth = isQuarter ? w * 0.011 : isFive ? w * 0.0075 : w * 0.0038;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    ctx.fillStyle = textColor;
    ctx.font = `600 ${Math.round(w * 0.048)}px ${cssVar("--font-mono")}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const numR = r * 0.65;
    ctx.fillText("60", cx, cy - numR);
    ctx.fillText("15", cx + numR, cy);
    ctx.fillText("30", cx, cy + numR * 1.02);
    ctx.fillText("45", cx - numR, cy);

    const angle = (secDisplay / 60) * Math.PI * 2 - Math.PI / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(-r * 0.2, 0);
    ctx.lineTo(r * 0.84, 0);
    ctx.strokeStyle = handRed;
    ctx.lineWidth = Math.max(2.5, w * 0.009);
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(r * 0.6, 0, w * 0.016, 0, Math.PI * 2);
    ctx.fillStyle = handRed;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(r * 0.6, 0, w * 0.0085, 0, Math.PI * 2);
    ctx.fillStyle = "#fffaf0";
    ctx.fill();
    drawPinion(0, 0, w * 0.024, textColor, faceColor);
    ctx.restore();
  }

  // Main animation loop
  function frame() {
    const rawNowMs = Date.now();
    const rawNow = new Date(rawNowMs);

    const cueNowMs = rawNowMs - prefs.offsetMs;
    const cueDate = new Date(cueNowMs);

    const cueSec = cueDate.getSeconds();
    const cueMs = cueDate.getMilliseconds();
    const cueEpochSec = Math.floor(cueNowMs / 1000);

    const secFloat = cueSec + cueMs / 1000;
    const secDisplay = prefs.sweep ? secFloat : cueSec;

    const secInWindow = cueSec % prefs.mode;
    const remainingFloat = prefs.mode - (secInWindow + cueMs / 1000);
    const remainingWhole = Math.ceil(remainingFloat);
    const displayCountdown = remainingWhole === prefs.mode && cueMs < 140 ? 0 : remainingWhole;

    const rawEpochSec = Math.floor(rawNowMs / 1000);
    const rawSecInWindow = rawNow.getSeconds() % prefs.mode;
    const nextTargetMs = (rawEpochSec + (prefs.mode - rawSecInWindow)) * 1000;
    const targetDate = new Date(
      rawSecInWindow === 0 && rawNow.getMilliseconds() < 800
        ? rawEpochSec * 1000
        : nextTargetMs
    );

    if (cueEpochSec !== lastCueEpochSec) {
      lastCueEpochSec = cueEpochSec;
      if (secInWindow === 0) {
        flashUntil = rawNowMs + 750;
        playPip(true);
        triggerPulse();
        if (vibeEnabled && canVibrate) navigator.vibrate([190, 40, 90]);
      } else if (remainingWhole <= 5 && remainingWhole >= 1) {
        playPip(false);
        if (vibeEnabled && canVibrate && remainingWhole <= 3) navigator.vibrate(35);
      }
    }

    const isGo = rawNowMs < flashUntil;
    const isWarn = !isGo && displayCountdown <= 5;
    const frac = isGo ? 1 : 1 - Math.min(1, Math.max(0, remainingFloat / prefs.mode));

    if (prefs.watch === "orient") {
      drawOrientDial(rawNow, secDisplay, frac, isWarn, isGo);
    } else if (prefs.watch === "hislon") {
      drawHislonDial(rawNow, rawNowMs, secDisplay, frac, isWarn, isGo);
    } else {
      drawClassicDial(secDisplay, frac, isWarn, isGo);
    }

    const tenth = Math.floor(rawNow.getMilliseconds() / 100);
    nowTime.innerHTML = `${formatHMS(rawNow)}<span class="tenth">.${tenth}</span>`;
    targetTime.textContent = formatHMS(targetDate);

    const cdText = isGo ? "0" : String(displayCountdown);
    countdownNum.textContent = cdText;
    countdownNum.classList.toggle("go", isGo);
    countdownNum.classList.toggle("warn", isWarn);

    panelCountdown.innerHTML = `${cdText} <small>sn</small>`;
    panelCountdown.classList.toggle("go", isGo);
    panelCountdown.classList.toggle("warn", isWarn);

    statusChip.classList.toggle("go", isGo);
    statusChip.classList.toggle("warn", isWarn);
    if (isGo) {
      statusChip.textContent = "ŞİMDİ İTİN!";
    } else if (isWarn) {
      statusChip.textContent = "Hazırlanın…";
    } else {
      statusChip.textContent = `Hedef :${pad2(targetDate.getSeconds())}`;
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
