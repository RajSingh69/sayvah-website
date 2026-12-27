// SayVah web app: the same account, community and Seva as the phone app, laid out for bigger screens.
// Every write matches what the app writes, so web and phone always see the same data.
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import { collection, doc, onSnapshot } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { auth, db, root, state, USING_EMULATORS, APP_STORE_URL, PLAY_STORE_URL, escapeHtml, icon, avatarHtml, displayName, clearView, emptyState, pageHead, setTitle, startSettings, rememberReturn, takeReturn, enc } from "./core.js";
import { membershipLevel } from "./gate.js";
import { viewHome, viewSeva, viewCreate, viewFamily, viewAskSayVah } from "./home.js";
import { PRESETS, viewList, viewQuestions, viewWhatsOn, viewCompose, viewPost, viewGroup, viewOffers, viewNewOffer, viewResources } from "./posts.js";
import { viewRequests, viewMine, viewHelping, viewNewRequest } from "./requests.js";
import { viewGroupSeva } from "./group.js";
import { viewSangat, viewPeople, viewConnect, viewGurdwaras } from "./sangat.js";
import { viewChats, openSupport, startChats, unreadCount } from "./chats.js";
import { renderSignIn, renderSignUp, viewProfile, viewMembership, viewActivity, viewNotifications, viewAccount, notificationsQuery, renderJoinBanner, renderStatusPanel, refreshMembership, finishJoining } from "./account.js";

/* ---------- Routes ---------- */
// [view, main nav item, needs an account]
const R = {
  "": [viewHome, "home"], seva: [viewSeva, "seva"], questions: [viewQuestions, "seva"], "ask-sayvah": [viewAskSayVah, "seva", "ask the SayVah team"], connect: [viewConnect, "seva"], family: [viewFamily, "seva"],
  requests: [viewRequests, "seva", "see who needs help"], new: [viewNewRequest, "seva", "ask for help"], mine: [viewMine, "seva", "see your requests"], helping: [viewHelping, "seva", "see who you're helping"], activity: [viewActivity, "seva", "see your Seva record"],
  group: [viewGroupSeva, "seva"], offers: [viewOffers, "seva"], needs: [m => viewList(m, "needs"), "seva"], knowledge: [m => viewList(m, "knowledge"), "seva"], resources: [viewResources, "seva"],
  create: [(m, k, extra) => !k ? viewCreate(m) : k === "offer" ? viewNewOffer(m) : PRESETS[k] ? viewCompose(m, k, extra) : viewCreate(m), "create"],
  sangat: [viewSangat, "sangat"], people: [viewPeople, "sangat", "find people"], friends: [m => viewPeople(m, "", true), "sangat", "see your friends"], whatson: [viewWhatsOn, "sangat"], discussions: [m => viewList(m, "discussions"), "sangat"], join: [m => viewList(m, "join"), "sangat"],
  gurdwaras: [viewGurdwaras, "sangat"], groups: [viewGroup, "sangat"], post: [viewPost, "sangat"],
  chats: [viewChats, "chats", "use chats"], support: [openSupport, "chats", "message our team"],
  profile: [viewProfile, "profile", "edit your profile"], account: [viewAccount, "account", "change your settings"], membership: [viewMembership, "membership"], notifications: [viewNotifications, "notifications", "see your notifications"]
};
function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("?")[0].split("&")[0].split("/").map(p => { try { return decodeURIComponent(p); } catch { return ""; } });
  let [name = "", id = "", extra = ""] = parts;
  // Older links: a person used to live under #/sangat/<id>.
  if (name === "sangat" && id && !["feed", "groups", "near"].includes(id)) { location.replace(`#/people/${enc(id)}`); return; }
  if (name === "groups" && !id) { location.replace("#/sangat/groups"); return; }
  if (name === "post" && !id) { location.replace("#/sangat/feed"); return; }
  clearView();
  document.querySelectorAll("dialog").forEach(d => d.close());
  if (name === "signin" || name === "join-sayvah") {
    if (state.user) { location.replace(takeReturn() || "#/"); return; }
    (name === "signin" ? renderSignIn : renderSignUp)(); window.scrollTo(0, 0); return;
  }
  if (!document.getElementById("main")) renderShell();
  const main = document.getElementById("main"), r = R[name];
  document.body.classList.toggle("in-chat", name === "chats" && Boolean(id));
  document.body.classList.toggle("on-chats", name === "chats");
  document.querySelectorAll("[data-nav]").forEach(a => a.dataset.nav === (r?.[1] ?? "") ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  closeMenu(); renderJoinBanner();
  if (!r) { setTitle("Page not found"); main.innerHTML = `<div class="page">${emptyState("That page doesn't exist, or it has moved.", `<a class="btn btn-gold" href="#/">Go to Home</a>`)}</div>`; }
  else if (r[2] && !state.user) needAccount(main, r[2]);
  else r[0](main, id, extra);
  if (moved) { window.scrollTo(0, 0); main.focus({ preventScroll: true }); }
  moved = true;
}
let moved = false;
function needAccount(main, what) {
  setTitle("Sign in");
  main.innerHTML = `<div class="page">${pageHead({ title: `Sign in to ${what}` })}<section class="panel narrow"><p>This part of SayVah is for members, so people know who they're talking to. Joining is free and takes a minute: your name, email and a password.</p><div class="row"><a class="btn btn-gold" href="#/signin" data-keep>Join free or sign in</a><a class="btn btn-surface" href="#/">Look around first</a></div></section></div>`;
  main.querySelector("[data-keep]").addEventListener("click", rememberReturn);
}

