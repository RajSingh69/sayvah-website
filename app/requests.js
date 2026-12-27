// Seva requests: browse, offer help, ask for help, and follow a request to the end.
// Writes the same shapes as seva_requests_screen, create_request_screen, chat_screen and safety_service.
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, addDoc, query, where, orderBy, limit, runTransaction, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { ref as storageRef, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-storage.js";
import {
  db, storage, state, escapeHtml, icon, toDate, ago, friendlyDay, formatTime, formatRange, dateBlock, listen, toast, friendlyError, toLocalInput, enc, setTitle,
  loading, emptyState, pageHead, askDialog, confirmDialog, statusPill, slotsFromRequest, requestStart, userName, userData, avatarHtml, displayName, isActiveMember, isOnline,
  canTakePartIn, isRestricted, ensureJoined, outwardCode, pickFirstString, REQUEST_TAGS, SERVICE_TYPES
} from "./core.js";
import { profileNotice } from "./gate.js";

const LIVE = ["accepted", "active", "in_progress"];

/* ---------- Browse ---------- */
export function requestCard(r, note = "") {
  const d = r.data, start = requestStart(d), online = isOnline(d.serviceType), urgent = (d.tags || []).includes("Urgent");
  return `<article class="post request-card">${d.requestPhotoUrl ? `<img class="post-img" src="${escapeHtml(d.requestPhotoUrl)}" alt="" loading="lazy" onerror="this.remove()" />` : ""}<div class="post-body">
    <p class="kind tone-green">${icon(online ? "videocam" : "volunteer_activism")} ${online ? "Online" : "In person"}${urgent ? `<span class="urgent">Urgent</span>` : ""}</p>
    <h3><a class="cover" href="#/${r.path || "requests"}/${enc(r.id)}">${escapeHtml(d.title || "Seva request")}</a></h3>
    ${d.description ? `<p class="post-text">${escapeHtml(d.description)}</p>` : ""}
    <p class="post-when">${icon("schedule")} ${escapeHtml(friendlyDay(start))}</p>
    <p class="meta"><span>${escapeHtml([d.area, d.postcodeArea].filter(Boolean).join(" ") || "Area not given")}</span><span>${escapeHtml(ago(toDate(d.createdAt)))}</span></p>
    ${note || r.path ? `<p class="meta strong">${note}${r.path ? statusPill(d.status) : ""}</p>` : ""}</div></article>`;
}

export function viewRequests(main, id) {
  if (id) return viewRequest(main, id, "browse");
  setTitle("Help someone");
  const area = pickFirstString(state.profile, ["area", "locationName", "location"]);
  main.innerHTML = `<div class="page">${pageHead({ title: "Help someone", lead: "People near you, and online, who could use a hand.", back: ["seva", "Seva"], actions: `<a class="btn btn-gold" href="#/new">${icon("front_hand")} Request Seva</a>` })}
    <div class="toolbar"><label class="search">${icon("search")}<input type="search" id="f-search" placeholder="Search requests" aria-label="Search requests" /></label>
      <div class="chips" role="group" aria-label="Filter">${[["all", "All"], ["In Person", "In person"], ["Online", "Online"], ["Urgent", "Urgent"]].map(([v, l], i) => `<button class="chip ${i ? "" : "active"}" data-f="${v}" aria-pressed="${!i}">${l}</button>`).join("")}${area ? `<button class="chip" data-area aria-pressed="false">Only ${escapeHtml(area)}</button>` : ""}</div></div>
    <div class="feed" id="r-list">${loading()}</div>
    <section class="panel quiet spaced"><p class="small muted">You choose what to help with, and can say no at any point. Every connection is checked by an admin before you chat. That isn't a background check, so <a href="/safety/" target="_blank" rel="noopener">read how to stay safe</a>.</p></section></div>`;
  let docs = null, filter = "all", mineOnly = false, search = "";
  const box = main.querySelector("#r-list");
  const draw = () => {
    if (!docs) return;
    const rows = docs.filter(r => r.data.requesterId !== state.user.uid && !state.blocked.has(r.data.requesterId))
      .filter(r => filter === "all" || (filter === "Urgent" ? (r.data.tags || []).includes("Urgent") : r.data.serviceType === filter))
      .filter(r => !mineOnly || String(r.data.area || "").toLowerCase().includes(area.toLowerCase()))
      .filter(r => !search || `${r.data.title} ${r.data.description} ${r.data.area} ${(r.data.tags || []).join(" ")}`.toLowerCase().includes(search));
    box.innerHTML = rows.length ? rows.map(r => requestCard(r)).join("") : filter !== "all" || mineOnly || search ? emptyState("Nothing matches those filters.", `<button class="btn btn-surface" id="clear">Show everything</button>`)
      : emptyState("Nobody needs help right now. Offer what you can do so people can find you.", `<a class="btn btn-surface" href="#/create/offer">Offer Seva</a>`);
    box.querySelector("#clear")?.addEventListener("click", () => viewRequests(main));
  };
  main.querySelectorAll("[data-f]").forEach(c => c.onclick = () => { filter = c.dataset.f; main.querySelectorAll("[data-f]").forEach(x => { x.classList.toggle("active", x === c); x.setAttribute("aria-pressed", x === c); }); draw(); });
  main.querySelector("[data-area]")?.addEventListener("click", e => { mineOnly = !mineOnly; e.currentTarget.classList.toggle("active", mineOnly); e.currentTarget.setAttribute("aria-pressed", mineOnly); draw(); });
  main.querySelector("#f-search").oninput = e => { search = e.target.value.trim().toLowerCase(); draw(); };
  listen(query(collection(db, "requests"), where("status", "==", "open"), orderBy("createdAt", "desc"), limit(200)), s => { docs = s.docs.map(d => ({ id: d.id, data: d.data() })); draw(); }, () => { box.innerHTML = emptyState("Requests couldn't load. Refresh to try again."); });
}

/* ---------- My Seva: what I've asked for and what I'm helping with ---------- */
export function viewMine(main, id) { return id ? viewRequest(main, id, "mine") : viewMySeva(main, "mine"); }
export function viewHelping(main, id) { return id ? viewRequest(main, id, "helping") : viewMySeva(main, "helping"); }
function viewMySeva(main, mode) {
  const mine = mode === "mine", uid = state.user.uid;
  setTitle(mine ? "My requests" : "Helping");
  main.innerHTML = `<div class="page">${pageHead({ title: "My Seva", lead: mine ? "What you've asked for, and where each one is up to." : "What you've offered to help with.", back: ["seva", "Seva"], actions: mine ? `<a class="btn btn-gold" href="#/new">${icon("front_hand")} Request Seva</a>` : `<a class="btn btn-gold" href="#/requests">${icon("search")} Help someone</a>` })}
    <nav class="tabs" aria-label="My Seva"><a href="#/mine" ${mine ? `aria-current="page"` : ""}>My requests</a><a href="#/helping" ${mine ? "" : `aria-current="page"`}>Helping</a><a href="#/activity">Seva record</a></nav>
    <div id="my-list">${loading()}</div></div>`;
  const box = main.querySelector("#my-list"), sets = new Map();
  const draw = () => {
    const rows = [...sets.values()].flat().filter((r, i, all) => all.findIndex(x => x.id === r.id) === i).sort((a, b) => (toDate(b.data.createdAt) || 0) - (toDate(a.data.createdAt) || 0));
    const now = rows.filter(r => !["completed", "cancelled", "closed", "rejected"].includes(r.data.status)), past = rows.filter(r => !now.includes(r));
    box.innerHTML = rows.length ? `${now.length ? `<div class="feed">${now.map(r => requestCard({ ...r, path: mode })).join("")}</div>` : ""}${past.length ? `<h2 class="section-title">Finished</h2><div class="feed">${past.map(r => requestCard({ ...r, path: mode })).join("")}</div>` : ""}`
      : mine ? emptyState("You haven't asked for anything yet. Everyone needs a hand sometimes.", `<a class="btn btn-surface" href="#/new">Request Seva</a>`) : emptyState("You're not helping with anything yet.", `<a class="btn btn-surface" href="#/requests">Find someone to help</a>`);
  };
  const sub = (key, field) => listen(query(collection(db, "requests"), where(field, "==", uid)), s => { sets.set(key, s.docs.map(d => ({ id: d.id, data: d.data() }))); draw(); }, () => { box.innerHTML = emptyState("This list couldn't load. Refresh to try again."); });
  if (mine) sub("mine", "requesterId"); else { sub("accepted", "acceptedBy"); sub("pending", "pendingHelperId"); }
}

/* ---------- One request ---------- */
const STEPS = ["Asked", "Offer made", "Approved", "Done"];
const stepOf = s => s === "open" ? 0 : s === "pending_admin_approval" ? 1 : LIVE.includes(s) ? 2 : s === "completed" ? 3 : -1;
function viewRequest(main, id, mode) {
  setTitle("Seva request");
  main.innerHTML = `<div class="page">${loading()}</div>`;
  listen(doc(db, "requests", id), s => drawRequest(main, s, mode), () => { main.innerHTML = `<div class="page">${emptyState("This request couldn't load.", `<a class="btn btn-surface" href="#/requests">Back to requests</a>`)}</div>`; });
  listen(query(collection(db, "requests", id, "scheduleProposals"), where("status", "==", "pending")), s => { main.dataset.proposals = JSON.stringify(s.size); drawProposals(main, id, s.docs); }, () => {});
}
let proposalDocs = [];
function drawProposals(main, id, docs) {
  proposalDocs = docs;
  const box = main.querySelector("#proposals");
  if (!box) return;
  box.innerHTML = docs.map(d => { const p = d.data(), mine = p.proposedForUid === state.user.uid; return `<div class="notice gate-notice"><p><b>New time proposed.</b> ${escapeHtml(formatRange(toDate(p.startAt), toDate(p.endAt)))}</p>${mine ? `<div class="row"><button class="btn btn-gold btn-small" data-pa="${escapeHtml(d.id)}">Accept</button><button class="btn btn-line btn-small" data-pd="${escapeHtml(d.id)}">Decline</button></div>` : `<span class="muted small">Waiting for them to reply</span>`}</div>`; }).join("");
  // Mirrors ChatScreen._respondToScheduleProposal, as two writes so the rules check each on its own.
  const answer = async (pid, accepted) => {
    const p = docs.find(d => d.id === pid).data();
    try {
      await updateDoc(doc(db, "requests", id, "scheduleProposals", pid), { status: accepted ? "accepted" : "declined", respondedAt: serverTimestamp() });
      if (accepted) await updateDoc(doc(db, "requests", id), { confirmedStartAt: p.startAt, confirmedEndAt: p.endAt, confirmedTimeSlotId: pid, updatedAt: serverTimestamp() });
      toast(accepted ? "New time agreed." : "Declined.", "ok");
    } catch (e) { toast(friendlyError(e), "err"); }
  };
  box.querySelectorAll("[data-pa]").forEach(b => b.onclick = () => answer(b.dataset.pa, true));
  box.querySelectorAll("[data-pd]").forEach(b => b.onclick = () => answer(b.dataset.pd, false));
}

async function drawRequest(main, snap, mode) {
  const here = location.hash;
  const back = { browse: ["requests", "Help someone"], mine: ["mine", "My requests"], helping: ["helping", "Helping"] }[mode];
  if (!snap.exists()) { main.innerHTML = `<div class="page">${emptyState("This request has been removed.", `<a class="btn btn-surface" href="#/${back[0]}">${back[1]}</a>`)}</div>`; return; }
  const id = snap.id, d = snap.data(), uid = state.user.uid;
  const isMine = d.requesterId === uid, isHelper = d.acceptedBy === uid, isPending = d.pendingHelperId === uid, live = LIVE.includes(d.status), online = isOnline(d.serviceType);
  const slots = slotsFromRequest(d), otherId = isMine ? d.acceptedBy : d.requesterId;
  const anon = d.isAnonymous && !isMine && !isHelper;
  const [person, loc] = await Promise.all([
    otherId && !anon ? userData(otherId) : null,
    isMine || isHelper ? getDoc(doc(db, "requests", id, "private", "location")).then(s => s.data()).catch(() => null) : null
  ]);
  if (location.hash !== here) return;
  setTitle(d.title || "Seva request");
  const step = stepOf(d.status);
  const place = loc ? [loc.locationName, loc.locationAddress, loc.postcode].filter(Boolean).join(", ") : "";

  let actions = "";
  if (!isMine && !isHelper && !isPending) actions = d.status !== "open" ? `<p class="notice">This request isn't open any more. <a href="#/requests">See others</a>.</p>` : profileNotice(d.serviceType) || `
    <form id="offer-form" class="offer"><h2>Can you help?</h2><p class="muted small">Pick a time that suits you.</p>
      <div class="slot-list">${slots.length ? slots.map((s, i) => `<label class="slot"><input type="radio" name="slot" value="${escapeHtml(s.id)}" ${i ? "" : "checked"} /><span>${escapeHtml(formatRange(s.startAt, s.endAt))}</span></label>`).join("") : `<p class="muted small">No time was given for this request.</p>`}</div>
      <button class="btn btn-gold btn-block" type="submit" ${slots.length ? "" : "disabled"}>Offer to help</button><p class="form-msg" id="offer-msg" role="alert"></p>
      <p class="muted small">An admin checks every connection before you can chat${online ? "" : " or meet"}.</p></form>`;
  else {
    const note = d.status === "open" ? "Waiting for someone to offer. We'll show it here as soon as they do."
      : d.status === "pending_admin_approval" ? (isMine ? "Someone has offered to help. An admin approves the connection before you can chat." : "Thank you for offering. An admin is checking the connection, and chat opens once it's approved.")
      : live ? "You're connected. Agree the details in chat." : d.status === "completed" ? "Seva completed. Thank you." : d.status === "cancelled" ? "This request was cancelled." : "This request is closed.";
    actions = `<h2>${live ? "What next?" : "Where it's up to"}</h2><p class="muted">${note}</p>
      ${live || d.status === "completed" ? `<button class="btn ${live ? "btn-gold" : "btn-surface"} btn-block" id="open-chat">${icon("chat")} Open chat</button>` : ""}
      ${live ? `<button class="btn btn-surface btn-block" id="complete">${icon("check_circle")} Mark as completed</button>` : ""}
      ${d.status === "completed" && isMine && !d.ratingGivenBy && d.acceptedBy ? `<button class="btn btn-gold btn-block" id="rate">${icon("star")} Rate your helper</button>` : ""}
      ${d.status === "completed" && otherId ? `<button class="btn btn-surface btn-block" id="thanks" hidden>${icon("favorite")} Send a thank-you note</button>` : ""}
      ${isMine && ["open", "pending_admin_approval", ...LIVE].includes(d.status) ? `<button class="link-button danger" id="cancel">${icon("cancel")} Cancel this request</button>` : ""}`;
  }
  main.innerHTML = `<div class="page"><a class="back" href="#/${back[0]}">${icon("arrow_back")} ${back[1]}</a>
    <div class="cols"><div class="stack-lg"><article class="panel post-full request-full">
      ${d.requestPhotoUrl ? `<img class="post-photo" src="${escapeHtml(d.requestPhotoUrl)}" alt="Photo for this request" />` : ""}
      <p class="kind tone-green">${icon(online ? "videocam" : "volunteer_activism")} ${online ? "Online Seva" : "In-person Seva"}</p>
      <h1>${escapeHtml(d.title || "Seva request")}</h1>
      ${step >= 0 && (isMine || isHelper || isPending) ? `<ol class="steps" aria-label="Progress">${STEPS.map((s, i) => `<li class="${i < step ? "done" : i === step ? "now" : ""}" ${i === step ? `aria-current="step"` : ""}>${s}</li>`).join("")}</ol>` : ""}
      <p class="post-long">${escapeHtml(d.description || "")}</p>
      ${(d.tags || []).length ? `<p class="tags">${d.tags.map(t => `<span class="tag">${escapeHtml(t)}</span>`).join("")}</p>` : ""}
      <div class="facts"><div class="fact">${icon("schedule")}<div><b>${d.confirmedStartAt ? "Agreed time" : slots.length > 1 ? "Suggested times" : "When"}</b><small>${d.confirmedStartAt ? escapeHtml(formatRange(toDate(d.confirmedStartAt), toDate(d.confirmedEndAt))) : slots.map(s => escapeHtml(formatRange(s.startAt, s.endAt))).join("<br>") || "Not given"}</small></div></div>
        <div class="fact">${icon("place")}<div><b>${online ? "Online" : escapeHtml([d.area, d.postcodeArea].filter(Boolean).join(", ") || "Area not given")}</b><small>${place ? escapeHtml(place) : online ? escapeHtml(d.area || "") : isMine || isHelper ? "No exact address saved" : "The exact address is only shared with the approved helper"}${loc?.locationNotes ? `<br>${escapeHtml(loc.locationNotes)}` : ""}</small></div></div></div>
      </article>
      ${person ? `<a class="panel person-strip" href="#/people/${enc(otherId)}">${avatarHtml(person, "avatar avatar-md")}<span class="grow"><b>${escapeHtml(displayName(person))}</b><small>${isMine ? "Your helper" : "Asked for this"}${isActiveMember(person) ? " · Verified Member" : ""}</small></span><span class="go">View profile ${icon("chevron_right")}</span></a>` : anon ? `<div class="panel person-strip"><span class="avatar avatar-md">${icon("person")}</span><span class="grow"><b>Anonymous member</b><small>They've chosen to hide their name until they're connected</small></span></div>` : ""}
    </div>
    <aside class="stack-lg"><section class="panel actions-panel"><div id="proposals"></div>${actions}</section>
      ${live && !online ? `<section class="panel quiet"><h2>Staying safe</h2><p class="small muted">If anyone is in danger, call <a href="tel:999">999</a>. SayVah isn't an emergency service.</p><div class="row"><button class="btn btn-surface btn-small" id="safe">${icon("health_and_safety")} I'm safe</button><button class="btn btn-line btn-small danger-text" id="help">${icon("sos")} Alert SayVah</button></div></section>`
        : `<section class="panel quiet"><p class="small muted">Either of you can stop at any time. Never pay for Seva, and don't share bank details. <a href="/safety/" target="_blank" rel="noopener">Safety &amp; Trust</a></p></section>`}
      ${isMine ? "" : `<section class="panel quiet"><button class="link-button" id="report">${icon("flag")} Report this request</button></section>`}</aside></div></div>`;
  drawProposals(main, id, proposalDocs);

  const on = (sel, fn) => main.querySelector(sel)?.addEventListener("click", fn);
  main.querySelector("#offer-form")?.addEventListener("submit", e => offerHelp(e, id, d, slots));
  on("#open-chat", async () => {
    try {
      const chats = await getDocs(query(collection(db, "chats"), where("participantIds", "array-contains", uid)));
      const chat = chats.docs.find(c => c.data().requestId === id);
      if (chat) location.hash = `#/chats/${enc(chat.id)}`; else toast("The chat isn't open yet. It appears once an admin approves the connection.", "err");
    } catch (e) { toast(friendlyError(e), "err"); }
  });
  on("#complete", () => isHelper ? completeSeva(id, d) : completeAsRequester(id));
  on("#rate", () => rateHelper(id));
  on("#cancel", async () => {
    if (!await confirmDialog("Cancel this request?", live ? "Your helper will see it's cancelled and the chat will close. Let them know why first if you can." : "It will be taken down for everyone.", { ok: "Cancel request", cancel: "Keep it", danger: true })) return;
    updateDoc(doc(db, "requests", id), { status: "cancelled", requestStatus: "cancelled", updatedAt: serverTimestamp() }).then(() => toast("Request cancelled.", "ok")).catch(e => toast(friendlyError(e), "err"));
  });
  on("#report", () => reportRequest(id, d));
  on("#safe", () => safety("safe", id));
  on("#help", () => safety("help", id));
  if (main.querySelector("#thanks")) thankYou(main, id, otherId);
}

