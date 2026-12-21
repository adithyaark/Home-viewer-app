// CAMERA MODE: the old phone at home. Opens the back camera and sends video directly
// (WebRTC) to up to 2 viewers. Firebase is only used to exchange connection setup messages.
import * as S from "./signaling.js";
import { getIceServers, hasTurn } from "./settings.js";
import { Recorder } from "./recorder.js";
import { ScreenAwake } from "./wakelock.js";
import { HumanDetector } from "./detector.js";
import { loadTelegramSettings, sendTelegramPhoto } from "./telegram.js";
import {
  $, newRoomCode, isValidCode, formatCode, viewerLink, randomId,
  setStatus, showError, sleep, connectionKind,
} from "./util.js";

const ROOM_KEY = "hc.room";
const AUTOSTART_KEY = "hc.autostart";
const HUMAN_ALERTS_KEY = "hc.humanAlerts";
const SLOTS = ["v1", "v2"];
// Per-viewer video limits; the viewer picks one. (Bitrates are my estimates, tune if needed.)
const QUALITY = {
  low: { maxBitrate: 250_000, scaleResolutionDownBy: 2 },
  medium: { maxBitrate: 700_000, scaleResolutionDownBy: 1 },
  high: { maxBitrate: 1_500_000, scaleResolutionDownBy: 1 },
};

const instanceId = randomId(6); // distinguishes this page load from earlier ones
let genCounter = 0;

let db, uid, room, stream;
let running = false;
let fbConnected = false;
let torchOn = false;
let unsubs = [];
const peers = new Map(); // slot -> CameraPeer
let humanAlertsEnabled = localStorage.getItem(HUMAN_ALERTS_KEY) === "1";
let lastHumanAlertAt = 0;

const el = {};
const wake = new ScreenAwake((state) => {
  const text = {
    on: "Screen kept awake ✔",
    off: running ? "Screen may turn off (keep this page in front)" : "",
    unsupported: "This browser can't keep the screen awake: set Display → Screen timeout to the maximum.",
    error: "Couldn't keep the screen awake: set Display → Screen timeout to the maximum.",
  }[state];
  el.wake.textContent = text || "";
});

const recorder = new Recorder({
  getStream: () => stream,
  prefix: "camera",
  bitsPerSecond: 2_000_000,
  maxMinutes: 20,
  linksEl: document.querySelector("#cam-recordings"),
  onChange: () => renderRecordButton(),
});

async function captureCameraFrame() {
  const video = el.preview;
  if (!video?.videoWidth || !video?.videoHeight) {
    throw new Error("Camera frame is not ready.");
  }
  const maxWidth = 1280;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("Could not create camera image.")),
      "image/jpeg",
      0.75,
    );
  });
}

const humanDetector = new HumanDetector({
  video: document.querySelector("#cam-preview"),
  onStatus: (text) => {
    if (el.humanStatus) el.humanStatus.textContent = text;
  },
  onPerson: ({ entered, moved }) => {
    const now = Date.now();
    if (now - lastHumanAlertAt < 30_000) return;
    lastHumanAlertAt = now;
    const body = entered ? "A person entered the camera view." : "A person moved in the camera view.";
    captureCameraFrame()
      .then((blob) => sendTelegramPhoto(blob, `Home Camera: ${body}`))
      .catch((e) => showError(el.error, `Could not send Telegram photo: ${e.message}`));
  },
});

// ---------------------------------------------------------------- camera hardware

function openCamera() {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: "environment" }, // back camera
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 24, max: 30 },
    },
  });
}

const videoTrack = () => stream?.getVideoTracks()[0];

function torchSupported() {
  try {
    const caps = videoTrack()?.getCapabilities?.();
    return Boolean(caps && "torch" in caps);
  } catch {
    return false;
  }
}

async function setTorch(on) {
  if (!torchSupported()) return;
  try {
    await videoTrack().applyConstraints({ advanced: [{ torch: on }] });
    torchOn = on;
  } catch (e) {
    console.warn("Torch failed", e);
  }
  render();
  for (const p of peers.values()) p.sendState();
}

