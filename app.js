(function () {
  "use strict";

  const STORAGE_KEY = "saat_ayarlayici_prefs_v1";

  const defaults = {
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
  const countdownNum = document.getElementById("countdownNum");
  const nowTime = document.getElementById("nowTime");
  const targetTime = document.getElementById("targetTime");
  const statusChip = document.getElementById("statusChip");
  const goPulse = document.getElementById("goPulse");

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
    const size = Math.max(200, Math.round(rect.width * dpr));
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = size;
      canvas.height = size;
    }
  }
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();

  function drawDial(secDisplay, frac, isWarn, isGo) {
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

    // Subtle radial dial depth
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

    // Progress ring track
    const trackR = r * 0.96;
    const trackW = Math.max(4, w * 0.018);
    ctx.beginPath();
    ctx.arc(cx, cy, trackR, 0, Math.PI * 2);
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = trackW;
    ctx.stroke();

    // Active progress arc approaching target
    const activeColor = isGo ? okColor : isWarn ? warnColor : accentColor;
    ctx.beginPath();
    ctx.arc(cx, cy, trackR, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = trackW;
    ctx.lineCap = "round";
    ctx.stroke();

    // Target pips on the bezel
    for (let s = 0; s < 60; s += prefs.mode) {
      const a = (s / 60) * Math.PI * 2 - Math.PI / 2;
      const tx = cx + Math.cos(a) * trackR;
      const ty = cy + Math.sin(a) * trackR;
      ctx.beginPath();
      ctx.arc(tx, ty, trackW * 0.72, 0, Math.PI * 2);
      ctx.fillStyle = isGo ? okColor : accentColor;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, w * 0.006);
      ctx.strokeStyle = faceColor;
      ctx.stroke();
    }

    // 60 tick marks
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
      ctx.lineCap = "butt";
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Quarter numerals (60, 15, 30, 45)
    ctx.fillStyle = textColor;
    ctx.font = `600 ${Math.round(w * 0.048)}px ${cssVar("--font-mono")}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const numR = r * 0.65;
    ctx.fillText("60", cx, cy - numR);
    ctx.fillText("15", cx + numR, cy);
    ctx.fillText("30", cx, cy + numR * 1.02);
    ctx.fillText("45", cx - numR, cy);

    // Second hand
    const angle = (secDisplay / 60) * Math.PI * 2 - Math.PI / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    // Counterweight
    ctx.beginPath();
    ctx.moveTo(-r * 0.2, 0);
    ctx.lineTo(r * 0.84, 0);
    ctx.strokeStyle = handRed;
    ctx.lineWidth = Math.max(2.5, w * 0.009);
    ctx.lineCap = "round";
    ctx.stroke();

    // Small luminous lollipop near tip
    ctx.beginPath();
    ctx.arc(r * 0.6, 0, w * 0.016, 0, Math.PI * 2);
    ctx.fillStyle = handRed;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(r * 0.6, 0, w * 0.0085, 0, Math.PI * 2);
    ctx.fillStyle = "#fffaf0";
    ctx.fill();

    // Center pinion
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.024, 0, Math.PI * 2);
    ctx.fillStyle = textColor;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.01, 0, Math.PI * 2);
    ctx.fillStyle = faceColor;
    ctx.fill();

    ctx.restore();
  }

  // Main animation loop
  function frame() {
    const rawNowMs = Date.now();
    const rawNow = new Date(rawNowMs);

    // Adjusted time for audio/haptic/visual cue (negative offsetMs fires earlier)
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

    // Target timestamp shown to the user (real device clock time)
    const rawEpochSec = Math.floor(rawNowMs / 1000);
    const rawSecInWindow = rawNow.getSeconds() % prefs.mode;
    const nextTargetMs = (rawEpochSec + (prefs.mode - rawSecInWindow)) * 1000;
    const targetDate = new Date(
      rawSecInWindow === 0 && rawNow.getMilliseconds() < 800
        ? rawEpochSec * 1000
        : nextTargetMs
    );

    // Fire cue exactly once per second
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

    // Progress fraction (0 -> 1)
    const frac = isGo ? 1 : 1 - Math.min(1, Math.max(0, remainingFloat / prefs.mode));

    drawDial(secDisplay, frac, isWarn, isGo);

    // Update text readouts
    const tenth = Math.floor(rawNow.getMilliseconds() / 100);
    nowTime.innerHTML = `${formatHMS(rawNow)}<span class="tenth">.${tenth}</span>`;
    targetTime.textContent = formatHMS(targetDate);

    countdownNum.textContent = isGo ? "0" : String(displayCountdown);
    countdownNum.classList.toggle("go", isGo);
    countdownNum.classList.toggle("warn", isWarn);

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
