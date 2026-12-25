// SayVah on the web. Talks to the same Firebase project as the phone app and
// writes requests, offers and messages in exactly the shapes the app writes
// (see seva_app: create_request_screen, seva_requests_screen, chat_screen).
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, sendPasswordResetEmail,
  createUserWithEmailAndPassword, sendEmailVerification,
  signOut, setPersistence, browserLocalPersistence, connectAuthEmulator
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import {
  getFirestore, connectFirestoreEmulator, collection, doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc,
  onSnapshot, query, where, orderBy, limit, runTransaction, serverTimestamp, Timestamp, deleteField, arrayUnion, increment
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
  getStorage, connectStorageEmulator, ref as storageRef, uploadBytes, getDownloadURL
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-storage.js";
import { ensureCommunityMember, isCommunityMember, isRestricted, NOT_A_BACKGROUND_CHECK } from "./membership.js";

const firebaseConfig = {
  apiKey: "AIzaSyC2gzxxVo1WEHr8_BynpuyvxVry0WwqV7Q",
  authDomain: "seva-app-b6a18.firebaseapp.com",
  projectId: "seva-app-b6a18",
  storageBucket: "seva-app-b6a18.firebasestorage.app",
  messagingSenderId: "1046020854100",
  appId: "1:1046020854100:web:eec028446676e8141178c1",
  measurementId: "G-5FBW6MM28K"
};

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getFirestore(fbApp);
const storage = getStorage(fbApp);

// Local testing only: http://localhost:<port>/app/?emulator=1 talks to the Firebase emulators.
const USING_EMULATORS = ["localhost", "127.0.0.1"].includes(location.hostname) &&
  new URLSearchParams(location.search).has("emulator");
if (USING_EMULATORS) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8089);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
}

const APP_STORE_URL = "https://apps.apple.com/gb/app/id6772755865";
const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.sayvah.app&hl=en_GB";
const REQUEST_TAGS = ["Lifting", "Construction", "Gardening", "Cleaning", "Tech Help", "Elderly Support", "Tutoring", "Food Seva", "Weekend", "Urgent"];
const SERVICE_TYPES = ["In Person", "Online"];
const SKILLS = ["Driver", "Punjabi Translator", "English Translator", "IT Help", "Teacher", "Gardening", "Cooking", "Electrician", "Plumber", "Builder", "Nurse", "Mental Health Support", "Lawyer", "Accountant", "Photography", "Video Editing", "Graphic Design"];

const root = document.getElementById("root");
const state = { user: null, profile: null, blocked: new Set(), profileUnsub: null, blockedUnsub: null };
let viewUnsubs = [];
const nameCache = new Map();

/* ---------- Helpers mirrored from the app ---------- */

function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}
function pickFirstString(data, keys) {
  for (const key of keys) {
    const value = data?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return String(value).trim();
  }
  return "";
}
function pickFirstBool(data, keys) {
  for (const key of keys) {
    const value = data?.[key];
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
      const v = value.trim().toLowerCase();
      if (["true", "yes", "approved"].includes(v)) return true;
      if (["false", "no", "rejected"].includes(v)) return false;
    }
  }
  return null;
}
function missingRequirements(d) {
  const missing = [];
  if (!pickFirstString(d, ["fullName", "name", "displayName"])) missing.push("your full name");
  if (!pickFirstString(d, ["photoUrl", "profileImageUrl", "imageUrl"])) missing.push("a profile picture");
  if (!pickFirstString(d, ["area", "location", "locationName", "locationId"])) missing.push("your area");
  return missing;
}
function isVerified(d) { return pickFirstBool(d, ["isVerified", "verified"]) === true; }
function isActiveMember(d) {
  return missingRequirements(d).length === 0 && pickFirstBool(d, ["isApproved", "approved"]) !== false &&
    isVerified(d) && d?.isBanned !== true && d?.banned !== true && d?.isHiddenFromCommunity !== true &&
    d?.hidden !== true && pickFirstBool(d, ["isActive", "active"]) !== false;
}
const isOnline = serviceType => serviceType === "Online";
// Same test as canTakePartIn in firestore.rules: online Seva is open to Community Members, the rest needs a Verified Member.
const canTakePartIn = (serviceType, d) => isActiveMember(d) || (isOnline(serviceType) && isCommunityMember(auth.currentUser, d));
// Mirrors MemberStatusService.isListedMember in the app.
function isListedMember(d) {
  return isActiveMember(d) || (Boolean(pickFirstString(d, ["fullName", "name", "displayName"])) && Boolean(d?.adultConfirmedAt) &&
    Boolean(d?.communityRulesAcceptedAt) && pickFirstBool(d, ["isApproved", "approved"]) !== false && !isRestricted(d) &&
    d?.isHiddenFromCommunity !== true && d?.hidden !== true && pickFirstBool(d, ["isActive", "active"]) !== false);
}
// Verified accounts carry on as they are; everyone else finishes joining first.
async function ensureJoined() {
  if (isActiveMember(state.profile) || isCommunityMember(auth.currentUser, state.profile)) return true;
  return Boolean(await ensureCommunityMember({ auth, db, toast }));
}
function phoneLooksRight(phone) { const digits = String(phone || "").replace(/\D/g, "").length; return digits >= 10 && digits <= 15; }

function toDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === "string") { const d = new Date(value); return isNaN(d) ? null : d; }
  return null;
}
const pad = n => String(n).padStart(2, "0");
function formatDate(d) { return d ? `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}` : "Not specified"; }
function formatTime(d) { return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : ""; }
function formatRange(start, end) {
  if (!start) return "Not specified";
  const s = `${formatDate(start)} ${formatTime(start)}`;
  return end ? `${s} - ${formatTime(end)}` : s;
}
function friendlyDay(d) {
  if (!d) return "Date not set";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const diff = Math.round((day - today) / 86400000);
  const time = formatTime(d);
  if (diff === 0) return `Today, ${time}`;
  if (diff === 1) return `Tomorrow, ${time}`;
  return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}
function outwardCode(postcode) {
  const compact = String(postcode || "").toUpperCase().replace(/\s+/g, "");
  const match = compact.match(/^([A-Z]{1,2}[0-9][A-Z0-9]?)[0-9][A-Z]{2}$/);
  return match ? match[1] : "";
}
function slotsFromRequest(data) {
  const raw = Array.isArray(data?.proposedTimeSlots) ? data.proposedTimeSlots : [];
  const slots = raw.map(s => ({ id: String(s?.id || ""), startAt: toDate(s?.startAt), endAt: toDate(s?.endAt) }))
    .filter(s => s.id && s.startAt && s.endAt);
  if (slots.length) return slots;
  const legacy = toDate(data?.confirmedStartAt) || toDate(data?.dateNeeded);
  if (!legacy) return [];
  return [{ id: "legacy_date_needed", startAt: legacy, endAt: toDate(data?.confirmedEndAt) || new Date(legacy.getTime() + 3600000) }];
}
function requestStart(data) { return toDate(data?.confirmedStartAt) || slotsFromRequest(data)[0]?.startAt || toDate(data?.dateNeeded); }

const STATUS_LABELS = {
  open: ["Open", "status-open"],
  pending_admin_approval: ["Waiting for admin approval", "status-pending"],
  accepted: ["Approved", "status-accepted"],
  active: ["In progress", "status-accepted"],
  in_progress: ["In progress", "status-accepted"],
  completed: ["Completed", "status-done"],
  rejected: ["Not approved", "status-closed"],
  cancelled: ["Cancelled", "status-closed"]
};
function statusPill(status) {
  const [label, cls] = STATUS_LABELS[String(status || "").toLowerCase()] || [status || "Unknown", "status-closed"];
  return `<span class="pill ${cls}">${escapeHtml(label)}</span>`;
}
function displayName(data) { return pickFirstString(data, ["fullName", "name", "displayName"]) || "SayVah member"; }
async function userName(uid) {
  if (!uid) return "SayVah member";
  if (uid === "support_team") return "SayVah Support";
  if (nameCache.has(uid)) return nameCache.get(uid);
  const promise = getDoc(doc(db, "users", uid)).then(s => displayName(s.data() || {})).catch(() => "SayVah member");
  nameCache.set(uid, promise);
  return promise;
}
function icon(id) { return `<svg class="icon" aria-hidden="true"><use href="#i-${id}"/></svg>`; }
function friendlyError(error) {
  const code = error?.code || "";
  if (code.includes("permission-denied")) return "SayVah didn't allow that. You may need to finish joining, or be a Verified Member for in-person Seva.";
  if (code.includes("unavailable") || code.includes("network")) return "You seem to be offline. Check your connection and try again.";
  return error?.message?.replace(/^Error:\s*/, "") || "Something went wrong. Please try again.";
}
function toast(message, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = message;
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 300); }, 3800);
}
function clearView() { viewUnsubs.forEach(u => { try { u(); } catch {} }); viewUnsubs = []; }
function listen(q, onData, onError) {
  const unsub = onSnapshot(q, onData, err => { console.error(err); onError?.(err); });
  viewUnsubs.push(unsub);
  return unsub;
}

/* ---------- Auth ---------- */

setPersistence(auth, browserLocalPersistence).catch(() => {});

let joining = false; // Sign-up saves the profile before the signed-in view opens.
onAuthStateChanged(auth, user => { if (!joining) enter(user); });

function enter(user) {
  state.profileUnsub?.(); state.blockedUnsub?.();
  state.user = user; state.profile = null; state.blocked = new Set();
  clearView();
  if (!user) { renderSignIn(); return; }
  state.profileUnsub = onSnapshot(doc(db, "users", user.uid), snap => {
    const first = state.profile === null;
    state.profile = snap.data() || {};
    if (first) { renderShell(); route(); } else { renderSidebarProfile(); renderJoinBanner(); renderStatusPanel(); }
  }, err => { console.error(err); state.profile = {}; renderShell(); route(); });
  state.blockedUnsub = onSnapshot(collection(db, "users", user.uid, "blockedUsers"), snap => {
    state.blocked = new Set(snap.docs.map(d => d.id));
  }, () => {});
}

function renderSignIn() {
  document.title = "Sign in | SayVah";
  root.innerHTML = `
    <main class="signin">
      <a class="signin-brand" href="/"><span class="mark" aria-hidden="true">ੴ</span><span>SayVah</span></a>
      <section class="signin-card" aria-labelledby="signin-title">
        <h1 id="signin-title">Sign in to SayVah</h1>
        <p>Use the same email and password as the SayVah app. Everything you do here shows up on your phone too.</p>
        ${USING_EMULATORS ? `<p class="notice notice-warn">Test mode: connected to the local emulators, not the real SayVah.</p>` : ""}
        <form id="signin-form" novalidate>
          <label class="field"><span>Email address</span><input id="si-email" type="email" autocomplete="email" required /></label>
          <label class="field"><span>Password</span><input id="si-password" type="password" autocomplete="current-password" required /></label>
          <p class="form-msg" id="si-msg" role="alert"></p>
          <button class="btn btn-gold btn-block" type="submit" id="si-submit">Sign in</button>
          <button class="link-button" type="button" id="si-forgot">Forgotten your password?</button>
        </form>
      </section>
      <section class="signin-new">
        <h2>New to SayVah?</h2>
        <p>Joining takes a minute: your name, email and a password. You can look around first without an account.</p>
        <div class="row">
          <button class="btn btn-gold" type="button" id="si-join">Create an account</button>
          <a class="btn btn-surface" href="/community/">Browse the community</a>
        </div>
        <p class="small">Prefer your phone? Get the app on the <a href="${APP_STORE_URL}" target="_blank" rel="noopener noreferrer">App Store</a> or <a href="${PLAY_STORE_URL}" target="_blank" rel="noopener noreferrer">Google Play</a>.</p>
      </section>
      <a class="signin-home" href="/">${icon("back")} Back to sayvah.co.uk</a>
    </main>`;
  document.getElementById("si-join").addEventListener("click", renderSignUp);
  const form = document.getElementById("signin-form");
  const msg = document.getElementById("si-msg");
  const submit = document.getElementById("si-submit");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const email = document.getElementById("si-email").value.trim();
    const password = document.getElementById("si-password").value;
    if (!email || !password) { msg.textContent = "Enter your email address and password."; return; }
    submit.disabled = true; submit.textContent = "Signing in…"; msg.textContent = "";
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      const code = err?.code || "";
      msg.textContent = code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")
        ? "That email and password don't match a SayVah account."
        : code.includes("too-many-requests") ? "Too many attempts. Wait a few minutes, or reset your password." : friendlyError(err);
      submit.disabled = false; submit.textContent = "Sign in";
    }
  });
  document.getElementById("si-forgot").addEventListener("click", async () => {
    const email = document.getElementById("si-email").value.trim();
    if (!email) { msg.textContent = "Type your email address above first, then press this again."; return; }
    try {
      await sendPasswordResetEmail(auth, email);
      msg.textContent = `If ${email} has a SayVah account, a reset link is on its way.`;
    } catch (err) { msg.textContent = friendlyError(err); }
  });
}

// Mirrors SignUpPage in the app: no role, photo, area or phone needed to join.
function renderSignUp() {
  document.title = "Join | SayVah";
  root.innerHTML = `
    <main class="signin">
      <a class="signin-brand" href="/"><span class="mark" aria-hidden="true">ੴ</span><span>SayVah</span></a>
      <section class="signin-card" aria-labelledby="join-title">
        <h1 id="join-title">Join SayVah</h1>
        <p>Give and receive Seva online, post, join groups and make friends. You can get verified later if you want to do Seva in person.</p>
        <form id="join-form" novalidate>
          <label class="field"><span>Full name</span><input name="fullName" maxlength="100" autocomplete="name" required /></label>
          <label class="field"><span>Email address</span><input name="email" type="email" autocomplete="email" required /></label>
          <label class="field"><span>Password <small class="muted">(at least 6 characters)</small></span><input name="password" type="password" autocomplete="new-password" minlength="6" required /></label>
          <label class="check"><input type="checkbox" name="adult" /><span>I am 18 or over</span></label>
          <label class="check"><input type="checkbox" name="terms" /><span>I agree to the <a href="/terms/" target="_blank">Terms</a>, <a href="/privacy/" target="_blank">Privacy Policy</a> and <a href="/safety/code-of-conduct/" target="_blank">community guidelines</a></span></label>
          <p class="form-msg" id="join-msg" role="alert"></p>
          <button class="btn btn-gold btn-block" type="submit" id="join-submit">Create account</button>
          <button class="link-button" type="button" id="join-back">I already have an account</button>
        </form>
      </section>
      <a class="signin-home" href="/">${icon("back")} Back to sayvah.co.uk</a>
    </main>`;
  document.getElementById("join-back").addEventListener("click", renderSignIn);
  document.getElementById("join-form").addEventListener("submit", signUp);
}

