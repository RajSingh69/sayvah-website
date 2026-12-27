// Community posts: feed, questions, knowledge, activities, events and needs, plus groups, offers
// and resources. Same collections and fields as seva_app community_service.dart.
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, query, where, limit, orderBy, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { ref as storageRef, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-storage.js";
import {
  db, storage, state, escapeHtml, icon, toDate, ago, friendlyDay, shortDate, formatTime, dateBlock, listen, clearView, toast, friendlyError, toLocalInput,
  enc, go, setTitle, loading, emptyState, pageHead, askDialog, confirmDialog, ensureMember, flag, areaName, myAreaId, areaOptions, settingsReady,
  imageUrl, safeUrl, personLink, reportContent
} from "./core.js";
import { sevaEventFrom, eventWhen } from "./group.js";

export const KIND_FLAG = { post: "feedEnabled", discussion: "discussionsEnabled", activity: "activitiesEnabled", event: "eventsEnabled", need: "needsEnabled" };
const INTEREST = { activity: "Count me in", event: "I'm interested", need: "I can help" };
const REACTIONS = { like: ["\u{1F44D}", "Like"], love: ["\u2764\uFE0F", "Love"], pray: ["\u{1F64F}", "Waheguru"], clap: ["\u{1F44F}", "Well done"] };
const OFFER_CATEGORIES = ["Teaching a skill", "Lifts & transport", "Shopping & errands", "Tech help", "Company & a chat", "Language & forms", "Practical jobs", "Cooking & food", "Other"];

// Each thing someone can share. kind and category match the app's composer presets.
export const PRESETS = {
  question: { kind: "discussion", category: "question", icon: "help", tone: "teal", title: "Ask a question", heading: "Ask the Sangat", why: "Someone out there has been through it. Ask anything, big or small.", field: "Your question", hint: "e.g. Where can I learn Gurmukhi near Slough?", body: "More detail (optional)", submit: "Ask the Sangat" },
  knowledge: { kind: "post", category: "knowledge", icon: "lightbulb", tone: "blue", title: "Share knowledge or a video", heading: "Share knowledge", why: "Five minutes writing down what you know could save someone hours.", field: "What are you sharing?", hint: "e.g. 5 tips for your first job interview", body: "Tell people about it", link: "Link to a video, article or resource (optional)", photo: true, submit: "Share it" },
  photo: { kind: "post", icon: "photo_camera", tone: "blue", title: "Share a photo", heading: "Share a photo", why: "A moment from Seva, langar or your local area.", field: "Title", hint: "e.g. Saturday litter pick, 14 of us!", body: "Say something about it (optional)", photo: true, photoFirst: true, submit: "Share" },
  business: { kind: "post", category: "business", icon: "storefront", tone: "pink", title: "Recommend a business", heading: "Recommend a business", why: "Point people to someone good, and support a local business too.", field: "Business and what they do", hint: "e.g. Brilliant local plumber, fair prices", body: "Why do you recommend them?", link: "Website (optional)", venue: "Business area or public address", contact: "business", photo: true, submit: "Recommend" },
  activity: { kind: "activity", icon: "directions_run", tone: "violet", title: "Come Join Me", heading: "Come Join Me", why: "Going for a walk, to the gym or to the Gurdwara? Take someone with you.", field: "What are you doing?", hint: "e.g. Walk round the park, all welcome", body: "Anything people should know", timed: true, venue: "Where (a public place)", submit: "Invite people" },
  event: { kind: "event", icon: "event", tone: "violet", title: "Add an event", heading: "Add an event", why: "Know of something real coming up? Put it where people will see it.", field: "Event name", hint: "e.g. Kirtan evening", body: "What's happening?", timed: true, venue: "Where (a public place)", organiser: true, link: "Event or booking link (optional)", contact: "organiser", submit: "Add event" },
  need: { kind: "need", icon: "emoji_objects", tone: "violet", title: "Suggest a community need", heading: "Suggest a community need", why: "Is something missing locally? Suggest it and talk it through.", field: "What does your area need?", hint: "e.g. A warm space for elders on weekday mornings", body: "Why would it help?", submit: "Suggest it" },
  discussion: { kind: "discussion", icon: "forum", tone: "teal", title: "Start a discussion", heading: "Start a discussion", why: "Share some news or get a conversation going.", field: "Title", hint: "", body: "What's on your mind?", submit: "Post" }
};

const byNewest = (a, b) => (toDate(b.createdAt) || 4e12) - (toDate(a.createdAt) || 4e12);
export const byStart = (a, b) => (toDate(a.startAt) || 4e12) - (toDate(b.startAt) || 4e12);
export const isQuestion = p => p.kind === "discussion" && (p.category === "question" || Number(p.commentCount || 0) === 0);
export const stillOn = p => !toDate(p.startAt) || toDate(p.startAt) >= Date.now() - 12 * 3600000;

// Published posts, without people this member has blocked.
export function listenPosts(filters, onItems, onError) {
  listen(query(collection(db, "communityPosts"), where("status", "==", "published"), ...filters, limit(200)), snap =>
    onItems(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => !state.blocked.has(p.authorId)).sort(byNewest)), onError);
}

export function postLabel(p) {
  if (p.official) return ["campaign", "gold", "SayVah update"];
  if (p.category === "business") return ["storefront", "pink", "Recommended business"];
  if (p.category === "knowledge") return ["lightbulb", "blue", "Knowledge"];
  return { discussion: p.category === "question" ? ["help", "teal", "Question"] : ["forum", "teal", "Discussion"], activity: ["directions_run", "violet", "Come Join Me"], event: ["event", "violet", "Event"], need: ["emoji_objects", "violet", "Community need"] }[p.kind]
    || (imageUrl(p) ? ["photo_camera", "blue", "Photo"] : ["chat_bubble", "blue", "Update"]);
}

