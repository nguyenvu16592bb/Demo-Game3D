// arp-progress.js — progress bar riêng của trang Blender Addons (DOM).
// Bar + % + tên bước + thời gian đã chạy + ETA CHỈ khi đo được (không bịa
// ETA) + nút Hủy. Không dùng progress bar của builder khác.
export class ArpProgress {
  constructor(container) {
    this.root = document.createElement('div');
    this.root.className = 'ba-progress';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="ba-progress-top">
        <span class="ba-prog-label">Sẵn sàng</span>
        <span class="ba-prog-pct">0%</span>
      </div>
      <div class="ba-progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
        <div class="ba-prog-fill"></div>
      </div>
      <div class="ba-progress-meta">
        <span class="ba-prog-elapsed">0.0 s</span>
        <span class="ba-prog-eta"></span>
        <button class="ba-prog-cancel" disabled>Hủy</button>
      </div>`;
    container.appendChild(this.root);
    this.labelEl = this.root.querySelector('.ba-prog-label');
    this.pctEl = this.root.querySelector('.ba-prog-pct');
    this.fillEl = this.root.querySelector('.ba-prog-fill');
    this.elapsedEl = this.root.querySelector('.ba-prog-elapsed');
    this.etaEl = this.root.querySelector('.ba-prog-eta');
    this.cancelBtn = this.root.querySelector('.ba-prog-cancel');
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
    this.cancelled = false;
    this.startedAt = performance.now();
    this.root.hidden = false;
    this.cancelBtn.disabled = !cancellable;
    this.setLabel(label);
    this.setPct(0);
    this.etaEl.textContent = '';
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const el = (performance.now() - this.startedAt) / 1000;
      this.elapsedEl.textContent = el.toFixed(1) + ' s';
    }, 100);
  }
  setLabel(t) { this.labelEl.textContent = t; }
  setPct(p) {
    const v = Math.max(0, Math.min(100, Math.round(p)));
    this.pctEl.textContent = v + '%';
    this.fillEl.style.width = v + '%';
    this.root.querySelector('.ba-progress-bar').setAttribute('aria-valuenow', String(v));
  }
  step(label, frac) { this.setLabel(label); this.setPct(frac * 100); }
  setEta(text) { this.etaEl.textContent = text; }
  finish(label) {
    clearInterval(this.timer);
    this.setLabel(label);
    this.setPct(100);
    this.cancelBtn.disabled = true;
    const el = (performance.now() - this.startedAt) / 1000;
    this.elapsedEl.textContent = el.toFixed(1) + ' s';
  }
  hide() { this.root.hidden = true; }
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
