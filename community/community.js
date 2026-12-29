// SayVah Community on the web. Reads and writes the same Firestore records as the phone app
// (seva_app lib/services/community_service.dart, text_a_friend_screen.dart, firestore.rules):
// communityPosts (kind = post | discussion | activity | event | need) with comments, reactions and
// interests, communityGroups with members,
// sevaOffers, communityRooms/{main | area_<id> | activity_<postId>}/messages, communityResources,
// friendRequests ("uidA_uidB") and chats ("friend_uidA_uidB"). Published posts, offers and
// resources are public; everything else needs an account and the rules enforce it.
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signOut, connectAuthEmulator
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import {
  getFirestore, connectFirestoreEmulator, collection, doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc,
  onSnapshot, query, where, orderBy, limit, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
  getStorage, connectStorageEmulator, ref as storageRef, uploadBytes, getDownloadURL
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-storage.js";
import { ensureCommunityMember } from "../app/membership.js";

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
// Local testing only: http://localhost:<port>/community/?emulator=1
if (["localhost", "127.0.0.1"].includes(location.hostname) && new URLSearchParams(location.search).has("emulator")) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8089);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
}

const KINDS = {
  post: { label: "Feed", newLabel: "Share an update", interest: null },
  discussion: { label: "Discussions", newLabel: "Start a discussion", interest: null },
  activity: { label: "Come Join Me", newLabel: "I'm doing something, join me", interest: "Count me in" },
  event: { label: "What's On", newLabel: "Add an event", interest: "I'm interested" },
  need: { label: "Community needs", newLabel: "Suggest a need", interest: "I can help" }
};
const TAB_KIND = { discussions: "discussion", join: "activity", whatson: "event", needs: "need" };
const KIND_FLAG = { post: "feedEnabled", discussion: "discussionsEnabled", activity: "activitiesEnabled", event: "eventsEnabled", need: "needsEnabled" };
const REACTIONS = { like: "\u{1F44D}", love: "\u2764\uFE0F", pray: "\u{1F64F}", clap: "\u{1F44F}" };
const tabFor = kind => kind === "post" ? "feed" : Object.keys(TAB_KIND).find(t => TAB_KIND[t] === kind) || "feed";
const OFFER_CATEGORIES = ["Teaching a skill", "Lifts & transport", "Shopping & errands", "Tech help", "Company & a chat", "Language & forms", "Practical jobs", "Cooking & food", "Other"];
const REPORT_REASONS = ["Inappropriate or offensive", "Harassment or bullying", "Spam or selling", "Shares private details", "Safety concern", "Other"];
const INVITE_TEXT = "Join me on SayVah, the Sikh community app for seva, local chats, activities and events: https://sayvah.co.uk";

const view = document.getElementById("view");
const areaSelect = document.getElementById("area");
const state = { user: null, profile: {}, areas: [], settings: {}, unsubs: [] };