export function postCard(p, { compact = false } = {}) {
  const [ic, tone, label] = postLabel(p);
  const start = toDate(p.startAt);
  const img = imageUrl(p);
  const n = Number(p.commentCount || 0);
  const answers = p.kind === "discussion" && p.category === "question";
  const counts = [
    `${n} ${answers ? (n === 1 ? "answer" : "answers") : n === 1 ? "comment" : "comments"}`,
    INTEREST[p.kind] ? `${Number(p.interestCount || 0)} ${p.kind === "need" ? "can help" : "going"}` : ""
  ].filter(Boolean);
  return `<article class="post ${img && !compact ? "has-img" : ""}">
    ${img && !compact ? `<a href="#/post/${enc(p.id)}" tabindex="-1" aria-hidden="true"><img class="post-img" src="${escapeHtml(img)}" alt="" loading="lazy" /></a>` : ""}
    <div class="post-body">
      <p class="kind tone-${tone}">${icon(ic)} ${label}${p.groupName ? ` in ${escapeHtml(p.groupName)}` : ""}</p>
      <h3><a class="cover" href="#/post/${enc(p.id)}">${escapeHtml(p.title)}</a></h3>
      ${start ? `<p class="post-when">${icon("schedule")} ${escapeHtml(friendlyDay(start))}${p.venue ? `, ${escapeHtml(p.venue)}` : ""}</p>` : ""}
      ${p.body && !compact ? `<p class="post-text">${escapeHtml(p.body)}</p>` : ""}
      <p class="meta"><span>${escapeHtml(p.authorName)}</span><span>${escapeHtml(p.scope === "area" && p.locationName ? p.locationName : "All of SayVah")}</span><span>${escapeHtml(ago(toDate(p.createdAt)))}</span></p>
      <p class="meta strong">${counts.map(c => `<span>${c}</span>`).join("")}</p>
    </div>
  </article>`;
}

export function questionRow(p) {
  const n = Number(p.commentCount || 0);
  return `<a class="q-row" href="#/post/${enc(p.id)}"><span class="badge-ic tone-teal">${icon("help")}</span>
    <span class="grow"><b>${escapeHtml(p.title)}</b><small>${n ? `${n} ${n === 1 ? "answer" : "answers"}` : "No answers yet"} · ${escapeHtml(p.authorName)}</small></span>
    <span class="go">${n ? "Read" : "Answer"} ${icon("chevron_right")}</span></a>`;
}

function areaFilter(id, selected) {
  return `<label class="inline-select"><span class="sr-only">Area</span><select id="${id}"><option value="">All of SayVah</option>${areaOptions(selected)}</select></label>`;
}

/* ---------- Lists ---------- */
// One list page for each kind, optionally filtered by area.
const LISTS = {
  discussions: { title: "Discussions", lead: "Questions, news and conversations from across SayVah.", kinds: ["discussion"], preset: "discussion", empty: "No discussions yet. Ask a question or share some news to get things going." },
  join: { title: "Come Join Me", lead: "Walks, games, gym sessions and Gurdwara visits. Meet in a public place and bring a friend if you like.", kinds: ["activity"], preset: "activity", empty: "Nothing planned yet. Going for a walk or a game? Invite others to join you." },
  needs: { title: "Community needs", lead: "What's missing locally, and who can help make it happen.", kinds: ["need"], preset: "need", empty: "No needs suggested yet. Is something missing locally? Suggest it and talk it through." },
  knowledge: { title: "Shared knowledge", lead: "Tips, videos and businesses the Sangat recommends.", kinds: ["post"], filter: p => ["knowledge", "business"].includes(p.category), preset: "knowledge", empty: "Nothing shared yet. Teach one thing you are good at." }
};
export function viewList(main, key) {
  const L = LISTS[key];
  setTitle(L.title);
  let items = null, area = "";
  main.innerHTML = `<div class="page">${pageHead({ title: L.title, lead: L.lead, back: key === "needs" || key === "knowledge" ? ["seva", "Seva"] : ["sangat", "Sangat"], actions: flag(KIND_FLAG[L.kinds[0]]) ? `<a class="btn btn-gold" href="#/create/${L.preset}">${icon("add")} ${PRESETS[L.preset].title}</a>` : "" })}
    <div class="toolbar">${areaFilter("l-area", "")}</div><div class="feed" id="l-items">${loading()}</div></div>`;
  const box = main.querySelector("#l-items");
  const draw = () => {
    if (!items) return;
    const rows = items.filter(p => (!L.filter || L.filter(p)) && (!area || p.locationId === area) && (L.kinds[0] !== "activity" || stillOn(p)));
    if (L.kinds[0] === "activity") rows.sort(byStart);
    box.innerHTML = rows.length ? rows.map(p => postCard(p)).join("") : emptyState(L.empty, `<a class="btn btn-surface" href="#/create/${L.preset}">${PRESETS[L.preset].title}</a>`);
  };
  main.querySelector("#l-area").onchange = e => { area = e.target.value; draw(); };
  listenPosts([where("kind", "==", L.kinds[0])], p => { items = p; draw(); }, () => { box.innerHTML = emptyState("This couldn't load. Refresh to try again."); });
}

export function viewQuestions(main) {
  setTitle("Answer a question");
  main.innerHTML = `<div class="page">${pageHead({ title: "Answer a question", lead: "Your experience could help someone today. Unanswered questions come first.", back: ["seva", "Seva"], actions: `<a class="btn btn-gold" href="#/create/question">${icon("add")} Ask a question</a>` })}
    <div class="cols"><div class="stack-lg"><section class="panel flush" id="q-list">${loading()}</section></div>
    <aside class="stack-lg"><section class="panel tone-panel teal"><h2>Want an official answer?</h2><p>Questions about SayVah itself are answered by the SayVah team.</p><a class="btn btn-surface" href="#/ask-sayvah">Ask SayVah</a></section>
    <section class="panel"><h2>Answering well</h2><ul class="plain"><li>Say what you know, and what you don't.</li><li>Point to a trusted source if there is one.</li><li>For medical, legal or money worries, suggest a professional.</li></ul></section></aside></div></div>`;
  const box = main.querySelector("#q-list");
  listenPosts([where("kind", "==", "discussion")], items => {
    items.sort((a, b) => Number(a.commentCount || 0) - Number(b.commentCount || 0));
    box.innerHTML = items.length ? items.map(questionRow).join("") : emptyState("No questions yet.", `<a class="btn btn-surface" href="#/create/question">Ask the first one</a>`);
  }, () => { box.innerHTML = emptyState("Questions couldn't load. Refresh to try again."); });
}

export function feedInto(box, { limitTo = 60, area = () => "" } = {}) {
  let items = null;
  const draw = () => {
    if (!items) return;
    const rows = items.filter(p => !area() || p.locationId === area()).sort((a, b) => (b.official === true) - (a.official === true) || byNewest(a, b)).slice(0, limitTo);
    box.innerHTML = rows.length ? rows.map(p => postCard(p)).join("") : emptyState("The feed is quiet. Share some news, a photo from Seva, or start a conversation.", `<a class="btn btn-surface" href="#/create">Create something</a>`);
  };
  listenPosts([], p => { items = p; draw(); }, () => { box.innerHTML = emptyState("The feed couldn't load. Refresh to try again."); });
  return draw;
}

