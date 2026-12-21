// Thin wrapper around Firebase (Auth + Realtime Database), loaded straight from Google's CDN.
// No video goes through Firebase: only small setup messages (offers, answers, network candidates).
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInAnonymously } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getDatabase, ref, get, set, push, remove, onValue, onChildAdded,
  onDisconnect, runTransaction, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js";
import { firebaseConfig } from "./config.js";

export { ref, get, set, push, remove, onValue, onChildAdded, onDisconnect, runTransaction, serverTimestamp };

export function isConfigured() {
  return Boolean(
    firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith("PASTE") && firebaseConfig.databaseURL
  );
}

let db = null;
let auth = null;

/** Initialise Firebase and sign in anonymously (the anonymous id is remembered by the browser). */
export async function connect() {
  if (!db) {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getDatabase(app);
  }
  // Wait until Firebase has restored any previously saved sign-in.
  await new Promise((resolve) => {
    let unsub = null;
    unsub = onAuthStateChanged(auth, () => {
      if (unsub) unsub();
      resolve();
    });
  });
  if (!auth.currentUser) await signInAnonymously(auth);
  return { db, uid: auth.currentUser.uid };
}

/** Calls cb(true/false) whenever this device's link to Firebase goes up or down. Returns unsubscribe. */
export function watchConnected(cb) {
  return onValue(ref(db, ".info/connected"), (snap) => cb(snap.val() === true));
}