// Mirrors ChatScreen.markRequestCompleted for the person who asked.
async function completeAsRequester(id) {
  if (!await confirmDialog("Mark as completed?", "Do this once the Seva is finished. You can rate your helper afterwards.", { ok: "Mark completed" })) return;
  updateDoc(doc(db, "requests", id), { status: "completed", completedAt: serverTimestamp(), completedBy: state.user.uid }).then(() => toast("Marked as completed.", "ok")).catch(e => toast(friendlyError(e), "err"));
}
// Mirrors ChatScreen.submitRating.
async function rateHelper(id) {
  const f = await askDialog(`<h2>Rate your helper</h2><p class="muted">How was it? Ratings help other members decide.</p><fieldset class="stars"><legend class="sr-only">Rating out of 5</legend>${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="rating" value="${n}" ${n === 5 ? "checked" : ""} /><span>${n}</span></label>`).join("")}</fieldset>
    <label class="field"><span>Comment <small class="muted">(optional)</small></span><textarea name="comment" rows="3" maxlength="300"></textarea></label>`, { ok: "Submit rating" });
  if (!f) return;
  updateDoc(doc(db, "requests", id), { rating: Number(f.get("rating")), ratingComment: String(f.get("comment") || "").trim(), ratingCreatedAt: serverTimestamp(), ratingGivenBy: state.user.uid }).then(() => toast("Rating submitted.", "ok")).catch(e => toast(friendlyError(e), "err"));
}
// Mirrors ThankYouNoteButton: one public note each way per completed request.
async function thankYou(main, requestId, toUserId) {
  const btn = main.querySelector("#thanks"), uid = state.user.uid, ref = doc(db, "thankYouNotes", `${requestId}_${uid}`);
  const mine = await getDocs(query(collection(db, "thankYouNotes"), where("fromUserId", "==", uid), where("requestId", "==", requestId))).catch(() => null);
  if (!btn.isConnected || !mine || mine.size) return;
  btn.hidden = false;
  btn.onclick = async () => {
    const f = await askDialog(`<h2>Send a thank-you note</h2><p class="muted">It appears on their profile, where other members can read it.</p><label class="field"><span>Your note</span><textarea name="message" rows="3" maxlength="300" required></textarea></label>`, { ok: "Send" });
    const message = String(f?.get("message") || "").trim();
    if (!message) return;
    setDoc(ref, { requestId, fromUserId: uid, fromName: displayName(state.profile).slice(0, 100), toUserId, message, createdAt: serverTimestamp() }).then(() => { btn.remove(); toast("Thank-you note sent.", "ok"); }).catch(e => toast(friendlyError(e), "err"));
  };
}
async function reportRequest(id, d) {
  const f = await askDialog(`<h2>Report this request</h2><p class="muted">Your report goes to the SayVah team. We don't tell the person who reported them.</p><label class="field"><span>Reason</span><select name="reason">${["Unsafe or not allowed", "Spam or fake", "Offensive", "Asking for money", "Other"].map(r => `<option>${r}</option>`).join("")}</select></label><label class="field"><span>Details <small class="muted">(optional)</small></span><textarea name="details" rows="3" maxlength="1000"></textarea></label>`, { ok: "Send report" });
  if (!f) return;
  addDoc(collection(db, "reports"), { type: "request", requestId: id, chatTitle: d.title || "Seva request", reporterId: state.user.uid, reportedUserId: d.requesterId, reason: f.get("reason"), details: String(f.get("details") || "").trim(), status: "open", createdAt: serverTimestamp() })
    .then(() => toast("Thank you. The SayVah team will review this.", "ok")).catch(e => toast(friendlyError(e), "err"));
}
// Mirrors SafetyService. The website never asks for location, so alerts from here don't include one.
async function safety(type, requestId) {
  let note = "";
  if (type === "help") {
    const f = await askDialog(`<h2>Alert the SayVah team?</h2><p><b>If anyone is in danger, call <a href="tel:999">999</a> first.</b></p><p class="muted">This tells SayVah admins you need help with this Seva. They may not see it straight away, and it doesn't share your location.</p><label class="field"><span>What's wrong? <small class="muted">(optional)</small></span><textarea name="note" rows="2" maxlength="500"></textarea></label>`, { ok: "Send alert", danger: true });
    if (!f) return;
    note = String(f.get("note") || "").trim();
  }
  addDoc(collection(db, "safety_alerts"), { userId: state.user.uid, type, status: type === "help" ? "open" : "closed", requestId, ...(note ? { note } : {}), createdAt: serverTimestamp() })
    .then(() => toast(type === "help" ? "Alert sent to SayVah admins. In danger? Call 999." : "Thanks, we've noted that you're safe.", "ok")).catch(e => toast(friendlyError(e), "err"));
}