/* ---------- Helpers ---------- */
const esc = v => String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
const toDate = v => (v && typeof v.toDate === "function") ? v.toDate() : (v instanceof Date ? v : null);
const pad = n => String(n).padStart(2, "0");
function when(d) {
  if (!d) return "";
  return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function ago(d) {
  if (!d) return "just now";
  const mins = Math.round((Date.now() - d) / 60000);
  if (mins < 60) return mins <= 1 ? "just now" : `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
function dateTile(d) {
  return d ? `<div class="c-date"><span>${d.toLocaleDateString("en-GB", { month: "short" })}</span><b>${d.getDate()}</b></div>` : "";
}
function imageUrl(p) { return /^https:\/\/firebasestorage\.googleapis\.com\//.test(String(p.imageUrl || "")) || (location.hostname !== "sayvah.co.uk" && /^http:\/\/127\.0\.0\.1:9199\//.test(String(p.imageUrl || ""))) ? p.imageUrl : ""; }
function safeUrl(u) { return /^https:\/\//i.test(String(u || "")) ? String(u) : ""; }
function toast(message, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = message;
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 300); }, 3800);
}
function friendlyError(e) {
  const code = String(e?.code || "");
  if (code.includes("permission-denied")) return "You can't do that right now. Your account may need email verification, the community guidelines, or the feature may be switched off.";
  if (code.includes("unavailable")) return "You seem to be offline. Try again in a moment.";
  return "Something went wrong. Please try again.";
}
function clearListeners() { state.unsubs.forEach(u => { try { u(); } catch {} }); state.unsubs = []; }
function listen(q, onData) {
  state.unsubs.push(onSnapshot(q, onData, err => {
    console.warn(err);
    view.querySelector("[data-list]")?.replaceChildren(Object.assign(document.createElement("p"), { className: "muted", textContent: err.code !== "permission-denied" ? "This couldn't load right now." : state.user ? "You don't have access to this." : "Sign in to see this." }));
  }));
}
function areaId() { return areaSelect.value; }
function areaName(id) { return state.areas.find(a => a.id === id)?.name || ""; }
function flag(name) { return state.settings[name] !== false; }
function profileLink(uid, name) {
  return state.user && uid ? `<a href="/app/#/sangat/${encodeURIComponent(uid)}">${esc(name)}</a>` : esc(name);
}
function dialog(html, onSubmit, onCancel = () => {}) {
  const dlg = document.createElement("dialog");
  dlg.className = "dialog";
  dlg.innerHTML = `<form method="dialog">${html}<div class="row end"><button class="btn btn-line btn-small" value="cancel" type="submit" formnovalidate>Cancel</button><button class="btn btn-gold btn-small" value="ok" type="submit">OK</button></div></form>`;
  document.body.append(dlg);
  dlg.addEventListener("close", async () => {
    if (dlg.returnValue === "ok") await onSubmit(new FormData(dlg.querySelector("form")));
    else onCancel();
    dlg.remove();
  });
  dlg.showModal();
}

/* ---------- Membership (shared with the web app) ---------- */
async function ensureMember() {
  if (!auth.currentUser) {
    toast("Join free or sign in to take part. Anyone can read the community.");
    location.href = "/app/";
    return null;
  }
  try {
    const data = await ensureCommunityMember({ auth, db, toast });
    if (!data) return null;
    state.profile = data;
    return { uid: auth.currentUser.uid, name: String(data.fullName || auth.currentUser.displayName || "").trim() || "SayVah member" };
  } catch (e) { toast(friendlyError(e), "err"); return null; }
}

function report(contentPath, contentTitle, reportedUserId) {
  if (!auth.currentUser) { toast("Sign in to report. If someone is in danger, call 999."); return; }
  dialog(`<h2>Report</h2>
    <label class="field"><span>Reason</span><select name="reason" required>${REPORT_REASONS.map(r => `<option>${esc(r)}</option>`).join("")}</select></label>
    <label class="field"><span>Details (optional)</span><textarea name="details" rows="3" maxlength="1000"></textarea></label>`,
  async form => {
    const details = String(form.get("details") || "").trim();
    try {
      await addDoc(collection(db, "reports"), {
        type: "community", contentPath, chatTitle: contentTitle, reporterId: auth.currentUser.uid,
        reportedUserId: reportedUserId || null, reason: form.get("reason"),
        details: details ? `${contentTitle}: ${details}` : contentTitle, status: "open", createdAt: serverTimestamp()
      });
      toast("Thanks. Our team will review this.", "ok");
    } catch (e) { toast(friendlyError(e), "err"); }
  });
}

async function share(path, title) {
  const url = `${location.origin}/community/#${path}`;
  try {
    if (navigator.share) await navigator.share({ title, url });
    else { await navigator.clipboard.writeText(url); toast("Link copied.", "ok"); }
  } catch {}
}

/* ---------- Posts ---------- */
function postCard(id, p, showKind = false) {
  const kind = KINDS[p.kind] || KINDS.discussion;
  const start = toDate(p.startAt);
  const area = p.scope === "area" ? p.locationName : "All of SayVah";
  return `<article class="c-card">
    ${p.official ? `<span class="c-badge">SayVah update</span>` : showKind && p.kind !== "post" ? `<span class="c-badge">${esc(kind.label)}</span>` : ""}
    ${p.groupName ? `<span class="c-meta">In ${esc(p.groupName)}</span>` : ""}
    <div class="c-row">${start ? dateTile(start) : ""}<div class="stack">
      <h3><a href="#post/${esc(id)}">${esc(p.title)}</a></h3>
      <div class="c-meta"><span>${profileLink(p.authorId, p.authorName)}</span><span>${esc(area)}</span>${start ? `<span>${esc(when(start))}</span>` : `<span>${esc(ago(toDate(p.createdAt)))}</span>`}</div>
    </div></div>
    ${p.body ? `<p class="c-body">${esc(p.body.length > 280 ? p.body.slice(0, 280) + "…" : p.body)}</p>` : ""}
    ${imageUrl(p) ? `<a href="#post/${esc(id)}"><img class="c-img" src="${esc(imageUrl(p))}" alt="" loading="lazy" /></a>` : ""}
    ${p.venue ? `<p class="c-meta">${esc(p.venue)}</p>` : ""}
    <div class="c-meta"><span>${Number(p.commentCount || 0)} comments</span>${kind.interest ? `<span>${Number(p.interestCount || 0)} interested</span>` : ""}${p.status === "closed" ? `<span>Closed</span>` : ""}</div>
  </article>`;
}

function viewKind(kindId) {
  const kind = KINDS[kindId];
  const enabled = flag(KIND_FLAG[kindId]);
  const area = areaId();
  view.innerHTML = `
    <div class="c-head"><h2>${esc(kind.label)}${area ? ` in ${esc(areaName(area))}` : ""}</h2>${enabled ? `<button class="btn btn-gold btn-small" id="new-post">${esc(kind.newLabel)}</button>` : ""}</div>
    ${kindId === "event" ? `<div id="group-seva"></div>` : ""}
    <div class="c-grid" data-list><p class="muted">Loading…</p></div>`;
  document.getElementById("new-post")?.addEventListener("click", () => newPost(kindId));
  const list = view.querySelector("[data-list]");
  let q = query(collection(db, "communityPosts"), where("status", "==", "published"), where("kind", "==", kindId));
  if (area) q = query(q, where("locationId", "==", area));
  listen(query(q, limit(200)), snap => {
    let items = snap.docs.map(d => [d.id, d.data()]);
    if (kindId === "event" || kindId === "activity") {
      const cutoff = Date.now() - 12 * 3600000;
      items = items.filter(([, p]) => !toDate(p.startAt) || toDate(p.startAt) >= cutoff)
        .sort((a, b) => (toDate(a[1].startAt) || 4e12) - (toDate(b[1].startAt) || 4e12));
    } else {
      items.sort((a, b) => (toDate(b[1].createdAt) || 4e12) - (toDate(a[1].createdAt) || 4e12));
    }
    list.innerHTML = items.length ? items.map(([id, p]) => postCard(id, p)).join("")
      : `<div class="empty-warm"><p>Nothing here yet${area ? " for this area" : ""}. Be the first to post.</p></div>`;
  });
  if (kindId === "event") groupSeva();
}

// Group Seva shifts from Gurdwaras (sevaEvents) are public to read; joining one needs a Verified Member.
function groupSeva() {
  const box = document.getElementById("group-seva");
  state.unsubs.push(onSnapshot(query(collection(db, "sevaEvents"), where("status", "==", "published"), limit(50)), snap => {
    const area = areaName(areaId()).toLowerCase();
    const items = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(e => (toDate(e.endAt) || 0) > Date.now() && (!area || String(e.area || "").toLowerCase() === area))
      .sort((a, b) => toDate(a.startAt) - toDate(b.startAt));
    box.innerHTML = items.length ? `<h3 class="h-small">Group Seva</h3><div class="c-grid">${items.map(e => `<article class="c-card"><span class="c-badge">Group Seva</span>
      <div class="c-row">${dateTile(toDate(e.startAt))}<div class="stack"><h3><a href="/app/#/group/${esc(e.id)}">${esc(e.title || "Group seva")}</a></h3>
      <div class="c-meta"><span>${esc(e.gurdwaraName || "")}</span><span>${esc(when(toDate(e.startAt)))}</span></div></div></div></article>`).join("")}</div>` : "";
  }, () => { box.innerHTML = ""; }));
}

function areaOptions(selected) {
  return state.areas.map(a => `<option value="${esc(a.id)}" ${a.id === selected ? "selected" : ""}>${esc(a.name)}</option>`).join("");
}

async function newPost(kindId, group = null) {
  const me = await ensureMember();
  if (!me) return;
  const kind = KINDS[kindId];
  const timed = kindId === "activity" || kindId === "event";
  const isEvent = kindId === "event";
  const staff = state.profile.role === "admin" || state.profile.isTempleAdmin === true;
  clearListeners();
  view.innerHTML = `
    <div class="c-head"><h2>${esc(kind.newLabel)}${group ? ` in ${esc(group.name)}` : ""}</h2><a class="link-button" href="#${group ? `group/${esc(group.id)}` : tabFor(kindId)}">Cancel</a></div>
    <form class="c-form c-detail" id="post-form">
      <label>Title<input name="title" required maxlength="120" /></label>
      ${kindId === "post" ? `<label>Photo (optional, under 5 MB)<input name="photo" type="file" accept="image/*" /></label>` : ""}
      <label>Details<textarea name="body" rows="5" maxlength="4000" placeholder="${kindId === "activity" ? "e.g. Going for a walk round the park on Saturday morning, all welcome." : ""}"></textarea></label>
      <label>Where it's for<select name="area">${flag("areaDiscussionsEnabled") ? areaOptions(areaId() || state.profile.locationId) : ""}<option value="" ${!areaId() ? "selected" : ""}>All of SayVah</option></select></label>
      ${timed ? `<label>Date and time<input type="datetime-local" name="startAt" required /></label>
      <label>General location or venue (no home addresses)<input name="venue" maxlength="200" /></label>` : ""}
      ${isEvent ? `<label>Organiser<input name="organiser" maxlength="120" /></label>
      <label>Booking or info link (https only)<input name="externalUrl" type="url" pattern="https://.*" maxlength="500" /></label>
      <label>Organiser contact email (optional)<input name="contactEmail" type="email" maxlength="200" /></label>
      <label>Organiser contact phone (optional)<input name="contactPhone" maxlength="40" /></label>
      <label class="check"><input type="checkbox" name="consent" /><span>I'm authorised to publish these contact details publicly.</span></label>
      ${staff ? "" : `<p class="notice small">Events are checked by an admin before they appear.</p>`}` : ""}
      <p class="muted small">Posts are public. Don't include anyone's private details.</p>
      <div class="row end"><button class="btn btn-gold" type="submit">Post</button></div>
    </form>`;
  document.getElementById("post-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const area = String(f.get("area") || "");
    const email = String(f.get("contactEmail") || "").trim();
    const phone = String(f.get("contactPhone") || "").trim();
    const consent = f.get("consent") === "on";
    if ((email || phone) && !consent) { toast("Please confirm you're authorised to share the contact details.", "err"); return; }
    const start = f.get("startAt") ? new Date(String(f.get("startAt"))) : null;
    const photo = f.get("photo");
    let image = "";
    if (photo && photo.size) {
      if (!photo.type.startsWith("image/") || photo.size >= 5 * 1024 * 1024) { toast("Please choose an image under 5 MB.", "err"); return; }
      try {
        const ref = storageRef(storage, `community_images/${me.uid}/${Date.now()}.jpg`);
        await uploadBytes(ref, photo, { contentType: photo.type });
        image = await getDownloadURL(ref);
      } catch (err) { toast("The photo couldn't be uploaded.", "err"); return; }
    }
    const data = {
      kind: kindId, title: String(f.get("title")).trim(), body: String(f.get("body") || "").trim(),
      scope: area ? "area" : "all", ...(area ? { locationId: area, locationName: areaName(area) } : {}),
      authorId: me.uid, authorName: me.name, status: isEvent && !staff ? "pending" : "published",
      ...(start ? { startAt: Timestamp.fromDate(start) } : {}),
      ...(f.get("venue") ? { venue: String(f.get("venue")).trim() } : {}),
      ...(f.get("organiser") ? { organiser: String(f.get("organiser")).trim() } : {}),
      ...(f.get("externalUrl") ? { externalUrl: String(f.get("externalUrl")).trim() } : {}),
      ...(email ? { contactEmail: email } : {}), ...(phone ? { contactPhone: phone } : {}),
      ...(email || phone ? { contactEmailConsent: consent } : {}),
      ...(image ? { imageUrl: image } : {}),
      ...(group ? { groupId: group.id, groupName: group.name } : {}),
      commentCount: 0, interestCount: 0, createdAt: serverTimestamp()
    };
    try {
      const ref = await addDoc(collection(db, "communityPosts"), data);
      toast(data.status === "pending" ? "Thanks. An admin will check your event before it appears." : "Posted.", "ok");
      location.hash = `post/${ref.id}`;
    } catch (err) { toast(friendlyError(err), "err"); }
  });
}

