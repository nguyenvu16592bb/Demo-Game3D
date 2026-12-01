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
      // ADVANIM-FIX g4: Hủy phải dừng thật timer đo thời gian, không chỉ
      // đặt cờ — timer cũ chạy tiếp tới khi finish() được gọi.
      clearInterval(this.timer);
      this.timer = null;
      if (this.onCancel) this.onCancel();
    });
  }
  start(label, { cancellable = true } = {}) {
    this.root.hidden = false;
    this.cancelled = false;
    this.startedAt = performance.now();
    this.set(0);
    this.setLabel(label || 'Đang chạy…');
    // ADVANIM-FIX g2: start() phải reset nhãn elapsed — lần chạy trước
    // finish('Xong trong 10.0 s') để lại nhãn cũ tới tick 100 ms đầu.
    this.elapsedEl.textContent = '0.0 s';
    this.etaEl.textContent = '';
    this.cancelBtn.disabled = !cancellable;
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const s = (performance.now() - this.startedAt) / 1000;
      this.elapsedEl.textContent = `${s.toFixed(1)} s`;
    }, 100);
  }
  setLabel(text) { this.labelEl.textContent = text; }
  // frac 0..1. etaSec: null = tự tính từ tốc độ đo được (frac / thời gian
  // đã chạy); không tính được (frac <= 0.02 hoặc chưa chạy) -> không hiện
  // ETA, chỉ hiện thời gian đã chạy (không bịa ETA).
  set(frac, etaSec = null) {
    const p = Math.max(0, Math.min(1, frac));
    this.pctEl.textContent = `${Math.round(p * 100)}%`;
    this.fillEl.style.width = `${p * 100}%`;
    this.root.querySelector('.aa-progress-bar').setAttribute('aria-valuenow', String(Math.round(p * 100)));
    let eta = etaSec;
    if (eta == null && p > 0.02) {
      const elapsed = (performance.now() - this.startedAt) / 1000;
      if (elapsed > 0) eta = elapsed * (1 - p) / p;
    }
    if (eta != null && eta > 0 && p > 0.02) {
      this.etaEl.textContent = `còn ~${eta < 60 ? Math.ceil(eta) + ' s' : (eta / 60).toFixed(1) + ' phút'}`;
    } else {
      this.etaEl.textContent = '';
    }
  }
  step(name, frac, etaSec = null) { this.setLabel(name); this.set(frac, etaSec); }
  // ADVANIM-FIX g3: finish('Lỗi…') / finish('Đã hủy…') KHÔNG được vẽ
  // 100% — thanh đầy gây hiểu lầm "xong" trong khi bước đó lỗi/hủy.
  // Chỉ finish thành công mới set(1); lỗi/hủy giữ đúng % lúc dừng.
  // Nhận diện lỗi/hủy bằng thông điệp (mọi lời gọi lỗi của trang này
  // đều bắt đầu bằng 'Lỗi' hoặc 'Đã hủy').
  finish(msg) {
    const m = msg || 'Xong.';
    const isError = /lỗi|đã hủy|hủy|không .* được|failed|error/i.test(m);
    if (!isError) this.set(1);
    this.setLabel(m);
    this.cancelBtn.disabled = true;
    clearInterval(this.timer);
    this.timer = null;
    const s = (performance.now() - this.startedAt) / 1000;
    this.elapsedEl.textContent = isError ? `${s.toFixed(1)} s` : `Xong trong ${s.toFixed(1)} s`;
    this.etaEl.textContent = '';
  }
  hide() { clearInterval(this.timer); this.timer = null; this.root.hidden = true; }
}
