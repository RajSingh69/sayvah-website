// Shared state and helpers for the SayVah web app. The rules for who can do what mirror the
// phone app (member_status_service.dart, area_service.dart) and firestore.rules.
import {
  collection, doc, getDoc, onSnapshot, setDoc, serverTimestamp, addDoc
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { auth, db, storage, USING_EMULATORS } from "./firebase-init.js";
import { ensureCommunityMember, isCommunityMember, isRestricted } from "./membership.js";
export { isCommunityMember, isRestricted };
export { auth, db, storage, USING_EMULATORS };

export const APP_STORE_URL = "https://apps.apple.com/gb/app/id6772755865";
export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.sayvah.app&hl=en_GB";
export const REQUEST_TAGS = ["Lifting", "Construction", "Gardening", "Cleaning", "Tech Help", "Elderly Support", "Tutoring", "Food Seva", "Weekend", "Urgent"];
export const SERVICE_TYPES = ["In Person", "Online"];
export const SKILLS = ["Driver", "Punjabi Translator", "English Translator", "IT Help", "Teacher", "Gardening", "Cooking", "Electrician", "Plumber", "Builder", "Nurse", "Mental Health Support", "Lawyer", "Accountant", "Photography", "Video Editing", "Graphic Design"];
export const root = document.getElementById("root");
export const state = {
  user: null, profile: null, blocked: new Set(), profileUnsub: null, blockedUnsub: null,
  areas: [], settings: {}, friendRequests: []
};
export let viewUnsubs = [];
export const nameCache = new Map();
/* ---------- Helpers mirrored from the app ---------- */

export function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}
export function pickFirstString(data, keys) {
  for (const key of keys) {
    const value = data?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return String(value).trim();
  }
  return "";
}
export function pickFirstBool(data, keys) {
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
export function missingRequirements(d) {
  const missing = [];
  if (!pickFirstString(d, ["fullName", "name", "displayName"])) missing.push("your full name");
  if (!pickFirstString(d, ["photoUrl", "profileImageUrl", "imageUrl"])) missing.push("a profile picture");
  if (!pickFirstString(d, ["area", "location", "locationName", "locationId"])) missing.push("your area");
  return missing;
}
export function isVerified(d) { return pickFirstBool(d, ["isVerified", "verified"]) === true; }
export function isActiveMember(d) {
  return missingRequirements(d).length === 0 && pickFirstBool(d, ["isApproved", "approved"]) !== false &&
    isVerified(d) && d?.isBanned !== true && d?.banned !== true && d?.isHiddenFromCommunity !== true &&
    d?.hidden !== true && pickFirstBool(d, ["isActive", "active"]) !== false;
}
export const isOnline = serviceType => serviceType === "Online";
// Same test as canTakePartIn in firestore.rules: online Seva is open to Community Members, the rest needs a Verified Member.
export const canTakePartIn = (serviceType, d) => isActiveMember(d) || (isOnline(serviceType) && isCommunityMember(auth.currentUser, d));
// Mirrors MemberStatusService.isListedMember in the app.
export function isListedMember(d) {
  return isActiveMember(d) || (Boolean(pickFirstString(d, ["fullName", "name", "displayName"])) && Boolean(d?.adultConfirmedAt) &&
    Boolean(d?.communityRulesAcceptedAt) && pickFirstBool(d, ["isApproved", "approved"]) !== false && !isRestricted(d) &&
    d?.isHiddenFromCommunity !== true && d?.hidden !== true && pickFirstBool(d, ["isActive", "active"]) !== false);
}
// Verified accounts carry on as they are; everyone else finishes joining first.
export async function ensureJoined() {
  if (isActiveMember(state.profile) || isCommunityMember(auth.currentUser, state.profile)) return true;
  return Boolean(await ensureCommunityMember({ auth, db, toast }));
}
export function phoneLooksRight(phone) { const digits = String(phone || "").replace(/\D/g, "").length; return digits >= 10 && digits <= 15; }

export function toDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === "string") { const d = new Date(value); return isNaN(d) ? null : d; }
  return null;
}
export const pad = n => String(n).padStart(2, "0");
export function formatDate(d) { return d ? `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}` : "Not specified"; }
export function formatTime(d) { return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : ""; }
export function formatRange(start, end) {
  if (!start) return "Not specified";
  const s = `${formatDate(start)} ${formatTime(start)}`;
  return end ? `${s} - ${formatTime(end)}` : s;
}
export function friendlyDay(d) {
  if (!d) return "Date not set";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const diff = Math.round((day - today) / 86400000);
  const time = formatTime(d);
  if (diff === 0) return `Today, ${time}`;
  if (diff === 1) return `Tomorrow, ${time}`;
  return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}