/* ---------- What's On ---------- */
export function viewWhatsOn(main) {
  setTitle("What's On");
  main.innerHTML = `<div class="page">${pageHead({ title: "What's On", lead: "Events, activities and Group Seva, soonest first.", back: ["sangat", "Sangat"], actions: `<a class="btn btn-gold" href="#/create/event">${icon("add")} Add an event</a>` })}
    <div class="toolbar"><div class="chips" role="group" aria-label="Show">${[["", "Everything"], ["event", "Events"], ["activity", "Come Join Me"], ["group", "Group Seva"]].map(([v, l], i) => `<button class="chip ${i ? "" : "active"}" data-k="${v}" aria-pressed="${!i}">${l}</button>`).join("")}</div>${areaFilter("w-area", "")}</div>
    <div class="agenda" id="w-list">${loading()}</div></div>`;
  let kind = "", area = "", posts = null, groups = null;
  const box = main.querySelector("#w-list");
  const draw = () => {
    if (!posts || !groups) return;
    const rows = [
      ...posts.filter(p => p.kind === "event" || p.kind === "activity").filter(p => toDate(p.startAt) && stillOn(p) && (!area || p.locationId === area))
        .map(p => ({ kind: p.kind, at: toDate(p.startAt), href: `#/post/${enc(p.id)}`, title: p.title, sub: [postLabel(p)[2], p.venue, p.scope === "area" ? p.locationName : ""] })),
      ...groups.filter(e => !area || e.area.toLowerCase() === areaName(area).toLowerCase())
        .map(e => ({ kind: "group", at: e.startAt, href: `#/group/${enc(e.id)}`, title: e.title, sub: ["Group Seva", e.gurdwaraName, `${Math.max(0, e.totalCapacity - e.totalSignedUp)} places left`] }))
    ].filter(r => !kind || r.kind === kind).sort((a, b) => a.at - b.at);
    let month = "";
    box.innerHTML = rows.length ? rows.map(r => {
      const m = r.at.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
      const head = m !== month ? `<h2 class="agenda-month">${escapeHtml(m)}</h2>` : ""; month = m;
      return `${head}<a class="agenda-row" href="${r.href}">${dateBlock(r.at)}<span class="grow"><b>${escapeHtml(r.title)}</b><small>${escapeHtml(formatTime(r.at))} · ${escapeHtml(r.sub.filter(Boolean).join(" · "))}</small></span>${icon("chevron_right")}</a>`;
    }).join("") : emptyState("No upcoming events yet. Know of a real one? Add it.", `<a class="btn btn-surface" href="#/create/event">Add an event</a>`);
  };
  main.querySelectorAll("[data-k]").forEach(b => b.onclick = () => { kind = b.dataset.k; main.querySelectorAll("[data-k]").forEach(x => { x.classList.toggle("active", x === b); x.setAttribute("aria-pressed", x === b); }); draw(); });
  main.querySelector("#w-area").onchange = e => { area = e.target.value; draw(); };
  const fail = () => { box.innerHTML = emptyState("What's On couldn't load. Refresh to try again."); };
  listenPosts([where("kind", "in", ["event", "activity"])], p => { posts = p; draw(); }, fail);
  listenGroupSeva(e => { groups = e; draw(); }, () => { groups = []; draw(); });
}
export function listenGroupSeva(onItems, onError) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  listen(query(collection(db, "sevaEvents"), where("startAt", ">=", Timestamp.fromDate(today)), orderBy("startAt"), limit(50)), snap =>
    onItems(snap.docs.map(d => sevaEventFrom(d.id, d.data())).filter(e => e.status === "published" && e.endAt > new Date())), onError);
}

