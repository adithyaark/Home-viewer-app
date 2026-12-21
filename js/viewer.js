// VIEWER MODE: joins a room by code, takes one of the 2 viewer slots and receives the video.
// The camera phone always makes the WebRTC offer; the viewer only answers.
import * as S from "./signaling.js";
import { getIceServers } from "./settings.js";
import { Recorder } from "./recorder.js";
import { $, normalizeCode, isValidCode, formatCode, randomId, setStatus, showError, connectionKind } from "./util.js";

const SLOTS = ["v1", "v2"];
const QUALITY_KEY = "hc.quality";

let db, uid, room;
let slot = null;      // "v1" | "v2" while we hold a slot
let session = null;   // random id for this join; changing it tells the camera to start over
let wantJoin = false; // user wants to be watching
let paused = false;   // gave up the slot because the page went to the background
let fbConnected = false;
let cameraOnline = null;
let pc = null, dc = null, gen = null, pending = [], queue = Promise.resolve();
let kind = "";
let camState = { torchSupported: false, torchOn: false };
let roomUnsubs = [], slotUnsubs = [];
let joining = null;
let lastProgress = 0; // last time we joined or were connected (for the watchdog)

const el = {};
const recorder = new Recorder({
  getStream: () => el.video.srcObject,
  prefix: "viewer",
  maxMinutes: 20,
  linksEl: document.querySelector("#view-recordings"),
  onChange: () => renderRecordButton(),
});

// ---------------------------------------------------------------- joining

export async function joinRoom(input) {
  const code = normalizeCode(input);
  showError(el.error, "");
  if (!isValidCode(code)) {
    return showError(el.error, "That code doesn't look right. It has 20 letters/numbers (no I, L, O, 0 or 1).");
  }
  await leave(false);
  room = code;
  wantJoin = true;
  paused = false;
  history.replaceState(null, "", `#room=${code}`);
  el.codeInput.value = formatCode(code);
  el.form.hidden = true;
  el.live.hidden = false;
  render();

  try {
    ({ db, uid } = await S.connect());
    const owner = await S.get(S.ref(db, `rooms/${room}/owner`));
    if (!owner.exists()) {
      return fail("No camera found for this code. Check the code; the camera may have made a new one.");
    }
  } catch (e) {
    return fail(`Couldn't reach the signaling server: ${e.message}`);
  }

  roomUnsubs.push(S.onValue(S.ref(db, `rooms/${room}/status`), (snap) => {
    cameraOnline = snap.val()?.online === true;
    render();
  }));
  roomUnsubs.push(S.watchConnected((c) => {
    fbConnected = c;
    if (c && wantJoin && !paused) ensureJoined();
    render();
  }));
  await ensureJoined();
}

function ensureJoined(force = false) {
  if (!joining) joining = doJoin(force).finally(() => (joining = null));
  return joining;
}

async function doJoin(force) {
  if (!wantJoin || paused) return;
  const myRef = slot && S.ref(db, `rooms/${room}/viewers/${slot}`);
  if (slot && !force) {
    // Still holding our slot? (After a network drop the server may have removed it.)
    const cur = (await S.get(myRef)).val();
    if (cur && cur.session === session) {
      S.onDisconnect(myRef).remove();
      return;
    }
  }
  await releaseSlot(); // drop any old slot first so we never hold two
  session = randomId(16);

  for (const s of SLOTS) {
    const r = await S.runTransaction(S.ref(db, `rooms/${room}/viewers/${s}`), (cur) =>
      !cur || cur.uid === uid ? { uid, session, at: Date.now() } : undefined
    );
    if (r.committed) { slot = s; break; }
  }
  if (!slot) return fail("2 people are already watching (the maximum). Try again later.");

  const slotRef = S.ref(db, `rooms/${room}/viewers/${slot}`);
  S.onDisconnect(slotRef).remove(); // server frees the slot if this phone vanishes
  await S.remove(S.ref(db, `rooms/${room}/signals/${slot}/toCamera`));
  lastProgress = Date.now();

  slotUnsubs.push(S.onValue(slotRef, (snap) => {
    const v = snap.val();
    if (wantJoin && !paused && (!v || v.session !== session)) onSlotLost();
  }));
  slotUnsubs.push(S.onChildAdded(S.ref(db, `rooms/${room}/signals/${slot}/toViewer`), (snap) => {
    const msg = snap.val();
    queue = queue.then(() => onSignal(msg));
  }));
  render();
}