async function signUp(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const msg = document.getElementById("join-msg");
  const button = document.getElementById("join-submit");
  const fullName = form.fullName.value.trim(), email = form.email.value.trim();
  const password = form.password.value.trim(); // The app trims it too.
  msg.textContent = !fullName || !email || !password ? "Please add your name, email and a password."
    : password.length < 6 ? "Password must be at least 6 characters."
    : !form.adult.checked || !form.terms.checked ? "Please tick both boxes to continue." : "";
  if (msg.textContent) return;
  button.disabled = true; button.textContent = "Creating your account…";
  joining = true;
  try {
    // If an earlier try made the login but couldn't save the profile, carry on with it.
    let user = auth.currentUser;
    if (user?.email?.toLowerCase() !== email.toLowerCase()) user = (await createUserWithEmailAndPassword(auth, email, password)).user;
    await setDoc(doc(db, "users", user.uid), {
      uid: user.uid,
      fullName,
      role: "both", // Everyone can give and receive Seva. Older app versions still read this field.
      adultConfirmedAt: serverTimestamp(),
      termsAcceptedAt: serverTimestamp(),
      createdAt: serverTimestamp()
    }, { merge: true });
    try { await touchTrustProfile(user); } catch { /* retried when the profile is saved */ }
    try { await sendEmailVerification(user); } catch { /* they can ask for another link */ }
    joining = false;
    enter(user);
  } catch (err) {
    joining = false;
    const code = err?.code || "";
    msg.textContent = code.includes("email-already-in-use") ? "That email already has a SayVah account. Sign in instead."
      : code.includes("invalid-email") ? "That email address doesn't look right."
      : code.includes("weak-password") ? "Please choose a stronger password." : friendlyError(err);
    button.disabled = false; button.textContent = "Create account";
  }
}

/* ---------- Shell ---------- */

const NAV = [
  ["", "Home", "home"],
  ["requests", "Find requests", "search"],
  ["mine", "My requests", "list"],
  ["helping", "Helping", "hand"],
  ["group", "Group seva", "group"],
  ["sangat", "Local Sangat", "sangat"],
  ["chats", "Chats", "chat"],
  ["profile", "Profile", "user"]
];

function renderShell() {
  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <a class="brand" href="#/" aria-label="SayVah home"><span class="mark" aria-hidden="true">ੴ</span><span>SayVah</span></a>
        <nav class="nav" aria-label="SayVah">
          ${NAV.map(([path, label, ic]) => `<a href="#/${path}" data-nav="${path}">${icon(ic)}<span>${label}</span></a>`).join("")}
        </nav>
        <a class="btn btn-gold new-request" href="#/new" aria-label="New request">${icon("plus")}<span>New request</span></a>
        <div class="me" id="me"></div>
      </aside>
      <div class="main-col"><div id="join-banner"></div><main class="main" id="main" tabindex="-1"></main></div>
    </div>
    ${USING_EMULATORS ? `<div class="test-banner">Test mode: local emulators</div>` : ""}`;
  renderSidebarProfile();
  renderJoinBanner();
}

// Shown until the email is confirmed and the 18+ and guidelines questions are answered.
function renderJoinBanner() {
  const box = document.getElementById("join-banner");
  if (!box) return;
  const p = state.profile || {};
  if (isRestricted(p) || isCommunityMember(auth.currentUser, p)) { box.innerHTML = ""; return; }
  const text = !auth.currentUser?.emailVerified ? `Confirm your email to finish joining. We sent a link to ${auth.currentUser?.email || "your email"}.`
    : "One quick question before you join in.";
  box.innerHTML = `<div class="notice join-banner"><span>${escapeHtml(text)}</span><button class="btn btn-gold btn-small" type="button">Continue</button></div>`;
  box.querySelector("button").onclick = async () => {
    try { if (await ensureCommunityMember({ auth, db, toast })) { renderJoinBanner(); toast("You're a Community Member. Welcome!", "ok"); route(); } }
    catch (err) { toast(friendlyError(err), "err"); }
  };
}

function renderSidebarProfile() {
  const me = document.getElementById("me");
  if (!me) return;
  const p = state.profile || {};
  const photo = pickFirstString(p, ["photoUrl", "profileImageUrl", "imageUrl"]);
  const area = pickFirstString(p, ["area", "locationName", "location"]);
  me.innerHTML = `
    <a class="me-row" href="#/profile" title="Edit your profile">
      <span class="avatar">${escapeHtml(displayName(p).charAt(0))}${photo ? `<img src="${escapeHtml(photo)}" alt="" onerror="this.remove()" />` : ""}</span>
      <div><strong>${escapeHtml(displayName(p))}</strong><small>${escapeHtml(area || "No area set")}${isVerified(p) ? " · Verified" : ""}</small></div>
    </a>
    <button class="link-button" id="signout">${icon("out")} Sign out</button>`;
  document.getElementById("signout").onclick = () => signOut(auth);
}

window.addEventListener("hashchange", () => { if (state.user && state.profile) route(); });

function route() {
  clearView();
  const [section = "", id = ""] = location.hash.replace(/^#\/?/, "").split("/");
  document.querySelectorAll("[data-nav]").forEach(a => a.classList.toggle("active", a.dataset.nav === section));
  const main = document.getElementById("main");
  if (!main) return;
  main.scrollTop = 0;
  const views = { "": viewHome, requests: viewBrowse, mine: viewMine, helping: viewHelping, chats: viewChats, new: viewNewRequest, profile: viewProfile, group: viewGroupSeva, sangat: viewSangat };
  (views[section] || viewHome)(main, decodeURIComponent(id));
}

// Says what's missing before someone can ask for or offer this type of help ("" if nothing is).
function profileNotice(serviceType) {
  const p = state.profile || {};
  if (canTakePartIn(serviceType, p)) return "";
  if (isRestricted(p)) return `<p class="notice notice-warn">Your account is restricted at the moment. Contact SayVah Support if you think this is a mistake.</p>`;
  if (isOnline(serviceType)) return `<p class="notice notice-warn">Finish joining first: press Continue at the top of the page.</p>`;
  const status = pickFirstString(p, ["verificationStatus"]).toLowerCase();
  const reason = !isVerified(p) && status === "pending_review" ? "Your details are with a SayVah admin. In-person Seva opens once they've approved you."
    : "In-person Seva is for Verified Members: a profile photo, your area, a phone number we can confirm, and approval by our team.";
  return `<p class="notice notice-warn">${escapeHtml(reason)} You can still give and receive Seva online. <a href="#/profile">Go to your profile</a></p>`;
}

/* ---------- Home ---------- */

const userCache = new Map();
function userData(uid) {
  if (!uid) return Promise.resolve({});
  if (!userCache.has(uid)) userCache.set(uid, getDoc(doc(db, "users", uid)).then(s => s.data() || {}).catch(() => ({})));
  return userCache.get(uid);
}
function dateBlock(d) {
  if (!d) return `<span class="date-block"><b>?</b><small>TBC</small></span>`;
  return `<span class="date-block"><small>${escapeHtml(d.toLocaleDateString("en-GB", { weekday: "short" }))}</small><b>${d.getDate()}</b><small>${escapeHtml(d.toLocaleDateString("en-GB", { month: "short" }))}</small></span>`;
}
function homeSummary(upcomingCount, needsCount) {
  if (needsCount && upcomingCount) return `${needsCount} thing${needsCount > 1 ? "s" : ""} need${needsCount > 1 ? "" : "s"} you, and ${upcomingCount} coming up.`;
  if (needsCount) return `${needsCount} thing${needsCount > 1 ? "s" : ""} need${needsCount > 1 ? "" : "s"} you today.`;
  if (upcomingCount) return `You've got ${upcomingCount} thing${upcomingCount > 1 ? "s" : ""} coming up.`;
  return "Nothing booked yet. Who could you help this week?";
}

