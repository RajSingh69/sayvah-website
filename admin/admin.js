import { initializeApp } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  setPersistence,
  browserLocalPersistence,
  connectAuthEmulator
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import {
  getFirestore,
  connectFirestoreEmulator,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  updateDoc,
  setDoc,
  deleteDoc,
  addDoc,
  serverTimestamp,
  getCountFromServer,
  runTransaction,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
  getFunctions,
  connectFunctionsEmulator,
  httpsCallable
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-functions.js";

const firebaseConfig = {
  apiKey: "AIzaSyC2gzxxVo1WEHr8_BynpuyvxVry0WwqV7Q",
  authDomain: "seva-app-b6a18.firebaseapp.com",
  projectId: "seva-app-b6a18",
  storageBucket: "seva-app-b6a18.firebasestorage.app",
  messagingSenderId: "1046020854100",
  appId: "1:1046020854100:web:eec028446676e8141178c1",
  measurementId: "G-5FBW6MM28K"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const functions = getFunctions(app, "europe-west2");
const appFunctions = getFunctions(app, "us-central1");
// Local testing only: http://localhost:<port>/admin/?emulator=1 talks to the Firebase emulators.
if (["localhost", "127.0.0.1"].includes(location.hostname) && new URLSearchParams(location.search).has("emulator")) {
  // ?emulator=2 is a second port set, for when another project already uses the defaults.
  const second = new URLSearchParams(location.search).get("emulator") === "2";
  connectAuthEmulator(auth, `http://127.0.0.1:${second ? 19099 : 9099}`, { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", second ? 18089 : 8089);
  connectFunctionsEmulator(functions, "127.0.0.1", second ? 15001 : 5001);
  connectFunctionsEmulator(appFunctions, "127.0.0.1", second ? 15001 : 5001);
}
const preparePermanentUserDeletion = httpsCallable(functions, "preparePermanentUserDeletion");
// The same deletion the app uses when members delete their own account.
const adminDeleteUser = httpsCallable(appFunctions, "adminDeleteUser");

const COLLECTIONS = {
  users: "users",
  requests: "requests",
  chats: "chats",
  reports: "reports",
  ratings: "ratings",
  locations: "locations",
  gurdwaras: "gurdwaras",
  organisations: "organisations",
  helpConnections: "help_connections",
  sessions: "sessions",
  locationSessions: "location_sessions",
  launchSignups: "launchSignups",
  communityQuestions: "community_questions",
  trustProfiles: "trustProfiles",
  safetyAlerts: "safety_alerts",
  sevaEvents: "sevaEvents",
  audit: "adminAuditLogs"
};

const navItems = [
  ["dashboard", "Dashboard", "◆"],
  ["approvals", "Seva Approvals", "✓"],
  ["current-seva", "Current Seva", "●"],
  ["requests", "Requests", "□"],
  ["users", "All Users", "U"],
  ["sevadaars", "Sevadaars", "V"],
  ["requesters", "Requesters", "R"],
  ["both", "Both Roles", "B"],
  ["verification", "Account Verification / Submissions", "K"],
  ["chats", "Chats", "✉"],
  ["reports", "Reports & Safety", "!"],
  ["community", "Community", "♥"],
  ["group-seva", "Group Seva", "G"],
  ["areas", "Areas", "⌖"],
  ["gurdwaras", "Gurdwaras", "⌂"],
  ["affiliations", "Gurdwara Affiliations", "≈"],
  ["organisations", "Organisations", "◇"],
  ["launch", "Launch Signups", "+"],
  ["qa", "Community Q&A", "?"],
  ["system", "System", "⚙"]
];

const state = {
  user: null,
  adminProfile: null,
  page: "dashboard",
  cache: new Map(),
  filters: {},
  verificationRows: [],
  verificationUnsubscribe: null,
  waiting: { approvals: 0, reports: 0, affiliations: 0 },
  waitingUnsubscribes: [],
  deletionInProgress: false
};

const el = {
  authView: document.getElementById("auth-view"),
  adminApp: document.getElementById("admin-app"),
  loginForm: document.getElementById("login-form"),
  loginButton: document.getElementById("login-button"),
  authMessage: document.getElementById("auth-message"),
  deniedPanel: document.getElementById("denied-panel"),
  deniedSignout: document.getElementById("denied-signout"),
  nav: document.getElementById("admin-nav"),
  content: document.getElementById("content"),
  pageTitle: document.getElementById("page-title"),
  signedInAs: document.getElementById("signed-in-as"),
  signout: document.getElementById("signout-button"),
  menuButton: document.getElementById("menu-button"),
  sidebar: document.getElementById("sidebar"),
  drawerBackdrop: document.getElementById("drawer-backdrop"),
  detailModal: document.getElementById("detail-modal"),
  modalContent: document.getElementById("modal-content"),
  confirmModal: document.getElementById("confirm-modal"),
  confirmCopy: document.getElementById("confirm-copy"),
  confirmCancel: document.getElementById("confirm-cancel"),
  confirmSubmit: document.getElementById("confirm-submit"),
  toast: null
};

try {
  await setPersistence(auth, browserLocalPersistence);
} catch (error) {
  console.error("SayVah admin persistence setup failed; continuing with default auth persistence.", error);
}
renderNav();
bindChrome();

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    resetAdminState();
    return showLogin();
  }
  await handleAuthenticatedUser(user);
});

el.loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setLoginLoading(true, "Signing in...");
  const form = new FormData(el.loginForm);
  try {
    console.info("SayVah admin authentication started.");
    const credential = await withTimeout(
      signInWithEmailAndPassword(auth, String(form.get("email")).trim(), String(form.get("password"))),
      "auth-timeout"
    );
    console.log("AUTH SUCCESS", { uid: credential.user.uid });
    showAuthMessage("Checking admin access...", "");
  } catch (error) {
    console.error("SayVah admin sign-in failed", error);
    resetAdminState();
    showLogin();
    showAuthMessage(authError(error), "error");
  } finally {
    if (el.adminApp.hidden && !auth.currentUser) setLoginLoading(false);
  }
});

async function handleAuthenticatedUser(user) {
  state.user = user;
  state.adminProfile = null;
  state.cache.clear();
  showAuthMessage("Checking admin access...", "");
  try {
    console.log("ADMIN PROFILE LOOKUP STARTED", { uid: user.uid });
    const profileSnap = await withTimeout(getDoc(doc(db, COLLECTIONS.users, user.uid)), "profile-timeout");
    if (!profileSnap.exists()) {
      console.error("SayVah admin profile not found.", { uid: user.uid });
      await signOut(auth).catch((error) => console.error("SayVah admin sign-out after missing profile failed", error));
      showDenied("Firestore user profile missing for this Firebase account.");
      return;
    }

    const profile = { id: profileSnap.id, ...profileSnap.data() };
    console.log("ADMIN PROFILE FOUND", { uid: user.uid, role: profile.role || "not-set" });
    if (profile.role !== "admin") {
      console.error("SayVah admin role denied.", { uid: user.uid, role: profile.role || "not-set" });
      await signOut(auth).catch((error) => console.error("SayVah admin sign-out after role denial failed", error));
      showDenied("User authenticated but role is not admin.");
      return;
    }

    console.log("ADMIN ROLE ACCEPTED", { uid: user.uid });
    state.adminProfile = profile;
    showAdmin();
    console.log("ADMIN HUB SHOWN", { uid: user.uid });
    console.info("SayVah admin dashboard initialisation started.");
    renderPage(state.page)
      .then(() => console.info("SayVah admin dashboard initialisation completed."))
      .catch((error) => {
        console.error("SayVah admin dashboard initialisation failed", error);
        setContent(errorPanel(error));
      });
  } catch (error) {
    console.error("SayVah admin verification failed", error);
    await signOut(auth).catch((signOutError) => console.error("SayVah admin sign-out after verification failure failed", signOutError));
    resetAdminState();
    showLogin();
    showAuthMessage(authError(error), "error");
  }
}

function withTimeout(promise, code, ms = 12000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = window.setTimeout(() => reject(Object.assign(new Error(code), { code })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => window.clearTimeout(timer));
}

function setLoginLoading(loading, message = "") {
  el.loginButton.disabled = loading;
  el.loginButton.textContent = loading ? "Signing in..." : "Sign in";
  showAuthMessage(message, loading ? "" : "error");
}

function resetAdminState() {
  state.user = null;
  state.adminProfile = null;
  state.cache.clear();
  stopVerificationListener();
  stopWaitingListeners();
}

function bindChrome() {
  el.signout.addEventListener("click", () => signOut(auth));
  el.deniedSignout.addEventListener("click", () => signOut(auth));
  el.menuButton.addEventListener("click", () => toggleDrawer(true));
  el.drawerBackdrop.addEventListener("click", () => toggleDrawer(false));
  document.querySelectorAll("[data-close-modal]").forEach((node) => node.addEventListener("click", closeModal));
  el.confirmCancel.addEventListener("click", closeConfirm);
  document.querySelectorAll("[data-cancel-confirm]").forEach((node) => node.addEventListener("click", closeConfirm));
}

function renderNav() {
  const waiting = { ...state.waiting, verification: state.verificationRows.filter((row) => verificationState(row) === "pending").length };
  const groups = new Map([
    ["users", "Users"],
    ["chats", "Community / Safety"],
    ["areas", "Management"],
    ["system", "System"]
  ]);
  el.nav.innerHTML = navItems.map(([id, label, icon]) => {
    const heading = groups.has(id) ? `<span class="nav-section">${escapeHtml(groups.get(id))}</span>` : "";
    const pending = waiting[id] || 0;
    const badge = pending ? `<strong class="nav-badge">${pending}</strong>` : "";
    const attention = pending ? " has-pending" : "";
    const active = id === state.page ? " active" : "";
    return `${heading}<button class="nav-item${attention}${active}" data-page="${id}" type="button"><span>${icon}</span><span class="nav-label">${label}</span>${badge}</button>`;
  }).join("");
  el.nav.querySelectorAll("button").forEach((button) => {
    button.addEventListener("click", () => {
      state.page = button.dataset.page;
      toggleDrawer(false);
      renderPage(state.page);
    });
  });
}

async function renderPage(page) {
  const item = navItems.find(([id]) => id === page) || navItems[0];
  el.pageTitle.textContent = item[1];
  el.nav.querySelectorAll(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.page === page));
  setContent(loadingPanel(item[1]));
  try {
    if (page === "dashboard") return renderDashboard();
    if (page === "approvals") return await renderApprovals();
    if (page === "group-seva") return await renderGroupSeva();
    if (page === "affiliations") return await renderAffiliations();
    if (page === "current-seva") return renderRequestsModule("current-seva");
    if (page === "requests") return renderRequestsModule("requests");
    if (page === "users") return renderUsersModule("users");
    if (page === "sevadaars") return renderUsersModule("sevadaars");
    if (page === "requesters") return renderUsersModule("requesters");
    if (page === "both") return renderUsersModule("both");
    if (page === "verification") return renderVerificationModule();
    if (page === "chats") return renderChats();
    if (page === "reports") return renderReports();
    if (page === "community") return renderCommunity();
    if (page === "areas") return renderSimpleCollection("areas");
    if (page === "gurdwaras") return renderSimpleCollection("gurdwaras");
    if (page === "organisations") return renderSimpleCollection("organisations");
    if (page === "launch") return renderLaunchSignups();
    if (page === "qa") return renderCommunityQuestions();
    if (page === "system") return renderSystem();
  } catch (error) {
    setContent(errorPanel(error));
  }
}

async function renderDashboard() {
  const [users, requests, reports, locations, gurdwaras, organisations, launchSignups] = await Promise.all([
    safeGet(COLLECTIONS.users, ["createdAt", "desc"], 250),
    safeGet(COLLECTIONS.requests, ["createdAt", "desc"], 250),
    safeGet(COLLECTIONS.reports, ["createdAt", "desc"], 100),
    safeGet(COLLECTIONS.locations, ["name", "asc"], 100),
    safeGet(COLLECTIONS.gurdwaras, ["name", "asc"], 100),
    safeGet(COLLECTIONS.organisations, ["name", "asc"], 100),
    safeGet(COLLECTIONS.launchSignups, ["createdAt", "desc"], 100)
  ]);
  const userRows = users.rows;
  const requestRows = requests.rows;
  const stats = [
    ["Total users", users.count ?? userRows.length],
    ["Verified members", userRows.filter((u) => verificationState(u) === "verified").length],
    ["Requesters", userRows.filter((u) => roleOf(u).includes("request")).length],
    ["Admins", userRows.filter((u) => u.role === "admin").length],
    ["Open requests", requestRows.filter((r) => statusGroup(r.status) === "open").length],
    ["Accepted / in progress", requestRows.filter((r) => statusGroup(r.status) === "active").length],
    ["Completed seva", requestRows.filter((r) => statusGroup(r.status) === "completed").length],
    ["Pending verification", userRows.filter((u) => verificationState(u) === "pending").length],
    ["Open reports", reports.rows.filter((r) => statusGroup(r.status) === "open").length],
    ["Active areas", locations.rows.filter((l) => l.active !== false).length],
    ["Gurdwaras", gurdwaras.count ?? gurdwaras.rows.length],
    ["Launch signups", launchSignups.count ?? launchSignups.rows.length]
  ];
  setContent(`
    <div class="stats-grid">${stats.map(([label, value]) => statCard(label, value)).join("")}</div>
    <section class="panel">
      <div class="panel-head"><h2>Recent activity</h2><span class="muted">Newest records from supported collections</span></div>
      <div class="record-grid">
        ${activityBlock("New users", userRows.slice(0, 5), displayName)}
        ${activityBlock("New requests", requestRows.slice(0, 5), requestTitle)}
        ${activityBlock("Reports", reports.rows.slice(0, 5), reportTitle)}
        ${activityBlock("Launch signups", launchSignups.rows.slice(0, 5), signupTitle)}
      </div>
    </section>
  `);
}

async function renderRequestsModule(kind) {
  const rows = (await safeGet(COLLECTIONS.requests, ["createdAt", "desc"], 200)).rows;
  const tab = state.filters[kind] || "all";
  const tabs = kind === "current-seva" ? ["open", "active", "completed", "closed", "all"] : ["all", "open", "active", "completed", "closed"];
  const filtered = tab === "all" ? rows : rows.filter((row) => statusGroup(row.status) === tab);
  setContent(`
    ${tabbar(kind, tabs, tab)}
    <section class="panel">
      <div class="panel-head"><h2>${kind === "current-seva" ? "Live operational seva" : "Requests"}</h2><span class="muted">${filtered.length} shown</span></div>
      ${requestTable(filtered)}
      ${cards(filtered, requestCard)}
    </section>
  `);
  bindTabs(kind);
  bindRecordClicks(rows, "request");
}

