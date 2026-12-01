// progress-bar.js — shared progress-bar component for the Auto Gen suite
// AND the retrofit of the already-pushed buttons (Auto Rig, Bind, AccuRIG
// wizard, Test Rig, Auto Gen rig). Pure math is exported for Node tests;
// the ProgressBar class is a thin DOM helper (it only needs
// doc.createElement + appendChild + classList + style + textContent, so
// tests can pass a fake document).
//
// Honesty contract:
// - The % shown is ALWAYS a real measured fraction (steps done / total
//   steps, poses done / 14, LOD levels done / 8, skin verts done / total
//   verts) at the moment setProgress is called. The bar never invents an
//   intermediate value: for a synchronous chunk it shows the last real
//   state before the chunk and the real state after it.
// - ETA is shown ONLY when a rate is measurable (done >= 1 and elapsed >
//   0): ETA = elapsed * (total - done) / done. With done == 0 the ETA
//   field shows nothing (never a fabricated guess). Per-step durations
//   vary, so the ETA is labelled an estimate.
// - Cancel stops the pipeline CLEANLY between steps (the caller checks
//   signal.aborted between steps; already-finished steps stay applied).

export function clampPercent(v) {
  if (!isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

// Remaining time in ms, or null when no rate is measurable yet.
export function computeETA({ elapsedMs, done, total }) {
  if (!elapsedMs || elapsedMs <= 0 || !done || done <= 0 || !total || total <= 0) return null;
  if (done >= total) return 0;
  const rate = done / elapsedMs; // units per ms
  if (!rate || !isFinite(rate)) return null;
  return Math.round((total - done) / rate);
}

export function formatDuration(ms) {
  if (ms == null || !isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return `${m} ph ${String(s % 60).padStart(2, '0')} s`;
}

export function formatClock(ms) {
  if (ms == null || !isFinite(ms) || ms < 0) return '—';
  return formatDuration(ms);
}

export class ProgressBar {
  // container: DOM element the bar is appended to.
  // opts: { label, cancellable, onCancel, showETA, doc, tickMs }
  constructor(container, opts = {}) {
    const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    if (!doc) throw new Error('ProgressBar needs a document');
    if (!container) throw new Error('ProgressBar needs a container element');
    this.doc = doc;
    this.container = container;
    this.showETA = opts.showETA !== false;
    this.cancellable = !!opts.cancellable;
    this.onCancel = typeof opts.onCancel === 'function' ? opts.onCancel : null;
    this.startedAt = Date.now();
    this.done = 0;
    this.total = 0;
    this.cancelled = false;
    this.finished = false;
    this._timer = null;
    this._tickMs = opts.tickMs || 250;
    // The bar owns its AbortController: cancel() aborts it, and reset()
    // (called by start()) creates a FRESH controller + signal, so a bar
    // reused for a second run never inherits the first run's abort.
    // (2026-11-30: without this, a re-run after a cancel threw
    // "cancelled" instantly — the signal stayed aborted forever.)
    this._controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    this.signal = this._controller ? this._controller.signal : null;
    // Display strings: callers pass localized texts via opts.texts (see
    // js/i18n.js pb* keys). Defaults are English so the helper works
    // standalone (Node tests, no dictionary).
    this._texts = {
      cancelBtn: 'Cancel',
      running: (d) => `Running ${d}`,
      done: (d) => `Done in ${d}`,
      stopped: (d) => `Stopped after ${d}`,
      cancelledLabel: 'Cancelled',
      cancelledAfter: (d) => `Cancelled after ${d}`,
      almostDone: 'Almost done',
      remaining: (d) => `~${d} left (estimate)`,
      ...(opts.texts || {}),
    };

    const el = (tag, cls) => {
      const n = doc.createElement(tag);
      if (cls) n.className = cls;
      return n;
    };
    this.root = el('div', 'autogen-progress');
    const top = el('div', 'apb-top');
    this.labelEl = el('span', 'apb-label');
    this.pctEl = el('span', 'apb-pct');
    top.appendChild(this.labelEl);
    top.appendChild(this.pctEl);
    this.track = el('div', 'apb-track');
    this.fill = el('div', 'apb-fill');
    this.track.appendChild(this.fill);
    const meta = el('div', 'apb-meta');
    this.timeEl = el('span', 'apb-time');
    this.etaEl = el('span', 'apb-eta');
    meta.appendChild(this.timeEl);
    meta.appendChild(this.etaEl);
    if (this.cancellable) {
      this.cancelBtn = el('button', 'apb-cancel');
      this.cancelBtn.type = 'button';
      this.cancelBtn.textContent = this._texts.cancelBtn;
      this.cancelBtn.addEventListener('click', () => this.cancel());
      meta.appendChild(this.cancelBtn);
    }
    this.root.appendChild(top);
    this.root.appendChild(this.track);
    this.root.appendChild(meta);
    container.appendChild(this.root);

    this.setLabel(opts.label || '');
    this.setProgress(0, 0);
    this._startTimer(opts.tickMs || 250);
  }

  _elapsed() { return Date.now() - this.startedAt; }

  _startTimer(tickMs) {
    this._stopTimer();
    this._timer = setInterval(() => this._tick(), tickMs);
    if (this._timer && typeof this._timer.unref === 'function') this._timer.unref();
  }

  _stopTimer() {
    if (this._timer != null) { clearInterval(this._timer); this._timer = null; }
  }

  _tick() {
    if (this.finished) return;
    this.timeEl.textContent = this._texts.running(formatDuration(this._elapsed()));
    if (this.showETA) {
      const eta = computeETA({ elapsedMs: this._elapsed(), done: this.done, total: this.total });
      this.etaEl.textContent = eta == null ? '' : eta === 0 ? this._texts.almostDone : this._texts.remaining(formatDuration(eta));
    }
  }

  setLabel(label) {
    this.labelEl.textContent = label || '';
    // BOSS1-AUTOGEN-APPLY (lỗi 14): the label is CSS-truncated with an
    // ellipsis (see .apb-label), so a long fail message ("1 error(s) — …")
    // hides the real reason — keep the full text as the hover title.
    this.labelEl.title = label || '';
    return this;
  }

  // done/total are REAL measured counts. label overrides the step label.
  setProgress(done, total, label) {
    if (this.finished || this.cancelled) return this;
    this.done = done;
    this.total = total;
    const pct = total > 0 ? clampPercent((done / total) * 100) : 0;
    this.fill.style.width = `${pct.toFixed(1)}%`;
    this.pctEl.textContent = total > 0 ? `${Math.round(pct)}%` : '…%';
    if (label !== undefined) this.setLabel(label);
    this._tick();
    return this;
  }

  setStep(label) { return this.setLabel(label); }

  // Reset for a new run on the same bar (avoids destroy + recreate).
  reset() {
    this.finished = false;
    this.cancelled = false;
    this.startedAt = Date.now();
    this.done = 0;
    this.total = 0;
    // Fresh abort signal for the new run (see constructor note).
    this._controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    this.signal = this._controller ? this._controller.signal : null;
    if (this.root && this.root.classList) this.root.classList.remove('done', 'failed', 'cancelled');
    if (this.cancelBtn) this.cancelBtn.disabled = false;
    this._startTimer(this._tickMs);
    return this;
  }

  // Begin a run: reset, reveal the bar (callers may keep the container
  // hidden until the first run), and paint 0%.
  start(total, label) {
    this.reset();
    if (this.container && this.container.style) this.container.style.display = '';
    return this.setProgress(0, total, label);
  }

  complete(label) {
    if (this.finished) return this;
    // Update the display FIRST (setProgress refuses once finished).
    if (this.total > 0) this.setProgress(this.total, this.total, label);
    else { this.fill.style.width = '100%'; this.pctEl.textContent = '100%'; if (label !== undefined) this.setLabel(label); }
    this.finished = true;
    this._stopTimer();
    this.timeEl.textContent = this._texts.done(formatDuration(this._elapsed()));
    this.etaEl.textContent = '';
    if (this.cancelBtn) this.cancelBtn.disabled = true;
    if (this.root.classList) this.root.classList.add('done');
    return this;
  }

  fail(message) {
    if (this.finished) return this;
    this.finished = true;
    this._stopTimer();
    if (message !== undefined) this.setLabel(message);
    this.timeEl.textContent = this._texts.stopped(formatDuration(this._elapsed()));
    this.etaEl.textContent = '';
    if (this.cancelBtn) this.cancelBtn.disabled = true;
    if (this.root.classList) this.root.classList.add('failed');
    return this;
  }

  // Called by the Cancel button (or the caller). Marks the bar cancelled
  // and notifies the pipeline through onCancel — the pipeline itself
  // checks its AbortSignal between steps and stops cleanly there.
  cancel() {
    if (this.finished || this.cancelled) return this;
    this.cancelled = true;
    this._stopTimer();
    if (this._controller) this._controller.abort();
    this.setLabel(this._texts.cancelledLabel);
    this.timeEl.textContent = this._texts.cancelledAfter(formatDuration(this._elapsed()));
    this.etaEl.textContent = '';
    if (this.cancelBtn) this.cancelBtn.disabled = true;
    if (this.root.classList) this.root.classList.add('cancelled');
    if (this.onCancel) this.onCancel();
    return this;
  }

  destroy() {
    this._stopTimer();
    if (this.root && typeof this.root.remove === 'function') this.root.remove();
    else if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
  }
}

// Small helper for callers that only need the bar for a whole pipeline:
// creates the bar, returns {bar, controller, signal}. controller/signal
// are live getters on the bar, so they always reflect the CURRENT run —
// start()/reset() refreshes the signal, and a re-run after a cancel gets
// a fresh un-aborted signal. Callers must read w.signal per run (never
// cache it across runs); destructuring once is fine for a single run.
export function createPipelineBar(container, opts = {}) {
  const bar = new ProgressBar(container, {
    ...opts,
    cancellable: true,
    onCancel: () => { if (opts.onCancel) opts.onCancel(); },
  });
  return {
    bar,
    get controller() { return bar._controller; },
    get signal() { return bar.signal; },
  };
}
