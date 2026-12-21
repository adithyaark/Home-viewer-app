// Paste your Firebase web-app config here.
// Firebase console -> Project settings -> General -> "Your apps" -> Web app -> SDK setup and configuration -> "Config".
//
// These values are NOT secret: they only identify your project. Who can read/write data is
// controlled by the security rules in database.rules.json, which you paste into the console.
// Make sure "databaseURL" is present (it appears after you create the Realtime Database).
export const firebaseConfig = {
  apiKey: "AIzaSyDVqVl0sJS_4JTi4xZ-ST6MgAXfDI7TeMY",
  authDomain: "home-viewer-65b67.firebaseapp.com",
  databaseURL: "https://home-viewer-65b67-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "home-viewer-65b67",
  appId: "1:797868565425:web:734fde43f47636482f9390",
};

// Free public STUN server (Cloudflare: "free and unlimited" per their TURN FAQ).
export const STUN_SERVERS = [{ urls: ["stun:stun.cloudflare.com:3478"] }];