async function renderUsersModule(mode) {
  const key = mode;
  const useQuickTabs = true;
  let rows = (await safeGet(COLLECTIONS.users, ["createdAt", "desc"], 300)).rows;
  if (mode === "sevadaars") rows = rows.filter(isSevadaar);
  if (mode === "requesters") rows = rows.filter(isRequester);
  if (mode === "both") rows = rows.filter(isBothRole);
  const filters = state.filters[key] || {};
  const filtered = rows.filter((row) => filterUser(row, filters, useQuickTabs));
  setContent(`
    ${userToolbar(key, useQuickTabs)}
    <section class="panel">
      <div class="panel-head"><h2>${mode === "users" ? "All Users" : mode === "both" ? "Both Roles" : mode === "requesters" ? "Requesters" : "Sevadaars"}</h2><span class="muted">${filtered.length} shown</span></div>
      ${userTable(filtered)}
      ${cards(filtered, userCard)}
    </section>
  `);
  bindUserToolbar(key);
  bindRecordClicks(rows, "user");
}

async function renderVerificationModule() {
  if (!state.verificationRows.length) {
    state.verificationRows = (await safeGet(COLLECTIONS.users, ["createdAt", "desc"], 500)).rows;
  }
  startVerificationListener();
  renderVerificationContent();
}

function stopVerificationListener() {
  if (state.verificationUnsubscribe) state.verificationUnsubscribe();
  state.verificationUnsubscribe = null;
  state.verificationRows = [];
  renderNav();
}

function startVerificationListener() {
  if (!state.user || state.verificationUnsubscribe) return;
  state.verificationUnsubscribe = onSnapshot(
    query(collection(db, COLLECTIONS.users), orderBy("createdAt", "desc"), limit(500)),
    (snapshot) => {
      state.verificationRows = snapshot.docs.map((snap) => ({ id: snap.id, ...snap.data() }));
      renderNav();
      if (state.page === "verification") renderVerificationContent();
    },
    (error) => {
      console.error("Unable to load verification submissions.", error);
      if (state.page === "verification") setContent(`<section class="panel"><div class="error">Unable to load verification submissions.</div></section>`);
    }
  );
}

function renderVerificationContent() {
  const rows = state.verificationRows.filter(isVerificationRelevant).sort(verificationSort);
  const tab = state.filters.verification || "pending";
  const filtered = tab === "all" ? rows : rows.filter((row) => verificationState(row) === tab);
  const stats = [
    ["Pending", rows.filter((row) => verificationState(row) === "pending").length],
    ["Verified", rows.filter((row) => verificationState(row) === "verified").length],
    ["Changes Required", rows.filter((row) => verificationState(row) === "changes_required").length]
  ];
  setContent(`
    <div class="stats-grid verification-stats">${stats.map(([label, value]) => statCard(label, value)).join("")}</div>
    ${tabbar("verification", ["pending", "verified", "changes_required", "all"], tab)}
    <section class="panel">
      <div class="panel-head"><h2>Account Verification / Submissions</h2><span class="muted">${filtered.length} shown</span></div>
      ${filtered.length ? genericTable(filtered, ["User", "Area", "Status", "Submitted", "Reviewed"], verificationCells) + cards(filtered, verificationCard) : `<div class="empty">${tab === "pending" ? "No pending verification submissions." : "No verification submissions found for this filter."}</div>`}
    </section>
  `);
  bindTabs("verification");
  bindRecordClicks(rows, "user");
}
// Live counts beside the navigation, so waiting approvals and calls for help are never missed.
function startWaitingListeners() {
  stopWaitingListeners();
  const watch = (key, q) => state.waitingUnsubscribes.push(onSnapshot(q, (snap) => { state.waiting[key] = snap.size; renderNav(); }, (error) => console.error(`Waiting count failed: ${key}`, error)));
  watch("approvals", query(collection(db, COLLECTIONS.requests), where("status", "==", "pending_admin_approval")));
  watch("reports", query(collection(db, COLLECTIONS.safetyAlerts), where("status", "==", "open")));
  watch("affiliations", query(collection(db, COLLECTIONS.users), where("organisationStatus", "==", "pending")));
}
function stopWaitingListeners() {
  state.waitingUnsubscribes.forEach((stop) => stop());
  state.waitingUnsubscribes = [];
  state.waiting = { approvals: 0, reports: 0, affiliations: 0 };
}

async function writeAudit(action, targetType, targetId, summary, extra = {}) {
  await addDoc(collection(db, COLLECTIONS.audit), { adminUid: state.user.uid, action, targetType, targetId, timestamp: serverTimestamp(), summary, ...extra });
}
async function memberById(uid) {
  if (!uid) return null;
  const snap = await getDoc(doc(db, COLLECTIONS.users, uid));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}
const isOnlineSeva = (r) => r.serviceType === "Online";
const pendingHelperOf = (r) => r.pendingHelperId || r.pendingHelperUid || "";
// In-person Seva is for Verified Members only. The helper may have lost that since they offered.
function approvalBlocker(request, requester, helper) {
  if (!requester) return "The requester's account no longer exists.";
  if (!helper) return "The helper's account no longer exists.";
  for (const [who, member] of [["requester", requester], ["helper", helper]]) {
    if (isBanned(member)) return `The ${who} is banned.`;
    if (!isOnlineSeva(request) && verificationState(member) !== "verified") return `The ${who} isn't a Verified Member, which in-person Seva needs.`;
  }
  return "";
}

async function renderApprovals() {
  const snap = await getDocs(query(collection(db, COLLECTIONS.requests), where("status", "==", "pending_admin_approval")));
  const rows = await Promise.all(snap.docs.map(async (d) => {
    const row = { id: d.id, ...d.data() };
    const [requester, helper] = await Promise.all([memberById(row.requesterId), memberById(pendingHelperOf(row))]);
    return { ...row, requester, helper, blocker: approvalBlocker(row, requester, helper) };
  }));
  rows.sort((a, b) => timestampMs(a.pendingApprovalAt || a.createdAt) - timestampMs(b.pendingApprovalAt || b.createdAt));
  const person = (label, u) => `<div class="approval-person">${u ? avatar(u) : ""}<div><small class="muted">${label}</small><strong>${escapeHtml(u ? displayName(u) : "Account not found")}</strong>${u ? `<span>${statusPill(verificationLabel(u))}${isBanned(u) ? banPill(u) : ""}</span>` : ""}</div>${u ? `<button class="soft-button" type="button" data-member="${escapeAttr(u.id)}">Profile</button>` : ""}</div>`;
  setContent(`<section class="panel"><div class="panel-head"><h2>Offers waiting for you</h2><span class="muted">Approving opens a chat between the two members</span></div>
    ${rows.length ? rows.map((r) => `<article class="approval-card"><h3>${escapeHtml(requestTitle(r))}</h3>
      <p class="muted">${escapeHtml(r.serviceType || "Type not set")} · ${escapeHtml(areaOf(r))}${r.confirmedStartAt ? ` · ${formatDate(r.confirmedStartAt)}` : ""}</p>
      ${r.description ? `<p>${escapeHtml(r.description)}</p>` : ""}
      <div class="approval-people">${person("Needs help", r.requester)}${person("Offered to help", r.helper)}</div>
      ${r.blocker ? `<p class="error">Can't be approved. ${escapeHtml(r.blocker)}</p>` : ""}
      <div class="action-row"><button class="success-button" type="button" data-decide="approve" data-id="${escapeAttr(r.id)}" ${r.blocker ? "disabled" : ""}>Approve and open chat</button><button class="warning-button" type="button" data-decide="reject" data-id="${escapeAttr(r.id)}">Turn down offer</button></div></article>`).join("") : `<div class="empty">No offers are waiting.</div>`}</section>`);
  const byId = (id) => rows.find((r) => r.id === id);
  el.content.querySelectorAll("[data-member]").forEach((b) => b.addEventListener("click", async () => openDetail("user", await memberById(b.dataset.member))));
  el.content.querySelectorAll("[data-decide]").forEach((b) => b.addEventListener("click", () => {
    const row = byId(b.dataset.id);
    const approve = b.dataset.decide === "approve";
    askConfirm(approve
      ? `Connect ${displayName(row.helper)} with ${displayName(row.requester)} for "${requestTitle(row)}"? They'll be able to chat, and the helper will see the private address.`
      : `Turn down this offer for "${requestTitle(row)}"? The request goes back to open so someone else can help.`,
    approve ? "Approve" : "Turn down", approve ? "success-button" : "warning-button",
    () => approve ? approveConnection(row) : rejectConnection(row),
    approve ? "Connection approved. Their chat is open." : "Offer turned down. The request is open again.");
  }));
}

function askConfirm(copy, label, className, task, done) {
  configureDeleteConfirmation(false);
  el.confirmCopy.textContent = copy;
  el.confirmModal.hidden = false;
  el.confirmSubmit.textContent = label;
  el.confirmSubmit.className = className;
  el.confirmSubmit.disabled = false;
  el.confirmSubmit.onclick = async () => {
    el.confirmSubmit.disabled = true;
    try {
      await task();
      state.cache.clear();
      closeConfirm();
      closeModal();
      showToast(done);
      renderPage(state.page);
    } catch (error) {
      console.error("Admin action failed", error);
      closeConfirm();
      showToast(error?.userMessage || "That didn't work. Refresh and try again.", "error");
    }
  };
}

// Writes the same records as the phone app's admin approval (_approveRequest in main_home_screen.dart), so both
// apps open the same chat. A transaction stops two admins deciding the same offer.
async function decideConnection(row, write) {
  const requestRef = doc(db, COLLECTIONS.requests, row.id);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(requestRef);
    const data = snap.data() || {};
    if (data.status !== "pending_admin_approval" || pendingHelperOf(data) !== pendingHelperOf(row)) {
      throw Object.assign(new Error("stale"), { userMessage: "This offer has already been dealt with or has changed." });
    }
    await write(tx, requestRef, data);
  });
}
const auditIn = (tx, action, id, summary) => tx.set(doc(collection(db, COLLECTIONS.audit)), { adminUid: state.user.uid, action, targetType: "request", targetId: id, timestamp: serverTimestamp(), summary });

function approveConnection(row) {
  return decideConnection(row, async (tx, requestRef, data) => {
    const now = serverTimestamp(), me = state.user.uid, helperId = pendingHelperOf(data), requesterId = data.requesterId;
    const [requesterSnap, helperSnap] = await Promise.all([requesterId, helperId].map((uid) => tx.get(doc(db, COLLECTIONS.users, uid))));
    const blocker = approvalBlocker(data, requesterSnap.data(), helperSnap.data());
    if (blocker) throw Object.assign(new Error("blocked"), { userMessage: blocker });
    const people = [requesterId, helperId];
    const chatId = data.chatId || `chat_${row.id}`, sessionId = data.sessionId || `session_${row.id}`, locationSessionId = data.locationSessionId || `location_${row.id}`;
    const title = String(data.title || "Seva request"), photo = { requestPhotoUrl: data.requestPhotoUrl || "", requestPhotoStoragePath: data.requestPhotoStoragePath || "" };
    const approved = { connectionStatus: "approved", helperStatus: "approved", adminApproved: true };
    const decided = { adminApprovedAt: now, adminApprovedBy: me };
    const opening = "Admin approved this seva connection. You can now chat.";
    const merge = { merge: true };
    tx.set(requestRef, {
      ...approved, ...decided, status: "accepted", requestStatus: "accepted", pendingHelperId: null, pendingHelperUid: null,
      helperApprovalStatus: "approved", approvedHelperId: helperId, acceptedBy: helperId, helperId, acceptedAt: now,
      chatId, sessionId, locationSessionId, chatEnabled: true, canChat: true, isChatLocked: false, locked: false,
      adminApprovalStatus: "approved", approvedAt: now, approvedBy: me, rejectedAt: null, rejectedBy: null, rejectionReason: null, updatedAt: now
    }, merge);
    tx.set(doc(db, COLLECTIONS.chats, chatId), {
      ...approved, ...photo, chatId, requestId: row.id, requestTitle: title, requesterId, helperId, acceptedBy: helperId,
      participants: people, participantIds: people, userIds: people, members: people, status: "active", chatStatus: "active",
      adminApprovalStatus: "approved", chatEnabled: true, canChat: true, isLocked: false, locked: false,
      createdAt: now, updatedAt: now, lastMessage: opening, lastMessageAt: now, lastMessageSenderId: "system"
    }, merge);
    tx.set(doc(db, COLLECTIONS.sessions, sessionId), {
      ...approved, ...decided, ...photo, sessionId, requestId: row.id, chatId, title, area: data.area || "", serviceType: data.serviceType || "",
      timeFrame: data.timeFrame || "", dateNeeded: data.dateNeeded ?? null, requesterId, helperId, acceptedBy: helperId,
      participants: people, participantIds: people, status: "active", sessionStatus: "active", adminApprovalStatus: "approved", createdAt: now, updatedAt: now
    }, merge);
    tx.set(doc(db, COLLECTIONS.locationSessions, locationSessionId), {
      ...approved, ...decided, locationSessionId, sessionId, requestId: row.id, chatId, requesterId, helperId,
      participants: people, participantIds: people, status: "approved", updatedAt: now
    }, merge);
    tx.set(doc(collection(db, COLLECTIONS.chats, chatId, "messages")), { senderId: "system", senderName: "SayVah", type: "system", message: opening, text: opening, createdAt: now });
    auditIn(tx, "connection_approved", row.id, `Helper approved for ${title}`);
  });
}

function rejectConnection(row) {
  return decideConnection(row, async (tx, requestRef, data) => {
    const now = serverTimestamp(), me = state.user.uid, rejected = { adminRejected: true, adminRejectedAt: now, adminRejectedBy: me }, merge = { merge: true };
    tx.set(requestRef, {
      status: "open", requestStatus: "open", connectionStatus: "open", acceptedBy: null, helperId: null, approvedHelperId: null,
      pendingHelperId: null, pendingHelperUid: null, acceptedAt: null, chatId: null, sessionId: null, locationSessionId: null,
      adminApproved: false, adminApprovalStatus: "rejected", rejectedAt: now, rejectedBy: me, rejectionReason: "Admin rejected connection request", updatedAt: now
    }, merge);
    if (data.chatId) tx.set(doc(db, COLLECTIONS.chats, data.chatId), { status: "rejected_by_admin", ...rejected }, merge);
    if (data.sessionId) tx.set(doc(db, COLLECTIONS.sessions, data.sessionId), { status: "cancelled", adminApprovalStatus: "rejected", ...rejected }, merge);
    if (data.locationSessionId) tx.set(doc(db, COLLECTIONS.locationSessions, data.locationSessionId), { status: "rejected", adminApproved: false, ...rejected }, merge);
    auditIn(tx, "connection_rejected", row.id, `Offer turned down for ${requestTitle(data)}`);
  });
}