function viewHome(main) {
  document.title = "Home | SayVah";
  const uid = state.user.uid;
  const p = state.profile || {};
  const first = displayName(p).split(" ")[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const area = pickFirstString(p, ["area", "locationName", "location"]);

  main.innerHTML = `
    <div class="home">
      <header class="home-hello">
        ${avatarHtml(p, "avatar-hello")}
        <div>
          <p class="muted">${greeting}</p>
          <h1>Sat Sri Akal, ${escapeHtml(first)}</h1>
          <p class="home-summary" id="home-summary">&nbsp;</p>
        </div>
      </header>

      <nav class="tiles" aria-label="Quick actions">
        <a class="tile tile-gold" href="#/new">${icon("plus")}<b>Ask for help</b><small>Lifts, shopping, tech…</small></a>
        <a class="tile" href="#/requests">${icon("hand")}<b>Help someone</b><small>See who needs seva</small></a>
        <a class="tile" href="#/group">${icon("group")}<b>Group seva</b><small>Join a shift</small></a>
        <a class="tile" href="#/sangat">${icon("sangat")}<b>Local Sangat</b><small>People near you</small></a>
      </nav>

      <div class="home-cols">
        <div class="home-main">
          <section class="home-card" id="needs-card" hidden>
            <h2>Needs you</h2>
            <div id="needs" class="stack"></div>
          </section>
          <section class="home-card">
            <div class="card-head"><h2>Coming up</h2></div>
            <div id="upcoming" class="upcoming"><p class="muted">Loading…</p></div>
          </section>
          <section class="home-card">
            <div class="card-head"><h2>${area ? `Near you in ${escapeHtml(area)}` : "Open requests"}</h2><a href="#/requests" class="small">See all</a></div>
            <div id="nearby" class="photo-cards"><p class="muted">Loading…</p></div>
          </section>
        </div>
        <aside class="home-side">
          <section class="home-card">
            <div class="card-head"><h2>Chats</h2><a href="#/chats" class="small">All chats</a></div>
            <div id="home-chats" class="stack"><p class="muted">Loading…</p></div>
          </section>
          <section class="home-card impact" id="impact"></section>
        </aside>
      </div>
    </div>`;

  const now = Date.now();
  const involved = new Map();
  let groupShifts = [], friendIn = [];
  const counts = { upcoming: 0, needs: 0 };
  const setSummary = () => { const el = document.getElementById("home-summary"); if (el) el.textContent = homeSummary(counts.upcoming, counts.needs); };

  const renderUpcomingAndNeeds = () => {
    const box = document.getElementById("upcoming");
    if (!box) return;
    const live = ["accepted", "active", "in_progress", "pending_admin_approval"];
    const reqItems = [...involved.values()].filter(r => live.includes(r.data.status)).map(r => {
      const start = requestStart(r.data);
      const helper = r.role.startsWith("helper");
      return { start, past: start && start.getTime() < now, helper, html: `<a class="up-item" href="${helper ? `#/helping/${r.id}` : `#/mine/${r.id}`}">${dateBlock(start)}
        <span class="row-main"><strong>${escapeHtml(r.data.title || "Seva request")}</strong><small>${escapeHtml([helper ? "You're helping" : "Your request", formatTime(start)].filter(Boolean).join(" · "))}</small></span>${statusPill(r.data.status)}</a>`, r };
    });
    const groupItems = groupShifts.map(g => ({ start: g.shift.startAt, past: false, html: `<a class="up-item" href="#/group/${encodeURIComponent(g.ev.id)}">${dateBlock(g.shift.startAt)}
      <span class="row-main"><strong>${escapeHtml(g.ev.title)}</strong><small>${escapeHtml(["Group seva", g.shift.label, formatTime(g.shift.startAt)].filter(Boolean).join(" · "))}</small></span><span class="pill status-accepted">Going</span></a>` }));
    const upcoming = [...reqItems.filter(i => !i.past), ...groupItems].sort((a, b) => (a.start?.getTime() ?? Infinity) - (b.start?.getTime() ?? Infinity));
    counts.upcoming = upcoming.length;
    box.innerHTML = upcoming.length ? upcoming.slice(0, 4).map(i => i.html).join("")
      : `<div class="empty-warm"><p>Nothing booked yet.</p><a class="btn btn-surface btn-small" href="#/requests">Find someone to help</a></div>`;

    // Things that need the member to act.
    const needs = [];
    friendIn.forEach(f => needs.push(`<div class="need">${avatarHtml(f.user)}<span class="row-main"><strong>${escapeHtml(displayName(f.user))}</strong><small>wants to connect</small></span>
      <button class="btn btn-gold btn-small" data-accept="${escapeHtml(f.id)}">Accept</button></div>`));
    reqItems.filter(i => i.past && i.helper && ["accepted", "active", "in_progress"].includes(i.r.data.status)).forEach(i => needs.push(`<div class="need">${dateBlock(i.start)}<span class="row-main"><strong>${escapeHtml(i.r.data.title || "Seva request")}</strong><small>Did it go ahead?</small></span>
      <a class="btn btn-gold btn-small" href="#/helping/${i.r.id}">Mark complete</a></div>`));
    if (!isActiveMember(p) && verificationStatus(p) !== "pending_review") needs.push(`<div class="need"><span class="need-icon">${icon("user")}</span><span class="row-main"><strong>${isVerified(p) ? "Finish your profile" : "Want to do Seva in person?"}</strong><small>${isVerified(p) ? "A few details are missing" : "Get verified. Online Seva is open to you already"}</small></span>
      <a class="btn btn-gold btn-small" href="#/profile">Open</a></div>`);
    counts.needs = needs.length;
    const card = document.getElementById("needs-card");
    if (card) {
      card.hidden = !needs.length;
      document.getElementById("needs").innerHTML = needs.join("");
      card.querySelectorAll("[data-accept]").forEach(b => b.onclick = () => respondFriend(b.dataset.accept, "accepted"));
    }
    setSummary();
  };

  const track = role => snap => {
    for (const [k, v] of involved) if (v.role === role) involved.delete(k);
    snap.docs.forEach(d => involved.set(d.id, { id: d.id, data: d.data(), role }));
    renderUpcomingAndNeeds();
  };
  listen(query(collection(db, "requests"), where("requesterId", "==", uid)), track("requester"));
  listen(query(collection(db, "requests"), where("acceptedBy", "==", uid)), track("helper"));
  listen(query(collection(db, "requests"), where("pendingHelperId", "==", uid)), track("helper-pending"));
  listen(query(collection(db, "sevaEventSignups"), where("userId", "==", uid)), async snap => {
    const found = await Promise.all(snap.docs.map(async d => {
      const s = d.data();
      try {
        const evSnap = await getDoc(doc(db, "sevaEvents", String(s.eventId || "")));
        if (!evSnap.exists()) return null;
        const ev = sevaEventFrom(evSnap.id, evSnap.data());
        const shift = ev.shifts.find(x => x.id === s.shiftId);
        return ev.status === "published" && shift && shift.endAt > new Date() ? { ev, shift } : null;
      } catch { return null; }
    }));
    groupShifts = found.filter(Boolean);
    renderUpcomingAndNeeds();
  });
  listen(query(collection(db, "friendRequests"), where("participantIds", "array-contains", uid)), async snap => {
    const pending = snap.docs.map(d => d.data()).filter(r => r.receiverId === uid && r.status === "pending");
    friendIn = await Promise.all(pending.map(async r => ({ id: r.senderId, user: await userData(r.senderId) })));
    renderUpcomingAndNeeds();
  }, () => {});

  listen(query(collection(db, "requests"), where("status", "==", "open"), orderBy("createdAt", "desc"), limit(60)), snap => {
    const box = document.getElementById("nearby");
    if (!box) return;
    const areaKey = area.toLowerCase();
    const open = snap.docs.map(d => ({ id: d.id, data: d.data() }))
      .filter(r => r.data.requesterId !== uid && !state.blocked.has(r.data.requesterId))
      .filter(r => !areaKey || String(r.data.area || "").toLowerCase().includes(areaKey));
    box.innerHTML = open.length ? open.slice(0, 3).map(r => `<a class="photo-card" href="#/requests/${r.id}">
        ${r.data.requestPhotoUrl ? `<img src="${escapeHtml(r.data.requestPhotoUrl)}" alt="" loading="lazy" onerror="this.remove()" />` : ""}
        <span class="photo-card-body"><strong>${escapeHtml(r.data.title || "Seva request")}</strong><small>${escapeHtml(friendlyDay(requestStart(r.data)))}</small></span></a>`).join("")
      : `<div class="empty-warm"><p>No one near you needs help right now.</p><a class="btn btn-surface btn-small" href="#/requests">Look further afield</a></div>`;
  }, () => { const box = document.getElementById("nearby"); if (box) box.innerHTML = `<p class="muted">Couldn't load requests.</p>`; });

  listen(query(collection(db, "chats"), where("participantIds", "array-contains", uid), orderBy("lastMessageAt", "desc"), limit(4)), async snap => {
    const box = document.getElementById("home-chats");
    if (!box) return;
    const chats = snap.docs.filter(d => !(d.data().archivedBy || []).includes(uid));
    if (!chats.length) { box.innerHTML = `<p class="muted small">No chats yet. A chat opens when a helper is approved.</p>`; return; }
    const rows = await Promise.all(chats.map(async d => {
      const c = d.data();
      const other = (c.participantIds || []).find(x => x !== uid);
      const support = c.type === "support";
      const person = support ? { fullName: "SayVah Support" } : await userData(other);
      const fresh = c.lastMessageSenderId && ![uid, "system"].includes(c.lastMessageSenderId) && toDate(c.lastMessageAt) && (now - toDate(c.lastMessageAt).getTime()) < 7 * 86400000;
      return `<a class="chat-mini ${fresh ? "fresh" : ""}" href="#/chats/${encodeURIComponent(d.id)}">${support ? `<span class="avatar avatar-support">${icon("chat")}</span>` : avatarHtml(person)}
        <span class="row-main"><strong>${escapeHtml(support ? "SayVah Support" : displayName(person))}</strong><small>${escapeHtml(c.lastMessage || c.title || "No messages yet")}</small></span>${fresh ? `<span class="dot" aria-label="New"></span>` : ""}</a>`;
    }));
    box.innerHTML = rows.join("");
  }, () => { const box = document.getElementById("home-chats"); if (box) box.innerHTML = `<p class="muted small">Couldn't load chats.</p>`; });

  listen(doc(db, "trustProfiles", uid), snap => {
    const t = snap.data() || {};
    const el = document.getElementById("impact");
    if (!el) return;
    el.innerHTML = `<h2>Your seva</h2>
      <div class="impact-row">
        <div><b>${escapeHtml(String(t.completedHelps ?? 0))}</b><small>times you helped</small></div>
        <div><b>${escapeHtml(String(t.completedRequests ?? 0))}</b><small>times you were helped</small></div>
      </div>`;
  }, () => {});
}

function requestRow(id, data, href, note = "") {
  const start = requestStart(data);
  return `<a class="row-item" href="${href}">
    <div class="row-main"><strong>${escapeHtml(data.title || "Seva request")}</strong>
      <small>${escapeHtml([note, data.area, friendlyDay(start)].filter(Boolean).join(" · "))}</small></div>
    ${statusPill(data.status)}
  </a>`;
}
function chatRow(id, data) {
  const when = toDate(data.lastMessageAt);
  const mineLast = data.lastMessageSenderId === state.user.uid;
  const last = data.lastMessage ? `${mineLast ? "You: " : ""}${data.lastMessage}` : "No messages yet";
  return `<a class="row-item" href="#/chats/${encodeURIComponent(id)}">
    <div class="row-main"><strong>${escapeHtml(data.type === "support" ? "SayVah Support" : data.title || "Chat")}</strong><small>${escapeHtml(last)}</small></div>
    <span class="muted small">${when ? escapeHtml(friendlyDay(when).split(", ")[0]) : ""}</span>
  </a>`;
}

/* ---------- Find requests ---------- */

function viewBrowse(main, selectedId) {
  document.title = "Find requests | SayVah";
  const area = pickFirstString(state.profile, ["area", "locationName", "location"]);
  main.innerHTML = `
    <div class="split ${selectedId ? "has-detail" : ""}">
      <section class="list-pane">
        <header class="pane-head">
          <h1>Find requests</h1>
          <div class="filters">
            <input id="f-search" type="search" placeholder="Search requests" aria-label="Search requests" />
            <div class="chips" role="group" aria-label="Filter">
              <button class="chip active" data-f="all">All</button>
              <button class="chip" data-f="In Person">In person</button>
              <button class="chip" data-f="Online">Online</button>
              <button class="chip" data-f="Urgent">Urgent</button>
              ${area ? `<button class="chip" data-f="area" aria-pressed="false">Only ${escapeHtml(area)}</button>` : ""}
            </div>
          </div>
        </header>
        <div id="browse-list" class="list"><p class="muted pad">Loading requests…</p></div>
      </section>
      <section class="detail-pane" id="detail"></section>
    </div>`;

  let docs = [];
  let filter = "all", areaOnly = false, search = "";
  const listEl = document.getElementById("browse-list");
  const draw = () => {
    const areaKey = area.toLowerCase();
    const rows = docs.filter(d => !state.blocked.has(d.data.requesterId))
      .filter(d => filter === "all" || (filter === "Urgent" ? (d.data.tags || []).includes("Urgent") : d.data.serviceType === filter))
      .filter(d => !areaOnly || String(d.data.area || "").toLowerCase().includes(areaKey))
      .filter(d => !search || `${d.data.title} ${d.data.description} ${d.data.area} ${(d.data.tags || []).join(" ")}`.toLowerCase().includes(search));
    listEl.innerHTML = rows.length ? rows.map(d => browseItem(d.id, d.data, d.id === selectedId)).join("")
      : `<p class="empty pad">No open requests match. Try another filter.</p>`;
  };
  main.querySelectorAll(".chip").forEach(chip => chip.addEventListener("click", () => {
    if (chip.dataset.f === "area") { areaOnly = !areaOnly; chip.classList.toggle("active", areaOnly); }
    else { filter = chip.dataset.f; main.querySelectorAll('.chip:not([data-f="area"])').forEach(c => c.classList.toggle("active", c === chip)); }
    draw();
  }));
  document.getElementById("f-search").addEventListener("input", e => { search = e.target.value.trim().toLowerCase(); draw(); });

  listen(query(collection(db, "requests"), where("status", "==", "open"), orderBy("createdAt", "desc")), snap => {
    docs = snap.docs.map(d => ({ id: d.id, data: d.data() }));
    draw();
  }, () => { listEl.innerHTML = `<p class="empty pad">Couldn't load requests. Refresh to try again.</p>`; });

  const detail = document.getElementById("detail");
  if (!selectedId) { detail.innerHTML = `<div class="detail-empty"><p>Pick a request to see the details and offer to help.</p></div>`; return; }
  listen(doc(db, "requests", selectedId), snap => renderRequestDetail(detail, snap, "browse"),
    () => { detail.innerHTML = `<div class="detail-empty"><p>Couldn't load this request.</p></div>`; });
}

function browseItem(id, data, active) {
  const start = requestStart(data);
  const mine = data.requesterId === state.user.uid;
  return `<a class="list-item ${active ? "active" : ""}" href="#/requests/${id}">
    ${data.requestPhotoUrl ? `<img src="${escapeHtml(data.requestPhotoUrl)}" alt="" loading="lazy" />` : `<span class="thumb"></span>`}
    <div class="row-main">
      <strong>${escapeHtml(data.title || "Seva request")}</strong>
      <small>${escapeHtml([data.area, data.postcodeArea, data.serviceType].filter(Boolean).join(" · "))}</small>
      <small>${escapeHtml(friendlyDay(start))}${mine ? " · Your request" : ""}</small>
    </div>
    ${(data.tags || []).includes("Urgent") ? `<span class="pill status-pending">Urgent</span>` : ""}
  </a>`;
}

async function renderRequestDetail(detail, snap, mode) {
  if (!snap.exists()) { detail.innerHTML = `<div class="detail-empty"><p>This request has been removed.</p></div>`; return; }
  const id = snap.id;
  const data = snap.data();
  const uid = state.user.uid;
  const isMine = data.requesterId === uid;
  const slots = slotsFromRequest(data);
  const backHref = mode === "browse" ? "#/requests" : mode === "mine" ? "#/mine" : "#/helping";
  const requester = data.isAnonymous && !isMine ? "Anonymous member" : await userName(data.requesterId);

  let actions = "";
  if (mode === "browse") {
    if (isMine) actions = `<p class="notice">This is your request. Manage it under <a href="#/mine/${id}">My requests</a>.</p>`;
    else if (data.status !== "open") actions = `<p class="notice">This request isn't open any more.</p>`;
    else {
      const blocker = profileNotice(data.serviceType);
      actions = blocker || `
        <form id="offer-form" class="offer">
          <h3>Offer to help</h3>
          <p class="muted small">Pick a time that suits you. An admin checks every connection before you can chat or meet.</p>
          <div class="slot-list">
            ${slots.length ? slots.map((s, i) => `<label class="slot"><input type="radio" name="slot" value="${escapeHtml(s.id)}" ${i === 0 ? "checked" : ""} /><span>${escapeHtml(formatRange(s.startAt, s.endAt))}</span></label>`).join("")
              : `<p class="muted small">No time was given for this request.</p>`}
          </div>
          <button class="btn btn-gold" type="submit" ${slots.length ? "" : "disabled"}>Offer to help</button>
          <p class="form-msg" id="offer-msg" role="alert"></p>
        </form>`;
    }
  } else if (mode === "helping") {
    actions = data.status === "pending_admin_approval" && data.pendingHelperId === uid
      ? `<p class="notice notice-warn">You've offered to help. A SayVah admin is checking the connection; you'll be able to chat once it's approved.</p>`
      : ["accepted", "active", "in_progress"].includes(data.status) && data.acceptedBy === uid
        ? `<div class="row"><a class="btn btn-surface" href="#/chats" data-chat-for="${id}">${icon("chat")} Open chat</a><button class="btn btn-gold" id="complete-btn">Mark as completed</button></div>`
        : data.status === "completed" ? `<p class="notice notice-ok">Seva completed. Thank you.</p>` : "";
  } else if (mode === "mine") {
    actions = {
      open: `<p class="notice">Waiting for a sevadaar to offer help. You'll see it here as soon as someone does.</p>`,
      pending_admin_approval: `<p class="notice notice-warn">A sevadaar has offered to help. For everyone's safety, an admin approves the connection before you can chat.</p>`,
      accepted: `<div class="row"><a class="btn btn-surface" href="#/chats" data-chat-for="${id}">${icon("chat")} Open chat</a></div>`,
      completed: `<p class="notice notice-ok">This request is complete.</p>`,
      rejected: `<p class="notice">This connection wasn't approved. Contact SayVah Support if you have questions.</p>`
    }[data.status] || "";
  }

  let privateBlock = "";
  if (isMine || data.acceptedBy === uid) {
    try {
      const loc = (await getDoc(doc(db, "requests", id, "private", "location"))).data() || {};
      const lines = [loc.locationName, loc.locationAddress, loc.postcode].filter(Boolean);
      if (lines.length || loc.locationNotes) privateBlock = `<div class="kv"><span>Exact location</span><p>${escapeHtml(lines.join(", "))}${loc.locationNotes ? `<br><small class="muted">${escapeHtml(loc.locationNotes)}</small>` : ""}</p></div>`;
    } catch { /* only participants can read it */ }
  }

  detail.innerHTML = `
    <article class="request">
      <a class="back" href="${backHref}">${icon("back")} Back</a>
      ${data.requestPhotoUrl ? `<img class="request-photo" src="${escapeHtml(data.requestPhotoUrl)}" alt="Photo for this request" />` : ""}
      <div class="request-head">${statusPill(data.status)}${(data.tags || []).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join("")}</div>
      <h2>${escapeHtml(data.title || "Seva request")}</h2>
      <p class="request-desc">${escapeHtml(data.description || "")}</p>
      <div class="kvs">
        <div class="kv"><span>Asked by</span><p>${escapeHtml(requester)}</p></div>
        <div class="kv"><span>Where</span><p>${escapeHtml([data.area, data.postcodeArea].filter(Boolean).join(", ") || "Not given")} · ${escapeHtml(data.serviceType || "")}</p></div>
        <div class="kv"><span>${data.confirmedStartAt ? "Agreed time" : "Suggested times"}</span><p>${data.confirmedStartAt ? escapeHtml(formatRange(toDate(data.confirmedStartAt), toDate(data.confirmedEndAt))) : slots.map(s => escapeHtml(formatRange(s.startAt, s.endAt))).join("<br>") || "Not given"}</p></div>
        ${privateBlock}
      </div>
      ${actions}
    </article>`;

  detail.querySelectorAll("[data-chat-for]").forEach(a => a.addEventListener("click", async e => {
    e.preventDefault();
    const snapChats = await getDocs(query(collection(db, "chats"), where("participantIds", "array-contains", uid)));
    const chat = snapChats.docs.find(d => d.data().requestId === id);
    location.hash = chat ? `#/chats/${encodeURIComponent(chat.id)}` : "#/chats";
  }));
  detail.querySelector("#offer-form")?.addEventListener("submit", e => offerHelp(e, id, data, slots));
  detail.querySelector("#complete-btn")?.addEventListener("click", () => completeSeva(id, data));
}

// Mirrors SevaRequestsScreen.acceptRequest in the app.
async function offerHelp(event, requestId, shown, slots) {
  event.preventDefault();
  const form = event.currentTarget;
  const msg = form.querySelector("#offer-msg");
  const button = form.querySelector("button[type=submit]");
  const slot = slots.find(s => s.id === form.querySelector("input[name=slot]:checked")?.value);
  if (!slot) { msg.textContent = "Pick a time first."; return; }
  if (!confirm(`Offer to help with "${shown.title || "this request"}" on ${formatRange(slot.startAt, slot.endAt)}?`)) return;
  button.disabled = true; button.textContent = "Sending…"; msg.textContent = "";
  const uid = state.user.uid;
  const requestRef = doc(db, "requests", requestId);
  const connectionRef = doc(collection(db, "help_connections"));
  try {
    await runTransaction(db, async tx => {
      const reqSnap = await tx.get(requestRef);
      const helperSnap = await tx.get(doc(db, "users", uid));
      if (!reqSnap.exists()) throw new Error("This request no longer exists.");
      const data = reqSnap.data();
      if (!canTakePartIn(data.serviceType, helperSnap.data() || {})) throw new Error(isOnline(data.serviceType) ? "Finish joining before offering help." : "In-person Seva is for Verified Members. Get verified from your Profile page.");
      const status = String(data.status || "");
      const requesterId = String(data.requesterId || "");
      const rawTitle = String(data.title || "").trim();
      const safeTitle = (shown.title || "").trim() || rawTitle || "Seva request";
      if (!requesterId) throw new Error("This request is missing requester information.");
      if (requesterId === uid) throw new Error("You cannot offer help on your own request.");
      if (status === "pending_admin_approval") throw new Error("This request is already waiting for admin approval.");
      if (status === "accepted") throw new Error("This request has already been accepted.");
      if (status !== "open") throw new Error("This request is no longer open.");
      const start = Timestamp.fromDate(slot.startAt);
      const end = Timestamp.fromDate(slot.endAt);
      tx.update(requestRef, {
        status: "pending_admin_approval",
        pendingHelperId: uid,
        pendingConnectionId: connectionRef.id,
        pendingApprovalAt: serverTimestamp(),
        confirmedStartAt: start,
        confirmedEndAt: end,
        confirmedTimeSlotId: slot.id
      });
      tx.set(connectionRef, {
        requestId,
        requestTitle: safeTitle,
        description: String(data.description || ""),
        requestPhotoUrl: String(data.requestPhotoUrl || ""),
        requestPhotoStoragePath: String(data.requestPhotoStoragePath || ""),
        requesterId,
        helperId: uid,
        participantIds: [requesterId, uid],
        status: "pending_admin_approval",
        adminApproved: false,
        approvedAt: null,
        approvedBy: null,
        rejectedAt: null,
        rejectedBy: null,
        chatId: null,
        sessionId: null,
        locationSessionId: null,
        serviceType: String(data.serviceType ?? "Not specified"),
        timeFrame: String(data.timeFrame ?? "Not specified"),
        area: String(data.area ?? "Unknown area"),
        dateNeeded: data.dateNeeded ?? null,
        confirmedStartAt: start,
        confirmedEndAt: end,
        confirmedTimeSlotId: slot.id,
        proposedTimeSlots: data.proposedTimeSlots ?? [],
        tags: Array.isArray(data.tags) ? data.tags : [],
        locationName: String(data.locationName ?? ""),
        locationAddress: String(data.locationAddress ?? ""),
        postcode: String(data.postcode ?? ""),
        locationNotes: String(data.locationNotes ?? ""),
        createdAt: serverTimestamp(),
        createdBy: uid
      });
    });
    toast("Offer sent. An admin will check it before you're connected.", "ok");
    location.hash = `#/helping/${requestId}`;
  } catch (err) {
    msg.textContent = friendlyError(err);
    button.disabled = false; button.textContent = "Offer to help";
  }
}

/* ---------- My requests & Helping ---------- */

function viewMine(main, selectedId) { listAndDetail(main, selectedId, "mine"); }
function viewHelping(main, selectedId) { listAndDetail(main, selectedId, "helping"); }

function listAndDetail(main, selectedId, mode) {
  const uid = state.user.uid;
  const isMine = mode === "mine";
  document.title = `${isMine ? "My requests" : "Helping"} | SayVah`;
  main.innerHTML = `
    <div class="split ${selectedId ? "has-detail" : ""}">
      <section class="list-pane">
        <header class="pane-head">
          <h1>${isMine ? "My requests" : "Helping"}</h1>
          ${isMine ? `<a class="btn btn-gold btn-small" href="#/new">${icon("plus")} New request</a>` : `<a class="btn btn-surface btn-small" href="#/requests">${icon("search")} Find requests</a>`}
        </header>
        <div id="ld-list" class="list"><p class="muted pad">Loading…</p></div>
      </section>
      <section class="detail-pane" id="detail"></section>
    </div>`;
  const listEl = document.getElementById("ld-list");
  const order = { pending_admin_approval: 0, accepted: 1, active: 1, in_progress: 1, open: 2, completed: 3 };
  const sets = new Map();
  const draw = () => {
    const rows = [...sets.values()].flat()
      .filter((r, i, all) => all.findIndex(x => x.id === r.id) === i)
      .sort((a, b) => (order[a.data.status] ?? 4) - (order[b.data.status] ?? 4) || (toDate(b.data.createdAt)?.getTime() ?? 0) - (toDate(a.data.createdAt)?.getTime() ?? 0));
    listEl.innerHTML = rows.length ? rows.map(r => `<a class="list-item ${r.id === selectedId ? "active" : ""}" href="#/${mode}/${r.id}">
        ${r.data.requestPhotoUrl ? `<img src="${escapeHtml(r.data.requestPhotoUrl)}" alt="" loading="lazy" />` : `<span class="thumb"></span>`}
        <div class="row-main"><strong>${escapeHtml(r.data.title || "Seva request")}</strong><small>${escapeHtml(friendlyDay(requestStart(r.data)))}</small></div>
        ${statusPill(r.data.status)}</a>`).join("")
      : `<p class="empty pad">${isMine ? `You haven't posted any requests yet. <a href="#/new">Ask for help</a>.` : `You're not helping with anything yet. <a href="#/requests">Find a request</a>.`}</p>`;
  };
  const sub = key => q => listen(q, snap => { sets.set(key, snap.docs.map(d => ({ id: d.id, data: d.data() }))); draw(); },
    () => { listEl.innerHTML = `<p class="empty pad">Couldn't load this list.</p>`; });
  if (isMine) sub("mine")(query(collection(db, "requests"), where("requesterId", "==", uid)));
  else {
    sub("accepted")(query(collection(db, "requests"), where("acceptedBy", "==", uid)));
    sub("pending")(query(collection(db, "requests"), where("pendingHelperId", "==", uid)));
  }
  const detail = document.getElementById("detail");
  if (!selectedId) { detail.innerHTML = `<div class="detail-empty"><p>${isMine ? "Pick one of your requests to see where it's up to." : "Pick a request to see the details."}</p></div>`; return; }
  listen(doc(db, "requests", selectedId), snap => renderRequestDetail(detail, snap, mode),
    () => { detail.innerHTML = `<div class="detail-empty"><p>Couldn't load this request.</p></div>`; });
}

// Mirrors the helper's "mark completed" in MyAcceptedRequestsScreen.
function completeSeva(requestId, data) {
  const dialog = document.createElement("dialog");
  dialog.className = "dialog";
  dialog.innerHTML = `
    <form method="dialog" id="rate-form">
      <h2>Mark as completed</h2>
      <p class="muted">How did it go? Your rating helps keep SayVah safe.</p>
      <div class="stars" role="radiogroup" aria-label="Rating">
        ${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="rating" value="${n}" ${n === 5 ? "checked" : ""} /><span>${n}</span></label>`).join("")}
      </div>
      <label class="field"><span>Anything to add? (optional)</span><textarea name="comment" rows="3" maxlength="300"></textarea></label>
      <p class="form-msg" id="rate-msg" role="alert"></p>
      <div class="row end"><button class="btn btn-line" value="cancel">Cancel</button><button class="btn btn-gold" id="rate-submit" value="ok">Mark completed</button></div>
    </form>`;
  document.body.append(dialog);
  dialog.showModal();
  dialog.addEventListener("close", () => dialog.remove());
  dialog.querySelector("#rate-submit").addEventListener("click", async e => {
    e.preventDefault();
    const btn = e.currentTarget;
    const form = dialog.querySelector("#rate-form");
    const rating = Number(new FormData(form).get("rating"));
    const comment = String(new FormData(form).get("comment") || "").trim();
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      const uid = state.user.uid;
      await updateDoc(doc(db, "requests", requestId), {
        status: "completed", completedAt: serverTimestamp(), completedBy: uid, helperRatingSubmitted: true
      });
      await setDoc(doc(db, "ratings", `${requestId}_${uid}`), {
        requestId, fromUserId: uid, toUserId: String(data.requesterId || ""), rating, comment,
        type: "helper_to_requester", createdAt: serverTimestamp()
      });
      dialog.close();
      toast("Seva marked as completed. Thank you.", "ok");
    } catch (err) {
      dialog.querySelector("#rate-msg").textContent = friendlyError(err);
      btn.disabled = false; btn.textContent = "Mark completed";
    }
  });
}

/* ---------- New request ---------- */

function toLocalInput(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; }

function viewNewRequest(main) {
  document.title = "New request | SayVah";
  const p = state.profile || {};
  const verified = isActiveMember(p);
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(10, 0, 0, 0);
  main.innerHTML = `
    <div class="form-page">
      <header class="page-head"><div><a class="back" href="#/mine">${icon("back")} My requests</a><h1>Ask for help</h1>
        <p class="muted">Describe what you need. Only your area and the first part of your postcode are shown to other members; your exact address is only shared with the sevadaar an admin approves.</p></div></header>
      <form id="new-form" class="new-form" novalidate>
        <section class="panel">
          <h2>What do you need?</h2>
          <label class="field"><span>Title</span><input name="title" maxlength="80" required placeholder="e.g. Lift to the Gurdwara on Sunday" /></label>
          <label class="field"><span>Description</span><textarea name="description" rows="4" required placeholder="What needs doing, anything the helper should know"></textarea></label>
          <fieldset class="field"><legend>Type of help</legend><div class="chips">${REQUEST_TAGS.map(t => `<label class="chip-check"><input type="checkbox" name="tags" value="${t}" /><span>${t}</span></label>`).join("")}</div></fieldset>
          <fieldset class="field"><legend>In person or online?</legend><div class="chips">${SERVICE_TYPES.map((t, i) => `<label class="chip-check"><input type="radio" name="serviceType" value="${t}" ${i === (verified ? 0 : 1) ? "checked" : ""} /><span>${t}</span></label>`).join("")}</div></fieldset>
          <div id="type-notice"></div>
        </section>
        <section class="panel">
          <h2>Where?</h2>
          <div class="grid2">
            <label class="field"><span>Area or town</span><input name="area" required value="${escapeHtml(pickFirstString(p, ["area", "locationName", "location"]))}" /></label>
            <label class="field in-person"><span>Place name <small class="muted">(optional)</small></span><input name="locationName" placeholder="e.g. Home, Tesco Camberley" /></label>
            <label class="field in-person"><span>Address</span><input name="locationAddress" autocomplete="street-address" /></label>
            <label class="field in-person"><span>Postcode</span><input name="postcode" autocomplete="postal-code" /></label>
          </div>
          <label class="field"><span>Notes for the helper <small class="muted">(optional, private)</small></span><textarea name="locationNotes" rows="2" maxlength="500"></textarea></label>
        </section>
        <section class="panel">
          <h2>When?</h2>
          <p class="muted small">Suggest up to 4 times. The sevadaar picks one that works for them.</p>
          <div id="slots" class="stack"></div>
          <button type="button" class="btn btn-line btn-small" id="add-slot">${icon("plus")} Add another time</button>
        </section>
        <section class="panel">
          <h2>Photo <small class="muted">(optional)</small></h2>
          <p class="muted small">A photo can help people see what's involved. Leave out faces, addresses and anything private.</p>
          <label class="photo-drop"><input type="file" name="photo" accept="image/*" /><span id="photo-label">Choose a photo</span><span id="photo-preview" class="photo-preview"></span></label>
          <label class="check"><input type="checkbox" name="isAnonymous" /><span>Hide my name from other members on this request</span></label>
        </section>
        <div class="submit-bar">
          <p class="form-msg" id="new-msg" role="alert"></p>
          <button class="btn btn-gold" type="submit" id="new-submit">Post request</button>
        </div>
      </form>
    </div>`;

  const form = document.getElementById("new-form");
  const slotsEl = document.getElementById("slots");
  const addSlot = (start = tomorrow) => {
    if (slotsEl.children.length >= 4) return;
    const end = new Date(start.getTime() + 3600000);
    const row = document.createElement("div");
    row.className = "slot-row";
    row.innerHTML = `<label class="field"><span>Starts</span><input type="datetime-local" class="s-start" value="${toLocalInput(start)}" /></label>
      <label class="field"><span>Ends</span><input type="datetime-local" class="s-end" value="${toLocalInput(end)}" /></label>
      <button type="button" class="link-button remove-slot">Remove</button>`;
    row.querySelector(".remove-slot").onclick = () => { if (slotsEl.children.length > 1) row.remove(); };
    row.querySelector(".s-start").addEventListener("change", e => {
      const s = new Date(e.target.value);
      if (!isNaN(s)) row.querySelector(".s-end").value = toLocalInput(new Date(s.getTime() + 3600000));
    });
    slotsEl.append(row);
  };
  addSlot();
  document.getElementById("add-slot").onclick = () => addSlot(new Date(tomorrow.getTime() + slotsEl.children.length * 86400000));

  const inPerson = () => form.serviceType.value === "In Person";
  const syncType = () => {
    form.querySelectorAll(".in-person").forEach(el => el.hidden = !inPerson());
    const notice = inPerson() || isRestricted(state.profile) ? profileNotice(form.serviceType.value) : "";
    document.getElementById("type-notice").innerHTML = notice;
    document.getElementById("new-submit").disabled = Boolean(notice);
  };
  form.querySelectorAll("input[name=serviceType]").forEach(r => r.addEventListener("change", syncType));
  syncType();

  const photoInput = form.photo;
  photoInput.addEventListener("change", () => {
    const file = photoInput.files[0];
    const preview = document.getElementById("photo-preview");
    preview.innerHTML = "";
    if (!file) return;
    const img = new Image();
    img.src = URL.createObjectURL(file);
    img.alt = "Your chosen photo";
    preview.append(img);
    document.getElementById("photo-label").textContent = file.name;
  });

  form.addEventListener("submit", e => submitRequest(e, form));
}

// Mirrors CreateRequestScreen.postRequest in the app.
async function submitRequest(event, form) {
  event.preventDefault();
  const msg = document.getElementById("new-msg");
  const button = document.getElementById("new-submit");
  const val = name => String(form[name]?.value || "").trim();
  const title = val("title"), description = val("description"), area = val("area");
  const serviceType = form.serviceType.value;
  const tags = [...form.querySelectorAll("input[name=tags]:checked")].map(i => i.value);
  const file = form.photo.files[0];
  msg.textContent = "";

  if (!title || !description || !area) { msg.textContent = "Please fill in the title, description and area."; return; }
  const slots = [...document.querySelectorAll(".slot-row")].map((row, i) => ({
    id: `slot_${Date.now()}_${i}`,
    startAt: new Date(row.querySelector(".s-start").value),
    endAt: new Date(row.querySelector(".s-end").value)
  }));
  const now = new Date(), seen = new Set();
  for (const s of slots) {
    if (isNaN(s.startAt) || isNaN(s.endAt)) { msg.textContent = "Fill in a start and end for each time."; return; }
    if (s.startAt <= now) { msg.textContent = "Each start time must be in the future."; return; }
    if (s.endAt <= s.startAt) { msg.textContent = "Each end time must be after the start time."; return; }
    const key = `${s.startAt.toISOString()}_${s.endAt.toISOString()}`;
    if (seen.has(key)) { msg.textContent = "Remove duplicate times."; return; }
    seen.add(key);
  }
  if (!slots.length) { msg.textContent = "Add at least one time."; return; }
  if (file && !file.type.startsWith("image/")) { msg.textContent = "The photo needs to be an image file."; return; }
  if (file && file.size >= 10 * 1024 * 1024) { msg.textContent = "That photo is too big. Please use one under 10 MB."; return; }
  const inPerson = !isOnline(serviceType);
  if (serviceType === "In Person" && (!val("locationAddress") || !val("postcode"))) { msg.textContent = "Please add an address and postcode for in-person help."; return; }
  if (!confirm(`Post "${title}"?\n\nOther members will see the title, description,${file ? " photo," : ""} ${area} and your suggested times.`)) return;

  button.disabled = true; button.textContent = "Posting…";
  try {
    const uid = state.user.uid;
    if (!inPerson && !await ensureJoined()) { button.disabled = false; button.textContent = "Post request"; return; }
    const fresh = (await getDoc(doc(db, "users", uid))).data() || {};
    if (!canTakePartIn(serviceType, fresh)) throw new Error(inPerson ? "In-person Seva is for Verified Members. Get verified from your Profile page, or ask for online help." : "Finish joining before you ask for help.");

    const requestRef = doc(collection(db, "requests"));
    const storagePath = file ? `request_images/${requestRef.id}/request_${Date.now()}.jpg` : "";
    let requestPhotoUrl = "";
    if (file) {
      const uploaded = await uploadBytes(storageRef(storage, storagePath), file, {
        contentType: file.type || "image/jpeg",
        customMetadata: { requestId: requestRef.id, ownerId: uid }
      });
      requestPhotoUrl = await getDownloadURL(uploaded.ref);
    }
    const first = slots[0];

    await setDoc(requestRef, {
      title, description, area,
      postcodeArea: inPerson ? outwardCode(val("postcode")) : "",
      tags,
      dateNeeded: Timestamp.fromDate(first.startAt),
      timeFrame: formatRange(first.startAt, first.endAt),
      proposedTimeSlots: slots.map(s => ({ id: s.id, startAt: Timestamp.fromDate(s.startAt), endAt: Timestamp.fromDate(s.endAt) })),
      serviceType,
      status: "open",
      createdAt: serverTimestamp(),
      requesterId: uid,
      isAnonymous: form.isAnonymous.checked,
      requestPhotoUrl,
      requestPhotoStoragePath: storagePath,
      onBehalfOf: false
    });
    await setDoc(doc(db, "requests", requestRef.id, "private", "location"), {
      locationName: inPerson ? val("locationName") : "",
      locationAddress: inPerson ? val("locationAddress") : "",
      postcode: inPerson ? val("postcode") : "",
      locationNotes: val("locationNotes"),
      updatedAt: serverTimestamp()
    });
    toast("Request posted. Other members can see it now.", "ok");
    location.hash = `#/mine/${requestRef.id}`;
  } catch (err) {
    msg.textContent = friendlyError(err);
    button.disabled = false; button.textContent = "Post request";
  }
}

/* ---------- Chats ---------- */

function viewChats(main, selectedId) {
  document.title = "Chats | SayVah";
  const uid = state.user.uid;
  main.innerHTML = `
    <div class="split chats ${selectedId ? "has-detail" : ""}">
      <section class="list-pane">
        <header class="pane-head"><h1>Chats</h1><button class="btn btn-surface btn-small" id="support-btn">Message SayVah Support</button></header>
        <div id="chat-list" class="list"><p class="muted pad">Loading chats…</p></div>
      </section>
      <section class="detail-pane chat-pane" id="detail"></section>
    </div>`;
  const listEl = document.getElementById("chat-list");
  listen(query(collection(db, "chats"), where("participantIds", "array-contains", uid), orderBy("lastMessageAt", "desc")), snap => {
    const chats = snap.docs.filter(d => !(d.data().archivedBy || []).includes(uid));
    listEl.innerHTML = chats.length ? chats.map(d => chatRow(d.id, d.data()).replace('class="row-item"', `class="row-item ${d.id === selectedId ? "active" : ""}"`)).join("")
      : `<p class="empty pad">No chats yet. A chat opens once an admin approves a connection between you and someone else.</p>`;
  }, () => { listEl.innerHTML = `<p class="empty pad">Couldn't load chats.</p>`; });

  document.getElementById("support-btn").onclick = async () => {
    try {
      const id = `support_${uid}`;
      await setDoc(doc(db, "chats", id), {
        type: "support", title: "SayVah Support",
        description: "Need help with SayVah? Message the SayVah team directly.",
        supportUserId: uid, participantIds: [uid, "support_team"], requestId: null,
        createdBy: uid, updatedAt: serverTimestamp()
      }, { merge: true });
      location.hash = `#/chats/${encodeURIComponent(id)}`;
    } catch (err) { toast(friendlyError(err), "err"); }
  };

  const detail = document.getElementById("detail");
  if (!selectedId) { detail.innerHTML = `<div class="detail-empty"><p>Pick a chat to read and reply.</p></div>`; return; }
  openChat(detail, selectedId);
}

async function openChat(detail, chatId) {
  const uid = state.user.uid;
  detail.innerHTML = `
    <header class="chat-head"><a class="back" href="#/chats">${icon("back")}</a><div><strong id="chat-title">Chat</strong><small id="chat-sub" class="muted"></small></div></header>
    <div class="gate" id="chat-gate" hidden></div>
    <div class="messages" id="messages"><p class="muted pad">Loading messages…</p></div>
    <form class="composer" id="composer">
      <textarea id="msg-input" rows="1" placeholder="Write a message" aria-label="Message"></textarea>
      <button class="btn btn-gold" type="submit" aria-label="Send">${icon("send")}</button>
    </form>`;
  let unlocked = true;
  listen(doc(db, "chats", chatId), async snap => {
    const data = snap.data() || {};
    document.getElementById("chat-title").textContent = data.type === "support" ? "SayVah Support" : data.title || "Chat";
    const others = (data.participantIds || []).filter(p => p !== uid);
    if (data.type !== "support" && others[0]) userName(others[0]).then(n => { const s = document.getElementById("chat-sub"); if (s) s.textContent = `with ${n}`; });
    if (data.requestId) {
      try {
        const req = (await getDoc(doc(db, "requests", data.requestId))).data() || {};
        const status = String(req.status || "").toLowerCase();
        unlocked = status === "accepted" || status === "completed";
        const gate = document.getElementById("chat-gate");
        if (gate) {
          gate.hidden = unlocked;
          gate.innerHTML = `${icon("lock")} <span>This chat unlocks once a SayVah admin approves the connection.</span>`;
        }
        document.getElementById("composer")?.classList.toggle("locked", !unlocked);
      } catch { unlocked = false; }
    }
  }, () => { detail.innerHTML = `<div class="detail-empty"><p>You don't have access to this chat.</p></div>`; });

  const messagesEl = document.getElementById("messages");
  listen(query(collection(db, "chats", chatId, "messages"), orderBy("createdAt", "asc")), snap => {
    let lastDay = "";
    messagesEl.innerHTML = snap.docs.length ? snap.docs.map(d => {
      const m = d.data();
      const when = toDate(m.createdAt);
      const day = when ? when.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : "";
      const divider = day && day !== lastDay ? `<div class="day">${escapeHtml(day)}</div>` : "";
      lastDay = day || lastDay;
      if (m.type && m.type !== "text") return `${divider}<p class="system">${escapeHtml(m.text || "Update")}</p>`;
      const mine = m.senderId === uid;
      return `${divider}<div class="bubble ${mine ? "mine" : ""}"><p>${escapeHtml(m.text || "")}</p><time>${escapeHtml(formatTime(when))}</time></div>`;
    }).join("") : `<p class="empty pad">No messages yet. Say hello.</p>`;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }, () => { messagesEl.innerHTML = `<p class="empty pad">Couldn't load messages.</p>`; });

  const input = document.getElementById("msg-input");
  input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight, 160)}px`; });
  input.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); document.getElementById("composer").requestSubmit(); } });
  let sending = false;
  // Mirrors ChatScreen.sendMessage in the app.
  document.getElementById("composer").addEventListener("submit", async e => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || sending) return;
    if (!unlocked) { toast("This chat is locked until an admin approves the connection.", "err"); return; }
    sending = true;
    const now = Timestamp.now();
    input.value = ""; input.style.height = "auto";
    try {
      await addDoc(collection(db, "chats", chatId, "messages"), { text, senderId: uid, createdAt: now, type: "text" });
      await setDoc(doc(db, "chats", chatId), { lastMessage: text, lastMessageSenderId: uid, lastMessageAt: now }, { merge: true });
    } catch (err) {
      input.value = text;
      toast(`Message not sent. ${friendlyError(err)}`, "err");
    } finally { sending = false; }
  });
}

/* ---------- Profile ---------- */

// Same checks as the app's LinkedinUrlService.normalize.
function normalizeLinkedin(input) {
  const trimmed = String(input || "").trim();
  if (!trimmed) return "";
  let url;
  try { url = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`); } catch { return ""; }
  const host = url.hostname.toLowerCase();
  if (!["https:", "http:"].includes(url.protocol)) return "";
  if (host !== "linkedin.com" && host !== "www.linkedin.com") return "";
  const path = url.pathname.replace(/\/+$/, "");
  if (!/^\/(in|pub|company|school)\/[A-Za-z0-9._%\-]+$/.test(path)) return "";
  return `https://www.linkedin.com${path}`;
}
// Same rule as the app's AreaService.isSelectableArea.
function isSelectableArea(d) {
  const status = String(d.status || "").trim().toLowerCase();
  const active = d.isActive ?? d.active;
  const visible = d.isVisible ?? d.visible;
  return !["rejected", "inactive", "disabled", "hidden"].includes(status) && active !== false && visible !== false;
}
function verificationStatus(d) {
  if (isVerified(d)) return "verified";
  if (missingRequirements(d).length || pickFirstBool(d, ["isApproved", "approved"]) === false) return "incomplete";
  const s = pickFirstString(d, ["verificationStatus"]).toLowerCase();
  return ["pending_review", "changes_requested", "ready_for_review"].includes(s) ? s : "ready_for_review";
}