function viewPost(postId) {
  view.innerHTML = `<div class="c-detail stack-lg" data-list><p class="muted">Loading…</p></div>`;
  const box = view.querySelector("[data-list]");
  listen(doc(db, "communityPosts", postId), async snap => {
    if (!snap.exists()) { box.innerHTML = `<p class="muted">This post isn't available. It may have been removed.</p>`; return; }
    const p = snap.data();
    const kind = KINDS[p.kind] || KINDS.discussion;
    const mine = state.user?.uid === p.authorId;
    const start = toDate(p.startAt);
    const link = safeUrl(p.externalUrl);
    box.innerHTML = `
      <a class="link-button" href="#${p.groupId ? `group/${esc(p.groupId)}` : tabFor(p.kind)}">← ${esc(p.groupName || kind.label)}</a>
      <article class="c-card">
        ${p.status !== "published" ? `<span class="c-badge">${esc(p.status === "pending" ? "Waiting for admin approval" : p.status)}</span>` : p.official ? `<span class="c-badge">SayVah update</span>` : ""}
        <h2>${esc(p.title)}</h2>
        <div class="c-meta"><span>${profileLink(p.authorId, p.authorName)}</span><span>${esc(p.scope === "area" ? p.locationName : "All of SayVah")}</span><span>${esc(ago(toDate(p.createdAt)))}</span></div>
        ${start ? `<p><b>${esc(when(start))}</b>${p.venue ? ` · ${esc(p.venue)}` : ""}</p>` : ""}
        ${p.body ? `<p class="c-body">${esc(p.body)}</p>` : ""}
        ${imageUrl(p) ? `<img class="c-img" src="${esc(imageUrl(p))}" alt="Photo shared with this post" />` : ""}
        ${p.organiser ? `<p class="c-meta">Organiser: ${esc(p.organiser)}</p>` : ""}
        ${p.contactEmail ? `<p class="c-meta">Contact: <a href="mailto:${esc(p.contactEmail)}">${esc(p.contactEmail)}</a></p>` : ""}
        ${p.contactPhone ? `<p class="c-meta">Phone: <a href="tel:${esc(p.contactPhone.replace(/\s/g, ""))}">${esc(p.contactPhone)}</a></p>` : ""}
        ${link ? `<p><a class="btn btn-surface btn-small" href="${esc(link)}" rel="noopener noreferrer nofollow" target="_blank">Booking and details</a></p>` : ""}
        <div class="c-actions" id="reactions"></div>
        <div class="c-actions">
          ${kind.interest && p.status === "published" && !mine ? `<button class="btn btn-gold btn-small" id="interest">${esc(kind.interest)}</button>` : ""}
          <button class="btn btn-line btn-small" id="share">Share</button>
          ${!mine ? `<button class="link-button" id="report">Report</button>` : ""}
          ${mine && p.status === "published" ? `<button class="link-button" id="close">Close</button>` : ""}
          ${mine ? `<button class="link-button" id="delete">Delete</button>` : ""}
        </div>
        <div id="going"></div>
      </article>
      <section class="stack"><h3 class="h-small">Comments</h3><div class="c-comments" id="comments"></div>
        ${p.status === "published" ? `<form class="composer" id="comment-form"><textarea name="body" rows="1" maxlength="2000" placeholder="Add a comment" aria-label="Comment"></textarea><button class="btn btn-gold" type="submit">Post</button></form>` : ""}
      </section>`;
    document.getElementById("share").onclick = () => share(`post/${postId}`, p.title);
    document.getElementById("report")?.addEventListener("click", () => report(`communityPosts/${postId}`, p.title, p.authorId));
    document.getElementById("close")?.addEventListener("click", () => updateDoc(snap.ref, { status: "closed", updatedAt: serverTimestamp() }).catch(e => toast(friendlyError(e), "err")));
    document.getElementById("delete")?.addEventListener("click", async () => {
      if (!confirm("Delete this post?")) return;
      try { await deleteDoc(snap.ref); location.hash = tabFor(p.kind); } catch (e) { toast(friendlyError(e), "err"); }
    });
    if (kind.interest) bindInterest(`communityPosts/${postId}`, mine, p.authorId, false, p.kind === "activity" || p.kind === "event" ? postId : "");
    if (p.status === "published") reactions(postId);
    comments(postId);
  });
}