/* ---------- Frame ---------- */
const NAV = [["home", "", "Home", "home"], ["seva", "seva", "Seva", "volunteer_activism"], ["create", "create", "Create", "add"], ["sangat", "sangat", "Sangat", "groups"], ["chats", "chats", "Chats", "chat"]];
const MORE = [["mine", "My Seva activity", "assignment_turned_in"], ["membership", "Membership and verification", "verified"], ["notifications", "Notifications", "notifications"], ["account", "Account settings", "settings"], ["support", "SayVah Support", "support_agent"]];
function renderShell() {
  const link = ([key, path, label, ic]) => `<a href="#/${path}" data-nav="${key}" class="nav-${key}">${icon(ic)}<span>${label}</span>${key === "chats" ? `<span class="count" data-unread hidden></span>` : ""}</a>`;
  const more = () => (state.user ? MORE : MORE.slice(1, 2)).map(([path, label, ic]) => `<a href="#/${path}" data-nav="${path === "mine" ? "-" : path}">${icon(ic)}<span>${label}</span>${path === "notifications" ? `<span class="count" data-notes hidden></span>` : ""}</a>`).join("")
    + `<a href="/safety/">${icon("health_and_safety")}<span>Safety and Trust</span></a>${state.user ? `<button data-out>${icon("logout")}<span>Sign out</span></button>` : ""}`;
  root.innerHTML = `<a class="skip" href="#main" data-skip>Skip to content</a>
    <aside class="sidebar"><a class="brand" href="#/"><span class="mark" aria-hidden="true">ੴ</span><span>SayVah</span></a><nav class="nav" aria-label="Main">${NAV.map(link).join("")}</nav><nav class="nav nav-more" aria-label="You and SayVah">${more()}</nav><div class="me" data-me></div></aside>
    <header class="topbar"><a class="brand" href="#/"><span class="mark" aria-hidden="true">ੴ</span><span>SayVah</span></a><span class="grow"></span>${state.user ? `<a class="icon-btn" href="#/notifications" aria-label="Notifications">${icon("notifications")}<span class="count" data-notes hidden></span></a>` : ""}<button class="menu-btn" id="menu-btn" aria-expanded="false" aria-controls="menu" aria-label="Menu"></button></header>
    <div class="menu" id="menu" hidden><div class="me" data-me></div><nav class="nav" aria-label="You and SayVah">${more()}</nav></div>
    <div class="frame">${USING_EMULATORS ? `<p class="test-strip">Test mode: local emulators, not the real SayVah</p>` : ""}<div id="join-banner"></div><main id="main" tabindex="-1"></main>
      <footer class="app-foot"><p>SayVah connects people. Members take part independently, and SayVah doesn't supervise or carry out the help. In an emergency, call 999.</p><p><a href="/">sayvah.co.uk</a><a href="/safety/">Safety and Trust</a><a href="/terms/">Terms</a><a href="/privacy/">Privacy</a><a href="${APP_STORE_URL}" target="_blank" rel="noopener noreferrer">App Store</a><a href="${PLAY_STORE_URL}" target="_blank" rel="noopener noreferrer">Google Play</a></p></footer></div>
    <nav class="tabbar" aria-label="Main">${NAV.map(link).join("")}</nav>`;
  root.querySelector("[data-skip]").onclick = e => { e.preventDefault(); document.getElementById("main").focus(); };
  root.querySelectorAll("[data-out]").forEach(b => b.onclick = () => signOut(auth).then(() => { location.hash = "#/"; }));
  const btn = document.getElementById("menu-btn"), menu = document.getElementById("menu");
  btn.onclick = () => { menu.hidden = !menu.hidden; btn.setAttribute("aria-expanded", !menu.hidden); if (!menu.hidden) menu.querySelector("a,button")?.focus(); };
  renderMe(); badges();
}
function closeMenu() { const m = document.getElementById("menu"); if (m) { m.hidden = true; document.getElementById("menu-btn").setAttribute("aria-expanded", "false"); } }
document.addEventListener("keydown", e => { const m = document.getElementById("menu"); if (e.key === "Escape" && m && !m.hidden) { closeMenu(); document.getElementById("menu-btn").focus(); } });
document.addEventListener("click", e => { if (!e.target.closest("#menu, #menu-btn")) closeMenu(); if (e.target.closest("[data-finish]")) finishJoining().then(ok => ok && route()); });
function renderMe() {
  const level = membershipLevel();
  document.querySelectorAll("[data-me]").forEach(box => { box.innerHTML = state.user ? `<a href="#/people/${enc(state.user.uid)}">${avatarHtml(state.profile)}<span class="grow"><b>${escapeHtml(displayName(state.profile))}</b><small>${escapeHtml(level.label)}</small></span></a>` : `<a class="btn btn-gold btn-block" href="#/signin">Join free or sign in</a>`; });
  const btn = document.getElementById("menu-btn"); if (btn) btn.innerHTML = state.user ? avatarHtml(state.profile) : icon("menu");
}
let notes = 0;
function badges() {
  const set = (sel, n, what) => document.querySelectorAll(sel).forEach(el => { el.hidden = !n; el.innerHTML = n ? `${n > 9 ? "9+" : n}<span class="sr-only"> ${what}</span>` : ""; });
  set("[data-unread]", state.user ? unreadCount() : 0, "chats with new messages"); set("[data-notes]", notes, "unread notifications");
}
document.addEventListener("sv-chats", badges);