async function renderGroupSeva() {
  const rows = (await safeGet(COLLECTIONS.sevaEvents, ["startAt", "desc"], 100)).rows;
  const sum = (map) => Object.values(map || {}).reduce((total, n) => total + (Number(n) || 0), 0);
  const line = (e) => {
    const over = timestampMs(e.endAt) < Date.now();
    return `<tr><td>${escapeHtml(e.title || e.id)}<br><span class="muted">${escapeHtml(e.category || "")} · ${escapeHtml(e.gurdwaraName || "")}</span></td><td>${formatDate(e.startAt)}</td><td>${sum(e.signupCounts)} of ${sum(e.shiftCapacities)}</td><td>${statusPill(e.status === "cancelled" ? "cancelled" : over ? "finished" : e.status)}</td>
      <td><div class="action-row"><a class="soft-button" href="/app/#/group/${encodeURIComponent(e.id)}" target="_blank" rel="noopener">Volunteers</a>${e.status === "published" && !over ? `<button class="danger-button" type="button" data-cancel-event="${escapeAttr(e.id)}">Cancel</button>` : ""}</div></td></tr>`;
  };
  setContent(`<section class="panel"><div class="panel-head"><h2>Group Seva</h2><a class="soft-button" href="/app/#/group/new" target="_blank" rel="noopener">New Group Seva</a></div>
    ${rows.length ? `<div class="table-wrap always"><table><thead><tr><th>Event</th><th>Starts</th><th>Places taken</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(line).join("")}</tbody></table></div>` : `<div class="empty">No Group Seva yet.</div>`}</section>`);
  el.content.querySelectorAll("[data-cancel-event]").forEach((b) => b.addEventListener("click", () => {
    const e = rows.find((x) => x.id === b.dataset.cancelEvent);
    askConfirm(`Cancel "${e.title}"? Volunteers will see it as cancelled. This can't be undone.`, "Cancel event", "danger-button", async () => {
      await updateDoc(doc(db, COLLECTIONS.sevaEvents, e.id), { status: "cancelled", cancelledAt: serverTimestamp() });
      await writeAudit("group_seva_cancelled", "sevaEvent", e.id, `Group Seva cancelled: ${e.title}`);
    }, "Group Seva cancelled.");
  }));
}

async function renderAffiliations() {
  const [snap, gurdwaras] = await Promise.all([
    getDocs(query(collection(db, COLLECTIONS.users), where("organisationStatus", "==", "pending"))),
    safeGet(COLLECTIONS.gurdwaras, ["name", "asc"], 300)
  ]);
  const names = new Map(gurdwaras.rows.map((g) => [g.id, g.name]));
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const place = (u) => names.get(u.organisationId) || u.organisationName || u.gurdwaraName || u.affiliation || "Not recorded";
  setContent(`<section class="panel"><div class="panel-head"><h2>Members asking to be linked to a Gurdwara</h2><span class="muted">${rows.length} waiting</span></div>
    ${rows.length ? rows.map((u) => `<article class="approval-card"><div class="approval-person">${avatar(u)}<div><strong>${escapeHtml(displayName(u))}</strong><span class="muted">${escapeHtml(place(u))} · ${escapeHtml(areaOf(u))}</span></div></div><div class="action-row"><button class="success-button" type="button" data-affiliate="approved" data-id="${escapeAttr(u.id)}">Approve</button><button class="warning-button" type="button" data-affiliate="rejected" data-id="${escapeAttr(u.id)}">Reject</button></div></article>`).join("") : `<div class="empty">Nobody is waiting.</div>`}</section>`);
  el.content.querySelectorAll("[data-affiliate]").forEach((b) => b.addEventListener("click", () => {
    const u = rows.find((x) => x.id === b.dataset.id), yes = b.dataset.affiliate === "approved";
    askConfirm(`${yes ? "Link" : "Don't link"} ${displayName(u)} ${yes ? "to" : "with"} ${place(u)}?`, yes ? "Approve" : "Reject", yes ? "success-button" : "warning-button", async () => {
      const now = serverTimestamp(), me = state.user.uid;
      await updateDoc(doc(db, COLLECTIONS.users, u.id), {
        organisationStatus: b.dataset.affiliate,
        organisationApprovedBy: yes ? me : null, organisationApprovedAt: yes ? now : null,
        organisationRejectedBy: yes ? null : me, organisationRejectedAt: yes ? null : now
      });
      await writeAudit(`affiliation_${b.dataset.affiliate}`, "user", u.id, `Gurdwara affiliation ${b.dataset.affiliate}`);
    }, yes ? "Affiliation approved." : "Affiliation rejected.");
  }));
}

async function renderChats() {
  const rows = (await safeGet(COLLECTIONS.chats, ["updatedAt", "desc"], 150)).rows;
  const enrichedRows = await enrichSupportChats(rows);
  const filtered = filterChats(enrichedRows);
  setContent(`
    ${tabbar("chats", ["all", "personal", "community", "support", "active", "archived"], state.filters.chats || "all")}
    <section class="panel">
      <div class="panel-head"><h2>Chat oversight</h2><span class="muted">Read-only moderation view. Support chats can be answered by SayVah Support.</span></div>
      ${genericTable(filtered, ["Chat", "Participants", "Linked request", "Last activity"], chatCells)}
      ${cards(filtered, chatCard)}
    </section>
  `);
  bindTabs("chats");
  bindRecordClicks(filtered, "chat");
}

async function renderReports() {
  const [main, older, alertSnap] = await Promise.all([
    safeGet(COLLECTIONS.reports, ["createdAt", "desc"], 150),
    safeGet("user_reports", ["createdAt", "desc"], 150),
    getDocs(query(collection(db, COLLECTIONS.safetyAlerts), where("status", "==", "open")))
  ]);
  // Member reports from the app live in user_reports, with the reporter under another name.
  const rows = [...main.rows, ...older.rows.map((r) => ({ ...r, reporterId: r.reporterId || r.reportedBy, collectionName: "user_reports" }))]
    .sort((a, b) => timestampMs(b.createdAt || b.timestamp) - timestampMs(a.createdAt || a.timestamp));
  const alerts = await Promise.all(alertSnap.docs.map(async (d) => ({ id: d.id, ...d.data(), member: await memberById(d.data().userId) })));
  alerts.sort((a, b) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
  const tab = state.filters.reports || "all";
  const filtered = tab === "all" ? rows : rows.filter((row) => statusGroup(row.status) === tab || String(row.status || "").toLowerCase() === tab);
  setContent(`
    ${alerts.length ? `<section class="panel alert-panel"><div class="panel-head"><h2>Members asking for help now</h2><span class="status red">${alerts.length}</span></div>
      ${alerts.map((a) => `<article class="approval-card"><h3>${escapeHtml(a.member ? displayName(a.member) : "Member")}</h3><p class="muted">${formatDate(a.createdAt)}${a.requestId ? ` · Request ${escapeHtml(a.requestId)}` : ""}</p>${a.note ? `<p>${escapeHtml(a.note)}</p>` : ""}
        <div class="action-row">${a.member ? `<button class="soft-button" type="button" data-member="${escapeAttr(a.member.id)}">Profile and phone</button>` : ""}${Number.isFinite(a.latitude) && Number.isFinite(a.longitude) ? `<span class="muted">Location: ${a.latitude.toFixed(5)}, ${a.longitude.toFixed(5)}</span>` : ""}</div>
        <div class="field"><label for="note-${escapeAttr(a.id)}">What happened</label><textarea id="note-${escapeAttr(a.id)}" maxlength="500"></textarea></div>
        <button class="success-button" type="button" data-resolve-alert="${escapeAttr(a.id)}">Mark as resolved</button></article>`).join("")}</section>` : ""}
    ${tabbar("reports", ["open", "under review", "resolved", "dismissed", "all"], tab)}
    <section class="panel">
      <div class="panel-head"><h2>Reports & Safety</h2><span class="muted">${filtered.length} shown</span></div>
      ${genericTable(filtered, ["Report", "Reporter", "Reported", "Status", "Date"], reportCells)}
      ${cards(filtered, reportCard)}
    </section>
  `);
  bindTabs("reports");
  el.content.querySelectorAll("[data-member]").forEach((b) => b.addEventListener("click", async () => openDetail("user", await memberById(b.dataset.member))));
  el.content.querySelectorAll("[data-resolve-alert]").forEach((b) => b.addEventListener("click", () => {
    const note = document.getElementById(`note-${b.dataset.resolveAlert}`).value.trim();
    if (!note) { showToast("Write what happened first.", "error"); return; }
    askConfirm("Mark this call for help as resolved?", "Mark as resolved", "success-button", async () => {
      await updateDoc(doc(db, COLLECTIONS.safetyAlerts, b.dataset.resolveAlert), { status: "resolved", resolvedAt: serverTimestamp(), resolvedBy: state.user.uid, resolutionNote: note });
      await writeAudit("safety_alert_resolved", "safety_alert", b.dataset.resolveAlert, "Safety alert resolved");
    }, "Safety alert resolved.");
  }));
  bindRecordClicks(rows, "report");
}

async function renderSimpleCollection(kind) {
  const map = {
    areas: [COLLECTIONS.locations, "Areas"],
    gurdwaras: [COLLECTIONS.gurdwaras, "Gurdwaras"],
    organisations: [COLLECTIONS.organisations, "Organisations"]
  };
  const [collectionName, title] = map[kind];
  const rows = (await safeGet(collectionName, ["name", "asc"], 150)).rows;
  setContent(`
    <section class="panel">
      <div class="panel-head"><h2>${title}</h2><span class="muted">${rows.length} records</span></div>
      ${genericTable(rows, ["Name", "Area / Location", "Status", "Admins", "Updated"], orgCells)}
      ${cards(rows, orgCard)}
    </section>
  `);
  bindRecordClicks(rows, kind === "areas" ? "area" : kind.slice(0, -1));
}

async function renderLaunchSignups() {
  const rows = (await safeGet(COLLECTIONS.launchSignups, ["createdAt", "desc"], 250)).rows;
  const tab = state.filters.launch || "All";
  const search = state.filters.launchSearch || "";
  const filtered = (tab === "All" ? rows : rows.filter((row) => row.interest === tab))
    .filter((row) => `${row.name || ""} ${row.email || ""} ${row.area || ""}`.toLowerCase().includes(search.toLowerCase()));
  setContent(`
    ${tabbar("launch", ["Volunteer / Sevadaar", "I may use SayVah for support", "Gurdwara / Organisation", "Keep me updated", "All"], tab)}
    <div class="toolbar"><input id="launch-search" value="${escapeAttr(search)}" placeholder="Search launch signups" /></div>
    <section class="panel">
      <div class="panel-head"><h2>Launch Signups</h2><span class="muted">${filtered.length} shown, newest first</span></div>
      ${genericTable(filtered, ["Name", "Email", "Area", "Interest", "Notification"], signupCells)}
      ${cards(filtered, signupCard)}
    </section>
  `);
  bindTabs("launch");
  document.getElementById("launch-search")?.addEventListener("input", (event) => {
    state.filters.launchSearch = event.target.value;
    renderPage(state.page);
  });
  bindCopyEmail();
  bindRecordClicks(rows, "signup");
}

async function renderCommunityQuestions() {
  const rows = (await safeGet(COLLECTIONS.communityQuestions, ["createdAt", "desc"], 150)).rows;
  setContent(`
    <section class="panel">
      <div class="panel-head"><h2>Community Q&A</h2><span class="muted">Open a question to answer or hide it</span></div>
      ${genericTable(rows, ["Question", "Submitter", "Status", "Response"], qaCells)}
      ${cards(rows, qaCard)}
    </section>
  `);
  bindRecordClicks(rows, "question");
}

// Community revamp records, shared with the app (seva_app community_service.dart). Rules enforce
// admin-only writes for switches, resources, moderation status changes and other people's content.
const COMMUNITY_FLAGS = {
  feedEnabled: "Community feed posts", discussionsEnabled: "Discussions", areaDiscussionsEnabled: "Area discussions", activitiesEnabled: "Come Join Me",
  eventsEnabled: "What's On events", needsEnabled: "Community needs", offersEnabled: "Seva offers",
  chatEnabled: "Community chat", areaChatsEnabled: "Area chats"
};
const RESOURCE_TYPES = ["Gurdwara", "Charity", "Community group", "Facebook group", "Support service", "Other"];
const COMMUNITY_PATH = /^(communityPosts|sevaOffers|communityRooms|communityResources|communityGroups)\//;
// Same ids and starter set as the app (CommunityService.saveGroup / starterGroups).
const STARTER_GROUPS = [
  ["Fitness", "Gym, running, walking and staying active together."], ["Sports", "Football, cricket, kabaddi, badminton and more."],
  ["Sikhi", "Gurbani, kirtan, history and learning together."], ["Technology", "Coding, gadgets, AI and tech careers."],
  ["Careers", "Jobs, mentoring, CVs and professional networking."], ["Volunteering", "Seva projects, charities and giving back."]
];
const groupId = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

async function renderCommunity() {
  const [settingsSnap, postsSnap, offersSnap, resourcesSnap, reportsSnap, areas, groupsSnap] = await Promise.all([
    getDoc(doc(db, "platform_config", "community")),
    getDocs(query(collection(db, "communityPosts"), orderBy("createdAt", "desc"), limit(80))),
    getDocs(query(collection(db, "sevaOffers"), orderBy("createdAt", "desc"), limit(40))),
    getDocs(collection(db, "communityResources")),
    getDocs(query(collection(db, COLLECTIONS.reports), where("type", "==", "community"), limit(60))).catch(() => null),
    safeGet(COLLECTIONS.locations, ["name", "asc"], 100),
    getDocs(collection(db, "communityGroups"))
  ]);
  const settings = settingsSnap.data() || {};
  const posts = postsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const pending = posts.filter((p) => p.status === "pending");
  const reports = (reportsSnap?.docs || []).map((d) => ({ id: d.id, ...d.data() })).filter((r) => ["open", "under review"].includes(r.status || "open"));
  const room = state.communityRoom || "main";
  const table = (rows) => `<div class="table-wrap always"><table><tbody>${rows}</tbody></table></div>`;
  const postRow = (p) => `<tr><td>${escapeHtml(p.title)}<br><span class="muted">${escapeHtml(p.kind)}${p.category ? ` · ${escapeHtml(p.category)}` : ""} · ${escapeHtml(p.scope === "area" ? p.locationName : "All")}${p.official ? " · SayVah update" : ""}${p.groupName ? ` · ${escapeHtml(p.groupName)}` : ""}</span></td><td>${escapeHtml(p.authorName || p.authorId)}</td><td>${statusPill(p.status)}</td><td>${formatDate(p.createdAt)}</td>
    <td><div class="action-row">${p.status !== "published" ? `<button class="soft-button" data-post-status="published" data-id="${escapeAttr(p.id)}">Publish</button>` : ""}${p.status !== "hidden" ? `<button class="soft-button" data-post-status="hidden" data-id="${escapeAttr(p.id)}">Hide</button>` : ""}<a class="soft-button" href="/app/#/post/${encodeURIComponent(p.id)}" target="_blank" rel="noopener">View</a></div></td></tr>`;
  setContent(`
    <section class="panel">
      <div class="panel-head"><h2>Feature switches</h2><span class="muted">platform_config/community, used by the app and website</span></div>
      <div class="action-row">${Object.entries(COMMUNITY_FLAGS).map(([key, label]) => `<label class="soft-button"><input type="checkbox" data-flag="${key}" ${settings[key] !== false ? "checked" : ""}> ${escapeHtml(label)}</label>`).join("")}</div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Events waiting for approval</h2><span class="status ${pending.length ? "orange" : "green"}">${pending.length}</span></div>
      ${pending.length ? table(pending.map(postRow).join("")) : `<div class="empty">Nothing waiting.</div>`}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Reported community content</h2><span class="muted">Resolve or dismiss the report in Reports & Safety</span></div>
      ${reports.length ? table(reports.map((r) => `<tr><td>${escapeHtml(r.reason || "")}<br><span class="muted">${escapeHtml(r.details || "")}</span></td><td>${escapeHtml(r.contentPath || "")}</td><td>${formatDate(r.createdAt)}</td><td>${COMMUNITY_PATH.test(r.contentPath || "") ? `<button class="danger-button" data-remove-path="${escapeAttr(r.contentPath)}">Remove content</button>` : ""}</td></tr>`).join("")) : `<div class="empty">No open community reports.</div>`}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Post a SayVah update</h2><span class="muted">Shown in the public feed with a SayVah update badge</span></div>
      <form id="announce-form" class="stack-form"><input name="title" required maxlength="120" placeholder="Title"><textarea name="body" rows="3" maxlength="4000" placeholder="Message"></textarea><button class="primary-button" type="submit">Publish update</button></form>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Recent posts</h2><span class="muted">Discussions, activities, events and needs</span></div>
      ${posts.length ? table(posts.map(postRow).join("")) : `<div class="empty">No posts yet.</div>`}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Seva offers</h2></div>
      ${offersSnap.size ? table(offersSnap.docs.map((d) => { const o = d.data(); return `<tr><td>${escapeHtml(o.title)}<br><span class="muted">${escapeHtml(o.category)} · ${escapeHtml(o.locationName)}</span></td><td>${escapeHtml(o.ownerName)}</td><td>${statusPill(o.status)}</td><td>${o.status !== "hidden" ? `<button class="soft-button" data-offer-status="hidden" data-id="${escapeAttr(d.id)}">Hide</button>` : `<button class="soft-button" data-offer-status="active" data-id="${escapeAttr(d.id)}">Restore</button>`}</td></tr>`; }).join("")) : `<div class="empty">No offers yet.</div>`}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Community chat</h2><select id="room-select"><option value="main">Main SayVah chat</option>${areas.rows.map((a) => `<option value="area_${escapeAttr(a.id)}" ${room === `area_${a.id}` ? "selected" : ""}>${escapeHtml(a.name || a.id)}</option>`).join("")}</select></div>
      <div id="room-messages" class="empty">Loading messages...</div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Resources directory</h2><span class="muted">Public on the app and website</span></div>
      <form id="resource-form" class="stack-form"><input name="name" required maxlength="120" placeholder="Name"><select name="type">${RESOURCE_TYPES.map((t) => option(t, "")).join("")}</select><input name="url" type="url" pattern="https://.*" placeholder="https:// link"><input name="area" placeholder="Area name (blank means everywhere)"><textarea name="description" rows="2" maxlength="600" placeholder="Short description"></textarea><button class="primary-button" type="submit">Add resource</button></form>
      ${resourcesSnap.size ? table(resourcesSnap.docs.map((d) => { const r = d.data(); return `<tr><td>${escapeHtml(r.name)}<br><span class="muted">${escapeHtml(r.type || "")} · ${escapeHtml(r.area || "Everywhere")}</span></td><td>${escapeHtml(r.url || "")}</td><td><button class="danger-button" data-remove-path="communityResources/${escapeAttr(d.id)}">Delete</button></td></tr>`; }).join("")) : `<div class="empty">No resources yet.</div>`}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Interest groups</h2>${groupsSnap.size ? "" : `<button class="soft-button" id="starter-groups" type="button">Add starter groups</button>`}</div>
      <form id="group-form" class="stack-form"><input name="name" required maxlength="60" placeholder="Group name"><input name="description" maxlength="300" placeholder="Short description"><button class="primary-button" type="submit">Save group</button></form>
      ${groupsSnap.size ? table(groupsSnap.docs.map((d) => `<tr><td>${escapeHtml(d.data().name || d.id)}</td><td>${escapeHtml(d.data().description || "")}</td><td><button class="danger-button" data-remove-path="communityGroups/${escapeAttr(d.id)}">Delete</button></td></tr>`).join("")) : `<div class="empty">No groups yet.</div>`}
    </section>
  `);
  const refresh = () => { state.cache.clear(); renderCommunity(); };
  const run = async (fn, action, type, id) => { try { await fn(); await writeAudit(action, type, id, action.replaceAll("_", " ")); refresh(); } catch (error) { alert(error?.code || error?.message || "Action failed"); } };
  const bindRemove = (scope) => scope.querySelectorAll("[data-remove-path]").forEach((b) => b.addEventListener("click", () => {
    const path = b.dataset.removePath;
    if (!COMMUNITY_PATH.test(path) || !confirm(`Permanently delete ${path}?`)) return;
    run(() => deleteDoc(doc(db, path)), "community_content_deleted", "community", path);
  }));
  el.content.querySelectorAll("[data-flag]").forEach((box) => box.addEventListener("change", () => run(() => setDoc(doc(db, "platform_config", "community"), { [box.dataset.flag]: box.checked, updatedAt: serverTimestamp() }, { merge: true }), box.checked ? "community_feature_on" : "community_feature_off", "platform_config", box.dataset.flag)));
  el.content.querySelectorAll("[data-post-status]").forEach((b) => b.addEventListener("click", () => run(() => updateDoc(doc(db, "communityPosts", b.dataset.id), { status: b.dataset.postStatus, updatedAt: serverTimestamp() }), `community_post_${b.dataset.postStatus}`, "communityPost", b.dataset.id)));
  el.content.querySelectorAll("[data-offer-status]").forEach((b) => b.addEventListener("click", () => run(() => updateDoc(doc(db, "sevaOffers", b.dataset.id), { status: b.dataset.offerStatus, updatedAt: serverTimestamp() }), `seva_offer_${b.dataset.offerStatus}`, "sevaOffer", b.dataset.id)));
  bindRemove(el.content);
  document.getElementById("announce-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    run(() => addDoc(collection(db, "communityPosts"), {
      kind: "post", title: String(f.get("title")).trim(), body: String(f.get("body") || "").trim(), scope: "all",
      authorId: state.user.uid, authorName: "SayVah team", status: "published", official: true,
      commentCount: 0, interestCount: 0, createdAt: serverTimestamp()
    }), "sayvah_update_published", "communityPost", "new");
  });
  document.getElementById("resource-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    run(() => addDoc(collection(db, "communityResources"), {
      name: String(f.get("name")).trim(), type: f.get("type"), url: String(f.get("url") || "").trim(),
      area: String(f.get("area") || "").trim(), description: String(f.get("description") || "").trim(), updatedAt: serverTimestamp()
    }), "community_resource_added", "communityResource", "new");
  });
  const saveGroup = (name, description) => setDoc(doc(db, "communityGroups", groupId(name)), { name, description, updatedAt: serverTimestamp() }, { merge: true });
  document.getElementById("starter-groups")?.addEventListener("click", () => run(() => Promise.all(STARTER_GROUPS.map(([n, d]) => saveGroup(n, d))), "starter_groups_added", "communityGroup", "starter"));
  document.getElementById("group-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    run(() => saveGroup(String(f.get("name")).trim(), String(f.get("description") || "").trim()), "community_group_saved", "communityGroup", groupId(String(f.get("name")).trim()));
  });
  document.getElementById("room-select").addEventListener("change", (e) => { state.communityRoom = e.target.value; renderCommunity(); });
  const msgs = await getDocs(query(collection(db, `communityRooms/${room}/messages`), orderBy("createdAt", "desc"), limit(50))).catch(() => null);
  const box = document.getElementById("room-messages");
  if (!box) return;
  box.className = "";
  box.innerHTML = msgs?.size ? table(msgs.docs.map((d) => { const m = d.data(); return `<tr><td>${escapeHtml(m.authorName)}</td><td>${escapeHtml(m.text)}</td><td>${formatDate(m.createdAt)}</td><td><button class="danger-button" data-remove-path="communityRooms/${escapeAttr(room)}/messages/${escapeAttr(d.id)}">Delete</button></td></tr>`; }).join("")) : `<div class="empty">No messages.</div>`;
  bindRemove(box);
}