function reactions(postId) {
  const box = document.getElementById("reactions");
  const uid = state.user?.uid;
  state.unsubs.push(onSnapshot(collection(db, `communityPosts/${postId}/reactions`), snap => {
    const counts = {}; let myType = null;
    snap.docs.forEach(d => { const t = d.data().type || "like"; counts[t] = (counts[t] || 0) + 1; if (d.id === uid) myType = t; });
    box.innerHTML = Object.entries(REACTIONS).map(([t, e]) => `<button class="chip ${myType === t ? "active" : ""}" data-react="${t}" aria-pressed="${myType === t}">${e} ${counts[t] || ""}</button>`).join("");
    box.querySelectorAll("[data-react]").forEach(b => b.onclick = async () => {
      const me = await ensureMember();
      if (!me) return;
      const ref = doc(db, `communityPosts/${postId}/reactions/${me.uid}`);
      try { if (myType === b.dataset.react) await deleteDoc(ref); else await setDoc(ref, { userId: me.uid, type: b.dataset.react, createdAt: serverTimestamp() }); }
      catch (e) { toast(friendlyError(e), "err"); }
    });
  }, () => { box.innerHTML = ""; }));
}

function bindInterest(parentPath, mine, ownerId, withMessage = false, roomPostId = "") {
  const btn = document.getElementById("interest");
  const uid = state.user?.uid;
  if (btn && uid) {
    const ref = doc(db, `${parentPath}/interests/${uid}`);
    state.unsubs.push(onSnapshot(ref, s => { btn.dataset.on = s.exists() ? "1" : ""; btn.textContent = s.exists() ? "You're in · undo" : btn.textContent.replace(" · undo", ""); }, () => {}));
    btn.onclick = async () => {
      if (btn.dataset.on) { await deleteDoc(ref).catch(e => toast(friendlyError(e), "err")); return; }
      const me = await ensureMember();
      if (!me) return;
      const save = async message => {
        try {
          await setDoc(ref, { userId: me.uid, userName: me.name, ...(withMessage ? { message } : {}), createdAt: serverTimestamp() });
          toast("Done. The organiser can see you're interested.", "ok");
        } catch (e) { toast(friendlyError(e), "err"); }
      };
      if (withMessage) dialog(`<h2>I'm interested</h2><label class="field"><span>Message (optional)</span><textarea name="message" rows="3" maxlength="500"></textarea></label>`, f => save(String(f.get("message") || "").trim()));
      else save();
    };
  } else if (btn) btn.onclick = () => ensureMember();
  // The organiser always sees who is interested; for activities and events, people who joined see
  // each other too, and get a group chat for coordinating (rules: joinedPost).
  if (uid && (mine || roomPostId)) {
    state.unsubs.push(onSnapshot(collection(db, `${parentPath}/interests`), s => {
      const box = document.getElementById("going");
      if (!box) return;
      const joined = mine || s.docs.some(d => d.id === uid);
      const names = s.docs.map(d => esc(d.data().userName) + (mine && d.data().message ? ` (“${esc(d.data().message)}”)` : "")).join(", ");
      box.innerHTML = `${s.size ? `<p class="c-meta">${roomPostId ? "Going" : "Interested"}: ${names}</p>` : mine ? `<p class="c-meta">No one has registered interest yet.</p>` : ""}
        ${roomPostId && joined ? `<a class="btn btn-surface btn-small" href="#room/activity_${esc(roomPostId)}">Group chat for this</a>` : ""}`;
    }, () => {}));
  }
}