async function viewProfile(main) {
  document.title = "Profile | SayVah";
  const user = state.user;
  const uid = user.uid;
  main.innerHTML = `<div class="form-page"><header class="page-head"><div><h1>Your profile</h1></div></header><p class="muted pad">Loading your profile…</p></div>`;

  const [userSnap, contactSnap, areasSnap, gurdwarasSnap, trustSnap] = await Promise.all([
    getDoc(doc(db, "users", uid)),
    getDoc(doc(db, "users", uid, "private", "contact")).catch(() => null),
    getDocs(collection(db, "locations")).catch(() => null),
    getDocs(query(collection(db, "gurdwaras"), orderBy("name"))).catch(() => null),
    getDoc(doc(db, "trustProfiles", uid)).catch(() => null)
  ]);
  if (!location.hash.startsWith("#/profile")) return;
  const p = userSnap.data() || {};
  const contact = contactSnap?.data() || {};
  // Older app versions kept contact details on the public profile.
  const phone = contact.phone || p.phone || "";
  state.phone = phone;
  const homePostcode = contact.homePostcode || p.homePostcode || "";
  const areas = (areasSnap?.docs || []).map(d => ({ id: d.id, data: d.data() }))
    .filter(a => isSelectableArea(a.data))
    .map(a => ({ id: a.id, name: pickFirstString(a.data, ["name", "title", "area"]), region: pickFirstString(a.data, ["region", "county", "serviceRegion", "serviceArea"]) }))
    .filter(a => a.name).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const gurdwaras = (gurdwarasSnap?.docs || []).map(d => ({ id: d.id, name: String(d.data().name || "Unnamed Gurdwara") }));
  const trust = trustSnap?.data() || {};

  let areaId = pickFirstString(p, ["locationId"]);
  const areaName = pickFirstString(p, ["locationName", "area", "location"]);
  if (!areas.some(a => a.id === areaId)) areaId = areas.find(a => a.name.toLowerCase() === areaName.toLowerCase())?.id || "";
  const originalOrgId = String(p.organisationId || "");
  const originalOrgStatus = String(p.organisationStatus || "none");
  const skills = new Set(Array.isArray(p.skills) ? p.skills.map(String) : []);
  const photoUrl = String(p.photoUrl || "");
  const radius = Math.round(Number(p.preferredRadiusMiles ?? 10)) || 10;
  const orgStatusText = { pending: "Waiting for the Gurdwara to confirm", approved: "Confirmed", rejected: "Not confirmed" }[originalOrgStatus] || "";

  main.innerHTML = `
    <div class="form-page profile-page">
      <header class="page-head"><div><h1>Your profile</h1>
        <p class="muted">This is what other SayVah members see when you ask for or offer help. Changes show up in the app straight away.</p></div></header>
      <form id="profile-form" class="new-form profile-grid" novalidate>
        <div class="stack-lg">
          <section class="panel">
            <h2>Photo</h2>
            <div class="photo-row">
              <span id="avatar-preview" class="avatar-lg">${escapeHtml(displayName(p).charAt(0))}${photoUrl ? `<img src="${escapeHtml(photoUrl)}" alt="Your profile picture" onerror="this.remove()" />` : ""}</span>
              <div class="stack">
                <label class="btn btn-surface btn-small file-btn">Choose a new photo<input type="file" name="photo" accept="image/*" /></label>
                <button type="button" class="link-button" id="remove-photo" ${photoUrl ? "" : "hidden"}>Remove photo</button>
                <p class="muted small">A clear photo of your face helps people trust who they're meeting.</p>
              </div>
            </div>
          </section>
          <section class="panel">
            <h2>About you</h2>
            <label class="field"><span>Full name</span><input name="fullName" maxlength="80" required value="${escapeHtml(p.fullName || "")}" /></label>
            <label class="field"><span>Your SayVah area</span>
              <select name="areaId" required>
                <option value="">Choose your area</option>
                ${areas.map(a => `<option value="${escapeHtml(a.id)}" ${a.id === areaId ? "selected" : ""}>${escapeHtml(a.name)}${a.region ? ` (${escapeHtml(a.region)})` : ""}</option>`).join("")}
              </select></label>
            ${!areaId && areaName ? `<p class="muted small">Your profile currently says "${escapeHtml(areaName)}". Pick the matching area from the list.</p>` : ""}
            <label class="field"><span>Gurdwara or organisation</span>
              <select name="organisationId">
                <option value="">No affiliation</option>
                ${gurdwaras.map(g => `<option value="${escapeHtml(g.id)}" ${g.id === originalOrgId ? "selected" : ""}>${escapeHtml(g.name)}</option>`).join("")}
              </select></label>
            <p class="muted small" id="org-note">${orgStatusText ? `Status: ${escapeHtml(orgStatusText)}.` : "Choosing one asks that Gurdwara's admin to confirm you."}</p>
            <label class="field"><span>About you <small class="muted">(optional)</small></span><textarea name="about" rows="4" maxlength="600" placeholder="A little about you and how you like to help">${escapeHtml(p.about || "")}</textarea></label>
            <label class="field"><span>LinkedIn profile <small class="muted">(optional)</small></span><input name="linkedinUrl" inputmode="url" placeholder="linkedin.com/in/your-name" value="${escapeHtml(p.linkedinUrl || "")}" /></label>
          </section>
          <section class="panel">
            <h2>Skills you can offer</h2>
            <p class="muted small">Requests that match your skills are shown to you first.</p>
            <div class="chips">${SKILLS.map(sk => `<label class="chip-check"><input type="checkbox" name="skills" value="${escapeHtml(sk)}" ${skills.has(sk) ? "checked" : ""} /><span>${escapeHtml(sk)}</span></label>`).join("")}</div>
            <label class="field"><span>How far you're happy to travel: <b id="radius-out">${radius} miles</b></span>
              <input type="range" name="radius" min="1" max="50" step="1" value="${radius}" class="range" /></label>
          </section>
        </div>

        <div class="stack-lg">
          <section class="panel" id="status-panel"></section>
          <section class="panel">
            <h2>Private contact details</h2>
            <p class="muted small">Only you, SayVah admins and your Gurdwara's admin can see these. Other members never do. We ring your phone number to confirm it before approving you for in-person Seva.</p>
            <label class="field"><span>Phone number</span><input name="phone" type="tel" maxlength="40" autocomplete="tel" value="${escapeHtml(phone)}" /></label>
            <label class="field"><span>Home postcode</span><input name="homePostcode" maxlength="16" autocomplete="postal-code" value="${escapeHtml(homePostcode)}" /></label>
            <label class="field"><span>Emergency contact name</span><input name="emergencyContactName" maxlength="80" value="${escapeHtml(contact.emergencyContactName || "")}" /></label>
            <label class="field"><span>Emergency contact phone</span><input name="emergencyContactPhone" type="tel" maxlength="40" value="${escapeHtml(contact.emergencyContactPhone || "")}" /></label>
            <p class="muted small">Sign-in email: ${escapeHtml(user.email || "")}</p>
          </section>
          <section class="panel">
            <h2>Your SayVah record</h2>
            <div class="kv-mini">
              <div><span>Trust score</span><b>${escapeHtml(String(trust.trustScore ?? 50))}</b></div>
              <div><span>Rating</span><b>${trust.ratingCount ? `${Number(trust.ratingAverage || 0).toFixed(1)} (${escapeHtml(String(trust.ratingCount))})` : "None yet"}</b></div>
              <div><span>Seva given</span><b>${escapeHtml(String(trust.completedHelps ?? 0))}</b></div>
              <div><span>Help received</span><b>${escapeHtml(String(trust.completedRequests ?? 0))}</b></div>
            </div>
          </section>
        </div>

        <div class="submit-bar profile-submit">
          <p class="form-msg" id="profile-msg" role="alert"></p>
          <button class="btn btn-gold" type="submit" id="profile-save">Save changes</button>
        </div>
      </form>
    </div>`;

  const form = document.getElementById("profile-form");
  let removePhoto = false;
  form.radius.addEventListener("input", () => { document.getElementById("radius-out").textContent = `${form.radius.value} miles`; });
  form.organisationId.addEventListener("change", () => {
    const id = form.organisationId.value;
    document.getElementById("org-note").textContent = !id ? "No affiliation."
      : id === originalOrgId && orgStatusText ? `Status: ${orgStatusText}.` : "That Gurdwara's admin will be asked to confirm you.";
  });
  form.photo.addEventListener("change", () => {
    const file = form.photo.files[0];
    if (!file) return;
    removePhoto = false;
    const img = new Image();
    img.src = URL.createObjectURL(file);
    img.alt = "Your new profile picture";
    document.getElementById("avatar-preview").replaceChildren(img);
    document.getElementById("remove-photo").hidden = false;
  });
  document.getElementById("remove-photo").addEventListener("click", () => {
    removePhoto = true;
    form.photo.value = "";
    document.getElementById("avatar-preview").textContent = displayName(p).charAt(0);
    document.getElementById("remove-photo").hidden = true;
  });
  renderStatusPanel();
  form.addEventListener("submit", e => saveProfile(e, { form, areas, gurdwaras, originalOrgId, originalOrgStatus, photoUrl, getRemovePhoto: () => removePhoto }));
}