/* ---------- Composer ---------- */
export async function viewCompose(main, key, groupId = "") {
  const P = PRESETS[key];
  setTitle(P.heading);
  main.innerHTML = `<div class="page">${loading("Opening…")}</div>`;
  const here = location.hash;
  const me = await ensureMember();
  if (location.hash !== here) return;
  if (!me) { main.innerHTML = `<div class="page">${pageHead({ title: P.heading, lead: P.why, back: ["create", "Create"] })}${emptyState("You need to finish joining before you can post.", `<button class="btn btn-gold" id="again">Continue</button>`)}</div>`; main.querySelector("#again").onclick = () => viewCompose(main, key, groupId); return; }
  await settingsReady;
  if (location.hash !== here) return;
  if (!flag(KIND_FLAG[P.kind])) { main.innerHTML = `<div class="page">${pageHead({ title: P.heading, back: ["create", "Create"] })}${emptyState("The SayVah team has paused this for now. Please try again later.")}</div>`; return; }
  let group = null;
  if (groupId) { const g = await getDoc(doc(db, "communityGroups", groupId)).catch(() => null); if (g?.exists()) group = { id: g.id, name: g.data().name || g.id }; }
  const staff = state.profile?.role === "admin" || state.profile?.isTempleAdmin === true;
  const soon = new Date(); soon.setDate(soon.getDate() + 1); soon.setHours(18, 0, 0, 0);
  const photoField = `<label class="field"><span>Photo <small class="muted">${P.photoFirst ? "(under 5 MB)" : "(optional, under 5 MB)"}</small></span>
      <span class="photo-drop"><input type="file" name="photo" accept="image/*" ${P.photoFirst ? "required" : ""} /><span class="photo-preview"></span></span>
      <small class="muted">Only share photos you have permission to share. No photos of children without a parent's consent.</small></label>`;
  main.innerHTML = `<div class="page">${pageHead({ title: P.heading + (group ? ` in ${group.name}` : ""), lead: escapeHtml(P.why), back: group ? [`groups/${group.id}`, group.name] : ["create", "Create"] })}
    <div class="cols form-cols"><form class="panel form" id="c-form" novalidate>
      ${P.photoFirst ? photoField : ""}
      <label class="field"><span>${P.field}</span><input name="title" maxlength="120" required placeholder="${escapeHtml(P.hint)}" /></label>
      <label class="field"><span>${P.body}</span><textarea name="body" rows="5" maxlength="4000"></textarea></label>
      ${P.timed ? `<label class="field"><span>Date and time</span><input type="datetime-local" name="startAt" required value="${toLocalInput(soon)}" /></label>` : ""}
      ${P.venue ? `<label class="field"><span>${P.venue}</span><input name="venue" maxlength="200" /></label>` : ""}
      ${P.organiser ? `<label class="field"><span>Organiser</span><input name="organiser" maxlength="120" placeholder="e.g. your Gurdwara or group" /></label>` : ""}
      ${P.link ? `<label class="field"><span>${P.link}</span><input name="externalUrl" type="url" inputmode="url" maxlength="500" placeholder="https://" /></label>` : ""}
      ${P.photo && !P.photoFirst ? photoField : ""}
      ${P.contact ? `<fieldset class="field"><legend>Public contact <small class="muted">(optional)</small></legend>
        <div class="grid2"><input name="contactEmail" type="email" maxlength="200" placeholder="${P.contact === "business" ? "Business" : "Organiser"} email" aria-label="Contact email" /><input name="contactPhone" type="tel" maxlength="40" placeholder="${P.contact === "business" ? "Business" : "Organiser"} phone" aria-label="Contact phone" /></div>
        <label class="check"><input type="checkbox" name="consent" /><span>${P.contact === "business" ? "These are the business's publicly listed contact details" : "I'm authorised to share these organiser contacts publicly"}</span></label></fieldset>` : ""}
      ${group ? "" : `<label class="field"><span>Who is this for?</span><select name="area"><option value="">All of SayVah</option>${flag("areaDiscussionsEnabled") ? areaOptions(myAreaId()) : ""}</select></label>`}
      <p class="form-msg" id="c-msg" role="alert"></p>
      <div class="row end"><a class="btn btn-line" href="#/${group ? `groups/${enc(group.id)}` : "create"}">Cancel</a><button class="btn btn-gold" type="submit">${P.submit}</button></div>
    </form>
    <aside class="stack-lg"><section class="panel quiet"><h2>Before you post</h2><ul class="plain">
      <li>Posts are public. Anyone can read them, even without an account.</li>
      <li>Leave out phone numbers, home addresses and anyone else's details.</li>
      ${P.timed ? `<li>Meet in a public place and tell someone where you're going.</li>` : ""}
      ${P.contact === "business" ? `<li>Only recommend businesses you know. Say so if it's yours or a relative's.</li><li>A recommendation is a member's own view. SayVah doesn't check businesses.</li>` : ""}
      ${P.kind === "event" && !staff ? `<li>A SayVah admin checks your event before it appears.</li>` : ""}
      <li>You can delete your post at any time.</li></ul></section></aside></div></div>`;
  const form = main.querySelector("#c-form");
  form.photo?.addEventListener("change", () => {
    const box = form.querySelector(".photo-preview"); box.innerHTML = "";
    if (form.photo.files[0]) { const img = new Image(); img.src = URL.createObjectURL(form.photo.files[0]); img.alt = "Your chosen photo"; box.append(img); }
  });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const msg = main.querySelector("#c-msg"), btn = form.querySelector("[type=submit]");
    const val = n => String(form[n]?.value || "").trim();
    const fail = (text, field) => { msg.textContent = text; form[field]?.focus(); };
    msg.textContent = "";
    const photo = form.photo?.files[0], area = val("area"), start = P.timed ? new Date(val("startAt")) : null;
    if (P.photoFirst && !photo) return fail("Choose a photo to share.", "photo");
    if (!val("title")) return fail("Please add a title.", "title");
    if (start && isNaN(start)) return fail("Please choose a date and time.", "startAt");
    if (start && start <= new Date()) return fail("Please choose a time in the future.", "startAt");
    if (val("externalUrl") && !/^https:\/\/.+/i.test(val("externalUrl"))) return fail("Links must start with https://", "externalUrl");
    if (val("contactEmail") && !form.contactEmail.checkValidity()) return fail("Please enter a valid email.", "contactEmail");
    if ((val("contactEmail") || val("contactPhone")) && !form.consent.checked) return fail("Please confirm these contact details can be shared publicly.", "consent");
    if (photo && !photo.type.startsWith("image/")) return fail("Please choose an image file.", "photo");
    if (photo && photo.size >= 5 * 1024 * 1024) return fail("Please choose a photo under 5 MB.", "photo");
    btn.disabled = true; btn.textContent = "Posting…";
    try {
      let image = "";
      if (photo) {
        const ref = storageRef(storage, `community_images/${me.uid}/${Date.now()}.jpg`);
        await uploadBytes(ref, photo, { contentType: photo.type });
        image = await getDownloadURL(ref);
      }
      const data = {
        kind: P.kind, title: val("title"), body: val("body"), scope: area ? "area" : "all",
        ...(area ? { locationId: area, locationName: areaName(area) } : {}),
        authorId: me.uid, authorName: me.name, status: P.kind === "event" && !staff ? "pending" : "published",
        ...(P.category ? { category: P.category } : {}), ...(start ? { startAt: Timestamp.fromDate(start) } : {}),
        ...(val("venue") ? { venue: val("venue") } : {}), ...(val("organiser") ? { organiser: val("organiser") } : {}),
        ...(val("externalUrl") ? { externalUrl: val("externalUrl") } : {}),
        ...(val("contactEmail") ? { contactEmail: val("contactEmail") } : {}), ...(val("contactPhone") ? { contactPhone: val("contactPhone") } : {}),
        ...(val("contactEmail") || val("contactPhone") ? { contactEmailConsent: true } : {}),
        ...(image ? { imageUrl: image } : {}), ...(group ? { groupId: group.id, groupName: group.name } : {}),
        commentCount: 0, interestCount: 0, createdAt: serverTimestamp()
      };
      const ref = await addDoc(collection(db, "communityPosts"), data);
      toast(data.status === "pending" ? "Thank you. Your event will appear once an admin approves it." : "Posted. Thank you for sharing.", "ok");
      go(`post/${ref.id}`);
    } catch (err) { msg.textContent = friendlyError(err); btn.disabled = false; btn.textContent = P.submit; }
  });
}

/* ---------- One post ---------- */
export function viewPost(main, id) {
  setTitle("Post");
  main.innerHTML = `<div class="page">${loading()}</div>`;
  const uid = state.user?.uid;
  let drawn = "", replyTo = null;
  listen(doc(db, "communityPosts", id), snap => {
    if (!snap.exists()) { main.innerHTML = `<div class="page">${emptyState("This post is no longer available.", `<a class="btn btn-surface" href="#/sangat/feed">Go to the feed</a>`)}</div>`; return; }
    const p = { id: snap.id, ...snap.data() };
    // Counts change often; only redraw the page when the post itself changes, so a half-written comment survives.
    const key = JSON.stringify([p.title, p.body, p.status, p.imageUrl, p.venue, toDate(p.startAt)?.getTime()]);
    if (key === drawn) return;
    drawn = key;
    const mine = uid === p.authorId, live = p.status === "published", start = toDate(p.startAt), link = safeUrl(p.externalUrl), img = imageUrl(p);
    const [ic, tone, label] = postLabel(p);
    const question = p.kind === "discussion" && p.category === "question";
    setTitle(p.title);
    const back = p.groupId ? [`groups/${p.groupId}`, p.groupName || "Group"] : question ? ["questions", "Questions"] : { discussion: ["discussions", "Discussions"], activity: ["join", "Come Join Me"], event: ["whatson", "What's On"], need: ["needs", "Community needs"] }[p.kind] || ["sangat/feed", "Feed"];
    main.innerHTML = `<div class="page"><a class="back" href="#/${back[0]}">${icon("arrow_back")} ${escapeHtml(back[1])}</a>
      <div class="cols"><div class="stack-lg">
        <article class="panel post-full">
          <p class="kind tone-${tone}">${icon(ic)} ${label}</p>
          ${live ? "" : `<p class="notice notice-warn">${p.status === "pending" ? "Waiting for a SayVah admin to approve this event." : p.status === "closed" ? "This post is closed." : "This post is hidden from the community."}</p>`}
          <h1>${escapeHtml(p.title)}</h1>
          <p class="meta"><span>${personLink(p.authorId, p.authorName)}</span><span>${escapeHtml(p.scope === "area" && p.locationName ? p.locationName : "All of SayVah")}</span><span>${escapeHtml(ago(toDate(p.createdAt)))}</span></p>
          ${img ? `<img class="post-photo" src="${escapeHtml(img)}" alt="Photo shared with this post" />` : ""}
          ${p.body ? `<p class="post-long">${escapeHtml(p.body)}</p>` : ""}
          <div class="reactions" id="reactions"></div>
        </article>
        <section class="panel"><h2 id="c-count">${question ? "Answers" : "Comments"}</h2><div class="comments" id="comments">${loading()}</div>
          ${live ? `<form class="reply-form" id="c-form"><p class="replying" id="replying" hidden></p><textarea name="body" rows="3" maxlength="2000" placeholder="${question ? "Share what you know" : "Write a comment"}" aria-label="${question ? "Your answer" : "Your comment"}"></textarea><div class="row end"><button class="btn btn-gold" type="submit">${question ? "Post answer" : "Post comment"}</button></div></form>` : ""}</section>
      </div>
      <aside class="stack-lg">
        ${start || p.venue || p.organiser || link || p.contactEmail || p.contactPhone || INTEREST[p.kind] ? `<section class="panel side-facts">
          ${start ? `<div class="fact">${dateBlock(start)}<div><b>${escapeHtml(shortDate(start))}</b><small>${escapeHtml(formatTime(start))}</small></div></div>` : ""}
          ${p.venue ? `<div class="fact">${icon("place")}<div>${escapeHtml(p.venue)}</div></div>` : ""}
          ${p.organiser ? `<div class="fact">${icon("groups")}<div>Organised by ${escapeHtml(p.organiser)}</div></div>` : ""}
          ${p.contactEmail ? `<div class="fact">${icon("mail")}<a href="mailto:${escapeHtml(p.contactEmail)}">${escapeHtml(p.contactEmail)}</a></div>` : ""}
          ${p.contactPhone ? `<div class="fact">${icon("call")}<a href="tel:${escapeHtml(String(p.contactPhone).replace(/[^\d+]/g, ""))}">${escapeHtml(p.contactPhone)}</a></div>` : ""}
          ${link ? `<a class="btn btn-surface btn-block" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer nofollow">${icon("open_in_new")} ${p.category === "business" ? "Visit website" : "Open link"}</a>` : ""}
          ${INTEREST[p.kind] && live && !mine ? `<button class="btn btn-gold btn-block" id="interest">${INTEREST[p.kind]}</button>` : ""}
          <div id="going"></div></section>` : ""}
        <section class="panel quiet"><div class="stack">
          <button class="link-button" id="share">${icon("share")} Share</button>
          ${mine ? `${live ? `<button class="link-button" id="close">${icon("lock")} Close to new replies</button>` : ""}<button class="link-button danger" id="delete">${icon("delete")} Delete</button>` : `<button class="link-button" id="report">${icon("flag")} Report this</button>`}</div>
          ${p.kind === "activity" || p.kind === "event" ? `<p class="small muted">Meeting people? Meet in a public place, tell someone where you are going, and never share your home address in public posts. SayVah doesn't run or supervise members' activities.</p>` : p.category === "business" ? `<p class="small muted">This is a member's own recommendation. SayVah doesn't check or endorse businesses.</p>` : ""}</section>
      </aside></div></div>`;
    main.querySelector("#share").onclick = () => share(`post/${id}`, p.title);
    main.querySelector("#report")?.addEventListener("click", () => reportContent(`communityPosts/${id}`, p.title, p.authorId));
    main.querySelector("#close")?.addEventListener("click", async () => { if (await confirmDialog("Close this post?", "People can still read it but can't reply.", { ok: "Close" })) updateDoc(snap.ref, { status: "closed", updatedAt: serverTimestamp() }).catch(e => toast(friendlyError(e), "err")); });
    main.querySelector("#delete")?.addEventListener("click", async () => {
      if (!await confirmDialog("Delete this post?", "It will be removed for everyone. This can't be undone.", { ok: "Delete", danger: true })) return;
      try { clearView(); await deleteDoc(snap.ref); toast("Deleted.", "ok"); go(back[0]); } catch (e) { toast(friendlyError(e), "err"); }
    });
    if (INTEREST[p.kind]) bindInterest(main, `communityPosts/${id}`, mine, { label: INTEREST[p.kind], room: ["activity", "event"].includes(p.kind) ? id : "" });
    if (live) reactions(main, id);
    comments(main, p, question);
    main.querySelector("#c-form")?.addEventListener("submit", async e => {
      e.preventDefault();
      const form = e.currentTarget, body = form.body.value.trim(), btn = form.querySelector("[type=submit]");
      if (!body) { form.body.focus(); return; }
      const me = await ensureMember();
      if (!me) return;
      btn.disabled = true;
      try { await addDoc(collection(db, `communityPosts/${id}/comments`), { authorId: me.uid, authorName: me.name, body, parentCommentId: replyTo?.id || null, status: "published", createdAt: serverTimestamp() }); form.reset(); setReply(null); }
      catch (err) { toast(friendlyError(err), "err"); }
      btn.disabled = false;
    });
  }, () => { main.innerHTML = `<div class="page">${emptyState("This post isn't available. It may have been removed or be waiting for approval.", `<a class="btn btn-surface" href="#/sangat/feed">Go to the feed</a>`)}</div>`; });

  function setReply(c) {
    replyTo = c;
    const el = main.querySelector("#replying");
    if (!el) return;
    el.hidden = !c;
    el.innerHTML = c ? `Replying to ${escapeHtml(c.authorName)} <button type="button" class="link-button">Cancel</button>` : "";
    if (c) { el.querySelector("button").onclick = () => setReply(null); main.querySelector("#c-form textarea").focus(); }
  }
  function comments(scope, p, question) {
    const box = scope.querySelector("#comments");
    listen(collection(db, `communityPosts/${id}/comments`), snap => {
      const all = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => c.status === "published" && !state.blocked.has(c.authorId))
        .sort((a, b) => (toDate(a.createdAt) || 4e12) - (toDate(b.createdAt) || 4e12));
      const render = (c, reply) => `<div class="comment ${reply ? "reply" : ""}"><p class="meta"><b>${personLink(c.authorId, c.authorName)}</b><span>${escapeHtml(ago(toDate(c.createdAt)))}</span></p><p class="comment-text">${escapeHtml(c.body)}</p>
        <div class="row">${!reply && p.status === "published" ? `<button class="link-button" data-reply="${escapeHtml(c.id)}">Reply</button>` : ""}${uid === c.authorId ? `<button class="link-button" data-del="${escapeHtml(c.id)}">Delete</button>` : `<button class="link-button" data-rep="${escapeHtml(c.id)}">Report</button>`}</div></div>`;
      const top = all.filter(c => !c.parentCommentId || !all.some(x => x.id === c.parentCommentId));
      box.innerHTML = top.length ? top.map(c => render(c) + all.filter(r => r.parentCommentId === c.id).map(r => render(r, true)).join("")).join("") : `<p class="muted">${question ? "No answers yet. Could you help?" : "No comments yet. Be the first to reply."}</p>`;
      box.querySelectorAll("[data-reply]").forEach(b => b.onclick = () => setReply(all.find(c => c.id === b.dataset.reply)));
      box.querySelectorAll("[data-del]").forEach(b => b.onclick = () => deleteDoc(doc(db, `communityPosts/${id}/comments/${b.dataset.del}`)).catch(e => toast(friendlyError(e), "err")));
      box.querySelectorAll("[data-rep]").forEach(b => b.onclick = () => { const c = all.find(x => x.id === b.dataset.rep); reportContent(`communityPosts/${id}/comments/${c.id}`, `Comment on "${p.title}"`, c.authorId); });
    }, () => { box.innerHTML = `<p class="muted">Comments couldn't load.</p>`; });
  }
}