function comments(postId) {
  const box = document.getElementById("comments");
  state.unsubs.push(onSnapshot(collection(db, `communityPosts/${postId}/comments`), snap => {
    const all = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => c.status === "published")
      .sort((a, b) => (toDate(a.createdAt) || 4e12) - (toDate(b.createdAt) || 4e12));
    const top = all.filter(c => !c.parentCommentId);
    const render = (c, reply) => `<div class="c-comment ${reply ? "reply" : ""}">
      <div class="c-meta"><b>${profileLink(c.authorId, c.authorName)}</b><span>${esc(ago(toDate(c.createdAt)))}</span></div>
      <p>${esc(c.body)}</p>
      <div class="c-actions">${!reply ? `<button class="link-button" data-reply="${esc(c.id)}">Reply</button>` : ""}
        ${state.user?.uid === c.authorId ? `<button class="link-button" data-del="${esc(c.id)}">Delete</button>` : `<button class="link-button" data-rep="${esc(c.id)}">Report</button>`}</div></div>`;
    box.innerHTML = top.length ? top.map(c => render(c, false) + all.filter(r => r.parentCommentId === c.id).map(r => render(r, true)).join("")).join("") : `<p class="muted small">No comments yet.</p>`;
    box.querySelectorAll("[data-del]").forEach(b => b.onclick = () => deleteDoc(doc(db, `communityPosts/${postId}/comments/${b.dataset.del}`)).catch(e => toast(friendlyError(e), "err")));
    box.querySelectorAll("[data-rep]").forEach(b => { const c = all.find(x => x.id === b.dataset.rep); b.onclick = () => report(`communityPosts/${postId}/comments/${c.id}`, `Comment: ${c.body.slice(0, 60)}`, c.authorId); });
    box.querySelectorAll("[data-reply]").forEach(b => b.onclick = () => {
      const form = document.getElementById("comment-form");
      form.dataset.parent = b.dataset.reply;
      form.querySelector("textarea").placeholder = "Write a reply";
      form.querySelector("textarea").focus();
    });
  }, () => { box.innerHTML = ""; }));
  const form = document.getElementById("comment-form");
  form?.addEventListener("submit", async e => {
    e.preventDefault();
    const body = String(new FormData(form).get("body") || "").trim();
    if (!body) return;
    const me = await ensureMember();
    if (!me) return;
    try {
      await addDoc(collection(db, `communityPosts/${postId}/comments`), { authorId: me.uid, authorName: me.name, body, parentCommentId: form.dataset.parent || null, status: "published", createdAt: serverTimestamp() });
      form.reset(); delete form.dataset.parent;
    } catch (err) { toast(friendlyError(err), "err"); }
  });
}

/* ---------- Feed (every published post, as the app's CommunityService.feed) ---------- */
function viewFeed() {
  const area = areaId();
  view.innerHTML = `
    <div class="c-head"><h2>${area ? `What's happening in ${esc(areaName(area))}` : "What's happening"}</h2>
      ${flag("feedEnabled") ? `<button class="btn btn-gold btn-small" id="new-post">Share an update</button>` : ""}</div>
    <div class="c-grid" data-list><p class="muted">Loading…</p></div>`;
  document.getElementById("new-post")?.addEventListener("click", () => newPost("post"));
  listen(query(collection(db, "communityPosts"), where("status", "==", "published"), limit(300)), snap => {
    const items = snap.docs.map(d => [d.id, d.data()]).filter(([, p]) => !area || p.locationId === area)
      .sort((a, b) => (b[1].official === true) - (a[1].official === true) || (toDate(b[1].createdAt) || 4e12) - (toDate(a[1].createdAt) || 4e12));
    view.querySelector("[data-list]").innerHTML = items.length ? items.map(([id, p]) => postCard(id, p, true)).join("")
      : `<div class="empty-warm"><p>The feed is quiet. Share some news, a photo from seva, or start a conversation.</p></div>`;
  });
}

/* ---------- Interest groups ---------- */
function viewGroups() {
  view.innerHTML = `<div class="c-head"><h2>Interest groups</h2></div>
    <p class="muted small">Fitness, Sikhi, careers, technology, sports, volunteering and more. Join a group to post in it.</p>
    <div class="c-grid" data-list><p class="muted">Loading…</p></div>`;
  listen(collection(db, "communityGroups"), snap => {
    const groups = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    view.querySelector("[data-list]").innerHTML = groups.length ? groups.map(g => `<article class="c-card"><h3><a href="#group/${esc(g.id)}">${esc(g.name || g.id)}</a></h3>${g.description ? `<p class="c-body">${esc(g.description)}</p>` : ""}</article>`).join("")
      : `<p class="muted">No groups yet. An admin will add them soon.</p>`;
  });
}

function viewGroup(groupId) {
  view.innerHTML = `<div data-list><p class="muted">Loading…</p></div><div class="c-grid" id="group-posts"></div>`;
  const head = view.querySelector("[data-list]");
  listen(doc(db, "communityGroups", groupId), async snap => {
    if (!snap.exists()) { head.innerHTML = `<p class="muted">This group isn't available.</p>`; return; }
    const g = { id: snap.id, name: snap.data().name || snap.id, description: snap.data().description || "" };
    const uid = state.user?.uid;
    const member = uid ? (await getDoc(doc(db, `communityGroups/${groupId}/members/${uid}`)).catch(() => null))?.exists() : false;
    const count = uid ? (await getDocs(collection(db, `communityGroups/${groupId}/members`)).catch(() => null))?.size : null;
    head.innerHTML = `<a class="link-button" href="#groups">← Interest groups</a>
      <div class="c-head"><div class="stack"><h2>${esc(g.name)}</h2><p class="muted">${esc(g.description)}</p>${count != null ? `<p class="c-meta">${count} member${count === 1 ? "" : "s"}</p>` : ""}</div>
      <div class="c-actions">${member ? `<button class="btn btn-gold btn-small" id="group-post">Post in this group</button>` : ""}<button class="btn ${member ? "btn-line" : "btn-gold"} btn-small" id="group-join">${member ? "Leave group" : "Join group"}</button></div></div>`;
    document.getElementById("group-post")?.addEventListener("click", () => newPost("post", g));
    document.getElementById("group-join").onclick = async () => {
      const me = await ensureMember();
      if (!me) return;
      const ref = doc(db, `communityGroups/${groupId}/members/${me.uid}`);
      try { if (member) await deleteDoc(ref); else await setDoc(ref, { userId: me.uid, userName: me.name, joinedAt: serverTimestamp() }); route(); }
      catch (e) { toast(friendlyError(e), "err"); }
    };
  });
  listen(query(collection(db, "communityPosts"), where("status", "==", "published"), where("groupId", "==", groupId), limit(200)), snap => {
    const items = snap.docs.map(d => [d.id, d.data()]).sort((a, b) => (toDate(b[1].createdAt) || 4e12) - (toDate(a[1].createdAt) || 4e12));
    const box = document.getElementById("group-posts");
    if (box) box.innerHTML = items.length ? items.map(([id, p]) => postCard(id, p, true)).join("") : `<p class="muted">No posts in this group yet.</p>`;
  });
}

/* ---------- Seva offers ---------- */
function offerCard(id, o) {
  return `<article class="c-card"><span class="c-badge">${esc(o.category)}</span>
    <h3><a href="#offer/${esc(id)}">${esc(o.title)}</a></h3>
    <div class="c-meta"><span>${profileLink(o.ownerId, o.ownerName)}</span><span>${esc(o.locationName)}</span></div>
    ${o.description ? `<p class="c-body">${esc(o.description.length > 220 ? o.description.slice(0, 220) + "…" : o.description)}</p>` : ""}
    ${o.availability ? `<p class="c-meta">Available: ${esc(o.availability)}</p>` : ""}</article>`;
}