export function outwardCode(postcode) {
  const compact = String(postcode || "").toUpperCase().replace(/\s+/g, "");
  const match = compact.match(/^([A-Z]{1,2}[0-9][A-Z0-9]?)[0-9][A-Z]{2}$/);
  return match ? match[1] : "";
}
export function slotsFromRequest(data) {
  const raw = Array.isArray(data?.proposedTimeSlots) ? data.proposedTimeSlots : [];
  const slots = raw.map(s => ({ id: String(s?.id || ""), startAt: toDate(s?.startAt), endAt: toDate(s?.endAt) }))
    .filter(s => s.id && s.startAt && s.endAt);
  if (slots.length) return slots;
  const legacy = toDate(data?.confirmedStartAt) || toDate(data?.dateNeeded);
  if (!legacy) return [];
  return [{ id: "legacy_date_needed", startAt: legacy, endAt: toDate(data?.confirmedEndAt) || new Date(legacy.getTime() + 3600000) }];
}
export function requestStart(data) { return toDate(data?.confirmedStartAt) || slotsFromRequest(data)[0]?.startAt || toDate(data?.dateNeeded); }

export const STATUS_LABELS = {
  open: ["Open", "status-open"],
  pending_admin_approval: ["Waiting for admin approval", "status-pending"],
  accepted: ["Approved", "status-accepted"],
  active: ["In progress", "status-accepted"],
  in_progress: ["In progress", "status-accepted"],
  completed: ["Completed", "status-done"],
  rejected: ["Not approved", "status-closed"],
  cancelled: ["Cancelled", "status-closed"]
};
export function statusPill(status) {
  const [label, cls] = STATUS_LABELS[String(status || "").toLowerCase()] || [status || "Unknown", "status-closed"];
  return `<span class="pill ${cls}">${escapeHtml(label)}</span>`;
}
export function displayName(data) { return pickFirstString(data, ["fullName", "name", "displayName"]) || "SayVah member"; }
export async function userName(uid) {
  if (!uid) return "SayVah member";
  if (uid === "support_team") return "SayVah Support";
  if (nameCache.has(uid)) return nameCache.get(uid);
  const promise = getDoc(doc(db, "users", uid)).then(s => displayName(s.data() || {})).catch(() => "SayVah member");
  nameCache.set(uid, promise);
  return promise;
}
// The app's icon set (Material Symbols Rounded), so an action looks the same on phone and web.
export function icon(name, cls = "") { return `<span class="ms ${cls}" aria-hidden="true">${name}</span>`; }
export function friendlyError(error) {
  const code = error?.code || "";
  if (code.includes("permission-denied")) return "SayVah didn't allow that. You may need to finish joining, or be a Verified Member for in-person Seva.";
  if (code.includes("unavailable") || code.includes("network")) return "You seem to be offline. Check your connection and try again.";
  return error?.message?.replace(/^Error:\s*/, "") || "Something went wrong. Please try again.";
}
export function toast(message, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = message;
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 300); }, 3800);
}
export function clearView() { viewUnsubs.forEach(u => { try { u(); } catch {} }); viewUnsubs = []; }
export function listen(q, onData, onError) {
  const unsub = onSnapshot(q, onData, err => { console.error(err); onError?.(err); });
  viewUnsubs.push(unsub);
  return unsub;
}
export const userCache = new Map();
export function userData(uid) {
  if (!uid) return Promise.resolve({});
  if (!userCache.has(uid)) userCache.set(uid, getDoc(doc(db, "users", uid)).then(s => s.data() || {}).catch(() => ({})));
  return userCache.get(uid);
}
export function dateBlock(d) {
  if (!d) return `<span class="date-block"><b>?</b><small>TBC</small></span>`;
  return `<span class="date-block"><small>${escapeHtml(d.toLocaleDateString("en-GB", { weekday: "short" }))}</small><b>${d.getDate()}</b><small>${escapeHtml(d.toLocaleDateString("en-GB", { month: "short" }))}</small></span>`;
}
export function avatarHtml(data, cls = "avatar") {
  const photo = pickFirstString(data, ["photoUrl", "profileImageUrl", "imageUrl"]);
  return `<span class="${cls}">${escapeHtml(displayName(data).charAt(0))}${photo ? `<img src="${escapeHtml(photo)}" alt="" loading="lazy" onerror="this.remove()" />` : ""}</span>`;
}
// Same checks as the app's LinkedinUrlService.normalize.
export function normalizeLinkedin(input) {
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
export function isSelectableArea(d) {
  const status = String(d.status || "").trim().toLowerCase();
  const active = d.isActive ?? d.active;
  const visible = d.isVisible ?? d.visible;
  return !["rejected", "inactive", "disabled", "hidden"].includes(status) && active !== false && visible !== false;
}
export function toLocalInput(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; }
export function verificationStatus(d) {
  if (isVerified(d)) return "verified";
  if (missingRequirements(d).length || pickFirstBool(d, ["isApproved", "approved"]) === false) return "incomplete";
  const s = pickFirstString(d, ["verificationStatus"]).toLowerCase();
  return ["pending_review", "changes_requested", "ready_for_review"].includes(s) ? s : "ready_for_review";
}
export function memberArea(data, areas) {
  const id = pickFirstString(data, ["locationId"]);
  if (id) { const byId = areas.find(a => a.id === id); if (byId) return byId; }
  const name = pickFirstString(data, ["locationName", "area", "location"]).toLowerCase();
  return name ? areas.find(a => a.name.toLowerCase() === name) || null : null;
}
export function friendRequestId(a, b) { return [a, b].sort().join("_"); }
// Same as CommunitySocialService.relationshipStatus in the app.
export function relationshipStatus(requests, me, other) {
  for (const r of requests) {
    const sameTwo = (r.senderId === me && r.receiverId === other) || (r.senderId === other && r.receiverId === me);
    if (!sameTwo) continue;
    if (r.status === "accepted") return "friends";
    if (r.status === "pending" && r.senderId === me) return "sent";
    if (r.status === "pending" && r.receiverId === me) return "incoming";
  }
  return "none";
}
export const BADGE_LABELS = { new: "New", basic: "Basic", trusted: "Trusted", highly_trusted: "Highly Trusted" };

/* ---------- Dates ---------- */
export function shortDate(d) { return d ? d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : ""; }
export function ago(d) {
  if (!d) return "just now";
  const mins = Math.round((Date.now() - d) / 60000);
  if (mins < 60) return mins <= 1 ? "just now" : `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  if (mins < 10080) return d.toLocaleDateString("en-GB", { weekday: "long" });
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
}

/* ---------- Pages ---------- */
export const enc = encodeURIComponent;
export const go = path => { location.hash = `#/${path}`; };
export function setTitle(title) { document.title = `${title} | SayVah`; }
export const loading = text => `<p class="loading" role="status">${text || "Loading…"}</p>`;
// An empty or failed section always says what to do next.
export function emptyState(text, action = "") {
  return `<div class="empty-state"><p>${text}</p>${action}</div>`;
}
export function pageHead({ title, lead = "", back = null, actions = "" }) {
  return `<header class="page-head">
    ${back ? `<a class="back" href="#/${back[0]}">${icon("arrow_back")} ${escapeHtml(back[1])}</a>` : ""}
    <div class="page-head-row"><div><h1>${escapeHtml(title)}</h1>${lead ? `<p class="lead">${lead}</p>` : ""}</div>${actions ? `<div class="actions">${actions}</div>` : ""}</div>
  </header>`;
}

/* ---------- Dialogs ---------- */
// Resolves to the form's data when confirmed, or null when cancelled.
export function askDialog(html, { ok = "OK", cancel = "Cancel", danger = false } = {}) {
  return new Promise(resolve => {
    const dlg = document.createElement("dialog");
    dlg.className = "dialog";
    dlg.innerHTML = `<form method="dialog">${html}<div class="row end">
      <button class="btn btn-line" value="" type="submit" formnovalidate>${cancel}</button>
      <button class="btn ${danger ? "btn-danger" : "btn-gold"}" value="ok" type="submit">${ok}</button></div></form>`;
    document.body.append(dlg);
    dlg.addEventListener("close", () => { const data = dlg.returnValue === "ok" ? new FormData(dlg.querySelector("form")) : null; dlg.remove(); resolve(data); });
    dlg.showModal();
  });
}
export const confirmDialog = (title, text, options) => askDialog(`<h2>${escapeHtml(title)}</h2><p class="muted">${escapeHtml(text)}</p>`, options).then(Boolean);

/* ---------- Taking part ---------- */
// Signed out: explain and offer to join. Signed in: finish joining if needed.
// Returns { uid, name } once they can post, or null. Matches CommunityService.ensureMember.
export async function ensureMember() {
  if (!auth.currentUser) {
    const join = await askDialog(`<h2>Join SayVah to take part</h2><p class="muted">Anyone can look around. To ask, answer, post or help, create a free account. It takes a minute.</p>`, { ok: "Join free or sign in", cancel: "Not now" });
    if (join) { rememberReturn(); go("signin"); }
    return null;
  }
  try {
    const data = await ensureCommunityMember({ auth, db, toast });
    if (!data) return null;
    state.profile = { ...state.profile, ...data };
    return { uid: auth.currentUser.uid, name: String(data.fullName || auth.currentUser.displayName || "").trim() || "SayVah member" };
  } catch (err) { toast(friendlyError(err), "err"); return null; }
}
export function rememberReturn() { try { sessionStorage.setItem("sv_return", location.hash); } catch {} }
export function takeReturn() { try { const h = sessionStorage.getItem("sv_return") || ""; sessionStorage.removeItem("sv_return"); return h; } catch { return ""; } }

/* ---------- Community settings and areas ---------- */
export const flag = name => state.settings[name] !== false;
export const areaName = id => state.areas.find(a => a.id === id)?.name || "";
export const myAreaId = () => memberArea(state.profile || {}, state.areas)?.id || "";
export const areaOptions = selected => state.areas.map(a => `<option value="${escapeHtml(a.id)}" ${a.id === selected ? "selected" : ""}>${escapeHtml(a.name)}</option>`).join("");
// Resolves once areas and switches have arrived, so forms never open half filled.
let ready;
export const settingsReady = new Promise(resolve => { ready = resolve; });
export function startSettings(onChange) {
  let gotAreas = false, gotSettings = false;
  const check = () => { if (gotAreas && gotSettings) ready(); };
  onSnapshot(collection(db, "locations"), snap => {
    state.areas = snap.docs.map(d => ({ id: d.id, data: d.data() })).filter(a => isSelectableArea(a.data))
      .map(a => ({ id: a.id, name: pickFirstString(a.data, ["name", "title", "area"]), region: pickFirstString(a.data, ["region", "county"]) })).filter(a => a.name)
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    gotAreas = true; check(); onChange?.();
  }, () => { gotAreas = true; check(); });
  onSnapshot(doc(db, "platform_config", "community"), s => { state.settings = s.data() || {}; gotSettings = true; check(); onChange?.(); }, () => { gotSettings = true; check(); });
  setTimeout(ready, 6000);
}

/* ---------- Safe output ---------- */
export function imageUrl(p) {
  const u = String(p?.imageUrl || "");
  return u.startsWith("https://firebasestorage.googleapis.com/") || (USING_EMULATORS && u.startsWith("http://127.0.0.1:")) ? u : "";
}
export const safeUrl = u => (/^https:\/\//i.test(String(u || "")) ? String(u) : "");
export function personLink(uid, name) {
  return state.user && uid ? `<a href="#/people/${enc(uid)}">${escapeHtml(name)}</a>` : escapeHtml(name);
}

/* ---------- Reporting community content (CommunityService.report) ---------- */
const CONTENT_REASONS = ["Abusive or hateful", "Harassment or bullying", "Spam or selling", "Shares private information", "Unsafe or misleading", "Other"];
export async function reportContent(contentPath, contentTitle, reportedUserId) {
  if (!auth.currentUser) { toast("Sign in to report this. If someone is in danger, call 999.", "err"); return; }
  const form = await askDialog(`<h2>Report this</h2><p class="muted">Your report goes to the SayVah team. We don't tell the person who reported them. If anyone is in danger, call 999.</p>
    <label class="field"><span>Reason</span><select name="reason">${CONTENT_REASONS.map(r => `<option>${r}</option>`).join("")}</select></label>
    <label class="field"><span>What happened? <small class="muted">(optional)</small></span><textarea name="details" rows="3" maxlength="1000"></textarea></label>`, { ok: "Send report" });
  if (!form) return;
  const details = String(form.get("details") || "").trim();
  try {
    await addDoc(collection(db, "reports"), {
      type: "community", contentPath, chatTitle: contentTitle, reporterId: auth.currentUser.uid, reportedUserId: reportedUserId || null,
      reason: form.get("reason"), details: details ? `${contentTitle}: ${details}` : contentTitle, status: "open", createdAt: serverTimestamp()
    });
    toast("Thank you. The SayVah team will review this.", "ok");
  } catch (err) { toast(friendlyError(err), "err"); }
}
