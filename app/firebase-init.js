// One Firebase connection for the web app, public pages and community links.
// Same project as the phone app; nothing here is website-only.
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js";
import { getAuth, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import { getFirestore, connectFirestoreEmulator } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { getStorage, connectStorageEmulator } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-storage.js";

const firebaseConfig = {
  apiKey: "AIzaSyC2gzxxVo1WEHr8_BynpuyvxVry0WwqV7Q",
  authDomain: "seva-app-b6a18.firebaseapp.com",
  projectId: "seva-app-b6a18",
  storageBucket: "seva-app-b6a18.firebasestorage.app",
  messagingSenderId: "1046020854100",
  appId: "1:1046020854100:web:eec028446676e8141178c1",
  measurementId: "G-5FBW6MM28K"
};

export const fbApp = initializeApp(firebaseConfig);
export const auth = getAuth(fbApp);
export const db = getFirestore(fbApp);
export const storage = getStorage(fbApp);

// Local testing only: http://localhost:<port>/app/?emulator=1 (or =2 for the second set of ports).
// Remembered for the tab, so following a link never slips from test data to the real SayVah.
const PORTS = { 1: { auth: 9099, firestore: 8089, storage: 9199, functions: 5001 }, 2: { auth: 19099, firestore: 18089, storage: 19199, functions: 15001 } };
function emulatorSet() {
  if (!["localhost", "127.0.0.1"].includes(location.hostname)) return null;
  const asked = new URLSearchParams(location.search).get("emulator");
  try {
    if (asked !== null) sessionStorage.setItem("sv_emulator", asked);
    const set = asked ?? sessionStorage.getItem("sv_emulator");
    return set === null ? null : PORTS[set] || PORTS[1];
  } catch { return asked === null ? null : PORTS[asked] || PORTS[1]; }
}
const ports = emulatorSet();
export const USING_EMULATORS = Boolean(ports);
if (ports) {
  connectAuthEmulator(auth, `http://127.0.0.1:${ports.auth}`, { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", ports.firestore);
  connectStorageEmulator(storage, "127.0.0.1", ports.storage);
}

// Cloud Functions are only needed for certificates and account deletion, so they load on demand.
export async function callFunction(name, data = {}, timeout = 70000) {
  const { getFunctions, httpsCallable, connectFunctionsEmulator } = await import("https://www.gstatic.com/firebasejs/12.1.0/firebase-functions.js");
  const functions = getFunctions(fbApp);
  if (ports) connectFunctionsEmulator(functions, "127.0.0.1", ports.functions);
  return (await httpsCallable(functions, name, { timeout })(data)).data;
}