function viewOffers() {
  const area = areaId();
  view.innerHTML = `
    <div class="c-head"><h2>Seva offers${area ? ` in ${esc(areaName(area))}` : ""}</h2><div class="c-actions">
      <a class="btn btn-line btn-small" href="/app/#/new">Request Seva</a>
      ${flag("offersEnabled") ? `<button class="btn btn-gold btn-small" id="new-offer">Offer your Seva</button>` : ""}</div></div>
    <p class="muted small">Offers are a starting point. In-person seva is arranged through SayVah requests, between Verified Members.</p>
    <div class="c-grid" data-list><p class="muted">Loading…</p></div>`;
  document.getElementById("new-offer")?.addEventListener("click", newOffer);
  let q = query(collection(db, "sevaOffers"), where("status", "==", "active"));
  if (area) q = query(q, where("locationId", "==", area));
  listen(query(q, limit(200)), snap => {
    const items = snap.docs.map(d => [d.id, d.data()]).sort((a, b) => (toDate(b[1].createdAt) || 4e12) - (toDate(a[1].createdAt) || 4e12));
    view.querySelector("[data-list]").innerHTML = items.length ? items.map(([id, o]) => offerCard(id, o)).join("") : `<p class="muted">No offers here yet.</p>`;
  });
}

async function newOffer() {
  const me = await ensureMember();
  if (!me) return;
  clearListeners();
  view.innerHTML = `<div class="c-head"><h2>Offer your Seva</h2><a class="link-button" href="#offers">Cancel</a></div>
    <form class="c-form c-detail" id="offer-form">
      <label>What can you offer?<input name="title" required maxlength="120" /></label>
      <label>Category<select name="category">${OFFER_CATEGORIES.map(c => `<option>${esc(c)}</option>`).join("")}</select></label>
      <label>More detail<textarea name="description" rows="4" maxlength="2000"></textarea></label>
      <label>Area<select name="area">${areaOptions(areaId() || state.profile.locationId)}</select></label>
      <label>When you're usually free<input name="availability" maxlength="300" placeholder="e.g. Weekday evenings" /></label>
      <div class="row end"><button class="btn btn-gold" type="submit">Publish offer</button></div></form>`;
  document.getElementById("offer-form").addEventListener("submit", async e => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const area = String(f.get("area") || "");
    try {
      const ref = await addDoc(collection(db, "sevaOffers"), {
        ownerId: me.uid, ownerName: me.name, title: String(f.get("title")).trim(), description: String(f.get("description") || "").trim(),
        category: f.get("category"), locationId: area, locationName: areaName(area), availability: String(f.get("availability") || "").trim(),
        status: "active", interestCount: 0, createdAt: serverTimestamp()
      });
      toast("Your offer is live.", "ok");
      location.hash = `offer/${ref.id}`;
    } catch (err) { toast(friendlyError(err), "err"); }
  });
}