function renderStatusPanel() {
  const panel = document.getElementById("status-panel");
  if (!panel) return;
  const p = state.profile || {};
  const status = verificationStatus(p);
  const missing = missingRequirements(p);
  const review = pickFirstString(p, ["verificationReviewMessage"]);
  const joined = isCommunityMember(auth.currentUser, p);
  if (!phoneLooksRight(state.phone)) missing.push("a phone number (10 to 15 digits)");
  const submit = `<button type="button" class="btn btn-gold btn-small" id="submit-review">Submit for verification</button>`;
  const inPersonNeeds = `<p class="notice notice-warn">For in-person Seva, your profile still needs ${escapeHtml(missing.join(", ") || "approval")}. Add it and save, then submit for approval.</p>`;
  const body = `<p><b>${isActiveMember(p) ? "Verified Member" : joined ? "Community Member" : "Joining"}</b></p>
    ${status === "verified" ? "" : `<p class="muted small">Community Members give and receive Seva online, post, join groups and make friends. Verified Members can also do Seva in person and join Group Seva shifts.</p>`}` + (
    status === "verified" ? (missingRequirements(p).length ? `<p class="notice notice-warn">You're approved, but your profile still needs ${escapeHtml(missingRequirements(p).join(", "))}.</p>` : `<p class="notice notice-ok">You're approved for Seva in person and online.</p>`)
    : status === "pending_review" ? `<p class="notice">Thanks, a SayVah admin is checking your details and will ring your number. In-person Seva opens once you're approved.</p>`
    : (status === "changes_requested" ? `<p class="notice notice-warn">An admin asked for some changes${review ? `: “${escapeHtml(review)}”` : "."} Update your profile, then submit it again.</p>` : "")
      + (status === "incomplete" || missing.length ? inPersonNeeds : status === "changes_requested" ? submit : `<p class="notice">Your profile is ready. Send it to a SayVah admin for approval.</p>${submit}`)
  ) + `<p class="muted small">${escapeHtml(NOT_A_BACKGROUND_CHECK)}</p>`;
  panel.innerHTML = `<h2>Account status</h2>${body}`;
  document.getElementById("submit-review")?.addEventListener("click", submitForReview);
}

