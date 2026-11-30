// advanim-progress.js — progress bar riêng của trang Advanced Animation
// (DOM). Bar + % + tên bước + thời gian đã chạy + ETA CHỈ khi đo được
// (không bịa ETA) + nút Hủy. Không dùng js/progress-bar.js của builder khác.
export class AdvProgress {
  constructor(container) {
    this.root = document.createElement('div');
    this.root.className = 'aa-progress';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="aa-progress-top">
        <span class="aa-prog-label">Sẵn sàng</span>
        <span class="aa-prog-pct">0%</span>
      </div>
      <div class="aa-progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
        <div class="aa-prog-fill"></div>
      </div>
      <div class="aa-progress-meta">
        <span class="aa-prog-elapsed">0.0 s</span>
        <span class="aa-prog-eta"></span>
        <button class="aa-prog-cancel" disabled>Hủy</button>
      </div>`;
    container.appendChild(this.root);
    this.labelEl = this.root.querySelector('.aa-prog-label');
    this.pctEl = this.root.querySelector('.aa-prog-pct');
    this.fillEl = this.root.querySelector('.aa-prog-fill');
    this.elapsedEl = this.root.querySelector('.aa-prog-elapsed');
    this.etaEl = this.root.querySelector('.aa-prog-eta');
    this.cancelBtn = this.root.querySelector('.aa-prog-cancel');
    this.cancelled = false;
    this.startedAt = 0;
    this.timer = null;
    this.onCancel = null;
    this.cancelBtn.addEventListener('click', () => {
      this.cancelled = true;
      this.cancelBtn.disabled = true;
      this.setLabel('Đã hủy — đang dừng sạch…');
      if (this.onCancel) this.onCancel();
    });
  }
  start(label, { cancellable = true } = {}) {
    this.root.hidden = false;
    this.cancelled = false;
    this.startedAt = performance.now();
    this.set(0);
    this.setLabel(label || 'Đang chạy…');
    this.etaEl.textContent = '';
    this.cancelBtn.disabled = !cancellable;
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const s = (performance.now() - this.startedAt) / 1000;
      this.elapsedEl.textContent = `${s.toFixed(1)} s`;
    }, 100);
  }
  setLabel(text) { this.labelEl.textContent = text; }
  // frac 0..1. etaSec: null = không đo được -> không hiện ETA (không bịa).
  set(frac, etaSec = null) {
    const p = Math.max(0, Math.min(1, frac));
    this.pctEl.textContent = `${Math.round(p * 100)}%`;
    this.fillEl.style.width = `${p * 100}%`;
    this.root.querySelector('.aa-progress-bar').setAttribute('aria-valuenow', String(Math.round(p * 100)));
    if (etaSec != null && etaSec > 0 && p > 0.02) {
      this.etaEl.textContent = `còn ~${etaSec < 60 ? Math.ceil(etaSec) + ' s' : (etaSec / 60).toFixed(1) + ' phút'}`;
    } else {
      this.etaEl.textContent = '';
    }
  }
  step(name, frac, etaSec = null) { this.setLabel(name); this.set(frac, etaSec); }
  finish(msg) {
    this.set(1);
    this.setLabel(msg || 'Xong.');
    this.cancelBtn.disabled = true;
    clearInterval(this.timer);
    const s = (performance.now() - this.startedAt) / 1000;
    this.elapsedEl.textContent = `Xong trong ${s.toFixed(1)} s`;
    this.etaEl.textContent = '';
  }
  hide() { clearInterval(this.timer); this.root.hidden = true; }
}
