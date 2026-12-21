// TURN relay settings. Stored in this browser only (localStorage), never in the website code,
// so your TURN password is not published in your public GitHub repository.
import { STUN_SERVERS } from "./config.js";
import { $, setStatus } from "./util.js";
import {
  loadTelegramSettings, saveTelegramSettings, testTelegram,
} from "./telegram.js";

const KEY = "hc.turn";

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}

let meteredCache = { at: 0, list: [] };

async function meteredServers(s) {
  if (!s.meteredDomain || !s.meteredKey) return [];
  if (Date.now() - meteredCache.at < 10 * 60 * 1000) return meteredCache.list;
  const domain = s.meteredDomain.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const url = `https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(s.meteredKey)}`;
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const list = await res.json();
    if (!Array.isArray(list)) throw new Error("unexpected reply");
    meteredCache = { at: Date.now(), list };
    return list;
  } catch (e) {
    console.warn("Metered TURN credentials failed", e);
    return [];
  }
}

/** STUN + any TURN servers configured on this phone, in RTCPeerConnection's iceServers format. */
export async function getIceServers() {
  const s = load();
  const servers = [...STUN_SERVERS];
  const urls = (s.turnUrls || "").split(/[\s,]+/).filter((u) => /^turns?:/.test(u));
  if (urls.length && s.turnUser && s.turnPass) {
    servers.push({ urls, username: s.turnUser, credential: s.turnPass });
  }
  servers.push(...(await meteredServers(s)));
  return servers;
}

export function hasTurn() {
  const s = load();
  return Boolean((s.turnUrls && s.turnUser && s.turnPass) || (s.meteredDomain && s.meteredKey));
}

/** Asks the TURN server(s) for a relay address. Success proves the credentials work. */
async function testTurn() {
  const turn = (await getIceServers()).filter((srv) => [].concat(srv.urls).some((u) => /^turns?:/.test(u)));
  if (!turn.length) return { ok: false, msg: "No TURN server configured (or Metered key failed)." };
  const pc = new RTCPeerConnection({ iceServers: turn, iceTransportPolicy: "relay" });
  pc.createDataChannel("test");
  return new Promise((resolve) => {
    const done = (ok, msg) => { clearTimeout(timer); pc.close(); resolve({ ok, msg }); };
    const timer = setTimeout(() => done(false, "No relay address within 10 s. Check URL, username and password."), 10000);
    pc.onicecandidate = (e) => {
      if (e.candidate && / typ relay /.test(e.candidate.candidate)) done(true, "TURN works: relay address received.");
    };
    pc.createOffer().then((o) => pc.setLocalDescription(o)).catch((err) => done(false, String(err)));
  });
}

export function initSettingsScreen() {
  const f = {
    turnUrls: $("#set-turn-urls"),
    turnUser: $("#set-turn-user"),
    turnPass: $("#set-turn-pass"),
    meteredDomain: $("#set-metered-domain"),
    meteredKey: $("#set-metered-key"),
  };
  const s = load();
  for (const [k, el] of Object.entries(f)) el.value = s[k] || "";
  const result = $("#set-result");

  $("#set-save").onclick = () => {
    const data = {};
    for (const [k, el] of Object.entries(f)) data[k] = el.value.trim();
    localStorage.setItem(KEY, JSON.stringify(data));
    meteredCache = { at: 0, list: [] };
    result.hidden = false;
    setStatus(result, "Saved on this phone. Remember to set it on the other phone too.", "ok");
  };

  $("#set-test").onclick = async () => {
    $("#set-save").onclick();
    result.hidden = false;
    setStatus(result, "Testing TURN…", "busy");
    const r = await testTurn();
    setStatus(result, r.msg, r.ok ? "ok" : "error");
  };

  const telegram = {
    botToken: $("#set-tg-token"),
    chatId: $("#set-tg-chat"),
  };
  const telegramSaved = loadTelegramSettings();
  for (const [k, el] of Object.entries(telegram)) el.value = telegramSaved[k] || "";
  const telegramResult = $("#set-tg-result");

  $("#set-tg-save").onclick = () => {
    const data = {};
    for (const [k, el] of Object.entries(telegram)) data[k] = el.value.trim();
    saveTelegramSettings(data);
    telegramResult.hidden = false;
    setStatus(telegramResult, "Telegram settings saved on this phone.", "ok");
  };

  $("#set-tg-test").onclick = async () => {
    $("#set-tg-save").onclick();
    const data = loadTelegramSettings();
    telegramResult.hidden = false;
    setStatus(telegramResult, "Testing Telegram…", "busy");
    try {
      await testTelegram(data);
      setStatus(telegramResult, "Telegram works: test message sent.", "ok");
    } catch (e) {
      setStatus(telegramResult, `Telegram failed: ${e.message}`, "error");
    }
  };
}