async function renderSystem() {
  const checks = await Promise.allSettled([
    getCountFromServer(collection(db, COLLECTIONS.locations)),
    getCountFromServer(collection(db, COLLECTIONS.launchSignups)),
    getCountFromServer(collection(db, COLLECTIONS.users))
  ]);
  setContent(`
    <section class="panel">
      <div class="panel-head"><h2>System</h2><span class="status green">Firebase connected</span></div>
      <div class="detail-grid">
        ${detailSection("Environment", {
          "Public website": "https://sayvah.co.uk/",
          "Admin route": "https://sayvah.co.uk/admin/",
          "Firebase project ID": firebaseConfig.projectId,
          "Launch date": "1 September 2026",
          "Hosting model": "Static GitHub Pages"
        })}
        ${detailSection("Authenticated admin", {
          "UID": state.user.uid,
          "Email": state.user.email || "Not recorded",
          "Name": displayName(state.adminProfile),
          "Role": state.adminProfile.role
        })}
        ${detailSection("Collection access checks", {
          "locations": checkText(checks[0]),
          "launchSignups": checkText(checks[1]),
          "users": checkText(checks[2]),
          "Cloud Function notifications": "Inferred from launchSignups notificationEmailStatus fields"
        })}
      </div>
    </section>
  `);
}

async function safeGet(collectionName, order, max) {
  const cacheKey = `${collectionName}:${order?.join(":")}:${max}`;
  if (state.cache.has(cacheKey)) return state.cache.get(cacheKey);
  let rows = [];
  let count = null;
  try {
    const base = collection(db, collectionName);
    const q = order ? query(base, orderBy(order[0], order[1]), limit(max)) : query(base, limit(max));
    const [snapshot, countSnap] = await Promise.all([getDocs(q), getCountFromServer(base).catch(() => null)]);
    rows = snapshot.docs.map((snap) => ({ id: snap.id, ...snap.data() }));
    count = countSnap?.data().count ?? null;
  } catch (error) {
    if (String(error?.code || "").includes("failed-precondition") && order) {
      const snapshot = await getDocs(query(collection(db, collectionName), limit(max)));
      rows = snapshot.docs.map((snap) => ({ id: snap.id, ...snap.data() }));
    } else {
      throw error;
    }
  }
  const value = { rows, count };
  state.cache.set(cacheKey, value);
  return value;
}

