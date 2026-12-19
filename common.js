/*
 * Shared helpers for both pages.
 *
 * Pub.load / Pub.save   - progress in localStorage. Always load fresh right before
 *                         changing anything: a page restored from the browser's
 *                         back/forward cache (or another open tab) can hold an
 *                         old copy, and saving that copy would wipe newer progress.
 * Pub.onReturn(fn)      - run fn whenever the user comes back to this page.
 * Pub.confirm / prompt  - in-page dialogs. Native confirm()/prompt() get silently
 *                         blocked by some phone browsers and in-app browsers
 *                         (especially after the page was in the background), which
 *                         made buttons look dead.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "budapest-2026-12-pubs";

  function load() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) { /* ignore */ }
    if (!s || !Array.isArray(s.visits)) s = { name: "", visits: [] };
    if (!s.bonus || typeof s.bonus !== "object") s.bonus = {};
    return s;
  }

  function save(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function onReturn(fn) {
    window.addEventListener("pageshow", (e) => { if (e.persisted) fn(); });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") fn(); });
    window.addEventListener("focus", fn);
    window.addEventListener("storage", (e) => { if (e.key === STORAGE_KEY || e.key === null) fn(); });
  }

  // ---------------- In-page dialog ----------------
  let open = null;

  function dialog({ message, okLabel = "OK", cancelLabel = "Cancel", input = false, value = "" }) {
    if (open) open.close(null); // only one at a time
    return new Promise((resolve) => {
      const backdrop = document.createElement("div");
      backdrop.className = "dlg-backdrop";
      backdrop.innerHTML = `
        <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-msg">
          <p id="dlg-msg" class="dlg-msg"></p>
          ${input ? '<input class="dlg-input" type="text" maxlength="24" autocomplete="off">' : ""}
          <div class="dlg-actions">
            <button type="button" class="dlg-cancel"></button>
            <button type="button" class="dlg-ok"></button>
          </div>
        </div>`;
      backdrop.querySelector(".dlg-msg").textContent = message;
      backdrop.querySelector(".dlg-ok").textContent = okLabel;
      backdrop.querySelector(".dlg-cancel").textContent = cancelLabel;
      const field = backdrop.querySelector(".dlg-input");
      if (field) field.value = value;

      const prevFocus = document.activeElement;
      function close(result) {
        document.removeEventListener("keydown", onKey, true);
        backdrop.remove();
        open = null;
        if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true });
        resolve(result);
      }
      const ok = () => close(input ? field.value : true);
      const cancel = () => close(input ? null : false);
      function onKey(e) {
        if (e.key === "Escape") { e.preventDefault(); cancel(); }
        else if (e.key === "Enter") { e.preventDefault(); ok(); }
      }

      backdrop.querySelector(".dlg-ok").addEventListener("click", ok);
      backdrop.querySelector(".dlg-cancel").addEventListener("click", cancel);
      backdrop.addEventListener("click", (e) => { if (e.target === backdrop) cancel(); });
      document.addEventListener("keydown", onKey, true);

      document.body.appendChild(backdrop);
      open = { close };
      (field || backdrop.querySelector(".dlg-ok")).focus({ preventScroll: true });
      if (field) field.select();
    });
  }

  window.Pub = {
    load,
    save,
    onReturn,
    confirm: (message, okLabel) => dialog({ message, okLabel }),
    prompt: (message, value) => dialog({ message, input: true, value, okLabel: "Save" }),
  };
})();