function reactions(scope, postId) {
  const box = scope.querySelector("#reactions"), uid = state.user?.uid;
  listen(collection(db, `communityPosts/${postId}/reactions`), snap => {
    const counts = {}; let mine = null;
    snap.docs.forEach(d => { const t = d.data().type || "like"; counts[t] = (counts[t] || 0) + 1; if (d.id === uid) mine = t; });
    box.innerHTML = Object.entries(REACTIONS).map(([t, [e, l]]) => `<button class="reaction ${mine === t ? "active" : ""}" data-r="${t}" aria-pressed="${mine === t}" aria-label="${l}, ${counts[t] || 0}">${e}${counts[t] ? ` <b>${counts[t]}</b>` : ""}</button>`).join("");
    box.querySelectorAll("[data-r]").forEach(b => b.onclick = async () => {
      const me = await ensureMember();
      if (!me) return;
      const ref = doc(db, `communityPosts/${postId}/reactions/${me.uid}`);
      try { if (mine === b.dataset.r) await deleteDoc(ref); else await setDoc(ref, { userId: me.uid, type: b.dataset.r, createdAt: serverTimestamp() }); } catch (e) { toast(friendlyError(e), "err"); }
    });
  }, () => { box.innerHTML = ""; });
}

// "Count me in" and similar. The organiser sees names; for activities and events so do people who joined,
// and they share a group chat (rules: joinedPost).
function bindInterest(scope, parentPath, mine, { label, room = "", withMessage = false }) {
  const btn = scope.querySelector("#interest"), box = scope.querySelector("#going"), uid = state.user?.uid;
  let joined = false;
  const watchNames = () => listen(collection(db, `${parentPath}/interests`), s => {
    const names = s.docs.map(d => `<li>${personLink(d.id, d.data().userName)}${mine && d.data().message ? `<small>“${escapeHtml(d.data().message)}”</small>` : ""}</li>`).join("");
    box.innerHTML = `${s.size ? `<h3 class="h-small">${room ? "Going" : "Interested"} (${s.size})</h3><ul class="names">${names}</ul>` : mine ? `<p class="muted small">No one has responded yet.</p>` : ""}
      ${room && (mine || joined) ? `<a class="btn btn-surface btn-block" href="#/chats/${enc(`room:activity_${room}`)}">${icon("forum")} Group chat</a>` : ""}`;
  }, () => { box.innerHTML = ""; });
  if (mine) watchNames();
  if (!btn) return;
  btn.onclick = async () => {
    const me = await ensureMember();
    if (!me) return;
    const ref = doc(db, `${parentPath}/interests/${me.uid}`);
    try {
      if (joined) { await deleteDoc(ref); return; }
      let message = "";
      if (withMessage) {
        const f = await askDialog(`<h2>Say hello</h2><label class="field"><span>Short message <small class="muted">(optional, no phone numbers please)</small></span><textarea name="message" rows="3" maxlength="500"></textarea></label>`, { ok: "Send" });
        if (!f) return;
        message = String(f.get("message") || "").trim();
      }
      await setDoc(ref, { userId: me.uid, userName: me.name, ...(withMessage ? { message } : {}), createdAt: serverTimestamp() });
      toast(withMessage ? "Sent. They can see you're interested." : "You're in. The organiser can see your name.", "ok");
    } catch (e) { toast(friendlyError(e), "err"); }
  };
  if (uid) {
    let watching = false;
    listen(doc(db, `${parentPath}/interests/${uid}`), s => {
      joined = s.exists();
      btn.textContent = joined ? "You're in. Undo?" : label;
      btn.classList.toggle("btn-gold", !joined); btn.classList.toggle("btn-surface", joined);
      if (joined && room && !watching) { watching = true; watchNames(); } else if (!joined && !mine) box.innerHTML = "";
      if (!joined) watching = false;
    }, () => {});
  }
}

