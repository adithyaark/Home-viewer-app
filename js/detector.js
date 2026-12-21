const TFJS_URL = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js";
const COCO_URL = "https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js";

function loadScript(url) {
  if (document.querySelector(`script[src="${url}"]`)) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load ${url}`));
    document.head.append(script);
  });
}

export class HumanDetector {
  constructor({ video, onPerson, onStatus }) {
    this.video = video;
    this.onPerson = onPerson;
    this.onStatus = onStatus;
    this.model = null;
    this.active = false;
    this.timer = null;
    this.lastBox = null;
    this.lastPersonAt = 0;
  }

  async start() {
    if (this.active) return;
    this.active = true;
    this.onStatus("Loading human detector…");
    try {
      await loadScript(TFJS_URL);
      await loadScript(COCO_URL);
      if (!window.cocoSsd) throw new Error("Human detector did not load.");
      this.model = await window.cocoSsd.load({ base: "mobilenet_v2" });
      this.onStatus("Detecting people…");
      this.loop();
    } catch (e) {
      this.active = false;
      throw e;
    }
  }

  stop() {
    this.active = false;
    clearTimeout(this.timer);
    this.timer = null;
    this.lastBox = null;
    this.lastPersonAt = 0;
  }

  async loop() {
    if (!this.active) return;
    try {
      if (this.video.readyState >= 2 && this.video.videoWidth && this.video.videoHeight) {
        const predictions = await this.model.detect(this.video, 10, 0.35);
        this.process(predictions);
      }
    } catch (e) {
      console.warn("Human detection failed", e);
      this.onStatus("Detection paused: retrying…");
    }
    if (this.active) this.timer = setTimeout(() => this.loop(), 1500);
  }

  process(predictions) {
    const person = predictions
      .filter((p) => p.class === "person" && p.score >= 0.45)
      .sort((a, b) => b.score - a.score)[0];

    const now = Date.now();
    if (!person) {
      if (now - this.lastPersonAt > 5000) this.lastBox = null;
      this.onStatus("No person detected");
      return;
    }

    const [x, y, width, height] = person.bbox;
    const box = {
      cx: (x + width / 2) / this.video.videoWidth,
      cy: (y + height / 2) / this.video.videoHeight,
      area: (width * height) / (this.video.videoWidth * this.video.videoHeight),
    };
    const entered = !this.lastBox || now - this.lastPersonAt > 5000;
    const moved = this.lastBox && (
      Math.abs(box.cx - this.lastBox.cx) > 0.018 ||
      Math.abs(box.cy - this.lastBox.cy) > 0.018 ||
      Math.abs(box.area - this.lastBox.area) > 0.04
    );

    if (entered || moved) {
      this.onPerson({ entered, moved, score: person.score });
    }
    this.onStatus(
      `Person ${Math.round(person.score * 100)}% • ${moved ? "movement" : "still"}`
    );
    this.lastBox = box;
    this.lastPersonAt = now;
  }
}