/* ---------- Session ---------- */
let subs = [];
function enter(user) {
  subs.forEach(u => u()); subs = []; notes = 0;
  state.user = user; state.profile = null; state.blocked = new Set(); state.chats = null; state.chatsFailed = false; state.phone = "";
  clearView(); root.innerHTML = `<p class="boot">Opening SayVah…</p>`;
  const start = () => { renderShell(); const back = user && /^#\/(signin|join-sayvah)/.test(location.hash) ? takeReturn() || "#/" : ""; if (back && back !== location.hash) location.hash = back; else route(); };
  if (!user) { start(); return; }
  subs.push(onSnapshot(doc(db, "users", user.uid), snap => {
    const first = state.profile === null; state.profile = snap.data() || {};
    if (first) { start(); refreshMembership(); } else { renderMe(); renderJoinBanner(); renderStatusPanel(); }
  }, err => { console.error(err); if (state.profile === null) { state.profile = {}; start(); } }));
  subs.push(onSnapshot(collection(db, "users", user.uid, "blockedUsers"), s => { state.blocked = new Set(s.docs.map(d => d.id)); badges(); }, () => {}));
  subs.push(startChats(user.uid));
  subs.push(onSnapshot(notificationsQuery(user.uid), s => { notes = s.docs.filter(d => d.data().isRead !== true).length; badges(); }, () => {}));
}
startSettings();
onAuthStateChanged(auth, user => { if (!state.joining) enter(user); });
document.addEventListener("sv-joined", () => enter(auth.currentUser));
window.addEventListener("hashchange", () => { if (state.user === null || state.profile !== null) route(); });
// Someone who has just confirmed their email in another tab or on their phone comes straight back in.
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshMembership(); });
window.addEventListener("focus", () => refreshMembership());