export async function share(path, title) {
  const url = `https://sayvah.co.uk/app/#/${path}`;
  try { if (navigator.share) await navigator.share({ title, url }); else { await navigator.clipboard.writeText(url); toast("Link copied.", "ok"); } } catch { /* they closed the share sheet */ }
}

/* ---------- Interest groups ---------- */
export function groupsInto(box) {
  listen(collection(db, "communityGroups"), snap => {
    const rows = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    box.innerHTML = rows.length ? rows.map(g => `<a class="group-card" href="#/groups/${enc(g.id)}"><span class="badge-ic tone-pink">${icon({ fitness: "fitness_center", sports: "sports_soccer", sikhi: "menu_book", technology: "devices", careers: "work", volunteering: "volunteer_activism" }[g.id] || "groups")}</span><span class="grow"><b>${escapeHtml(g.name || g.id)}</b><small>${escapeHtml(g.description || "")}</small></span></a>`).join("")
      : emptyState("No groups yet. The SayVah team will add them soon.");
  }, () => { box.innerHTML = emptyState("Groups couldn't load. Refresh to try again."); });
}
export function viewGroup(main, id) {
  setTitle("Group");
  main.innerHTML = `<div class="page"><div id="g-head">${loading()}</div><div class="feed" id="g-posts"></div></div>`;
  const head = main.querySelector("#g-head"), uid = state.user?.uid;
  let g = null, member = false, count = null;
  const draw = () => {
    if (!g) return;
    setTitle(g.name);
    head.innerHTML = pageHead({ title: g.name, lead: escapeHtml(g.description), back: ["sangat/groups", "Groups"], actions: `${member ? `<a class="btn btn-gold" href="#/create/discussion/${enc(id)}">${icon("add")} Post in this group</a>` : ""}<button class="btn ${member ? "btn-line" : "btn-gold"}" id="g-join">${member ? "Leave group" : "Join group"}</button>` })
      + (count !== null ? `<p class="meta strong"><span>${count} ${count === 1 ? "member" : "members"}</span></p>` : "");
    head.querySelector("#g-join").onclick = async () => {
      const me = await ensureMember();
      if (!me) return;
      const ref = doc(db, `communityGroups/${id}/members/${me.uid}`);
      try { if (member) await deleteDoc(ref); else { await setDoc(ref, { userId: me.uid, userName: me.name, joinedAt: serverTimestamp() }); toast(`Welcome to ${g.name}.`, "ok"); } } catch (e) { toast(friendlyError(e), "err"); }
    };
  };
  listen(doc(db, "communityGroups", id), s => { if (!s.exists()) { head.innerHTML = emptyState("This group isn't available.", `<a class="btn btn-surface" href="#/sangat/groups">All groups</a>`); return; } g = { name: s.data().name || id, description: s.data().description || "" }; draw(); });
  if (uid) listen(collection(db, `communityGroups/${id}/members`), s => { count = s.size; member = s.docs.some(d => d.id === uid); draw(); }, () => {});
  const box = main.querySelector("#g-posts");
  listenPosts([where("groupId", "==", id)], items => { box.innerHTML = items.length ? items.map(p => postCard(p)).join("") : emptyState("No posts in this group yet. Join and start one."); }, () => { box.innerHTML = emptyState("Posts couldn't load."); });
}