function setAdminView(view) {
  const showAuth = view === "auth";
  const showAdmin = view === "admin";
  el.authView.hidden = !showAuth;
  el.adminApp.hidden = !showAdmin;
  el.authView.classList.toggle("is-hidden", !showAuth);
  el.adminApp.classList.toggle("is-hidden", !showAdmin);
}
function showLogin() {
  setAdminView("auth");
  el.deniedPanel.hidden = true;
  el.loginForm.hidden = false;
  setLoginLoading(false);
  showAuthMessage("", "");
}
function showDenied(message = "") {
  setAdminView("auth");
  el.loginForm.hidden = true;
  el.deniedPanel.hidden = false;
  showAuthMessage(message, "error");
}
function showAdmin() {
  startWaitingListeners();
  setAdminView("admin");
  el.signedInAs.textContent = `Signed in as ${displayName(state.adminProfile) || state.user.email}`;
  console.info("ADMIN VIEW STATE", {
    authHidden: el.authView.hidden,
    adminHidden: el.adminApp.hidden,
    authDisplay: getComputedStyle(el.authView).display,
    adminDisplay: getComputedStyle(el.adminApp).display
  });
  window.setTimeout(() => {
    try {
      startVerificationListener();
    } catch (error) {
      console.error("Verification listener startup failed", error);
    }
  }, 0);
}
function showAuthMessage(message) { el.authMessage.textContent = message; }
function setContent(html) { el.content.innerHTML = html; }
function toggleDrawer(open) { el.sidebar.classList.toggle("open", open); el.drawerBackdrop.classList.toggle("open", open); }
function loadingPanel(label) { return `<section class="panel"><div class="empty">Loading ${escapeHtml(label)}...</div></section>`; }
function errorPanel(error) { return `<section class="panel"><div class="error">Unable to load this admin module. ${escapeHtml(error?.code || error?.message || "Check Firestore rules and indexes.")}</div></section>`; }
function statCard(label, value) { return `<article class="stat-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value ?? 0)}</strong></article>`; }
function activityBlock(title, rows, titleFn) {
  return `<article class="record-card"><h3>${escapeHtml(title)}</h3>${rows.length ? rows.map((row) => `<p><strong>${escapeHtml(titleFn(row))}</strong><br><span class="muted">${formatDate(row.createdAt || row.updatedAt || row.timestamp)}</span></p>`).join("") : `<p class="muted">No recent records found.</p>`}</article>`;
}
function tabbar(key, tabs, current) { return `<div class="tabbar">${tabs.map((tab) => `<button type="button" data-filter-key="${escapeHtml(key)}" data-filter-value="${escapeHtml(tab)}" class="${tab === current ? "active" : ""}">${escapeHtml(tabLabel(tab))}</button>`).join("")}</div>`; }
function tabLabel(value) { return ({ pending: "Pending", verified: "Approved", changes_required: "Changes Required", all: "All" })[value] || value; }
function bindTabs(key) {
  document.querySelectorAll(`[data-filter-key="${CSS.escape(key)}"]`).forEach((button) => button.addEventListener("click", () => {
    state.filters[key] = button.dataset.filterValue;
    renderPage(state.page);
  }));
}
function userToolbar(key, sevadaarsOnly) {
  const f = state.filters[key] || {};
  return `<div class="toolbar user-toolbar">
    <input data-user-filter="${key}" data-field="search" value="${escapeAttr(f.search || "")}" placeholder="Search users by name, email, UID, area or role..." />
    <select data-user-filter="${key}" data-field="role"><option value="">All roles</option>${["requester","sevadaar","both","admin"].map((v) => option(v, f.role)).join("")}</select>
    <select data-user-filter="${key}" data-field="verification"><option value="">All verification</option>${["verified","pending","changes_required","unverified"].map((v) => option(v, f.verification)).join("")}</select>
    <select data-user-filter="${key}" data-field="state"><option value="">All states</option>${["active","hidden","banned"].map((v) => option(v, f.state)).join("")}</select>
    <button class="ghost-button" type="button" data-reset-user-filters="${key}">Reset</button>
  </div>${sevadaarsOnly ? tabbar(key, ["verified","pending","changes_required","unverified","hidden","banned","all"], f.quick || "all") : ""}`;
}
function option(value, selected) { return `<option value="${escapeAttr(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(value)}</option>`; }
function bindUserToolbar(key) {
  document.querySelectorAll(`[data-user-filter="${CSS.escape(key)}"]`).forEach((node) => node.addEventListener("input", () => {
    state.filters[key] = { ...(state.filters[key] || {}), [node.dataset.field]: node.value };
    renderPage(state.page);
  }));
  document.querySelectorAll(`[data-filter-key="${CSS.escape(key)}"]`).forEach((button) => button.addEventListener("click", () => {
    state.filters[key] = { ...(state.filters[key] || {}), quick: button.dataset.filterValue };
    renderPage(state.page);
  }));
  document.querySelector(`[data-reset-user-filters="${CSS.escape(key)}"]`)?.addEventListener("click", () => {
    state.filters[key] = {};
    renderPage(state.page);
  });
}
function requestTable(rows) { return genericTable(rows, ["Request", "Requester", "Area", "Status", "Created"], requestCells); }
function userTable(rows) { return genericTable(rows, ["User", "UID", "Role", "Area", "Verification"], userCells); }
function genericTable(rows, headers, cellFn) {
  if (!rows.length) return `<div class="empty">No records found.</div>`;
  return `<div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr data-record-id="${escapeAttr(row.id)}">${cellFn(row)}</tr>`).join("")}</tbody></table></div>`;
}
function cards(rows, cardFn) { return `<div class="record-grid mobile-cards">${rows.map(cardFn).join("")}</div>`; }
function bindRecordClicks(rows, type) {
  document.querySelectorAll("[data-record-id]").forEach((node) => node.addEventListener("click", () => openDetail(type, rows.find((row) => row.id === node.dataset.recordId))));
}
function isSupportChat(row = {}) { return row.type === "support"; }
async function enrichSupportChats(rows) {
  const supportIds = [...new Set(rows.filter(isSupportChat).map((row) => row.supportUserId).filter(Boolean))];
  const users = new Map();
  await Promise.all(supportIds.map(async (uid) => {
    try {
      const snap = await getDoc(doc(db, COLLECTIONS.users, uid));
      if (snap.exists()) users.set(uid, { id: snap.id, ...snap.data() });
    } catch (error) {
      console.error("Unable to resolve support chat user", { uid, error });
    }
  }));
  return rows.map((row) => isSupportChat(row) ? { ...row, supportUser: users.get(row.supportUserId) || null } : row);
}
function supportUser(row = {}) { return row.supportUser || null; }
function supportUserName(row = {}) {
  const user = supportUser(row);
  return user ? displayName(user) : (row.supportUserId ? "Unknown support user" : "Support user not recorded");
}
function supportUserMeta(row = {}) {
  const user = supportUser(row);
  return user ? `${areaOf(user)} - ${verificationLabel(user)}` : "User profile unavailable";
}
function supportUserSummary(row = {}) {
  const user = supportUser(row);
  if (!isSupportChat(row)) return "";
  return `<section class="panel support-user-panel"><div class="support-user-summary">${user ? avatar(user) : `<span class="avatar">?</span>`}<div><h2>${escapeHtml(supportUserName(row))}</h2><p class="muted">${escapeHtml(areaOf(user || {}))}</p><div class="status-stack">${user ? statusPill(verificationLabel(user)) : statusPill("unavailable")}</div></div></div></section>`;
}
function supportMessageSenderName(message, row) {
  const senderId = String(message.senderId || message.fromUserId || message.userId || "");
  if (isSupportChat(row) && senderId === "support_team") return "SayVah Support";
  if (isSupportChat(row) && senderId === row.supportUserId) return supportUserName(row);
  return message.senderName || senderId || message.uid || "System";
}
function requestCells(r) { return `<td>${escapeHtml(requestTitle(r))}<br><span class="muted">${escapeHtml(r.id)}</span></td><td>${escapeHtml(requesterLabel(r))}</td><td>${escapeHtml(areaOf(r))}</td><td>${statusPill(r.status)}</td><td>${formatDate(r.createdAt)}<br><button class="soft-button table-action" type="button" data-record-id="${escapeAttr(r.id)}">Manage</button></td>`; }
function userCells(u) { return `<td><div class="person-cell">${avatar(u)}<div>${escapeHtml(displayName(u))}<br><span class="muted">${escapeHtml(u.email || "")}</span></div></div></td><td>${escapeHtml(u.id)}</td><td>${escapeHtml(roleLabel(u))}</td><td>${escapeHtml(areaOf(u))}</td><td><div class="status-stack">${statusPill(verificationState(u))}${visibilityPill(u)}${banPill(u)}<span class="muted">Approved: ${u.isApproved === true ? "Yes" : u.isApproved === false ? "No" : "Not recorded"}</span></div></td>`; }
function verificationCells(u) { return `<td><div class="person-cell">${avatar(u)}<div>${escapeHtml(displayName(u))}<br><span class="muted">${escapeHtml(u.email || "No email")}</span><br><span class="muted">UID: ${escapeHtml(u.id)}</span><br><span class="muted">${escapeHtml(roleLabel(u))}</span></div></div></td><td>${escapeHtml(areaOf(u))}</td><td>${statusPill(verificationLabel(u))}</td><td>${formatDate(u.verificationRequestedAt)}</td><td>${formatDate(u.verificationReviewedAt)}</td>`; }
function chatCells(c) {
  if (isSupportChat(c)) {
    const user = supportUser(c);
    return `<td><div class="person-cell support-person-cell">${user ? avatar(user) : `<span class="avatar">?</span>`}<div>${escapeHtml(supportUserName(c))}<br><span class="muted">${escapeHtml(supportUserMeta(c))}</span><br>${statusPill(verificationLabel(user || {}))}</div></div></td><td>${escapeHtml(user ? displayName(user) : "Profile unavailable")}</td><td>${escapeHtml(c.requestId || c.linkedRequestId || "Support")}</td><td>${formatDate(c.lastMessageAt || c.updatedAt || c.createdAt)}<br><span class="muted">${escapeHtml(c.lastMessagePreview || c.lastMessage || "")}</span></td>`;
  }
  return `<td>${escapeHtml(c.title || c.id)}</td><td>${escapeHtml(list(c.participants || c.participantIds || c.users))}</td><td>${escapeHtml(c.requestId || c.linkedRequestId || "Not linked")}</td><td>${formatDate(c.lastMessageAt || c.updatedAt || c.createdAt)}<br><span class="muted">${escapeHtml(c.lastMessagePreview || c.lastMessage || "")}</span></td>`;
}
function reportCells(r) { return `<td>${escapeHtml(r.reason || r.type || r.id)}<br><span class="muted">${escapeHtml(r.description || "")}</span></td><td>${escapeHtml(nameOrId(r.reporterName || r.reporterId))}</td><td>${escapeHtml(nameOrId(r.reportedUserName || r.reportedUserId || r.userId))}</td><td>${statusPill(r.status)}</td><td>${formatDate(r.createdAt || r.timestamp)}</td>`; }
function orgCells(o) { return `<td>${escapeHtml(o.name || o.title || o.id)}</td><td>${escapeHtml(areaOf(o) || o.location || "")}</td><td>${statusPill(o.active === false ? "inactive" : (o.status || "active"))}</td><td>${escapeHtml(list(o.admins || o.adminIds || o.managedBy))}</td><td>${formatDate(o.updatedAt || o.createdAt)}</td>`; }
function signupCells(s) { return `<td>${escapeHtml(s.name || "Not provided")}</td><td><a href="mailto:${escapeAttr(s.email || "")}">${escapeHtml(s.email || "")}</a><br><button class="soft-button" type="button" data-copy-email="${escapeAttr(s.email || "")}">Copy email</button></td><td>${escapeHtml(s.area || "")}</td><td>${escapeHtml(s.interest || "")}</td><td>${statusPill(s.notificationEmailStatus || (s.notificationEmailSent ? "sent" : "pending"))}<br><span class="muted">${formatDate(s.notificationEmailSentAt)}</span></td>`; }
function qaCells(q) { return `<td>${escapeHtml(q.question || q.title || q.id)}</td><td>${escapeHtml(nameOrId(q.askedByName || q.submitterName || q.askedBy || q.userId))}</td><td>${statusPill(q.status || (q.approved ? "approved" : "pending"))}</td><td>${escapeHtml(q.answer || q.response || "")}</td>`; }
function requestCard(r) { return `<article class="record-card" data-record-id="${escapeAttr(r.id)}"><h3>${escapeHtml(requestTitle(r))}</h3><dl><div><dt>ID</dt><dd>${escapeHtml(r.id)}</dd></div><div><dt>Requester</dt><dd>${escapeHtml(requesterLabel(r))}</dd></div><div><dt>Area</dt><dd>${escapeHtml(areaOf(r))}</dd></div><div><dt>Status</dt><dd>${escapeHtml(r.status || "unknown")}</dd></div><div><dt>Created</dt><dd>${formatDate(r.createdAt)}</dd></div></dl><div class="action-row"><button class="soft-button" type="button" data-record-id="${escapeAttr(r.id)}">Manage</button></div></article>`; }
function userCard(u) { return `<article class="record-card" data-record-id="${escapeAttr(u.id)}"><div class="person-card-head">${avatar(u)}<div><h3>${escapeHtml(displayName(u))}</h3><p class="muted">${escapeHtml(u.email || "No email")}</p></div></div><div class="status-stack">${statusPill(verificationState(u))}${visibilityPill(u)}${banPill(u)}</div><dl><div><dt>UID</dt><dd>${escapeHtml(u.id)}</dd></div><div><dt>Role</dt><dd>${escapeHtml(roleLabel(u))}</dd></div><div><dt>Area</dt><dd>${escapeHtml(areaOf(u))}</dd></div><div><dt>Approved</dt><dd>${u.isApproved === true ? "Yes" : u.isApproved === false ? "No" : "Not recorded"}</dd></div></dl></article>`; }
function verificationCard(u) { return `<article class="record-card verification-card" data-record-id="${escapeAttr(u.id)}"><div class="verification-summary">${avatar(u)}<div><h3>${escapeHtml(displayName(u))}</h3><p>${escapeHtml(roleLabel(u))}</p><p>${escapeHtml(areaOf(u))}</p><p>${escapeHtml(u.email || "No email")}</p><p>UID: ${escapeHtml(u.id)}</p><p>Submitted: ${formatDate(u.verificationRequestedAt)}</p></div><div class="status-stack">${statusPill(verificationLabel(u))}${visibilityPill(u)}${banPill(u)}</div></div></article>`; }
function chatCard(c) {
  if (isSupportChat(c)) {
    const user = supportUser(c);
    return `<article class="record-card support-chat-card" data-record-id="${escapeAttr(c.id)}"><div class="person-card-head">${user ? avatar(user) : `<span class="avatar">?</span>`}<div><h3>${escapeHtml(supportUserName(c))}</h3><p class="muted">${escapeHtml(supportUserMeta(c))}</p></div></div><div class="status-stack">${statusPill(verificationLabel(user || {}))}</div><dl><div><dt>Last message</dt><dd>${escapeHtml(c.lastMessagePreview || c.lastMessage || "No messages yet")}</dd></div><div><dt>Last activity</dt><dd>${formatDate(c.lastMessageAt || c.updatedAt || c.createdAt)}</dd></div></dl></article>`;
  }
  return recordCard(c, c.title || c.id, { Participants: list(c.participants || c.participantIds || c.users), Request: c.requestId || "Not linked", Updated: formatDate(c.lastMessageAt || c.updatedAt) });
}
function reportCard(r) { return recordCard(r, r.reason || r.type || r.id, { Reporter: nameOrId(r.reporterName || r.reporterId), Reported: nameOrId(r.reportedUserName || r.reportedUserId || r.userId), Status: r.status || "unknown", Date: formatDate(r.createdAt || r.timestamp) }); }
function orgCard(o) { return recordCard(o, o.name || o.title || o.id, { Area: areaOf(o) || o.location || "", Status: o.active === false ? "inactive" : (o.status || "active"), Admins: list(o.admins || o.adminIds || o.managedBy) }); }
function signupCard(s) { return `<article class="record-card" data-record-id="${escapeAttr(s.id)}"><h3>${escapeHtml(s.name || "Signup")}</h3><dl><div><dt>Email</dt><dd><a href="mailto:${escapeAttr(s.email || "")}">${escapeHtml(s.email || "")}</a></dd></div><div><dt>Area</dt><dd>${escapeHtml(s.area || "")}</dd></div><div><dt>Interest</dt><dd>${escapeHtml(s.interest || "")}</dd></div><div><dt>Notification</dt><dd>${escapeHtml(s.notificationEmailStatus || (s.notificationEmailSent ? "sent" : "pending"))}</dd></div></dl><div class="action-row"><button class="soft-button" type="button" data-copy-email="${escapeAttr(s.email || "")}">Copy email</button></div></article>`; }
function qaCard(q) { return recordCard(q, q.question || q.title || q.id, { Submitter: nameOrId(q.askedByName || q.submitterName || q.askedBy || q.userId), Status: q.status || (q.approved ? "approved" : "pending"), Response: q.answer || q.response || "" }); }
function recordCard(row, title, fields) {
  return `<article class="record-card" data-record-id="${escapeAttr(row.id)}"><h3>${escapeHtml(title)}</h3><dl>${Object.entries(fields).map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v || "Not recorded")}</dd></div>`).join("")}</dl></article>`;
}
async function openDetail(type, row) {
  if (!row) return;
  const actions = actionButtons(type, row);
  el.modalContent.innerHTML = `<h1 id="modal-title">${escapeHtml(detailTitle(type, row))}</h1><div class="detail-grid">${type === "user" ? userDetailSections(row) : detailSection("Overview", flatten(row))}${actions}</div>`;
  el.detailModal.hidden = false;
  bindActions(type, row);
  if (type === "chat") await appendChatMessages(row.id, row);
  if (type === "user") await loadReviewPhone(row);
}
// The phone number is private: users/{uid}/private/contact, or the old public field on early accounts.
async function loadReviewPhone(row) {
  const box = document.getElementById("review-phone");
  if (!box) return;
  let phone = "";
  try { phone = String((await getDoc(doc(db, COLLECTIONS.users, row.id, "private", "contact"))).data()?.phone || row.phone || "").trim(); }
  catch (error) { console.error("Unable to load the member's phone number.", error); box.textContent = "The phone number couldn't be loaded. Close this and try again."; return; }
  if (!box.isConnected) return;
  box.innerHTML = phone ? `<a href="tel:${escapeAttr(phone.replace(/[^\d+]/g, ""))}">${escapeHtml(phone)}</a>` : "No phone number saved. Request changes and ask them to add one.";
  const tick = document.getElementById("phone-confirmed");
  if (tick) tick.disabled = !phone;
}
function closeModal() { el.detailModal.hidden = true; }
function actionButtons(type, row) {
  if (type === "area") return `<div class="panel"><h2>Admin actions</h2><div class="action-row"><button class="warning-button" data-action="toggle-area">${row.active === false ? "Activate area" : "Deactivate area"}</button></div></div>`;
  if (type === "gurdwara") return `<div class="panel"><h2>Admin actions</h2><div class="action-row"><button class="warning-button" data-action="toggle-gurdwara">${(row.isActive ?? row.active) === false ? "Show this Gurdwara" : "Hide this Gurdwara"}</button></div></div>`;
  if (type === "user") {
    const verified = verificationState(row) === "verified";
    return `${verificationDecisionPanel(row, verified)}${userDangerZone(row)}`;
  }
  if (type === "request") return requestActions(row);
  if (type === "report") return `<div class="panel"><h2>Admin actions</h2><div class="action-row"><button class="soft-button" data-action="resolve-report">Resolve report</button><button class="soft-button" data-action="dismiss-report">Dismiss report</button></div><p class="muted action-note">Permanent report deletion is unavailable because reports are safety and moderation records.</p></div>`;
  if (type === "signup") return `<div class="panel danger-zone"><h2>Delete launch signup</h2><p class="muted">This removes this standalone website launch signup record.</p><div class="action-row"><button class="danger-button" data-action="delete-launch-signup">Delete Signup</button></div></div>`;
  if (type === "question") return `<div class="panel"><h2>Answer</h2><div id="action-message" class="form-message" aria-live="polite"></div><div class="field"><label for="question-answer">Your answer, shown publicly with the question</label><textarea id="question-answer" maxlength="2000">${escapeHtml(row.answer || "")}</textarea></div><div class="action-row"><button class="success-button" data-action="answer-question">Publish answer</button>${row.status === "hidden" ? "" : `<button class="warning-button" data-action="hide-question">Hide question</button>`}</div></div>`+`<div class="panel danger-zone"><h2>Delete community question</h2><p class="muted">This removes this standalone community question record.</p><div class="action-row"><button class="danger-button" data-action="delete-community-question">Delete Question</button></div></div>`;
  return `<div class="panel"><h2>Admin actions</h2><p class="muted">No safe write actions are enabled for this record until the production app schema is confirmed.</p></div>`;
}
function userDangerZone(row) {
  return `<div class="panel danger-zone admin-danger"><h2>Danger zone</h2><p class="muted">High-impact account administration controls.</p>
    <div class="danger-control"><div><strong>Community visibility</strong><p class="muted">Controls whether this member appears in community-facing areas.</p>${visibilityPill(row)}</div><button class="warning-button" data-action="toggle-hidden">${isHidden(row) ? "SHOW IN COMMUNITY" : "HIDE FROM COMMUNITY"}</button></div>
    <div class="danger-control"><div><strong>Community approval</strong><p class="muted">Controls the separate isApproved community approval state.</p>${approvalPill(row)}</div><button class="warning-button" data-action="toggle-approved">${row.isApproved === true ? "REMOVE COMMUNITY APPROVAL" : "APPROVE FOR COMMUNITY"}</button></div>
    <div class="danger-control"><div><strong>Account access</strong><p class="muted">${banDetails(row)}</p>${banPill(row)}</div><button class="danger-button" data-action="toggle-banned">${isBanned(row) ? "UNBAN USER" : "BAN USER"}</button></div>
    <div class="danger-control"><div><strong>Verification</strong><p class="muted">Revoke verification when a profile is no longer acceptable.</p>${statusPill(verificationLabel(row))}</div><button class="danger-button" data-action="revoke-verification" ${verificationState(row) === "verified" ? "" : "disabled"}>REVOKE VERIFICATION</button></div>
    <div class="danger-control"><div><strong>Permanent account deletion</strong><p class="muted">Permanent account deletion must remove the Firebase Authentication account and safely handle linked SayVah data.</p></div><button class="danger-button" type="button" data-action="delete-user-permanently">DELETE USER PERMANENTLY</button><small>This permanently removes the user account through the secure backend deletion service.</small></div>
  </div>`;
}
function requestActions(row) {
  const closed = statusGroup(row.status) === "closed";
  return `<div class="panel"><h2>Request management</h2>${detailSection("Request action summary", { Title: requestTitle(row), Requester: requesterLabel(row), RequestId: row.id, CurrentStatus: row.status || "open", Helper: nameOrId(row.helperName || row.helperId || row.sevadaarId), Chat: row.chatId || row.chatID || row.conversationId || "Not linked" })}<div id="action-message" class="form-message" aria-live="polite"></div><div class="action-row"><button class="warning-button" data-action="close-request" ${closed ? "disabled" : ""}>CLOSE SEVA</button></div></div><div class="panel danger-zone admin-danger"><h2>Danger zone</h2><div class="danger-control"><div><strong>Permanent deletion</strong><p class="muted">Permanent deletion is unavailable because this request may have linked platform records.</p></div><button class="danger-button" type="button" disabled>DELETE PERMANENTLY</button></div></div>`;
}
function verificationDecisionPanel(row, verified) {
  return `<div class="panel verification-decision"><h2>Verification decision</h2><div id="action-message" class="form-message" aria-live="polite"></div><div class="field"><label for="review-message">Admin decision / review message</label><textarea id="review-message">${escapeHtml(row.verificationReviewMessage || "")}</textarea><small class="muted">Required when requesting changes. Approval notes are recorded in the admin audit log.</small></div>${verified ? "" : `<div class="field"><strong>Phone number</strong><p id="review-phone">Loading...</p><label><input type="checkbox" id="phone-confirmed" disabled /> I rang this number and the member answered</label><small class="muted">Approval opens in-person Seva. It is not an identity or background check.</small></div>`}<div class="action-row decision-actions"><button class="success-button" data-action="approve-verification" ${verified ? "disabled" : ""}>APPROVE ACCOUNT</button><button class="warning-button" data-action="deny-verification">REQUEST CHANGES</button></div></div>`;
}
function bindActions(type, row) {
  document.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", () => confirmAction(button.dataset.action, type, row, button.dataset.field || "")));
}
function confirmAction(action, type, row, field = "") {
  const reviewMessage = document.getElementById("review-message")?.value?.trim() || "";
  if ((action === "deny-verification" || action === "revoke-verification") && !reviewMessage) {
    showActionMessage("Please provide an admin decision message before continuing.");
    return;
  }
  if (action === "approve-verification" && !document.getElementById("phone-confirmed")?.checked) {
    showActionMessage("Ring the member and tick the phone confirmation before approving.");
    return;
  }
  if (action === "answer-question" && !document.getElementById("question-answer")?.value.trim()) {
    showActionMessage("Write an answer first.");
    return;
  }
  const labels = {
    "toggle-area": row.active === false ? "activate this area" : "deactivate this area",
    "toggle-gurdwara": (row.isActive ?? row.active) === false ? "show this Gurdwara" : "hide this Gurdwara",
    "answer-question": "publish this answer",
    "hide-question": "hide this question",
    "approve-verification": "approve this SayVah account",
    "deny-verification": "request changes for this SayVah account",
    "toggle-hidden": isHidden(row) ? "unhide this user" : "hide this user",
    "toggle-banned": isBanned(row) ? "unban this user" : "ban this user",
    "revoke-verification": "revoke verification for this user",
    "close-request": "close this Seva request",
    "verification-field-approved": `mark ${fieldLabel(field)} accepted`,
    "verification-field-changes": `mark ${fieldLabel(field)} as needing a fix`,
    "resolve-report": "mark this report resolved",
    "dismiss-report": "dismiss this report",
    "delete-launch-signup": "delete this launch signup",
    "delete-community-question": "delete this community question"
  };
  if (action === "delete-user-permanently") return startPermanentUserDeletion(row);
  const destructive = action.startsWith("delete-");
  if (action === "verification-field-changes" && !reviewMessage) { showActionMessage("Please add an admin decision message for this field."); return; }
  el.confirmCopy.textContent = confirmationCopy(action, type, row, labels[action], destructive);
  configureDeleteConfirmation(destructive);
  el.confirmModal.hidden = false;
  el.confirmSubmit.textContent = destructive ? "Delete" : "Confirm";
  el.confirmSubmit.className = confirmButtonClass(action);
  el.confirmSubmit.disabled = destructive;
  el.confirmSubmit.onclick = () => runAction(action, type, row, field);
}
function confirmButtonClass(action) {
  if (action === "approve-verification") return "success-button";
  if (action === "deny-verification" || action === "toggle-area" || action === "toggle-hidden" || action === "toggle-approved" || action === "save-profile" || action === "close-request") return "warning-button";
  if (action === "toggle-banned" || action === "revoke-verification" || action.startsWith("delete-")) return "danger-button";
  return "primary-button";
}
function configureDeleteConfirmation(required) {
  document.getElementById("delete-confirm-field")?.remove();
  if (!required) return;
  const field = document.createElement("div");
  field.id = "delete-confirm-field";
  field.className = "field";
  field.innerHTML = `<label for="delete-confirm-input">Type DELETE to confirm</label><input id="delete-confirm-input" autocomplete="off" />`;
  el.confirmCopy.insertAdjacentElement("afterend", field);
  field.querySelector("input").addEventListener("input", (event) => {
    el.confirmSubmit.disabled = event.target.value !== "DELETE";
  });
}
function closeConfirm() { el.confirmModal.hidden = true; document.getElementById("delete-confirm-field")?.remove(); document.getElementById("delete-summary-panel")?.remove(); el.confirmSubmit.disabled = false; el.confirmSubmit.textContent = "Confirm"; el.confirmSubmit.className = "danger-button"; el.confirmSubmit.onclick = null; }
async function startPermanentUserDeletion(row) {
  if (state.deletionInProgress) return;
  state.deletionInProgress = true;
  el.confirmModal.hidden = false;
  el.confirmSubmit.disabled = true;
  el.confirmSubmit.textContent = "Loading dependency summary...";
  el.confirmSubmit.className = "danger-button";
  el.confirmCopy.textContent = `Preparing permanent deletion summary for ${displayName(row)} (${row.id})...`;
  document.getElementById("delete-confirm-field")?.remove();
  document.getElementById("delete-summary-panel")?.remove();
  try {
    const result = await preparePermanentUserDeletion({ uid: row.id, allowAdminDeletion: row.role === "admin" });
    const summary = result.data?.dependencySummary || {};
    const panel = document.createElement("div");
    panel.id = "delete-summary-panel";
    panel.className = "delete-summary-panel";
    panel.innerHTML = `<h3>Dependency summary</h3><dl>${Object.entries(summary).map(([key, value]) => `<div><dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`;
    el.confirmCopy.textContent = `This permanently removes ${displayName(row)} from SayVah and cannot be undone. Name: ${displayName(row)}. Email: ${row.email || "Not recorded"}. UID: ${row.id}.`;
    el.confirmCopy.insertAdjacentElement("afterend", panel);
    configureDeleteConfirmation(true);
    el.confirmSubmit.textContent = "PERMANENTLY DELETE USER";
    el.confirmSubmit.className = "danger-button";
    el.confirmSubmit.onclick = () => confirmPermanentUserDeletion(row);
  } catch (error) {
    el.confirmCopy.textContent = deletionErrorMessage(error);
    el.confirmSubmit.textContent = "Close";
    el.confirmSubmit.className = "soft-button";
    el.confirmSubmit.disabled = false;
    el.confirmSubmit.onclick = closeConfirm;
  } finally {
    state.deletionInProgress = false;
  }
}

function confirmPermanentUserDeletion(row) {
  const typed = document.getElementById("delete-confirm-input")?.value || "";
  if (typed !== "DELETE") return;
  document.getElementById("delete-summary-panel")?.remove();
  document.getElementById("delete-confirm-field")?.remove();
  el.confirmCopy.textContent = `Are you absolutely sure you want to permanently delete ${displayName(row)}?`;
  el.confirmSubmit.textContent = "YES, DELETE PERMANENTLY";
  el.confirmSubmit.className = "danger-button";
  el.confirmSubmit.disabled = false;
  el.confirmSubmit.onclick = () => runPermanentUserDeletion(row);
}

async function runPermanentUserDeletion(row) {
  if (state.deletionInProgress) return;
  state.deletionInProgress = true;
  el.confirmSubmit.disabled = true;
  el.confirmSubmit.textContent = "Deleting...";
  try {
    await adminDeleteUser({ uid: row.id });
    await writeAudit("user_permanently_deleted", "user", row.id, "User permanently deleted.").catch((error) => console.error("Audit log write failed", error));
    state.cache.clear();
    closeConfirm();
    closeModal();
    renderPage(state.page);
    showToast("User permanently deleted.");
  } catch (error) {
    el.confirmSubmit.disabled = false;
    el.confirmSubmit.textContent = "Close";
    el.confirmSubmit.className = "soft-button";
    el.confirmSubmit.onclick = closeConfirm;
    el.confirmCopy.textContent = deletionErrorMessage(error);
    showToast("User deletion requires attention.", "error");
  } finally {
    state.deletionInProgress = false;
  }
}

function deletionErrorMessage(error) {
  const details = error?.details?.partialFailures?.map((failure) => `${failure.step}: ${failure.message}`).join("; ");
  return details || error?.message || "User deletion requires attention.";
}
async function runAction(action, type, row, field = "") {
  const reviewMessage = document.getElementById("review-message")?.value?.trim() || "";
  const answerText = document.getElementById("question-answer")?.value?.trim() || "";
  const refs = { user: COLLECTIONS.users, request: COLLECTIONS.requests, area: COLLECTIONS.locations, gurdwara: COLLECTIONS.gurdwaras, report: COLLECTIONS.reports, signup: COLLECTIONS.launchSignups, question: COLLECTIONS.communityQuestions };
  const updates = {
    "toggle-area": { active: row.active === false },
    "toggle-gurdwara": { isActive: (row.isActive ?? row.active) === false, active: (row.isActive ?? row.active) === false, updatedAt: serverTimestamp() },
    "answer-question": { answer: answerText, answeredBy: state.user.uid, answeredByName: displayName(state.adminProfile), answeredAt: serverTimestamp(), status: "answered", isPublic: true, updatedAt: serverTimestamp() },
    "hide-question": { isPublic: false, status: "hidden", updatedAt: serverTimestamp() },
    "approve-verification": { isVerified: true, verificationStatus: "verified", verificationReviewedAt: serverTimestamp(), verificationReviewedBy: state.user.uid, verificationReviewMessage: null, verifiedAt: serverTimestamp(), verifiedBy: state.user.uid, phoneConfirmedAt: serverTimestamp(), phoneConfirmedBy: state.user.uid, updatedAt: serverTimestamp() },
    "deny-verification": { isVerified: false, verificationStatus: "changes_requested", verificationReviewMessage: reviewMessage, verificationReviewedAt: serverTimestamp(), verificationReviewedBy: state.user.uid },
    "revoke-verification": { isVerified: false, verificationStatus: "changes_requested", verificationReviewMessage: reviewMessage, verificationReviewedAt: serverTimestamp(), verificationReviewedBy: state.user.uid },
    "toggle-hidden": { isHiddenFromCommunity: !isHidden(row), updatedAt: serverTimestamp() },
    "toggle-approved": { isApproved: row.isApproved !== true, updatedAt: serverTimestamp(), approvalReviewedAt: serverTimestamp(), approvalReviewedBy: state.user.uid },
    "toggle-banned": { isBanned: !isBanned(row), banReason: !isBanned(row) ? reviewMessage : "", bannedAt: !isBanned(row) ? serverTimestamp() : null, bannedBy: !isBanned(row) ? state.user.uid : "", updatedAt: serverTimestamp() },
    "close-request": { status: "closed", updatedAt: serverTimestamp(), closedAt: serverTimestamp(), closedBy: state.user.uid },
    "resolve-report": { status: "resolved", resolvedAt: serverTimestamp(), resolvedBy: state.user.uid },
    "dismiss-report": { status: "dismissed", resolvedAt: serverTimestamp(), resolvedBy: state.user.uid }
  };
  try {
    if (action === "save-profile") {
      await updateDoc(doc(db, COLLECTIONS.users, row.id), profileEditUpdates(row));
    } else if (action === "verification-field-approved" || action === "verification-field-changes") {
      const decision = action === "verification-field-approved" ? "approved" : "changes_requested";
      await updateDoc(doc(db, COLLECTIONS.users, row.id), {
        [`verificationChecks.${field}`]: decision,
        [`verificationCheckMessages.${field}`]: action === "verification-field-changes" ? reviewMessage : "",
        verificationChecksUpdatedAt: serverTimestamp(),
        verificationChecksUpdatedBy: state.user.uid,
        updatedAt: serverTimestamp()
      });
    } else {
    const collectionName = row.collectionName || refs[type];
    if (action.startsWith("delete-")) {
      await deleteDoc(doc(db, collectionName, row.id));
    } else {
      await updateDoc(doc(db, collectionName, row.id), updates[action]);
    }
    }
    await addDoc(collection(db, COLLECTIONS.audit), {
      adminUid: state.user.uid,
      action: auditName(action, row),
      targetType: type,
      targetId: row.id,
      timestamp: serverTimestamp(),
      summary: `${auditName(action, row)} on ${detailTitle(type, row)}`,
      ...(reviewMessage ? { reviewNote: reviewMessage } : {})
    });
    state.cache.clear();
    closeConfirm();
    closeModal();
    renderPage(state.page);
    showToast(successMessage(action));
  } catch (error) {
    console.error(failureMessage(action), error);
    closeConfirm();
    showActionMessage(failureMessage(action));
    showToast(failureMessage(action), "error");
  }
}
function showActionMessage(message) { const node = document.getElementById("action-message"); if (node) node.textContent = message; }
function showToast(message, tone = "success") {
  if (!el.toast) {
    el.toast = document.createElement("div");
    el.toast.className = "toast";
    el.adminApp.appendChild(el.toast);
  }
  el.toast.textContent = message;
  el.toast.className = `toast ${tone}`;
  window.clearTimeout(el.toastTimer);
  el.toastTimer = window.setTimeout(() => el.toast?.classList.remove("success", "error"), 2600);
}
function successMessage(action) {
  return ({ "approve-verification": "Verification approved.", "deny-verification": "Changes requested.", "toggle-approved": "Community approval updated.", "save-profile": "Profile updated.", "verification-field-approved": "Profile requirement accepted.", "verification-field-changes": "Profile requirement marked needs fix.", "revoke-verification": "Verification revoked.", "close-request": "Seva request closed.", "toggle-hidden": "User visibility updated.", "toggle-banned": "User ban state updated.", "toggle-area": "Area status updated.", "toggle-gurdwara": "Gurdwara updated.", "answer-question": "Answer published.", "hide-question": "Question hidden.", "resolve-report": "Report resolved.", "dismiss-report": "Report dismissed.", "delete-launch-signup": "Launch signup deleted.", "delete-community-question": "Community question deleted." })[action] || "Action completed.";
}
function failureMessage(action) {
  return ({ "approve-verification": "Approval failed.", "deny-verification": "Unable to request changes.", "delete-launch-signup": "Unable to delete launch signup.", "delete-community-question": "Unable to delete community question." })[action] || "Unable to complete action.";
}
async function appendChatMessages(chatId, row = {}) {
  const shell = el.modalContent.querySelector(".detail-grid");
  if (!shell) return;
  if (isSupportChat(row)) shell.insertAdjacentHTML("afterbegin", supportUserSummary(row));
  const panel = document.createElement("section");
  panel.className = isSupportChat(row) ? "panel support-conversation-panel" : "panel";
  panel.innerHTML = "<h2>Message history</h2><div class=\"empty\">Loading messages...</div>";
  shell.appendChild(panel);
  try {
    const messageQuery = isSupportChat(row)
      ? query(collection(db, COLLECTIONS.chats, chatId, "messages"), orderBy("createdAt", "asc"))
      : query(collection(db, COLLECTIONS.chats, chatId, "messages"), orderBy("createdAt", "asc"), limit(100));
    const snap = await getDocs(messageQuery);
    const messages = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
    panel.innerHTML = `<h2>Message history</h2><div class="support-message-list">${messages.length ? messages.map((message) => `<article class="record-card support-message ${message.senderId === "support_team" ? "from-support" : "from-user"}"><p><strong>${escapeHtml(nameOrId(supportMessageSenderName(message, row)))}</strong> <span class="muted">${formatDate(message.createdAt || message.timestamp)}</span></p><p>${escapeHtml(message.text || message.message || message.body || "")}</p></article>`).join("") : `<div class="empty">No message documents found in chats/${escapeHtml(chatId)}/messages.</div>`}</div>${isSupportChat(row) ? supportReplyComposer() : ""}`;
    if (isSupportChat(row)) bindSupportReplyComposer(chatId);
  } catch (error) {
    panel.innerHTML = `<h2>Message history</h2><div class="error">Messages could not be loaded. Admin rules may need explicit access to chat message subcollections.</div>`;
  }
}
function supportReplyComposer() {
  return `<form class="support-reply-composer" id="support-reply-form"><div class="field"><label for="support-reply-text">Reply</label><textarea id="support-reply-text" placeholder="Reply as SayVah Support..." rows="3"></textarea></div><div id="support-reply-error" class="form-message" aria-live="polite"></div><div class="action-row"><button class="primary-button" type="submit" id="support-reply-send">Send</button></div></form>`;
}
function bindSupportReplyComposer(chatId) {
  const form = document.getElementById("support-reply-form");
  const input = document.getElementById("support-reply-text");
  const button = document.getElementById("support-reply-send");
  const error = document.getElementById("support-reply-error");
  if (!form || !input || !button || !error) return;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    error.textContent = "";
    if (!text) {
      error.textContent = "Please enter a message before sending.";
      return;
    }
    button.disabled = true;
    input.disabled = true;
    try {
      await addDoc(collection(db, COLLECTIONS.chats, chatId, "messages"), {
        text,
        senderId: "support_team",
        createdAt: serverTimestamp(),
        type: "text"
      });
      await updateDoc(doc(db, COLLECTIONS.chats, chatId), {
        lastMessage: text,
        lastMessageSenderId: "support_team",
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      state.cache.clear();
      closeModal();
      renderPage(state.page);
      showToast("Support reply sent.");
    } catch (sendError) {
      console.error("Unable to send support reply", sendError);
      error.textContent = "Support reply could not be sent. Please check your admin permissions and try again.";
      button.disabled = false;
      input.disabled = false;
      input.focus();
    }
  });
}
function bindCopyEmail() {
  document.querySelectorAll("[data-copy-email]").forEach((button) => button.addEventListener("click", async (event) => {
    event.stopPropagation();
    const email = button.dataset.copyEmail;
    if (!email) return;
    await navigator.clipboard?.writeText(email);
    button.textContent = "Copied";
    window.setTimeout(() => { button.textContent = "Copy email"; }, 1200);
  }));
}
function auditName(action, row) {
  const map = { "approve-verification": "verification_approved", "deny-verification": "verification_changes_requested", "revoke-verification": "verification_revoked", "verification-field-approved": "verification_field_approved", "verification-field-changes": "verification_field_changes_requested", "toggle-approved": row.isApproved === true ? "user_unapproved" : "user_approved", "save-profile": "user_profile_updated", "close-request": "request_closed", "resolve-report": "report_resolved", "dismiss-report": "report_dismissed", "delete-launch-signup": "launch_signup_deleted", "delete-community-question": "community_question_deleted", "answer-question": "community_question_answered", "hide-question": "community_question_hidden" };
  if (action === "toggle-gurdwara") return (row.isActive ?? row.active) === false ? "gurdwara_shown" : "gurdwara_hidden";
  if (action === "toggle-area") return row.active === false ? "area_activated" : "area_deactivated";
  if (action === "toggle-hidden") return isHidden(row) ? "user_unhidden" : "user_hidden";
  if (action === "toggle-banned") return isBanned(row) ? "user_unbanned" : "user_banned";
  return map[action] || action;
}
function detailSection(title, fields) { return `<section class="panel"><h2>${escapeHtml(title)}</h2><dl>${Object.entries(fields).map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join("")}</dl></section>`; }
function evidenceFor(u) { const fields = ["idDocumentUrl","idDocumentURL","identityDocumentUrl","verificationDocumentUrl","verificationImageUrl","selfieUrl","proofUrl","documentUrl","idDocumentPath","identityDocumentPath","verificationDocumentPath","verificationImagePath","selfiePath","proofPath","documentPath","gurdwaraEvidenceUrl","organisationEvidenceUrl"]; return fields.filter((key) => u && u[key]).map((key) => ({ key, value: u[key] })); }
function userDetailSections(u) {
  const evidence = evidenceFor(u);
  const photo = profileImageUrl(u);
  const linkedIn = validLinkedInUrl(u.linkedinUrl);
  return statusWarnings(u)
    + `<section class="panel profile-review"><h2>Profile picture</h2>${photo ? `<a class="profile-photo-button" href="${escapeAttr(photo)}" target="_blank" rel="noopener noreferrer"><img src="${escapeAttr(photo)}" alt="" /></a>` : `<div class="empty">Profile picture missing</div>`}</section>`
    + detailSection("Profile", { Name: displayName(u), Email: u.email || "Not recorded", UID: u.id, Role: roleLabel(u), Area: areaOf(u), LocationId: u.locationId || "Not recorded", LinkedIn: linkedIn ? "Provided" : "Not provided", Joined: formatDate(u.createdAt) })
    + profileEditPanel(u)
    + `<section class="panel"><h2>LinkedIn</h2>${linkedIn ? `<a class="soft-button evidence-link" href="${escapeAttr(linkedIn)}" target="_blank" rel="noopener noreferrer">Open LinkedIn</a>` : `<div class="empty">Not provided</div>`}</section>`
    + detailSection("Verification", { isVerified: String(u.isVerified ?? "Not recorded"), verificationStatus: verificationLabel(u), verificationRequestedAt: formatDate(u.verificationRequestedAt), verificationReviewedAt: formatDate(u.verificationReviewedAt), verificationReviewedBy: u.verificationReviewedBy || "Not recorded", verificationReviewMessage: u.verificationReviewMessage || "Not recorded", PhoneConfirmed: formatDate(u.phoneConfirmedAt), Said18OrOver: formatDate(u.adultConfirmedAt), GuidelinesAccepted: formatDate(u.communityRulesAcceptedAt) })
    + profileChecklist(u)
    + detailSection("Activity", { Joined: formatDate(u.createdAt), LastUpdated: formatDate(u.updatedAt), LastVerificationSubmission: formatDate(u.verificationRequestedAt) })
    + `<section class="panel"><h2>ID / verification evidence</h2>${evidence.length ? evidence.map((item) => `<article class="record-card"><h3>${escapeHtml(item.key)}</h3><a class="soft-button" href="${escapeAttr(item.value)}" target="_blank" rel="noopener noreferrer">Open evidence</a></article>`).join("") : `<div class="empty">No ID verification document is currently stored for this user.</div>`}</section>`
    + communityStatusBlock(u)
    + detailSection("Community / safety status", { isApproved: String(u.isApproved ?? "Not recorded"), Banned: String(isBanned(u)), Hidden: String(isHidden(u)), TempleAdmin: String(u.isTempleAdmin ?? "Not recorded"), AdminRole: u.role === "admin" ? "admin" : "Not recorded", Gurdwara: u.gurdwaraName || u.gurdwaraId || list(u.managedGurdwaraIds), Organisation: u.organisationName || u.organisationId || u.organizationName || u.organizationId || "Not recorded" });
}
function statusWarnings(u) {
  const warnings = [];
  if (u.isApproved === false) warnings.push("Account is not approved.");
  if (isBanned(u)) warnings.push("Account is banned.");
  if (isHidden(u)) warnings.push("Account is hidden from the community.");
  if (u.role === "admin") warnings.push("This account has admin role.");
  if (u.isTempleAdmin === true) warnings.push("This account has Temple Admin status.");
  return warnings.length ? `<section class="panel warning-panel"><h2>Status warnings</h2>${warnings.map((warning) => `<p>${escapeHtml(warning)}</p>`).join("")}</section>` : "";
}
function flatten(row) {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !String(key).toLowerCase().includes("fcmtoken")).map(([k, v]) => [k, valueText(v)]));
}
function filterUser(row, filters, sevadaarsOnly) {
  const text = `${displayName(row)} ${row.fullName || ""} ${row.name || ""} ${row.username || ""} ${row.email || ""} ${row.id || ""} ${areaOf(row)} ${roleLabel(row)}`.toLowerCase();
  if (filters.search && !text.includes(filters.search.toLowerCase())) return false;
  if (filters.role && roleGroup(row) !== filters.role) return false;
  if (filters.verification && verificationState(row) !== filters.verification) return false;
  if (filters.state === "hidden" && !isHidden(row)) return false;
  if (filters.state === "banned" && !isBanned(row)) return false;
  if (filters.state === "active" && (isHidden(row) || isBanned(row))) return false;
  if (sevadaarsOnly && filters.quick && filters.quick !== "all") {
    if (filters.quick === "hidden") return isHidden(row);
    if (filters.quick === "banned") return isBanned(row);
    return verificationState(row) === filters.quick;
  }
  return true;
}
function filterChats(rows) {
  const tab = state.filters.chats || "all";
  const newestFirst = (items) => [...items].sort((a, b) => timestampMs(b.lastMessageAt || b.updatedAt || b.createdAt) - timestampMs(a.lastMessageAt || a.updatedAt || a.createdAt));
  if (tab === "all") return rows;
  if (tab === "personal") return rows.filter((c) => !c.isCommunity && !c.public);
  if (tab === "community") return rows.filter((c) => c.isCommunity || c.public || c.type === "community");
  if (tab === "support") return newestFirst(rows.filter(isSupportChat));
  if (tab === "active") return rows.filter((c) => c.archived !== true && c.status !== "archived");
  if (tab === "archived") return rows.filter((c) => c.archived === true || c.status === "archived");
  return rows;
}
function displayName(u = {}) { return u.fullName || u.name || u.displayName || u.username || [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || u.id || "Unknown user"; }
function requestTitle(r = {}) { return r.title || r.requestTitle || r.category || r.id || "Untitled request"; }
function reportTitle(r = {}) { return r.reason || r.type || r.id || "Report"; }
function signupTitle(s = {}) { return `${s.name || "Signup"}${s.area ? `, ${s.area}` : ""}`; }
function detailTitle(type, row) { if (type === "user") return displayName(row); if (type === "request") return requestTitle(row); if (type === "report") return reportTitle(row); return row.name || row.title || row.id; }
function roleOf(u) { return String(u.role || u.userType || u.accountType || "").toLowerCase(); }
function isSevadaar(u) { const role = roleOf(u); return role.includes("sevadaar") || role.includes("helper") || role.includes("volunteer") || role.includes("both") || u.isSevadaar === true || u.canHelp === true; }
function isRequester(u) { const role = roleOf(u); return role.includes("requester") || role.includes("support") || role.includes("both") || u.isRequester === true || u.canRequest === true; }
function isBothRole(u) { return roleOf(u).includes("both") || (isSevadaar(u) && isRequester(u)); }
function roleGroup(u) { if (u.role === "admin") return "admin"; if (isBothRole(u)) return "both"; if (isSevadaar(u)) return "sevadaar"; if (isRequester(u)) return "requester"; return roleOf(u) || "user"; }
function verificationState(u) {
  const raw = String(u.verificationStatus || "").toLowerCase();
  if (u.isVerified === true || raw === "verified") return "verified";
  if (raw === "pending_review") return "pending";
  if (raw === "changes_requested") return "changes_required";
  return "unverified";
}
function isVerificationRelevant(u) { return ["pending", "verified", "changes_required"].includes(verificationState(u)); }

function verificationSort(a, b) {
  const stateA = verificationState(a);
  const stateB = verificationState(b);
  if (stateA === "pending" && stateB === "pending") return timestampMs(a.verificationRequestedAt) - timestampMs(b.verificationRequestedAt);
  if (stateA === stateB) return timestampMs(b.verificationReviewedAt || b.verificationRequestedAt || b.createdAt) - timestampMs(a.verificationReviewedAt || a.verificationRequestedAt || a.createdAt);
  return 0;
}
function verificationLabel(u) {
  const value = verificationState(u);
  if (value === "pending") return "Pending Review";
  if (value === "verified") return "Verified";
  if (value === "changes_required") return "Changes Required";
  return "Unverified";
}
function profileChecklist(u) {
  const checks = u.verificationChecks || {};
  const items = [
    ["fullName", "Full Name", displayName(u), hasName(u)],
    ["profilePicture", "Profile Picture", profileImageUrl(u) ? "Image provided" : "Not recorded", Boolean(profileImageUrl(u))],
    ["area", "Area", areaOf(u), hasArea(u)]
  ];
  return `<section class="panel profile-check-panel"><h2>Profile completion review</h2><div class="profile-check-list">${items.map(([key, label, value, ok]) => {
    const decision = checks[key] || "unreviewed";
    return `<article class="profile-check-row"><div><strong>${escapeHtml(label)}</strong><p>Actual value: ${escapeHtml(value || "Not recorded")}</p><p>Data: ${ok ? "Complete" : "Missing"}</p></div><div class="review-controls"><span class="status ${decision === "approved" ? "green" : decision === "changes_requested" ? "red" : "orange"}">Review: ${decisionLabel(decision)}</span><button class="success-button" type="button" data-action="verification-field-approved" data-field="${escapeAttr(key)}">ACCEPTED</button><button class="warning-button" type="button" data-action="verification-field-changes" data-field="${escapeAttr(key)}">NEEDS FIX</button></div></article>`;
  }).join("")}</div><p class="muted action-note">Field decisions are stored as admin-only verificationChecks metadata and do not overwrite profile data.</p></section>`;
}
function profileEditPanel(u) {
  return `<section class="panel profile-edit-panel"><h2>Edit user profile</h2><p class="muted">Safe Firestore profile fields only. Email, password, auth credentials, FCM tokens and admin role assignment are not editable here.</p><div class="profile-edit-grid"><div class="field"><label for="edit-fullName">Full name</label><input id="edit-fullName" value="${escapeAttr(u.fullName || u.name || u.displayName || "")}" /></div><div class="field"><label for="edit-area">Area</label><input id="edit-area" value="${escapeAttr(areaOf(u) === "Not recorded" ? "" : areaOf(u))}" /></div><div class="field"><label for="edit-linkedinUrl">LinkedIn</label><input id="edit-linkedinUrl" value="${escapeAttr(u.linkedinUrl || "")}" /></div></div><div class="action-row"><button class="warning-button" data-action="save-profile">SAVE PROFILE CHANGES</button></div></section>`;
}
function profileEditUpdates(row) {
  const safeFields = { fullName: document.getElementById("edit-fullName")?.value?.trim() || "", area: document.getElementById("edit-area")?.value?.trim() || "", linkedinUrl: document.getElementById("edit-linkedinUrl")?.value?.trim() || "" };
  const updates = { updatedAt: serverTimestamp(), profileUpdatedAt: serverTimestamp(), profileUpdatedBy: state.user.uid };
  Object.entries(safeFields).forEach(([key, value]) => { if ((row[key] || "") !== value) updates[key] = value; });
  return updates;
}
function requesterLabel(r) { return nameOrId(r.requesterName || r.requesterDisplayName || r.createdByName || r.requesterId || r.userId || r.uid); }
function approvalPill(u) { return `<span class="status ${u.isApproved === true ? "green" : "orange"}">${u.isApproved === true ? "APPROVED FOR COMMUNITY" : "NOT APPROVED FOR COMMUNITY"}</span>`; }
function visibilityPill(u) { return `<span class="status ${isHidden(u) ? "orange" : "green"}">${isHidden(u) ? "HIDDEN FROM COMMUNITY" : "VISIBLE IN COMMUNITY"}</span>`; }
function banPill(u) { return `<span class="status ${isBanned(u) ? "red" : "green"}">${isBanned(u) ? "BANNED" : "ACTIVE"}</span>`; }
function banDetails(u) {
  if (!isBanned(u)) return "Current account access status is active.";
  return [`Reason: ${u.banReason || u.bannedReason || "Not recorded"}`, `Expiry: ${formatDate(u.banExpiresAt || u.bannedUntil || u.banExpiry)}`].join(" ");
}
function decisionLabel(value) { return ({ approved: "Accepted", changes_requested: "Needs Fix", unreviewed: "Unreviewed" })[value] || value; }
function fieldLabel(value) { return ({ fullName: "Full Name", profilePicture: "Profile Picture", area: "Area", role: "Role" })[value] || value || "profile field"; }
function communityStatusBlock(u) {
  return `<section class="panel community-status"><h2>Community status</h2><div class="status-grid"><div><span>Verification</span>${statusPill(verificationLabel(u))}</div><div><span>Profile</span>${statusPill(profileComplete(u) ? "Complete" : "Incomplete")}</div><div><span>Community approval</span>${approvalPill(u)}</div><div><span>Visibility</span>${visibilityPill(u)}</div><div><span>Account</span>${banPill(u)}</div><div><span>Role</span><strong>${escapeHtml(roleLabel(u))}</strong></div></div></section>`;
}
function confirmationCopy(action, type, row, label, destructive) {
  if (action === "close-request") return `Close this Seva request? Title: ${requestTitle(row)}. Requester: ${requesterLabel(row)}. Request ID: ${row.id}. Current status: ${row.status || "open"}. The request will no longer remain active and an admin audit log will be written.`;
  if (action === "toggle-hidden") return `${isHidden(row) ? "Show this user in" : "Hide this user from"} the SayVah community? User: ${displayName(row)} (${row.id}).`;
  if (action === "toggle-approved") return `${row.isApproved === true ? "Remove community approval for" : "Approve for community"} ${displayName(row)} (${row.id})?`;
  if (action === "save-profile") return `Save safe profile edits for ${displayName(row)} (${row.id})? This will preserve auth credentials and write an admin audit log.`;
  if (action === "toggle-banned") return `${isBanned(row) ? "Unban" : "Ban"} this user? User: ${displayName(row)} (${row.id}). This will create an admin audit log.`;
  if (action === "revoke-verification") return `Revoke verification for ${displayName(row)} (${row.id})? The admin decision message will be sent as verificationReviewMessage.`;
  if (action === "approve-verification") return "Approve this member for in-person Seva and record their phone number as confirmed? Approval notes stay in the audit log and verificationReviewMessage will be cleared.";
  return `Please confirm you want to ${label}: ${detailTitle(type, row)} (${row.id}). This ${destructive ? "cannot be undone and" : ""} will create an admin audit log.`;
}
function profileComplete(u) { return Boolean((u.isProfileComplete ?? u.profileComplete) || (hasName(u) && profileImageUrl(u) && hasArea(u))); }
function hasName(u) { return Boolean(displayName(u) && displayName(u) !== "Unknown user"); }
function hasArea(u) { return Boolean(areaOf(u) && areaOf(u) !== "Not recorded"); }
function roleLabel(u) { return list(u.roles) !== "Not recorded" ? list(u.roles) : (u.role || u.communityRole || u.userType || u.accountType || (u.isSevadaar && u.isRequester ? "both" : u.isSevadaar ? "sevadaar" : u.isRequester ? "requester" : "Not recorded")); }
function profileImageUrl(u) { return u.photoUrl || u.photoURL || u.profileImageUrl || u.profilePhotoUrl || u.imageUrl || u.avatarUrl || ""; }
function isBanned(u) { return Boolean(u.isBanned || u.banned); }
function isHidden(u) { return Boolean(u.isHiddenFromCommunity || u.isHidden || u.hidden); }
function validLinkedInUrl(value) {
  if (!value || typeof value !== "string") return "";
  try {
    const url = new URL(value.startsWith("http") ? value : `https://${value}`);
    return /(^|\.)linkedin\.com$/i.test(url.hostname) ? url.href : "";
  } catch {
    return "";
  }
}
function timestampMs(value) { const date = value?.toDate ? value.toDate() : value ? new Date(value) : null; return date && !Number.isNaN(date.getTime()) ? date.getTime() : 0; }