// Mirrors the verification checklist's submit in the app.
async function submitForReview(e) {
  const btn = e.currentTarget;
  btn.disabled = true; btn.textContent = "Sending…";
  try {
    const uid = state.user.uid;
    const latest = (await getDoc(doc(db, "users", uid))).data() || {};
    if (verificationStatus(latest) === "pending_review") return;
    const contact = (await getDoc(doc(db, "users", uid, "private", "contact"))).data() || {};
    if (!phoneLooksRight(contact.phone || latest.phone)) throw new Error("Please add and save a phone number we can ring to confirm.");
    if (missingRequirements(latest).length || isVerified(latest)) throw new Error("Please complete the missing profile items and save first.");
    await setDoc(doc(db, "users", uid), {
      verificationStatus: "pending_review",
      verificationRequestedAt: serverTimestamp(),
      verificationReviewMessage: null,
      isVerified: false,
      updatedAt: serverTimestamp()
    }, { merge: true });
    toast("Sent. A SayVah admin will check your account.", "ok");
  } catch (err) {
    toast(friendlyError(err), "err");
    btn.disabled = false; btn.textContent = "Submit for verification";
  }
}

// Mirrors EditProfileScreen.saveProfile in the app.
async function saveProfile(event, ctx) {
  event.preventDefault();
  const { form, areas, gurdwaras, originalOrgId, originalOrgStatus } = ctx;
  const msg = document.getElementById("profile-msg");
  const button = document.getElementById("profile-save");
  const user = state.user;
  const val = name => String(form[name]?.value || "").trim();
  const fullName = val("fullName");
  const area = areas.find(a => a.id === form.areaId.value);
  const linkedinRaw = val("linkedinUrl");
  const linkedinUrl = normalizeLinkedin(linkedinRaw);
  const file = form.photo.files[0];
  msg.textContent = "";

  if (!fullName || !area) { msg.textContent = "Please fill in at least your full name and area."; return; }
  if (linkedinRaw && !linkedinUrl) { msg.textContent = "That LinkedIn link doesn't look right. Use your profile address, e.g. linkedin.com/in/your-name."; return; }
  if (file && !file.type.startsWith("image/")) { msg.textContent = "Your photo needs to be an image file."; return; }
  if (file && file.size >= 10 * 1024 * 1024) { msg.textContent = "That photo is too big. Please use one under 10 MB."; return; }

  button.disabled = true; button.textContent = "Saving…";
  try {
    let photoUrl = ctx.getRemovePhoto() ? "" : ctx.photoUrl;
    if (file) {
      const uploaded = await uploadBytes(storageRef(storage, `profile_pictures/${user.uid}/profile_${Date.now()}.jpg`), file, { contentType: file.type || "image/jpeg" });
      photoUrl = await getDownloadURL(uploaded.ref);
    }
    const orgId = form.organisationId.value;
    const orgName = gurdwaras.find(g => g.id === orgId)?.name || "";
    const orgStatus = !orgId ? "none" : orgId === originalOrgId ? originalOrgStatus : "pending";

    // Role is deliberately not saved here, as in the app.
    await setDoc(doc(db, "users", user.uid), {
      fullName,
      // Contact details are saved privately below; clear any legacy public copies.
      phone: deleteField(),
      email: deleteField(),
      homePostcode: deleteField(),
      area: area.name,
      locationName: area.name,
      locationId: area.id,
      affiliation: orgName,
      organisationId: orgId,
      organisationName: orgName,
      organisationStatus: orgStatus,
      about: val("about"),
      linkedinUrl: linkedinUrl || deleteField(),
      photoUrl,
      skills: [...form.querySelectorAll("input[name=skills]:checked")].map(i => i.value),
      preferredRadiusMiles: Number(form.radius.value)
    }, { merge: true });

    await setDoc(doc(db, "users", user.uid, "private", "contact"), {
      phone: val("phone"),
      email: user.email ?? null,
      homePostcode: val("homePostcode"),
      emergencyContactName: val("emergencyContactName"),
      emergencyContactPhone: val("emergencyContactPhone"),
      updatedAt: serverTimestamp()
    }, { merge: true });

    try { await touchTrustProfile(user); } catch { /* the server keeps it in sync anyway */ }

    toast("Profile saved.", "ok");
    location.hash = "#/";
  } catch (err) {
    msg.textContent = friendlyError(err);
    button.disabled = false; button.textContent = "Save changes";
  }
}