async function onSlotLost() {
  closePc();
  render();
  const owner = await S.get(S.ref(db, `rooms/${room}/owner`)).catch(() => null);
  if (owner && !owner.exists()) {
    return fail("The camera closed this room or made a new code. Ask for the new link.");
  }
  if (fbConnected) setTimeout(() => ensureJoined(true), 1000);
}

function releaseSlotListeners() {
  slotUnsubs.forEach((u) => u());
  slotUnsubs = [];
}

// ---------------------------------------------------------------- WebRTC

async function newPc(newGen) {
  closePc();
  gen = newGen;
  pending = [];
  const p = (pc = new RTCPeerConnection({ iceServers: await getIceServers() }));
  p.ontrack = (e) => {
    el.video.srcObject = e.streams[0] || new MediaStream([e.track]);
    el.video.play().catch(() => {});
  };
  p.ondatachannel = (e) => {
    dc = e.channel;
    dc.onopen = () => sendControl({ type: "quality", value: el.quality.value });
    dc.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data);
        if (m.type === "state") { camState = m; render(); }
      } catch {}
    };
  };
  p.onicecandidate = (e) => {
    if (e.candidate) send({ type: "candidate", candidate: e.candidate.toJSON() });
  };
  p.onconnectionstatechange = () => {
    if (p !== pc) return;
    if (p.connectionState === "connected") {
      lastProgress = Date.now();
      setTimeout(async () => { if (p === pc) { kind = await connectionKind(p); render(); } }, 1000);
    }
    render();
  };
}