/* ---------- Seva offers ---------- */
export function offerCard(o) {
  return `<article class="post"><div class="post-body"><p class="kind tone-green">${icon("handshake")} ${escapeHtml(o.category)}</p><h3><a class="cover" href="#/offers/${enc(o.id)}">${escapeHtml(o.title)}</a></h3>
    ${o.description ? `<p class="post-text">${escapeHtml(o.description)}</p>` : ""}
    <p class="meta"><span>${escapeHtml(o.ownerName)}</span><span>${escapeHtml(o.locationName || "Any area or online")}</span>${o.availability ? `<span>${escapeHtml(o.availability)}</span>` : ""}</p></div></article>`;
}
export function listenOffers(filters, onItems, onError) {
  listen(query(collection(db, "sevaOffers"), where("status", "==", "active"), ...filters, limit(200)), s => onItems(s.docs.map(d => ({ id: d.id, ...d.data() })).filter(o => !state.blocked.has(o.ownerId)).sort(byNewest)), onError);
}
export function viewOffers(main, id) {
  if (id) return viewOffer(main, id);
  setTitle("Seva offers");
  main.innerHTML = `<div class="page">${pageHead({ title: "Seva offers", lead: "What people around you are happy to do for others.", back: ["seva", "Seva"], actions: flag("offersEnabled") ? `<a class="btn btn-gold" href="#/create/offer">${icon("add")} Offer your Seva</a>` : "" })}
    <div class="toolbar"><div class="chips" role="group" aria-label="Show"><button class="chip active" data-m="all" aria-pressed="true">Everyone's</button><button class="chip" data-m="mine" aria-pressed="false">My offers</button></div>${areaFilter("o-area", "")}</div><div class="feed" id="o-list">${loading()}</div></div>`;
  const box = main.querySelector("#o-list"), uid = state.user?.uid;
  let all = null, own = [], mode = "all", area = "";
  const draw = () => {
    if (!all) return;
    const rows = mode === "mine" ? own : all.filter(o => !area || !o.locationId || o.locationId === area);
    box.innerHTML = rows.length ? rows.map(offerCard).join("") : mode === "mine" ? emptyState(uid ? "You haven't offered anything yet." : "Sign in to publish offers.", `<a class="btn btn-surface" href="#/create/offer">Offer your Seva</a>`)
      : emptyState("No offers here yet. Got a skill or some time to share? Be the first to offer your Seva.", `<a class="btn btn-surface" href="#/create/offer">Offer your Seva</a>`);
  };
  main.querySelectorAll("[data-m]").forEach(b => b.onclick = () => { mode = b.dataset.m; main.querySelectorAll("[data-m]").forEach(x => { x.classList.toggle("active", x === b); x.setAttribute("aria-pressed", x === b); }); draw(); });
  main.querySelector("#o-area").onchange = e => { area = e.target.value; draw(); };
  listenOffers([], o => { all = o; draw(); }, () => { box.innerHTML = emptyState("Offers couldn't load right now."); });
  if (uid) listen(query(collection(db, "sevaOffers"), where("ownerId", "==", uid)), s => { own = s.docs.map(d => ({ id: d.id, ...d.data() })).sort(byNewest); draw(); }, () => {});
}
function viewOffer(main, id) {
  setTitle("Seva offer");
  main.innerHTML = `<div class="page">${loading()}</div>`;
  listen(doc(db, "sevaOffers", id), s => {
    if (!s.exists()) { main.innerHTML = `<div class="page">${emptyState("This offer isn't available.", `<a class="btn btn-surface" href="#/offers">All offers</a>`)}</div>`; return; }
    const o = { id, ...s.data() }, mine = state.user?.uid === o.ownerId;
    setTitle(o.title);
    main.innerHTML = `<div class="page"><a class="back" href="#/offers">${icon("arrow_back")} Seva offers</a><div class="cols"><article class="panel post-full"><p class="kind tone-green">${icon("handshake")} ${escapeHtml(o.category)}</p>
      ${o.status === "active" ? "" : `<p class="notice notice-warn">${o.status === "hidden" ? "Hidden by the SayVah team." : "Paused. Only you can see it."}</p>`}<h1>${escapeHtml(o.title)}</h1>
      <p class="meta"><span>${personLink(o.ownerId, o.ownerName)}</span><span>${escapeHtml(o.locationName || "Any area or online")}</span></p>${o.description ? `<p class="post-long">${escapeHtml(o.description)}</p>` : ""}${o.availability ? `<p class="fact">${icon("schedule")} ${escapeHtml(o.availability)}</p>` : ""}</article>
      <aside class="stack-lg"><section class="panel side-facts">${mine ? "" : o.status === "active" ? `<button class="btn btn-gold btn-block" id="interest">I'm interested</button>` : ""}<div id="going"></div>
        ${mine ? `${o.status === "hidden" ? "" : `<button class="btn btn-surface btn-block" id="pause">${o.status === "active" ? "Pause offer" : "Resume offer"}</button>`}<button class="link-button danger" id="delete">${icon("delete")} Delete offer</button>` : `<a class="btn btn-surface btn-block" href="#/people/${enc(o.ownerId)}">View profile</a><button class="link-button" id="report">${icon("flag")} Report this offer</button>`}
        <button class="link-button" id="share">${icon("share")} Share</button></section>
        <section class="panel quiet"><p class="small muted">To arrange help in person, <a href="#/new">post a Seva request</a> so it goes through SayVah's approval steps. In-person Seva is between Verified Members.</p></section></aside></div></div>`;
    main.querySelector("#share").onclick = () => share(`offers/${id}`, o.title);
    main.querySelector("#report")?.addEventListener("click", () => reportContent(`sevaOffers/${id}`, o.title, o.ownerId));
    main.querySelector("#pause")?.addEventListener("click", () => updateDoc(s.ref, { status: o.status === "active" ? "paused" : "active", updatedAt: serverTimestamp() }).catch(e => toast(friendlyError(e), "err")));
    main.querySelector("#delete")?.addEventListener("click", async () => { if (!await confirmDialog("Delete this offer?", "This can't be undone.", { ok: "Delete", danger: true })) return; try { clearView(); await deleteDoc(s.ref); go("offers"); } catch (e) { toast(friendlyError(e), "err"); } });
    bindInterest(main, `sevaOffers/${id}`, mine, { label: "I'm interested", withMessage: true });
  }, () => { main.innerHTML = `<div class="page">${emptyState("This offer isn't available.", `<a class="btn btn-surface" href="#/offers">All offers</a>`)}</div>`; });
}
export async function viewNewOffer(main) {
  setTitle("Offer your Seva");
  main.innerHTML = `<div class="page">${loading("Opening…")}</div>`;
  const here = location.hash, me = await ensureMember();
  if (location.hash !== here) return;
  if (!me) { main.innerHTML = `<div class="page">${pageHead({ title: "Offer your Seva", back: ["create", "Create"] })}${emptyState("You need to finish joining before you can offer Seva.", `<a class="btn btn-surface" href="#/offers">Browse offers</a>`)}</div>`; return; }
  await settingsReady;
  if (location.hash !== here) return;
  main.innerHTML = `<div class="page">${pageHead({ title: "Offer your Seva", lead: "A skill, an hour, a lift or a listening ear. Say what you can do and people can find you.", back: ["create", "Create"] })}
    <div class="cols form-cols"><form class="panel form" id="o-form" novalidate>
      <label class="field"><span>What can you offer?</span><input name="title" maxlength="120" required placeholder="e.g. Help setting up a new phone" /></label>
      <label class="field"><span>Category</span><select name="category">${OFFER_CATEGORIES.map(c => `<option>${escapeHtml(c)}</option>`).join("")}</select></label>
      <label class="field"><span>A bit more detail</span><textarea name="description" rows="4" maxlength="2000"></textarea></label>
      <div class="grid2"><label class="field"><span>Area</span><select name="area"><option value="">Any area or online</option>${areaOptions(myAreaId())}</select></label>
      <label class="field"><span>When are you usually free?</span><input name="availability" maxlength="300" placeholder="e.g. Weekday evenings" /></label></div>
      <p class="form-msg" id="o-msg" role="alert"></p><div class="row end"><a class="btn btn-line" href="#/create">Cancel</a><button class="btn btn-gold" type="submit">Publish offer</button></div></form>
    <aside><section class="panel quiet"><h2>Good to know</h2><ul class="plain"><li>Offers are public. Leave out your phone number and address.</li><li>People who are interested can reach you through SayVah.</li><li>You can pause or delete an offer at any time.</li><li>Only offer what you're able, fit and allowed to do.</li></ul></section></aside></div></div>`;
  const form = main.querySelector("#o-form");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const msg = main.querySelector("#o-msg"), btn = form.querySelector("[type=submit]"), area = form.area.value;
    if (!form.title.value.trim()) { msg.textContent = "Please add a title."; return; }
    btn.disabled = true; btn.textContent = "Publishing…";
    try {
      const ref = await addDoc(collection(db, "sevaOffers"), { ownerId: me.uid, ownerName: me.name, title: form.title.value.trim(), description: form.description.value.trim(), category: form.category.value, locationId: area, locationName: areaName(area), availability: form.availability.value.trim(), status: "active", interestCount: 0, createdAt: serverTimestamp() });
      toast("Your offer is live. Thank you.", "ok"); go(`offers/${ref.id}`);
    } catch (err) { msg.textContent = friendlyError(err); btn.disabled = false; btn.textContent = "Publish offer"; }
  });
}