// If Android takes the camera away (another app, a call), try to get it back.
function watchTrack() {
  const track = videoTrack();
  if (!track) return;
  track.onended = async () => {
    if (!running) return;
    setStatus(el.status, "Camera was interrupted, trying to reopen…", "warn");
    for (let i = 0; i < 10 && running; i++) {
      try {
        const fresh = await openCamera();
        stream?.getTracks().forEach((t) => t.stop());
        stream = fresh;
        el.preview.srcObject = fresh;
        torchOn = false;
        watchTrack();
        for (const p of peers.values()) await p.sender?.replaceTrack(fresh.getVideoTracks()[0]);
        render();
        return;
      } catch {
        await sleep(3000);
      }
    }
    showError(el.error, "Lost the camera. Close other camera apps, then press Start camera.");
  };
}

// ---------------------------------------------------------------- one viewer connection

class CameraPeer {
  constructor(slot, session) {
    this.slot = slot;
    this.session = session;
    this.quality = "medium";
    this.state = "connecting";
    this.kind = "";
    this.closed = false;
    this.attempt = 0;
    this.base = `rooms/${room}/signals/${slot}`;
    this.build();
  }

  async build() {
    this.teardown();
    if (this.closed) return;
    const gen = (this.gen = `${instanceId}.${++genCounter}`);
    this.state = "connecting";
    this.pending = [];
    this.queue = Promise.resolve();
    render();

    await S.remove(S.ref(db, this.base)); // clear old messages for this viewer slot
    const iceServers = await getIceServers();
    if (this.closed || gen !== this.gen) return;

    const pc = (this.pc = new RTCPeerConnection({ iceServers }));
    this.sender = pc.addTrack(videoTrack(), stream);
    this.dc = pc.createDataChannel("control");
    this.dc.onopen = () => this.sendState();
    this.dc.onmessage = (e) => this.onControl(e.data);
    pc.onicecandidate = (e) => {
      if (e.candidate) this.send({ type: "candidate", candidate: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => this.onConnState();
    this.unsub = S.onChildAdded(S.ref(db, `${this.base}/toCamera`), (snap) => {
      const msg = snap.val();
      this.queue = this.queue.then(() => this.onSignal(msg, gen));
    });

    await this.offer(false);
    // If nothing connects, start over (20 s, 40 s, 60 s, then every 80 s).
    this.armTimer(20000 * (1 + Math.min(this.attempt, 3)), "rebuild");
  }

  send(msg) {
    S.push(S.ref(db, `${this.base}/toViewer`), { ...msg, gen: this.gen }).catch((e) =>
      console.warn("signal send failed", e)
    );
  }

  async offer(iceRestart) {
    const pc = this.pc;
    if (!pc || pc.signalingState === "closed") return;
    if (pc.signalingState !== "stable") return this.rebuild();
    if (iceRestart) pc.restartIce();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.send({ type: "offer", sdp: pc.localDescription.sdp });
  }

  async onSignal(msg, gen) {
    const pc = this.pc;
    if (!msg || gen !== this.gen || msg.gen !== this.gen || !pc) return;
    try {
      if (msg.type === "answer" && pc.signalingState === "have-local-offer") {
        await pc.setRemoteDescription({ type: "answer", sdp: msg.sdp });
        for (const c of this.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      } else if (msg.type === "candidate" && msg.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(msg.candidate).catch(() => {});
        else this.pending.push(msg.candidate);
      }
    } catch (e) {
      console.warn("signal handling failed", e);
    }
  }

  onConnState() {
    const s = this.pc?.connectionState;
    if (s === "connected") {
      this.state = "live";
      this.attempt = 0;
      this.clearTimer();
      this.applyQuality();
      setTimeout(async () => {
        if (this.pc) this.kind = await connectionKind(this.pc);
        render();
      }, 1000);
    } else if (s === "disconnected") {
      this.state = "reconnecting";
      this.armTimer(5000, "restart"); // brief drops often recover on their own
    } else if (s === "failed") {
      this.state = "reconnecting";
      this.restart();
    }
    render();
  }

  restart() {
    if (this.closed) return;
    if (!fbConnected) return this.armTimer(5000, "restart"); // wait for internet first
    this.offer(true).catch(() => this.rebuild());
    this.armTimer(15000, "rebuild");
  }

  rebuild() {
    if (this.closed) return;
    if (!fbConnected) return this.armTimer(5000, "rebuild");
    this.attempt++;
    this.build();
  }

  armTimer(ms, action) {
    this.clearTimer();
    this.timer = setTimeout(() => (action === "restart" ? this.restart() : this.rebuild()), ms);
  }

  clearTimer() {
    clearTimeout(this.timer);
  }

  async applyQuality() {
    if (!this.sender) return;
    const q = QUALITY[this.quality] || QUALITY.medium;
    try {
      const params = this.sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      Object.assign(params.encodings[0], q);
      await this.sender.setParameters(params);
    } catch (e) {
      console.warn("Could not set quality", e);
    }
  }

  onControl(data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.type === "torch") setTorch(Boolean(m.on));
    if (m.type === "quality" && QUALITY[m.value]) {
      this.quality = m.value;
      this.applyQuality();
      this.sendState();
    }
  }

  sendState() {
    if (this.dc?.readyState !== "open") return;
    this.dc.send(JSON.stringify({
      type: "state", torchSupported: torchSupported(), torchOn, quality: this.quality,
    }));
  }

  teardown() {
    this.clearTimer();
    this.unsub?.();
    this.unsub = null;
    try { this.dc?.close(); } catch {}
    try { this.pc?.close(); } catch {}
    this.pc = null;
    this.dc = null;
    this.sender = null;
  }

  close() {
    this.closed = true;
    this.teardown();
  }
}

// ---------------------------------------------------------------- room handling

async function claimRoom(code) {
  const res = await S.runTransaction(S.ref(db, `rooms/${code}/owner`), (cur) =>
    cur === null || cur === uid ? uid : undefined // undefined = abort: someone else owns it
  );
  return res.committed;
}

function reconcile(viewers) {
  for (const slot of SLOTS) {
    const v = viewers[slot];
    const p = peers.get(slot);
    if (!v) {
      if (p) { p.close(); peers.delete(slot); }
      continue;
    }
    if (!p || p.session !== v.session) {
      p?.close();
      peers.set(slot, new CameraPeer(slot, v.session));
    }
  }
  render();
}

function subscribe() {
  const statusRef = S.ref(db, `rooms/${room}/status`);
  unsubs.push(S.watchConnected((c) => {
    fbConnected = c;
    if (c) {
      S.onDisconnect(statusRef).set({ online: false, at: S.serverTimestamp() });
      S.set(statusRef, { online: true, at: S.serverTimestamp() });
    }
    render();
  }));
  unsubs.push(S.onValue(
    S.ref(db, `rooms/${room}/viewers`),
    (snap) => reconcile(snap.val() || {}),
    (err) => showError(el.error, `Firebase refused access: ${err.message}. Check database rules.`)
  ));
}

function unsubscribeAll() {
  unsubs.forEach((u) => u());
  unsubs = [];
  for (const p of peers.values()) p.close();
  peers.clear();
}

export async function startCamera() {
  if (running) return;
  running = true;
  showError(el.error, "");
  setStatus(el.status, "Starting camera…", "busy");
  try {
    stream = await openCamera();
  } catch (e) {
    running = false;
    setStatus(el.status, "Camera not available", "error");
    showError(el.error, e.name === "NotAllowedError"
      ? "Camera permission was denied. Allow it: tap the icon left of the address bar → Permissions → Camera."
      : `Couldn't open the camera: ${e.message}`);
    return render();
  }
  el.preview.srcObject = stream;
  watchTrack();
  wake.enable();
  if (humanAlertsEnabled) {
    const telegram = loadTelegramSettings();
    if (telegram.botToken && telegram.chatId) {
      startHumanDetector();
    } else {
      humanAlertsEnabled = false;
      localStorage.setItem(HUMAN_ALERTS_KEY, "0");
      showError(el.error, "Configure Telegram bot token and chat ID in Settings before enabling alerts.");
    }
  }

  try {
    setStatus(el.status, "Connecting to signaling server…", "busy");
    ({ db, uid } = await S.connect());
    room = localStorage.getItem(ROOM_KEY);
    if (!isValidCode(room) || !(await claimRoom(room))) {
      // No code yet, or this phone lost its saved sign-in and can't reclaim the old code.
      room = newRoomCode();
      if (!(await claimRoom(room))) throw new Error("Could not create a room.");
    }
    localStorage.setItem(ROOM_KEY, room);
    await S.remove(S.ref(db, `rooms/${room}/signals`));
    subscribe();
  } catch (e) {
    await stopCamera();
    showError(el.error, `Signaling failed: ${e.message}. Check js/config.js, that Anonymous sign-in is enabled and the database rules are published.`);
  }
  render();
}

export async function stopCamera() {
  running = false;
  humanDetector.stop();
  recorder.stop();
  unsubscribeAll();
  if (db && room) {
    const statusRef = S.ref(db, `rooms/${room}/status`);
    S.onDisconnect(statusRef).cancel().catch(() => {});
    S.set(statusRef, { online: false, at: S.serverTimestamp() }).catch(() => {});
  }
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  torchOn = false;
  el.preview.srcObject = null;
  await wake.disable();
  setStatus(el.status, "Stopped", "");
  render();
}

async function newCode() {
  if (!running) return;
  if (!confirm("Disconnect all viewers and make a new code? The old link stops working.")) return;
  const old = room;
  unsubscribeAll();
  await S.onDisconnect(S.ref(db, `rooms/${old}/status`)).cancel().catch(() => {});
  await S.remove(S.ref(db, `rooms/${old}`)).catch(() => {});
  room = newRoomCode();
  if (!(await claimRoom(room))) return showError(el.error, "Could not create a new room.");
  localStorage.setItem(ROOM_KEY, room);
  subscribe();
  render();
}

// ---------------------------------------------------------------- UI

function renderRecordButton() {
  el.record.hidden = !running || !Recorder.supported;
  if (recorder.active) {
    const s = recorder.elapsed;
    el.record.textContent = `■ Stop (${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")})`;
    el.record.classList.add("recording");
  } else {
    el.record.textContent = "● Record here";
    el.record.classList.remove("recording");
  }
}

async function enableHumanAlerts() {
  if (!running) return;
  if (humanAlertsEnabled) {
    humanAlertsEnabled = false;
    humanDetector.stop();
    localStorage.setItem(HUMAN_ALERTS_KEY, "0");
    el.humanStatus.textContent = "Human alerts disabled.";
    render();
    return;
  }
  const telegram = loadTelegramSettings();
  if (!telegram.botToken || !telegram.chatId) {
    showError(el.error, "Configure Telegram bot token and chat ID in Settings first.");
    return;
  }
  humanAlertsEnabled = true;
  localStorage.setItem(HUMAN_ALERTS_KEY, "1");
  render();
  await startHumanDetector();
}

async function startHumanDetector() {
  try {
    await humanDetector.start();
  } catch (e) {
    humanAlertsEnabled = false;
    localStorage.setItem(HUMAN_ALERTS_KEY, "0");
    showError(el.error, `Human detection failed: ${e.message}`);
    render();
  }
}

function render() {
  if (!el.status) return;
  el.start.hidden = running;
  el.stop.hidden = !running;
  el.newcode.hidden = !running;
  el.saverBtn.hidden = !running;
  el.humanAlert.hidden = !running;
  el.torch.hidden = !running || !torchSupported();
  el.torch.textContent = `Flashlight: ${torchOn ? "ON" : "off"}`;
  renderRecordButton();
  el.humanAlert.textContent = humanAlertsEnabled ? "Disable Telegram alerts" : "Enable Telegram alerts";

  if (room && running) {
    el.code.textContent = formatCode(room);
    el.link.textContent = viewerLink(room);
  }

  const list = [...peers.entries()];
  el.viewers.replaceChildren(
    ...(list.length ? list : [[null]]).map(([slot, p]) => {
      const li = document.createElement("li");
      if (!slot) li.textContent = "None";
      else {
        const label = { live: `live${p.kind ? ` (${p.kind})` : ""}`, connecting: "connecting…", reconnecting: "reconnecting…" }[p.state];
        li.textContent = `Viewer ${slot.slice(1)}: ${label}`;
      }
      return li;
    })
  );

  if (!running) return;
  const live = list.filter(([, p]) => p.state === "live").length;
  if (!stream) setStatus(el.status, "Camera not available", "error");
  else if (!db) setStatus(el.status, "Connecting to signaling server…", "busy");
  else if (!fbConnected) setStatus(el.status, "No internet: waiting for Wi-Fi… (will reconnect)", "warn");
  else if (live) setStatus(el.status, `● LIVE: ${live} viewer${live > 1 ? "s" : ""} watching`, "ok");
  else if (list.length) setStatus(el.status, "Viewer joining…", "busy");
  else setStatus(el.status, `Ready: waiting for a viewer${hasTurn() ? "" : " (no TURN relay set)"}`, "ok");
}

export function initCameraScreen() {
  Object.assign(el, {
    status: $("#cam-status"), preview: $("#cam-preview"), error: $("#cam-error"),
    code: $("#cam-code"), link: $("#cam-link"), viewers: $("#cam-viewers"), wake: $("#cam-wake"),
    start: $("#cam-start"), stop: $("#cam-stop"), torch: $("#cam-torch"), record: $("#cam-record"),
    saverBtn: $("#cam-saver"), newcode: $("#cam-newcode"), autostart: $("#cam-autostart"),
    humanAlert: $("#cam-human-alert"), humanStatus: $("#cam-human-status"),
  });

  el.start.onclick = startCamera;
  el.stop.onclick = stopCamera;
  el.newcode.onclick = newCode;
  el.torch.onclick = () => setTorch(!torchOn);
  el.record.onclick = () => {
    try { recorder.active ? recorder.stop() : recorder.start(); }
    catch (e) { showError(el.error, e.message); }
  };
  el.humanAlert.onclick = enableHumanAlerts;
  $("#cam-copy").onclick = async () => {
    if (!room) return;
    try { await navigator.clipboard.writeText(viewerLink(room)); $("#cam-copy").textContent = "Copied ✔"; }
    catch { prompt("Copy this link:", viewerLink(room)); }
    setTimeout(() => ($("#cam-copy").textContent = "Copy link"), 2000);
  };
  $("#cam-share").onclick = () => {
    if (!room) return;
    if (navigator.share) navigator.share({ title: "Home Camera", url: viewerLink(room) }).catch(() => {});
    else prompt("Copy this link:", viewerLink(room));
  };

  // Dark screen: black overlay to reduce heat/battery while the page stays in front and awake.
  const saver = $("#saver");
  el.saverBtn.onclick = () => { saver.hidden = false; el.preview.hidden = true; };
  saver.onclick = () => { saver.hidden = true; el.preview.hidden = false; };

  el.autostart.checked = localStorage.getItem(AUTOSTART_KEY) === "1";
  el.autostart.onchange = () => localStorage.setItem(AUTOSTART_KEY, el.autostart.checked ? "1" : "0");

  // When Wi-Fi comes back, nudge any broken connections immediately instead of waiting for timers.
  window.addEventListener("online", () => {
    for (const p of peers.values()) if (p.state !== "live") p.restart();
  });
  render();
}

export const cameraAutostart = () => localStorage.getItem(AUTOSTART_KEY) === "1";