async function onSignal(msg) {
  if (!msg || !wantJoin || paused) return;
  try {
    if (msg.type === "offer") {
      if (msg.gen !== gen || !pc) await newPc(msg.gen); // new connection from the camera
      await pc.setRemoteDescription({ type: "offer", sdp: msg.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send({ type: "answer", sdp: pc.localDescription.sdp });
      for (const c of pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    } else if (msg.type === "candidate" && msg.gen === gen && pc && msg.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(msg.candidate).catch(() => {});
      else pending.push(msg.candidate);
    }
  } catch (e) {
    console.warn("signal handling failed", e);
  }
}

function send(msg) {
  if (!slot) return;
  S.push(S.ref(db, `rooms/${room}/signals/${slot}/toCamera`), { ...msg, gen }).catch((e) =>
    console.warn("signal send failed", e)
  );
}

function sendControl(m) {
  if (dc?.readyState === "open") dc.send(JSON.stringify(m));
}

function closePc() {
  try { dc?.close(); } catch {}
  try { pc?.close(); } catch {}
  pc = null; dc = null; gen = null; kind = "";
  camState = { torchSupported: false, torchOn: false };
  if (el.video) el.video.srcObject = null;
}

// ---------------------------------------------------------------- leaving

async function releaseSlot() {
  releaseSlotListeners();
  closePc();
  if (db && slot) {
    const r = S.ref(db, `rooms/${room}/viewers/${slot}`);
    await S.onDisconnect(r).cancel().catch(() => {});
    await S.remove(r).catch(() => {});
  }
  slot = null;
}

async function leave(showForm = true) {
  wantJoin = false;
  recorder.stop();
  await releaseSlot();
  roomUnsubs.forEach((u) => u());
  roomUnsubs = [];
  cameraOnline = null;
  if (showForm) {
    history.replaceState(null, "", location.pathname);
    el.form.hidden = false;
    el.live.hidden = true;
  }
}

async function fail(msg) {
  await leave(true);
  showError(el.error, msg);
}

// ---------------------------------------------------------------- UI

function renderRecordButton() {
  if (recorder.active) {
    const s = recorder.elapsed;
    el.record.textContent = `■ Stop (${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")})`;
    el.record.classList.add("recording");
  } else {
    el.record.textContent = "● Record";
    el.record.classList.remove("recording");
  }
  el.record.hidden = !Recorder.supported;
}

function render() {
  if (!el.status) return;
  const live = pc?.connectionState === "connected";
  let text, k;
  if (!wantJoin) { text = "Not watching"; k = ""; }
  else if (paused) { text = "Paused (app in background)"; k = "warn"; }
  else if (!db) { text = "Connecting…"; k = "busy"; }
  else if (!fbConnected) { text = "No internet on this phone: retrying…"; k = "warn"; }
  else if (cameraOnline === false) { text = "Camera is offline: phone off, page closed or no Wi-Fi at home"; k = "error"; }
  else if (live) { text = `● LIVE${kind ? ` (${kind})` : ""}`; k = "ok"; }
  else if (pc && ["disconnected", "failed"].includes(pc.connectionState)) { text = "Connection lost: reconnecting…"; k = "warn"; }
  else { text = "Connecting to camera…"; k = "busy"; }
  setStatus(el.status, text, k);
  el.overlay.hidden = live;
  el.overlay.textContent = text;

  el.torch.disabled = !live || !camState.torchSupported;
  el.torch.textContent = camState.torchSupported
    ? `Flashlight: ${camState.torchOn ? "ON" : "off"}`
    : "Flashlight: not available";
  renderRecordButton();
}

export function initViewerScreen() {
  Object.assign(el, {
    form: $("#view-form"), codeInput: $("#view-code"), live: $("#view-live"),
    status: $("#view-status"), video: $("#view-video"), overlay: $("#view-overlay"),
    torch: $("#view-torch"), record: $("#view-record"), full: $("#view-full"),
    quality: $("#view-quality"), leave: $("#view-leave"), error: $("#view-error"), box: $("#view-box"),
  });

  el.form.onsubmit = (e) => { e.preventDefault(); joinRoom(el.codeInput.value); };
  el.leave.onclick = () => leave(true);
  el.torch.onclick = () => sendControl({ type: "torch", on: !camState.torchOn });
  el.record.onclick = () => {
    try { recorder.active ? recorder.stop() : recorder.start(); }
    catch (e) { showError(el.error, e.message); }
  };
  el.full.onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else (el.box.requestFullscreen?.() || Promise.resolve()).catch(() => {});
  };
  el.quality.value = localStorage.getItem(QUALITY_KEY) || "medium";
  el.quality.onchange = () => {
    localStorage.setItem(QUALITY_KEY, el.quality.value);
    sendControl({ type: "quality", value: el.quality.value });
  };

  // Background tab: free the slot (saves data). Come back: rejoin. Not while recording.
  document.addEventListener("visibilitychange", async () => {
    if (!wantJoin) return;
    if (document.visibilityState === "hidden" && !recorder.active && slot) {
      paused = true;
      await releaseSlot();
      render();
    } else if (document.visibilityState === "visible" && paused) {
      paused = false;
      render();
      ensureJoined(true);
    }
  });

  // Watchdog: camera online but no video for 45 s -> rejoin, which makes the camera start over.
  setInterval(() => {
    if (!wantJoin || paused || !slot || !fbConnected || !cameraOnline) return;
    if (pc?.connectionState === "connected") { lastProgress = Date.now(); return; }
    if (Date.now() - lastProgress > 45000) { lastProgress = Date.now(); ensureJoined(true); }
  }, 5000);
  render();
}