/* ---------- Resources ---------- */
export function resourceCard(r) {
  const url = safeUrl(r.url);
  return `<article class="post"><div class="post-body"><p class="kind tone-violet">${icon("local_library")} ${escapeHtml(r.type || "Resource")}</p><h3>${url ? `<a class="cover" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(r.name)}</a>` : escapeHtml(r.name)}</h3>${r.description ? `<p class="post-text">${escapeHtml(r.description)}</p>` : ""}<p class="meta"><span>${escapeHtml(r.area || "Everywhere")}</span>${url ? `<span>${escapeHtml(new URL(url).hostname.replace(/^www\./, ""))}</span>` : ""}</p></div></article>`;
}
export function viewResources(main) {
  setTitle("Local resources");
  main.innerHTML = `<div class="page">${pageHead({ title: "Local resources", lead: "Charities, groups and services that can help.", back: ["seva", "Seva"], actions: `<a class="btn btn-surface" href="#/gurdwaras">${icon("temple_buddhist")} Gurdwaras</a>` })}<div class="toolbar">${areaFilter("r-area", "")}</div><div class="feed" id="r-list">${loading()}</div>
    <p class="small muted">Links open the organisation's own page. Listings are added by the SayVah team for information. A listing doesn't mean the organisation works with or endorses SayVah.</p></div>`;
  const box = main.querySelector("#r-list"); let rows = null, area = "";
  const draw = () => { if (!rows) return; const r = rows.filter(x => !area || !x.area || x.area === areaName(area)); box.innerHTML = r.length ? r.map(resourceCard).join("") : emptyState("Local charities, groups and links will appear here soon."); };
  main.querySelector("#r-area").onchange = e => { area = e.target.value; draw(); };
  listen(collection(db, "communityResources"), s => { rows = s.docs.map(d => d.data()).sort((a, b) => String(a.name).localeCompare(String(b.name))); draw(); }, () => { box.innerHTML = emptyState("Resources couldn't load. Refresh to try again."); });
}