/* ---------- Offering, completing and asking ---------- */
// Mirrors SevaRequestsScreen.acceptRequest in the app.
async function offerHelp(event, requestId, shown, slots) {
  event.preventDefault();
  const form = event.currentTarget;
  const msg = form.querySelector("#offer-msg");
  const button = form.querySelector("button[type=submit]");
  const slot = slots.find(s => s.id === form.querySelector("input[name=slot]:checked")?.value);
  if (!slot) { msg.textContent = "Pick a time first."; return; }
  if (!await confirmDialog("Offer to help?", `"${shown.title || "This request"}" on ${formatRange(slot.startAt, slot.endAt)}. An admin checks the connection before you can chat.`, { ok: "Offer to help" })) return;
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
      if (!canTakePartIn(data.serviceType, helperSnap.data() || {})) throw new Error(isOnline(data.serviceType) ? "Finish joining before offering help." : "In-person Seva is for Verified Members. Get verified from your Membership page.");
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

export function viewNewRequest(main) {
  setTitle("Request Seva");
  const p = state.profile || {};
  const verified = isActiveMember(p);
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(10, 0, 0, 0);
  main.innerHTML = `
    <div class="page">
      ${pageHead({ title: "Request Seva", lead: "Tell people what you need and when. Your exact address is only shared with the helper an admin approves.", back: ["seva", "Seva"] })}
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
          <button type="button" class="btn btn-line btn-small" id="add-slot">${icon("add")} Add another time</button>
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
  if (!await confirmDialog("Post this request?", `Signed-in members will see "${title}", your description,${file ? " photo," : ""} ${area} and your suggested times.${inPerson ? " Your exact address stays private until an admin approves a helper." : ""}`, { ok: "Post request" })) return;

  button.disabled = true; button.textContent = "Posting…";
  try {
    const uid = state.user.uid;
    if (!inPerson && !await ensureJoined()) { button.disabled = false; button.textContent = "Post request"; return; }
    const fresh = (await getDoc(doc(db, "users", uid))).data() || {};
    if (!canTakePartIn(serviceType, fresh)) throw new Error(inPerson ? "In-person Seva is for Verified Members. Get verified from your Membership page, or ask for online help." : "Finish joining before you ask for help.");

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