// Mirrors TrustService.syncAndRecalculate: make sure the trust profile exists, then nudge it.
async function touchTrustProfile(user) {
  const trustRef = doc(db, "trustProfiles", user.uid);
  if (!(await getDoc(trustRef)).exists()) {
    await setDoc(trustRef, {
      userId: user.uid, trustScore: 50, ratingAverage: 0.0, ratingCount: 0, ratingTotal: 0,
      completedRequests: 0, completedHelps: 0, cancelCount: 0, reportCount: 0, noShowCount: 0,
      emailVerified: user.emailVerified, phoneVerified: false, idVerified: false, photoVerified: false,
      backgroundCheckVerified: false, badgeLevel: "new", createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
  }
  await setDoc(trustRef, { userId: user.uid, emailVerified: user.emailVerified, updatedAt: serverTimestamp() }, { merge: true });
}

/* ---------- Group seva ---------- */

// Same shape as the app's SevaEvent.fromDoc / SevaShift.fromMap.
function sevaEventFrom(id, data) {
  const counts = data.signupCounts && typeof data.signupCounts === "object" ? data.signupCounts : {};
  const shifts = (Array.isArray(data.shifts) ? data.shifts : [])
    .filter(s => s && typeof s === "object")
    .map(s => ({ id: String(s.id ?? ""), label: String(s.label ?? ""), startAt: toDate(s.startAt), endAt: toDate(s.endAt), capacity: Math.trunc(Number(s.capacity ?? 1)) || 1 }))
    .filter(s => s.startAt && s.endAt);
  const ev = {
    id, title: String(data.title ?? "Group seva"), description: String(data.description ?? ""),
    category: String(data.category ?? "Other"), gurdwaraName: String(data.gurdwaraName ?? ""),
    area: String(data.area ?? ""), locationText: String(data.locationText ?? ""),
    startAt: toDate(data.startAt) || new Date(), endAt: toDate(data.endAt) || new Date(),
    status: String(data.status ?? "published"), shifts,
    filled: shift => Math.trunc(Number(counts[shift.id] ?? 0)) || 0
  };
  ev.totalCapacity = shifts.reduce((t, s) => t + s.capacity, 0);
  ev.totalSignedUp = shifts.reduce((t, s) => t + ev.filled(s), 0);
  return ev;
}
function eventWhen(ev) { return `${friendlyDay(ev.startAt).split(", ")[0]}, ${formatTime(ev.startAt)}-${formatTime(ev.endAt)}`; }
function signupIdFor(eventId) { return `${eventId}_${state.user.uid}`; }

function viewGroupSeva(main, selectedId) {
  document.title = "Group seva | SayVah";
  main.innerHTML = `
    <div class="split ${selectedId ? "has-detail" : ""}">
      <section class="list-pane">
        <header class="pane-head">
          <h1>Group seva</h1>
          <p class="muted small">Langar, cleaning, setup and more. Join a shift with your sangat.</p>
        </header>
        <div id="gs-list" class="list"><p class="muted pad">Loading events…</p></div>
      </section>
      <section class="detail-pane" id="detail"></section>
    </div>`;
  const listEl = document.getElementById("gs-list");
  const going = new Set();
  let events = [];
  const draw = () => {
    listEl.innerHTML = events.length ? events.map(ev => {
      const pct = ev.totalCapacity ? Math.min(100, Math.round(ev.totalSignedUp / ev.totalCapacity * 100)) : 0;
      return `<a class="list-item event-item ${ev.id === selectedId ? "active" : ""}" href="#/group/${encodeURIComponent(ev.id)}">
        <div class="row-main">
          <div class="event-tags"><span class="tag">${escapeHtml(ev.category)}</span>${going.has(ev.id) ? `<span class="pill status-accepted">You're going</span>` : ""}</div>
          <strong>${escapeHtml(ev.title)}</strong>
          <small>${escapeHtml(eventWhen(ev))}${ev.gurdwaraName ? ` · ${escapeHtml(ev.gurdwaraName)}` : ""}</small>
          <span class="fill" aria-label="${ev.totalSignedUp} of ${ev.totalCapacity} places taken"><span style="width:${pct}%"></span></span>
          <small>${ev.totalSignedUp} of ${ev.totalCapacity} places taken</small>
        </div></a>`;
    }).join("") : `<p class="empty pad">No group seva coming up right now. Check back soon.</p>`;
  };
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  listen(query(collection(db, "sevaEvents"), where("startAt", ">=", Timestamp.fromDate(startOfToday)), orderBy("startAt"), limit(50)), snap => {
    events = snap.docs.map(d => sevaEventFrom(d.id, d.data())).filter(ev => ev.status === "published");
    draw();
  }, () => { listEl.innerHTML = `<p class="empty pad">Couldn't load group seva.</p>`; });
  listen(query(collection(db, "sevaEventSignups"), where("userId", "==", state.user.uid)), snap => {
    going.clear();
    snap.docs.forEach(d => going.add(String(d.data().eventId || "")));
    draw();
  });

  const detail = document.getElementById("detail");
  if (!selectedId) { detail.innerHTML = `<div class="detail-empty"><p>Pick an event to see its shifts and sign up.</p></div>`; return; }
  let ev = null, mine = null, loadedMine = false;
  const render = () => { if (ev !== null && loadedMine) renderEventDetail(detail, ev, mine); };
  listen(doc(db, "sevaEvents", selectedId), snap => {
    ev = snap.exists() ? sevaEventFrom(snap.id, snap.data()) : false;
    render();
  }, () => { detail.innerHTML = `<div class="detail-empty"><p>Couldn't load this event.</p></div>`; });
  listen(doc(db, "sevaEventSignups", signupIdFor(selectedId)), snap => {
    mine = snap.exists() ? snap.data() : null;
    loadedMine = true;
    render();
  }, () => { loadedMine = true; render(); });
}

function renderEventDetail(detail, ev, mine) {
  if (!ev) { detail.innerHTML = `<div class="detail-empty"><p>This event has been removed.</p></div>`; return; }
  const ended = ev.endAt <= new Date();
  const cancelled = ev.status === "cancelled";
  const open = !mine && ev.status === "published" && !ended;
  const canJoin = open && isActiveMember(state.profile);
  const myShift = mine ? ev.shifts.find(s => s.id === mine.shiftId) : null;
  let banner = "";
  if (cancelled) banner = `<p class="notice notice-warn">This event has been cancelled.</p>`;
  else if (myShift) banner = `<p class="notice notice-ok">You're going: ${escapeHtml(myShift.label || "Seva")}, ${escapeHtml(formatTime(myShift.startAt))}-${escapeHtml(formatTime(myShift.endAt))}. Thank you for your seva.</p>`;
  else if (ended) banner = `<p class="notice">This event has finished.</p>`;
  else if (state.profile?.isBanned === true || state.profile?.banned === true) banner = `<p class="notice notice-warn">Your account is restricted at the moment, so you can't sign up.</p>`;
  else if (open && !canJoin) banner = profileNotice("In Person");

  detail.innerHTML = `
    <article class="request">
      <a class="back" href="#/group">${icon("back")} Back</a>
      <div class="request-head"><span class="tag">${escapeHtml(ev.category)}</span></div>
      <h2>${escapeHtml(ev.title)}</h2>
      <div class="kvs">
        <div class="kv"><span>When</span><p>${escapeHtml(eventWhen(ev))}</p></div>
        ${ev.gurdwaraName ? `<div class="kv"><span>Gurdwara</span><p>${escapeHtml(ev.gurdwaraName)}</p></div>` : ""}
        ${ev.locationText || ev.area ? `<div class="kv"><span>Where</span><p>${escapeHtml(ev.locationText || ev.area)}</p></div>` : ""}
      </div>
      ${ev.description ? `<p class="request-desc">${escapeHtml(ev.description)}</p>` : ""}
      ${banner}
      <section class="shifts" aria-label="Shifts">
        <h3>Shifts</h3>
        ${ev.shifts.map(s => {
          const filled = ev.filled(s);
          const full = filled >= s.capacity;
          const isMine = mine?.shiftId === s.id;
          const action = isMine ? `<button class="btn btn-line btn-small" data-leave>Leave</button>`
            : canJoin ? `<button class="btn btn-gold btn-small" data-join="${escapeHtml(s.id)}" ${full ? "disabled" : ""}>${full ? "Full" : "Join"}</button>` : "";
          return `<div class="shift ${isMine ? "mine" : ""}">
            <div class="row-main"><strong>${escapeHtml(s.label || "Seva")}</strong>
              <small>${escapeHtml(formatTime(s.startAt))}-${escapeHtml(formatTime(s.endAt))} · ${filled}/${s.capacity} volunteers</small></div>
            ${action}</div>`;
        }).join("") || `<p class="muted">No shifts listed yet.</p>`}
      </section>
    </article>`;

  detail.querySelectorAll("[data-join]").forEach(btn => btn.addEventListener("click", () => joinShift(btn, ev, ev.shifts.find(s => s.id === btn.dataset.join))));
  detail.querySelector("[data-leave]")?.addEventListener("click", e => leaveShift(e.currentTarget, ev));
}

// Mirrors GroupSevaService.join in the app.
async function joinShift(btn, ev, shift) {
  if (!shift) return;
  btn.disabled = true; btn.textContent = "Joining…";
  try {
    const uid = state.user.uid;
    const profile = (await getDoc(doc(db, "users", uid))).data() || {};
    const name = String(profile.fullName ?? "SayVah member");
    await setDoc(doc(db, "sevaEventSignups", signupIdFor(ev.id)), {
      eventId: ev.id,
      userId: uid,
      name,
      shiftId: shift.id,
      attended: false,
      createdAt: serverTimestamp()
    });
    toast("You're signed up. Thank you for your seva!", "ok");
  } catch (err) {
    const full = String(err?.code || "").includes("permission-denied");
    toast(full ? "Couldn't sign you up. The shift may have just filled up, or the event has closed." : friendlyError(err), "err");
    btn.disabled = false; btn.textContent = "Join";
  }
}

// Mirrors GroupSevaService.leave in the app.
async function leaveShift(btn, ev) {
  if (!confirm(`Leave your shift at "${ev.title}"?`)) return;
  btn.disabled = true; btn.textContent = "Leaving…";
  try {
    await deleteDoc(doc(db, "sevaEventSignups", signupIdFor(ev.id)));
    toast("You have left this shift.", "ok");
  } catch (err) {
    toast(friendlyError(err), "err");
    btn.disabled = false; btn.textContent = "Leave";
  }
}

/* ---------- Local Sangat ---------- */

const REPORT_REASONS = ["Abusive or inappropriate behaviour", "Harassment or bullying", "Spam or fake profile", "Unsafe behaviour", "Other"];
const BADGE_LABELS = { new: "New", basic: "Basic", trusted: "Trusted", highly_trusted: "Highly Trusted" };
function friendRequestId(a, b) { return [a, b].sort().join("_"); }
// Same as CommunitySocialService.relationshipStatus in the app.
function relationshipStatus(requests, me, other) {
  for (const r of requests) {
    const sameTwo = (r.senderId === me && r.receiverId === other) || (r.senderId === other && r.receiverId === me);
    if (!sameTwo) continue;
    if (r.status === "accepted") return "friends";
    if (r.status === "pending" && r.senderId === me) return "sent";
    if (r.status === "pending" && r.receiverId === me) return "incoming";
  }
  return "none";
}
function memberArea(data, areas) {
  const id = pickFirstString(data, ["locationId"]);
  if (id) { const byId = areas.find(a => a.id === id); if (byId) return byId; }
  const name = pickFirstString(data, ["locationName", "area", "location"]).toLowerCase();
  return name ? areas.find(a => a.name.toLowerCase() === name) || null : null;
}
function avatarHtml(data, cls = "avatar") {
  const photo = pickFirstString(data, ["photoUrl", "profileImageUrl", "imageUrl"]);
  return `<span class="${cls}">${escapeHtml(displayName(data).charAt(0))}${photo ? `<img src="${escapeHtml(photo)}" alt="" loading="lazy" onerror="this.remove()" />` : ""}</span>`;
}

function viewSangat(main, selectedId) {
  document.title = "Local Sangat | SayVah";
  const uid = state.user.uid;
  main.innerHTML = `
    <div class="split ${selectedId ? "has-detail" : ""}">
      <section class="list-pane">
        <header class="pane-head">
          <h1>Local Sangat</h1>
          <div id="incoming"></div>
          <div class="filters">
            <input id="s-search" type="search" placeholder="Search by name or area" aria-label="Search members" />
            <div class="row">
              <label class="field select-inline"><span class="sr-only">Area</span><select id="s-area"></select></label>
            </div>
            <div class="chips" role="group" aria-label="Show">
              <button class="chip active" data-mode="area">My area</button>
              <button class="chip" data-mode="all">All areas</button>
              <button class="chip" data-mode="friends">Friends</button>
            </div>
          </div>
        </header>
        <div id="s-list" class="list"><p class="muted pad">Loading members…</p></div>
      </section>
      <section class="detail-pane" id="detail"></section>
    </div>`;

  let users = [], requests = [], areas = [], mode = "area", search = "", areaId = "";
  const listEl = document.getElementById("s-list");
  const areaSel = document.getElementById("s-area");

  const draw = () => {
    const incoming = requests.filter(r => r.receiverId === uid && r.status === "pending");
    const byId = new Map(users.map(u => [u.id, u.data]));
    document.getElementById("incoming").innerHTML = incoming.length ? `
      <div class="incoming"><strong>Friend requests</strong>
        ${incoming.map(r => { const d = byId.get(r.senderId) || {}; return `<div class="incoming-row">
          <a href="#/sangat/${encodeURIComponent(r.senderId)}" class="incoming-who">${avatarHtml(d)}<span>${escapeHtml(displayName(d))}</span></a>
          <button class="btn btn-gold btn-small" data-accept="${escapeHtml(r.senderId)}">Accept</button>
          <button class="btn btn-line btn-small" data-decline="${escapeHtml(r.senderId)}">Decline</button></div>`; }).join("")}
      </div>` : "";
    const friendIds = new Set(requests.filter(r => r.status === "accepted").map(r => r.senderId === uid ? r.receiverId : r.senderId));
    const q = search.toLowerCase();
    const rows = users.filter(u => u.id !== uid && isListedMember(u.data) && !state.blocked.has(u.id))
      .filter(u => mode === "friends" ? friendIds.has(u.id) : mode === "all" || !areaId || memberArea(u.data, areas)?.id === areaId)
      .filter(u => !q || [displayName(u.data), pickFirstString(u.data, ["locationName", "area", "location"])].join(" ").toLowerCase().includes(q))
      .sort((a, b) => displayName(a.data).toLowerCase().localeCompare(displayName(b.data).toLowerCase()));
    listEl.innerHTML = rows.length ? rows.map(u => {
      const rel = relationshipStatus(requests, uid, u.id);
      const pill = { friends: `<span class="pill status-accepted">Friends</span>`, sent: `<span class="pill status-closed">Request sent</span>`, incoming: `<span class="pill status-pending">Wants to connect</span>` }[rel] || "";
      return `<a class="list-item ${u.id === selectedId ? "active" : ""}" href="#/sangat/${encodeURIComponent(u.id)}">${avatarHtml(u.data, "avatar avatar-md")}
        <div class="row-main"><strong>${escapeHtml(displayName(u.data))}</strong>
        <small>${escapeHtml([pickFirstString(u.data, ["locationName", "area", "location"]), isActiveMember(u.data) ? "Verified Member" : "Community Member"].filter(Boolean).join(" · "))}</small></div>${pill}</a>`;
    }).join("") : `<p class="empty pad">${mode === "friends" ? "No friends yet. Open someone's profile and press Add friend." : search ? "No members found." : "No SayVah members are listed in this area yet."}</p>`;
    document.querySelectorAll("[data-accept]").forEach(b => b.onclick = () => respondFriend(b.dataset.accept, "accepted"));
    document.querySelectorAll("[data-decline]").forEach(b => b.onclick = () => respondFriend(b.dataset.decline, "declined"));
  };

  main.querySelectorAll("[data-mode]").forEach(chip => chip.addEventListener("click", () => {
    mode = chip.dataset.mode;
    main.querySelectorAll("[data-mode]").forEach(c => c.classList.toggle("active", c === chip));
    draw();
  }));
  document.getElementById("s-search").addEventListener("input", e => { search = e.target.value.trim(); draw(); });
  areaSel.addEventListener("change", () => {
    areaId = areaSel.value; mode = "area";
    main.querySelectorAll("[data-mode]").forEach(c => c.classList.toggle("active", c.dataset.mode === "area"));
    draw();
  });

  listen(collection(db, "locations"), snap => {
    areas = snap.docs.map(d => ({ id: d.id, data: d.data() })).filter(a => isSelectableArea(a.data))
      .map(a => ({ id: a.id, name: pickFirstString(a.data, ["name", "title", "area"]) })).filter(a => a.name)
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    if (!areaId) areaId = memberArea(state.profile || {}, areas)?.id || "";
    areaSel.innerHTML = `<option value="">Any area</option>` + areas.map(a => `<option value="${escapeHtml(a.id)}" ${a.id === areaId ? "selected" : ""}>${escapeHtml(a.name)}</option>`).join("");
    draw();
  });
  listen(collection(db, "users"), snap => { users = snap.docs.map(d => ({ id: d.id, data: d.data() })); draw(); },
    () => { listEl.innerHTML = `<p class="empty pad">Couldn't load Local Sangat. Please try again.</p>`; });
  listen(query(collection(db, "friendRequests"), where("participantIds", "array-contains", uid)), snap => {
    requests = snap.docs.map(d => d.data());
    draw();
    if (selectedId) renderMember();
  });

  const detail = document.getElementById("detail");
  if (!selectedId) { detail.innerHTML = `<div class="detail-empty"><p>Pick someone to see their profile, add them as a friend or endorse them.</p></div>`; return; }
  let member = null, trust = {}, endorseCount = 0, endorsedByMe = false;
  const renderMember = () => { if (member !== null) renderMemberDetail(detail, selectedId, member, trust, endorseCount, endorsedByMe, relationshipStatus(requests, uid, selectedId)); };
  listen(doc(db, "users", selectedId), snap => { member = snap.exists() ? snap.data() : false; renderMember(); });
  listen(doc(db, "trustProfiles", selectedId), snap => { trust = snap.data() || {}; renderMember(); }, () => {});
  listen(doc(db, "userEndorsements", selectedId), snap => { endorseCount = Number(snap.data()?.count || 0); renderMember(); }, () => {});
  listen(doc(db, "userEndorsements", selectedId, "endorsers", uid), snap => { endorsedByMe = snap.exists(); renderMember(); }, () => {});
}

function renderMemberDetail(detail, id, data, trust, endorseCount, endorsedByMe, rel) {
  if (!data) { detail.innerHTML = `<div class="detail-empty"><p>This member's profile isn't available.</p></div>`; return; }
  const me = state.user.uid;
  const isMe = id === me;
  const score = Math.trunc(Number(trust.trustScore ?? data.trustScore ?? 50)) || 0;
  const ratingCount = Math.trunc(Number(trust.ratingCount ?? data.ratingCount ?? 0)) || 0;
  const ratingAverage = Number(trust.ratingAverage ?? data.ratingAverage ?? 0) || 0;
  const badge = String(trust.badgeLevel || "new").toLowerCase();
  const skills = Array.isArray(data.skills) ? data.skills.map(String) : [];
  const linkedin = normalizeLinkedin(data.linkedinUrl);
  const org = data.organisationStatus === "approved" ? String(data.organisationName || "") : "";
  const scoreClass = score >= 80 ? "status-accepted" : score >= 60 ? "status-done" : score >= 40 ? "status-pending" : "status-closed";
  const safety = score < 40 ? ["notice-danger", "Low trust score. Use extra caution before accepting in-person seva."]
    : score < 60 ? ["notice-warn", "Moderate trust score. Review profile details carefully before accepting."]
    : ["", "Always use good judgement before accepting in-person seva."];
  const friendBtn = isMe ? "" : {
    friends: `<button class="btn btn-surface btn-small" disabled>Friends</button>`,
    sent: `<button class="btn btn-surface btn-small" disabled>Request sent</button>`,
    incoming: `<button class="btn btn-gold btn-small" data-respond="accepted">Accept friend</button><button class="btn btn-line btn-small" data-respond="declined">Decline</button>`
  }[rel] || `<button class="btn btn-gold btn-small" id="add-friend">Add friend</button>`;

  detail.innerHTML = `
    <article class="request member">
      <a class="back" href="#/sangat">${icon("back")} Back</a>
      <header class="member-head">
        ${avatarHtml(data, "avatar-lg")}
        <div>
          <h2>${escapeHtml(displayName(data))}</h2>
          <p class="muted">${escapeHtml([pickFirstString(data, ["locationName", "area", "location"]), isActiveMember(data) ? "Verified Member" : "Community Member"].filter(Boolean).join(" · "))}</p>
          <div class="request-head">
            ${isVerified(data) ? `<span class="pill status-accepted">Verified</span>` : ""}
            <span class="pill ${scoreClass}">Trust ${score}</span>
            <span class="pill status-closed">${escapeHtml(BADGE_LABELS[badge] || badge || "New")}</span>
            <span class="pill status-closed">${ratingCount ? `${ratingAverage.toFixed(1)} rating (${ratingCount})` : "No ratings yet"}</span>
          </div>
        </div>
      </header>
      ${isMe ? `<p class="notice">This is you. <a href="#/profile">Edit your profile</a>.</p>` : `<div class="row">${friendBtn}
        <button class="btn btn-surface btn-small" id="endorse">${endorsedByMe ? "Endorsed" : "Endorse"}</button></div>`}
      <div class="kv-mini four">
        <div><span>Help received</span><b>${escapeHtml(String(trust.completedRequests ?? data.completedRequests ?? 0))}</b></div>
        <div><span>Seva given</span><b>${escapeHtml(String(trust.completedHelps ?? data.completedHelps ?? 0))}</b></div>
        <div><span>Endorsements</span><b>${endorseCount}</b></div>
        <div><span>Reports</span><b>${escapeHtml(String(trust.reportCount ?? 0))}</b></div>
      </div>
      ${data.about ? `<div><h3 class="h-small">About</h3><p class="request-desc">${escapeHtml(data.about)}</p></div>` : ""}
      ${skills.length ? `<div><h3 class="h-small">Skills</h3><div class="request-head">${skills.map(s => `<span class="tag">${escapeHtml(s)}</span>`).join("")}</div></div>` : ""}
      ${org || linkedin ? `<div class="kvs">
        ${org ? `<div class="kv"><span>Gurdwara</span><p>${escapeHtml(org)}</p></div>` : ""}
        ${linkedin ? `<div class="kv"><span>LinkedIn</span><p><a href="${escapeHtml(linkedin)}" target="_blank" rel="noopener noreferrer">View LinkedIn profile</a></p></div>` : ""}
      </div>` : ""}
      <p class="notice ${safety[0]}">${escapeHtml(safety[1])}</p>
      ${isMe ? "" : `<div class="row"><button class="link-button" id="report-user">Report</button><button class="link-button danger" id="block-user">Block</button></div>`}
    </article>`;

  detail.querySelector("#add-friend")?.addEventListener("click", e => sendFriendRequest(e.currentTarget, id));
  detail.querySelectorAll("[data-respond]").forEach(b => b.addEventListener("click", () => respondFriend(id, b.dataset.respond)));
  detail.querySelector("#endorse")?.addEventListener("click", e => setEndorsement(e.currentTarget, id, !endorsedByMe));
  detail.querySelector("#report-user")?.addEventListener("click", () => reportUser(id, displayName(data)));
  detail.querySelector("#block-user")?.addEventListener("click", () => blockUser(id, displayName(data)));
}

// Mirrors CommunitySocialService.sendFriendRequest.
async function sendFriendRequest(btn, otherUid) {
  const uid = state.user.uid;
  if (otherUid === uid || !await ensureJoined()) return;
  btn.disabled = true; btn.textContent = "Sending…";
  const ref = doc(db, "friendRequests", friendRequestId(uid, otherUid));
  try {
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      if (snap.exists() && ["pending", "accepted"].includes(String(snap.data().status || ""))) return;
      tx.set(ref, { senderId: uid, receiverId: otherUid, participantIds: [uid, otherUid], status: "pending", createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    });
    toast("Friend request sent.", "ok");
  } catch (err) {
    toast(String(err?.code || "").includes("permission-denied") ? "Couldn't send the request. They may not be taking friend requests." : friendlyError(err), "err");
    btn.disabled = false; btn.textContent = "Add friend";
  }
}

// Mirrors CommunitySocialService.respondToFriendRequest.
async function respondFriend(otherUid, status) {
  if (!["accepted", "declined"].includes(status)) return;
  try {
    if (status === "accepted" && !await ensureJoined()) return;
    await setDoc(doc(db, "friendRequests", friendRequestId(state.user.uid, otherUid)), { status, updatedAt: serverTimestamp() }, { merge: true });
    toast(status === "accepted" ? "You're now friends." : "Request declined.", "ok");
  } catch (err) { toast(friendlyError(err), "err"); }
}

// Mirrors CommunitySocialService.setEndorsement.
async function setEndorsement(btn, targetUid, endorsed) {
  const uid = state.user.uid;
  if (uid === targetUid) return;
  btn.disabled = true;
  const ref = doc(db, "userEndorsements", targetUid, "endorsers", uid);
  const countRef = doc(db, "userEndorsements", targetUid);
  try {
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      if (endorsed && snap.exists()) return;
      if (!endorsed && !snap.exists()) return;
      if (endorsed) {
        tx.set(ref, { endorserUid: uid, targetUid, createdAt: serverTimestamp() });
        tx.set(countRef, { targetUid, count: increment(1), updatedAt: serverTimestamp() }, { merge: true });
      } else {
        tx.delete(ref);
        tx.set(countRef, { targetUid, count: increment(-1), updatedAt: serverTimestamp() }, { merge: true });
      }
    });
    toast(endorsed ? "Endorsement added." : "Endorsement removed.", "ok");
  } catch (err) {
    toast(String(err?.code || "").includes("permission-denied") ? "Couldn't save that. You both need verified SayVah accounts to endorse." : friendlyError(err), "err");
    btn.disabled = false;
  }
}

function reportUser(targetUid, targetName) {
  const dialog = document.createElement("dialog");
  dialog.className = "dialog";
  dialog.innerHTML = `
    <form method="dialog">
      <h2>Report ${escapeHtml(targetName || "this member")}</h2>
      <p class="muted">Your report goes to the SayVah moderation team. They won't be told who reported them.</p>
      <label class="field"><span>Reason</span><select name="reason">${REPORT_REASONS.map(r => `<option>${escapeHtml(r)}</option>`).join("")}</select></label>
      <label class="field"><span>What happened? <small class="muted">(optional)</small></span><textarea name="details" rows="4" maxlength="1000"></textarea></label>
      <p class="form-msg" role="alert"></p>
      <div class="row end"><button class="btn btn-line" value="cancel">Cancel</button><button class="btn btn-gold" value="ok" data-send>Send report</button></div>
    </form>`;
  document.body.append(dialog);
  dialog.showModal();
  dialog.addEventListener("close", () => dialog.remove());
  dialog.querySelector("[data-send]").addEventListener("click", async e => {
    e.preventDefault();
    const btn = e.currentTarget;
    const form = dialog.querySelector("form");
    const reason = form.reason.value, details = form.details.value.trim();
    btn.disabled = true; btn.textContent = "Sending…";
    try {
      // Mirrors PublicUserProfileScreen._reportUser.
      await addDoc(collection(db, "user_reports"), {
        type: "user", reportedUserId: targetUid, reportedUserName: targetName, reportedBy: state.user.uid,
        reason, details, status: "pending", createdAt: serverTimestamp()
      });
      await addDoc(collection(db, "moderation_events"), {
        type: "user_report", reportedUserId: targetUid, reportedBy: state.user.uid, reason, status: "pending", createdAt: serverTimestamp()
      });
      dialog.close();
      toast("Reported to the moderation team. Thank you.", "ok");
    } catch (err) {
      dialog.querySelector(".form-msg").textContent = friendlyError(err);
      btn.disabled = false; btn.textContent = "Send report";
    }
  });
}

// Mirrors PublicUserProfileScreen._blockUser.
async function blockUser(targetUid, targetName) {
  if (!confirm(`Block ${targetName || "this member"}?\n\nThey'll be hidden from you, and the SayVah moderation team will be told.`)) return;
  const uid = state.user.uid;
  try {
    await setDoc(doc(db, "users", uid, "blockedUsers", targetUid), { blockedUserId: targetUid, blockedUserName: targetName, blockedAt: serverTimestamp() }, { merge: true });
    await setDoc(doc(db, "users", uid), { blockedUserIds: arrayUnion(targetUid), updatedAt: serverTimestamp() }, { merge: true });
    await addDoc(collection(db, "moderation_events"), {
      type: "user_block", blockedUserId: targetUid, blockedUserName: targetName, blockedBy: uid, status: "pending_review", createdAt: serverTimestamp()
    });
    toast(`${targetName || "Member"} blocked.`, "ok");
    location.hash = "#/sangat";
  } catch (err) { toast(friendlyError(err), "err"); }
}