function viewOffer(id) {
  view.innerHTML = `<div class="c-detail" data-list><p class="muted">Loading…</p></div>`;
  const box = view.querySelector("[data-list]");
  listen(doc(db, "sevaOffers", id), snap => {
    if (!snap.exists()) { box.innerHTML = `<p class="muted">This offer isn't available.</p>`; return; }
    const o = snap.data();
    const mine = state.user?.uid === o.ownerId;
    box.innerHTML = `<a class="link-button" href="#offers">← Seva offers</a>${offerCard(id, o).replace(`<a href="#offer/${esc(id)}">${esc(o.title)}</a>`, esc(o.title))}
      <div class="c-actions" style="margin-top:12px">
        ${!mine && o.status === "active" ? `<button class="btn btn-gold btn-small" id="interest">I'm interested</button>` : ""}
        <button class="btn btn-line btn-small" id="share">Share</button>
        ${!mine ? `<button class="link-button" id="report">Report</button>` : `<button class="link-button" id="pause">${o.status === "active" ? "Pause" : "Resume"}</button><button class="link-button" id="delete">Delete</button>`}
      </div><div id="going"></div>`;
    document.getElementById("share").onclick = () => share(`offer/${id}`, o.title);
    document.getElementById("report")?.addEventListener("click", () => report(`sevaOffers/${id}`, o.title, o.ownerId));
    document.getElementById("pause")?.addEventListener("click", () => updateDoc(snap.ref, { status: o.status === "active" ? "paused" : "active", updatedAt: serverTimestamp() }).catch(e => toast(friendlyError(e), "err")));
    document.getElementById("delete")?.addEventListener("click", async () => { if (confirm("Delete this offer?")) { await deleteDoc(snap.ref).catch(e => toast(friendlyError(e), "err")); location.hash = "offers"; } });
    bindInterest(`sevaOffers/${id}`, mine, o.ownerId, true);
  });
}

/* ---------- Discover near me ---------- */
function viewNear() {
  const area = areaId() || state.profile.locationId || "";
  if (!area) {
    view.innerHTML = `<div class="c-head"><h2>Discover near me</h2></div><p class="muted">Choose your area above to see what's happening nearby.</p>`;
    return;
  }
  if (!areaId()) areaSelect.value = area;
  const name = areaName(area);
  view.innerHTML = `<div class="c-head"><h2>Near ${esc(name)}</h2><a class="btn btn-line btn-small" href="#chat">${esc(name)} chat</a></div>
    <div class="c-grid" data-list><p class="muted">Loading…</p></div>
    <h3 class="h-small">Seva offers nearby</h3><div class="c-grid" id="near-offers"></div>
    <h3 class="h-small">Local organisations</h3><div class="c-grid" id="near-res"></div>`;
  listen(query(collection(db, "communityPosts"), where("status", "==", "published"), where("locationId", "==", area), limit(100)), snap => {
    const items = snap.docs.map(d => [d.id, d.data()]).sort((a, b) => (toDate(b[1].createdAt) || 4e12) - (toDate(a[1].createdAt) || 4e12));
    view.querySelector("[data-list]").innerHTML = items.length ? items.map(([id, p]) => postCard(id, p, true)).join("") : `<p class="muted">No local posts yet. <a href="#feed">Start a discussion</a>.</p>`;
  });
  state.unsubs.push(onSnapshot(query(collection(db, "sevaOffers"), where("status", "==", "active"), where("locationId", "==", area), limit(12)), snap => {
    const box = document.getElementById("near-offers");
    if (box) box.innerHTML = snap.size ? snap.docs.map(d => offerCard(d.id, d.data())).join("") : `<p class="muted small">None yet.</p>`;
  }, () => {}));
  state.unsubs.push(onSnapshot(collection(db, "communityResources"), snap => {
    const items = snap.docs.map(d => d.data()).filter(r => !r.area || r.area === name);
    const box = document.getElementById("near-res");
    if (box) box.innerHTML = items.length ? items.map(resourceCard).join("") : `<p class="muted small">None listed yet.</p>`;
  }, () => {}));
}

/* ---------- Resources ---------- */
function resourceCard(r) {
  const url = safeUrl(r.url);
  return `<article class="c-card">${r.type ? `<span class="c-badge">${esc(r.type)}</span>` : ""}<h3>${esc(r.name)}</h3>
    ${r.description ? `<p class="c-body">${esc(r.description)}</p>` : ""}
    ${r.area ? `<div class="c-meta"><span>${esc(r.area)}</span></div>` : ""}
    ${url ? `<a class="btn btn-surface btn-small" href="${esc(url)}" target="_blank" rel="noopener noreferrer nofollow">Visit</a>` : ""}</article>`;
}
function viewResources() {
  const area = areaId();
  view.innerHTML = `<div class="c-head"><h2>Community resources</h2></div>
    <p class="muted small">Gurdwaras, charities, local groups and services. Listings are added by SayVah admins; SayVah isn't responsible for external organisations.</p>
    <div id="gurdwaras"></div>
    <div class="c-grid" data-list><p class="muted">Loading…</p></div>`;
  listen(collection(db, "communityResources"), snap => {
    const items = snap.docs.map(d => d.data()).filter(r => !area || !r.area || r.area === areaName(area))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    view.querySelector("[data-list]").innerHTML = items.length ? items.map(resourceCard).join("") : `<p class="muted">No resources listed yet.</p>`;
  });
  // Same visibility test as the app's Gurdwara list.
  state.unsubs.push(onSnapshot(collection(db, "gurdwaras"), snap => {
    const box = document.getElementById("gurdwaras");
    if (!box) return;
    const items = snap.docs.map(d => d.data()).filter(g => g.name && !["inactive", "disabled", "hidden", "rejected"].includes(String(g.status || "").toLowerCase()) &&
      (g.isActive ?? g.active ?? g.isVisible ?? g.visible) !== false && (!area || !g.area || g.area === areaName(area)))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    box.innerHTML = items.length ? `<h3 class="h-small">Gurdwaras</h3><div class="c-grid">${items.map(g => `<article class="c-card"><h3>${esc(g.name)}</h3><div class="c-meta"><span>${esc(g.address || g.area || "")}</span></div></article>`).join("")}</div>` : "";
  }, () => {}));
}

/* ---------- Community chat ---------- */
function viewChat(activityRoom = "") {
  const area = areaId();
  const roomId = activityRoom || (area && flag("areaChatsEnabled") ? `area_${area}` : "main");
  const title = activityRoom ? "Group chat" : roomId === "main" ? "SayVah community chat" : `${areaName(area)} chat`;
  if (!state.user) {
    view.innerHTML = `<div class="c-head"><h2>${esc(title)}</h2></div><p class="notice">Community chat is for SayVah members. <a href="/app/">Sign in or join free</a> to take part.</p>`;
    return;
  }
  view.innerHTML = `<div class="c-head"><h2>${esc(title)}</h2><span class="muted small">${activityRoom ? `<a href="#post/${esc(activityRoom.slice(9))}">Back to the activity</a>` : roomId === "main" ? "Pick an area above for a local chat." : `<a href="#chat" id="to-main">Main chat</a>`}</span></div>
    ${flag("chatEnabled") ? "" : `<p class="notice notice-warn">Chat is paused by the SayVah team. You can still read messages.</p>`}
    <div class="c-chat"><div class="messages" data-list><p class="muted">Loading…</p></div>
    <form class="composer" id="chat-form"><textarea name="text" rows="1" maxlength="1000" placeholder="Message the Sangat" aria-label="Message"></textarea><button class="btn btn-gold" type="submit">Send</button></form></div>
    <p class="muted small">Be kind. ${activityRoom ? "Only people who joined can see this chat." : "Messages are visible to all signed-in members."} Don't share private details.</p>`;
  document.getElementById("to-main")?.addEventListener("click", e => { e.preventDefault(); areaSelect.value = ""; route(); });
  const box = view.querySelector("[data-list]");
  const blocked = new Set();
  getDocsSafe(collection(db, `users/${state.user.uid}/blockedUsers`)).then(ids => ids.forEach(id => blocked.add(id)));
  listen(query(collection(db, `communityRooms/${roomId}/messages`), orderBy("createdAt", "desc"), limit(100)), snap => {
    const msgs = snap.docs.filter(d => !blocked.has(d.data().authorId)).reverse();
    box.innerHTML = msgs.length ? msgs.map(d => {
      const m = d.data(); const mine = m.authorId === state.user.uid;
      return `<div class="bubble ${mine ? "mine" : ""}"><small>${esc(m.authorName)}</small><p>${esc(m.text)}</p><time>${esc(ago(toDate(m.createdAt)))}${mine ? ` · <button class="link-button" data-del="${esc(d.id)}">delete</button>` : ` · <button class="link-button" data-rep="${esc(d.id)}">report</button>`}</time></div>`;
    }).join("") : `<p class="muted">No messages yet. Say Sat Sri Akal!</p>`;
    box.scrollTop = box.scrollHeight;
    box.querySelectorAll("[data-del]").forEach(b => b.onclick = () => deleteDoc(doc(db, `communityRooms/${roomId}/messages/${b.dataset.del}`)).catch(e => toast(friendlyError(e), "err")));
    box.querySelectorAll("[data-rep]").forEach(b => { const m = snap.docs.find(d => d.id === b.dataset.rep).data(); b.onclick = () => report(`communityRooms/${roomId}/messages/${b.dataset.rep}`, `${title}: ${m.text.slice(0, 60)}`, m.authorId); });
  });
  const form = document.getElementById("chat-form");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const text = String(new FormData(form).get("text") || "").trim();
    if (!text) return;
    const me = await ensureMember();
    if (!me) return;
    try { await addDoc(collection(db, `communityRooms/${roomId}/messages`), { authorId: me.uid, authorName: me.name, text, createdAt: serverTimestamp() }); form.reset(); }
    catch (err) { toast(friendlyError(err), "err"); }
  });
  form.querySelector("textarea").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
}
async function getDocsSafe(ref) {
  try { return (await getDocs(ref)).docs.map(d => d.id); } catch { return []; }
}

