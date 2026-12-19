/*
 * Background music: "B.O.R (Birth.Of.Rat) - Cube [Demo]" by JOK.
 * Loops, owns the #music-btn button, and picks up where it left off
 * when you move between pages (position kept in sessionStorage).
 */
(function () {
  const SRC = "audio/bor-cube.m4a";
  const KEY = "budapest-2026-music";

  const audio = new Audio(SRC);
  audio.loop = true;
  audio.preload = "auto";
  audio.volume = 0.6;

  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch (e) { /* ignore */ }
  if (saved.t) audio.currentTime = saved.t;

  const btn = () => document.getElementById("music-btn");
  const label = () => document.getElementById("music-label");

  function sync() {
    const on = !audio.paused;
    if (btn()) btn().setAttribute("aria-pressed", String(on));
    if (label()) label().textContent = on ? "Stop music" : "Play music";
  }

  function remember() {
    sessionStorage.setItem(KEY, JSON.stringify({ t: audio.currentTime, on: !audio.paused }));
  }

  function play() { return audio.play().then(sync, sync); }
  function stop() { audio.pause(); sync(); remember(); }

  audio.addEventListener("play", sync);
  audio.addEventListener("pause", sync);
  window.addEventListener("pagehide", remember);
  // the phone may pause audio while the page is in the background: keep the button honest
  window.addEventListener("pageshow", sync);
  document.addEventListener("visibilitychange", sync);

  document.addEventListener("DOMContentLoaded", () => {
    const b = btn();
    if (b) b.addEventListener("click", () => (audio.paused ? play() : stop()));
    sync();
    // Was playing on the previous page: try to resume. If the browser blocks
    // autoplay, resume on the first tap anywhere instead.
    if (saved.on) {
      audio.play().then(sync).catch(() => {
        const resume = (e) => {
          if (e.target.closest && e.target.closest("#music-btn")) return; // button handles itself
          play();
        };
        document.addEventListener("pointerdown", resume, { once: true, capture: true });
      });
    }
  });

  window.XmasMusic = {
    play,
    stop,
    toggle() { audio.paused ? play() : stop(); return !audio.paused; },
    get playing() { return !audio.paused; },
  };
})();
