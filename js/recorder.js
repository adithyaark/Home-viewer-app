// Records a MediaStream with the browser's MediaRecorder and offers the result as a download.
// The recording is held in memory until it stops, so length is capped (maxMinutes).
import { timestamp } from "./util.js";

const CANDIDATE_TYPES = [
  "video/mp4;codecs=avc1",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4",
];

export class Recorder {
  constructor({ getStream, prefix, bitsPerSecond, maxMinutes = 20, linksEl, onChange }) {
    Object.assign(this, { getStream, prefix, bitsPerSecond, maxMinutes, linksEl, onChange });
    this.mr = null;
    this.chunks = [];
    this.ticker = null;
  }

  static get supported() {
    return typeof window.MediaRecorder === "function";
  }

  static pickType() {
    if (typeof MediaRecorder.isTypeSupported !== "function") return "";
    return CANDIDATE_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  }

  get active() {
    return this.mr?.state === "recording";
  }

  get elapsed() {
    return this.active ? Math.floor((Date.now() - this.startedAt) / 1000) : 0;
  }

  start() {
    const stream = this.getStream();
    if (!stream || !stream.getVideoTracks().some((t) => t.readyState === "live")) {
      throw new Error("No live video to record yet.");
    }
    const opts = {};
    const type = Recorder.pickType();
    if (type) opts.mimeType = type;
    if (this.bitsPerSecond) opts.videoBitsPerSecond = this.bitsPerSecond;

    const mr = new MediaRecorder(stream, opts);
    this.chunks = [];
    mr.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    mr.onstop = () => this.save(mr);
    mr.onerror = (e) => console.warn("Recorder error", e);
    mr.start(1000); // hand over data every second
    this.mr = mr;
    this.startedAt = Date.now();
    this.limit = setTimeout(() => this.stop(), this.maxMinutes * 60 * 1000);
    this.ticker = setInterval(() => this.onChange?.(), 1000);
    this.onChange?.();
  }

  stop() {
    clearTimeout(this.limit);
    if (this.mr && this.mr.state !== "inactive") this.mr.stop();
  }

  save(mr) {
    clearInterval(this.ticker);
    const chunks = this.chunks;
    this.chunks = [];
    this.onChange?.();
    if (!chunks.length) return;
    const type = mr.mimeType || chunks[0].type || "video/webm";
    const blob = new Blob(chunks, { type });
    const ext = type.includes("mp4") ? "mp4" : "webm";
    const name = `${this.prefix}-${timestamp()}.${ext}`;
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.textContent = `⬇ Save ${name} (${(blob.size / 1048576).toFixed(1)} MB)`;
    this.linksEl.prepend(a);
    // Keep only the 3 newest recordings in memory.
    const links = this.linksEl.querySelectorAll("a");
    for (let i = 3; i < links.length; i++) {
      URL.revokeObjectURL(links[i].href);
      links[i].remove();
    }
    a.click(); // try to download straight away; the link stays as a fallback
  }
}