function statusGroup(status) {
  const value = String(status || "").toLowerCase();
  if (["open", "pending", "new"].includes(value)) return "open";
  if (["accepted", "in_progress", "in progress", "active", "helping"].includes(value)) return "active";
  if (["completed", "complete", "resolved", "done"].includes(value)) return "completed";
  if (["cancelled", "canceled", "closed", "dismissed", "inactive"].includes(value)) return "closed";
  return value || "open";
}
function areaOf(row) { return row.area || row.locationName || row.location || row.locationId || row.town || row.city || "Not recorded"; }
function nameOrId(value) { return value || "Not recorded"; }
function list(value) { return Array.isArray(value) ? value.join(", ") : (value && typeof value === "object" ? Object.keys(value).join(", ") : value || "Not recorded"); }
function avatar(u) { const image = profileImageUrl(u); return image ? `<span class="avatar"><img src="${escapeAttr(image)}" alt="" /></span>` : `<span class="avatar">${escapeHtml(displayName(u).charAt(0).toUpperCase())}</span>`; }
function statusPill(value) {
  const group = statusGroup(value);
  const normalized = String(value || "").toLowerCase();
  const color = group === "completed" || group === "resolved" || group === "verified" || group === "approved" || value === true ? "green" : group === "closed" || group === "denied" || group === "changes_required" || group === "changes required" || group === "banned" ? "red" : group === "active" || group === "pending" || normalized.includes("pending") ? "orange" : "";
  return `<span class="status ${color}">${escapeHtml(value === undefined || value === null ? "unknown" : value)}</span>`;
}
function checkText(result) { return result.status === "fulfilled" ? `Allowed (${result.value.data().count} records)` : "Blocked or unavailable"; }
function formatDate(value) {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/London" }).format(date).replace(",", " at") : "Not available";
}
function valueText(value) {
  if (value?.toDate) return formatDate(value);
  if (Array.isArray(value)) return value.map(valueText).join(", ");
  if (value && typeof value === "object") return JSON.stringify(value);
  return value === undefined || value === null || value === "" ? "Not recorded" : String(value);
}
function authError(error) {
  if (error?.code === "auth/invalid-credential" || error?.code === "auth/wrong-password" || error?.code === "auth/user-not-found") return "Incorrect email or password.";
  if (error?.code === "auth/user-disabled") return "This account has been disabled.";
  if (error?.code === "auth/too-many-requests") return "Too many sign-in attempts. Please wait and try again.";
  if (error?.code === "auth/network-request-failed") return "Unable to contact Firebase. Check your connection and try again.";
  if (error?.code === "auth/unauthorized-domain") return "This domain is not authorised for SayVah admin authentication.";
  if (error?.code === "permission-denied") return "Signed in successfully, but Firestore blocked access to your admin profile.";
  if (error?.code === "auth-timeout" || error?.code === "profile-timeout") return "Sign-in is taking longer than expected. Please try again.";
  return "Sign-in failed. Please try again.";
}
function escapeHtml(value) { return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;"); }
function escapeAttr(value) { return escapeHtml(value); }




