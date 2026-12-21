import { isConfigured } from "./signaling.js";
import { initCameraScreen, startCamera, cameraAutostart } from "./camera.js";
import { initViewerScreen, joinRoom } from "./viewer.js";
import { initSettingsScreen } from "./settings.js";
import { $ } from "./util.js";

const screens = ["setup", "insecure", "home", "camera", "viewer", "settings"];

function show(name) {
  for (const s of screens) $(`#screen-${s}`).hidden = s !== name;
  $("#nav-home").hidden = ["home", "setup", "insecure"].includes(name);
}

initCameraScreen();
initViewerScreen();
initSettingsScreen();

$("#go-camera").onclick = () => show("camera");
$("#go-viewer").onclick = () => show("viewer");
$("#go-settings").onclick = () => show("settings");
$("#nav-home").onclick = () => show("home");

function route() {
  if (!window.isSecureContext || !navigator.mediaDevices) return show("insecure");
  if (!isConfigured()) return show("setup");
  const m = location.hash.match(/room=([A-Za-z0-9-]+)/);
  if (m) {
    show("viewer");
    joinRoom(m[1]);
  } else if (cameraAutostart()) {
    show("camera");
    startCamera();
  } else {
    show("home");
  }
}

route();
