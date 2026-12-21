export const $ = (sel) => document.querySelector(sel);

// 31 characters: no I, L, O, 0, 1 (easy to confuse). 20 characters ≈ 99 bits of randomness.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 20;

export function newRoomCode() {
  const out = [];
  while (out.length < CODE_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) {
      // 248 = 31 * 8, so values below it map evenly onto the alphabet (no bias).
      if (b < 248 && out.length < CODE_LENGTH) out.push(ALPHABET[b % 31]);
    }
  }
  return out.join("");
}

export const normalizeCode = (s) => (s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const isValidCode = (c) => typeof c === "string" && /^[A-HJKMNP-Z2-9]{20}$/.test(c);
export const formatCode = (c) => c.match(/.{1,4}/g).join("-");

/** The code is put after "#", which browsers never send to the web server. */
export const viewerLink = (code) => `${location.origin}${location.pathname}#room=${code}`;

export function randomId(len = 12) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

export function setStatus(el, text, kind = "") {
  el.textContent = text;
  el.dataset.kind = kind;
}

export function showError(el, msg) {
  el.textContent = msg || "";
  el.hidden = !msg;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Returns "direct", "relayed" or "" by looking at the WebRTC statistics of the active connection. */
export async function connectionKind(pc) {
  try {
    const stats = await pc.getStats();
    let pair = null;
    stats.forEach((r) => {
      if (r.type === "transport" && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId);
    });
    if (!pair) {
      stats.forEach((r) => {
        if (r.type === "candidate-pair" && r.state === "succeeded" && r.nominated) pair = r;
      });
    }
    if (!pair) return "";
    const local = stats.get(pair.localCandidateId);
    const remote = stats.get(pair.remoteCandidateId);
    return local?.candidateType === "relay" || remote?.candidateType === "relay" ? "relayed" : "direct";
  } catch {
    return "";
  }
}
