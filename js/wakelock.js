// Screen Wake Lock API. The browser drops the lock whenever the page is hidden,
// so we take it again each time the page becomes visible.
export class ScreenAwake {
  constructor(onChange) {
    this.onChange = onChange;
    this.wanted = false;
    this.lock = null;
    document.addEventListener("visibilitychange", () => {
      if (this.wanted && document.visibilityState === "visible") this.acquire();
    });
  }

  get supported() {
    return "wakeLock" in navigator;
  }

  async enable() {
    this.wanted = true;
    await this.acquire();
  }

  async acquire() {
    if (!this.supported) return this.onChange("unsupported");
    if (this.lock) return;
    try {
      const lock = await navigator.wakeLock.request("screen");
      this.lock = lock;
      lock.addEventListener("release", () => {
        if (this.lock === lock) this.lock = null;
        this.onChange("off");
      });
      this.onChange("on");
    } catch (e) {
      console.warn("Wake lock failed", e);
      this.onChange("error");
    }
  }

  async disable() {
    this.wanted = false;
    const lock = this.lock;
    this.lock = null;
    try { await lock?.release(); } catch { /* already released */ }
    this.onChange("off");
  }
}