/* ---------- Friends (Text a Friend) ---------- */
const nameCache = new Map();
async function nameOf(uid) {
  if (!nameCache.has(uid)) nameCache.set(uid, getDoc(doc(db, "users", uid)).then(s => String(s.data()?.fullName || "SayVah member")).catch(() => "SayVah member"));
  return nameCache.get(uid);
}
function viewFriends() {
  const invite = `https://wa.me/?text=${encodeURIComponent(INVITE_TEXT)}`;
  if (!state.user) {
    view.innerHTML = `<div class="c-head"><h2>Friends</h2><a class="btn btn-gold btn-small" href="${invite}" target="_blank" rel="noopener">Invite a friend on WhatsApp</a></div>
      <p class="notice"><a href="/app/">Sign in</a> to see your friends, accept requests and message them privately.</p>`;
    return;
  }
  const uid = state.user.uid;
  view.innerHTML = `<div class="c-head"><h2>Friends</h2><div class="c-actions">
      <a class="btn btn-line btn-small" href="/app/#/sangat">Find people in your Local Sangat</a>
      <a class="btn btn-gold btn-small" href="${invite}" target="_blank" rel="noopener">Invite on WhatsApp</a></div></div>
    <div id="incoming"></div><div class="c-grid" data-list><p class="muted">Loading…</p></div>
    <p class="muted small">Private messages are only between accepted friends. Block or report anyone from their profile in Local Sangat.</p>`;
  listen(query(collection(db, "friendRequests"), where("participantIds", "array-contains", uid)), async snap => {
    const friends = [], incoming = [];
    snap.docs.forEach(d => {
      const r = d.data(); const other = r.senderId === uid ? r.receiverId : r.senderId;
      if (!other) return;
      if (r.status === "accepted") friends.push(other);
      if (r.status === "pending" && r.receiverId === uid) incoming.push([d.id, other]);
    });
    const names = new Map(await Promise.all([...friends, ...incoming.map(i => i[1])].map(async id => [id, await nameOf(id)])));
    document.getElementById("incoming").innerHTML = incoming.length ? `<h3 class="h-small">Friend requests</h3><div class="c-grid">${incoming.map(([rid, o]) => `<article class="c-card"><h3>${esc(names.get(o))}</h3><div class="c-actions"><button class="btn btn-gold btn-small" data-accept="${esc(rid)}">Accept</button><button class="btn btn-line btn-small" data-decline="${esc(rid)}">Decline</button></div></article>`).join("")}</div>` : "";
    view.querySelector("[data-list]").innerHTML = friends.length ? friends.map(o => `<article class="c-card"><h3>${profileLink(o, names.get(o))}</h3><div class="c-actions"><button class="btn btn-gold btn-small" data-chat="${esc(o)}">Message</button></div></article>`).join("")
      : `<p class="muted">No friends yet. Find people in Local Sangat or invite someone on WhatsApp.</p>`;
    view.querySelectorAll("[data-accept],[data-decline]").forEach(b => b.onclick = async () => (b.dataset.decline || await ensureMember()) &&
      updateDoc(doc(db, "friendRequests", b.dataset.accept || b.dataset.decline), { status: b.dataset.accept ? "accepted" : "declined", updatedAt: serverTimestamp() }).catch(e => toast(friendlyError(e), "err")));
    view.querySelectorAll("[data-chat]").forEach(b => b.onclick = () => openFriendChat(b.dataset.chat));
  });
}
async function openFriendChat(other) {
  if (!await ensureMember()) return;
  const ids = [state.user.uid, other].sort();
  const chatId = `friend_${ids.join("_")}`;
  try {
    await setDoc(doc(db, "chats", chatId), { type: "friend", title: "Friends chat", participantIds: ids, requestId: null, updatedAt: serverTimestamp() }, { merge: true });
    location.href = `/app/#/chats/${chatId}`;
  } catch (e) { toast("Could not open this chat right now.", "err"); }
}

/* ---------- Shell ---------- */
function renderWho() {
  const who = document.getElementById("who");
  who.innerHTML = state.user
    ? `<span class="muted">${esc(state.profile.fullName || state.user.email)}</span><button class="btn btn-line btn-small" id="out">Sign out</button>`
    : `<a class="btn btn-gold btn-small" href="/app/">Join or sign in</a>`;
  document.getElementById("out")?.addEventListener("click", () => signOut(auth));
}

function route() {
  clearListeners();
  const [section = "feed", id = ""] = location.hash.replace(/^#\/?/, "").split("/");
  const tab = { post: "", offer: "offers", group: "groups", room: "" }[section] ?? section;
  document.querySelectorAll("[data-tab]").forEach(a => a.classList.toggle("active", a.dataset.tab === tab));
  if (section === "post" && id) return viewPost(decodeURIComponent(id));
  if (section === "offer" && id) return viewOffer(decodeURIComponent(id));
  if (section === "group" && id) return viewGroup(decodeURIComponent(id));
  if (section === "room" && /^activity_[A-Za-z0-9]{1,100}$/.test(id)) return viewChat(id);
  if (TAB_KIND[section]) return viewKind(TAB_KIND[section]);
  ({ offers: viewOffers, near: viewNear, chat: () => viewChat(), friends: viewFriends, resources: viewResources, groups: viewGroups }[section] || viewFeed)();
}

onSnapshot(collection(db, "locations"), snap => {
  const selected = areaSelect.value;
  state.areas = snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .filter(a => a.name && !["rejected", "inactive", "disabled", "hidden"].includes(String(a.status || "").toLowerCase()) && (a.isActive ?? a.active) !== false)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  areaSelect.innerHTML = `<option value="">All of SayVah</option>${state.areas.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}`;
  areaSelect.value = selected;
}, () => {});
onSnapshot(doc(db, "platform_config", "community"), s => { state.settings = s.data() || {}; }, () => {});
areaSelect.addEventListener("change", route);
window.addEventListener("hashchange", route);

onAuthStateChanged(auth, async user => {
  state.user = user;
  state.profile = user ? ((await getDoc(doc(db, "users", user.uid)).catch(() => null))?.data() || {}) : {};
  renderWho();
  route();
});
