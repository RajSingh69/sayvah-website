// Home, the Seva hub, the Create menu, Family Seva and Ask SayVah.
// Reflections, family ideas and the daily choice are the same as sayvah_experience.dart, so phone and web agree.
import {
  collection, addDoc, query, where, orderBy, limit, serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
  db, state, escapeHtml, icon, toDate, listen, toast, friendlyError, enc, setTitle, loading, emptyState, pageHead, displayName, shortDate, askDialog, ensureMember, friendlyDay, requestStart, isOnline, statusPill, dateBlock, isActiveMember
} from "./core.js";
import { listenPosts, listenGroupSeva, listenOffers, postCard, questionRow, isQuestion, stillOn, byStart, PRESETS, offerCard } from "./posts.js";
import { groupCard } from "./group.js";
import { requestCard } from "./requests.js";
import { membershipLevel, badge } from "./gate.js";
import { agenda } from "./sangat.js";

const REFLECTIONS = [
  ["Seva is service given freely, without expecting anything back.", "Even five minutes counts."],
  ["Answering one question can save someone hours of worry.", "Online Seva is real Seva."],
  ["Langar began with everyone sitting together as equals.", "Who could you include today?"],
  ["Small acts, repeated, change a community.", "What small act can you repeat this week?"],
  ["Sharing what you know is a gift that grows.", "Teach one thing you are good at."],
  ["Listening is a form of Seva.", "Call someone who might be lonely."],
  ["Seva starts at home.", "Help before you are asked."]
];
const FAMILY = [
  ["Kitchen & home", "Help cook dinner and lay the table for everyone.", "Preparing food for others is at the heart of langar."],
  ["Kitchen & home", "Wash up or tidy a room without being asked.", "Seva is noticing what needs doing and doing it quietly."],
  ["Siblings & grandparents", "Sit with a grandparent and ask about their childhood.", "Giving time and attention to elders honours them."],
  ["Siblings & grandparents", "Read a story to a younger brother or sister.", "Caring for those younger than us builds patience and love."],
  ["Learning together", "Help a sibling with their homework.", "Sharing knowledge freely is a form of Seva."],
  ["Learning together", "Learn five Punjabi words together as a family.", "Keeping language alive connects generations."],
  ["Kindness unasked", "Do one kind thing today that nobody asked you to do.", "Seva done without expectation is the purest kind."],
  ["Kindness unasked", "Make a card or drawing for a neighbour.", "Kindness to people outside our family widens our Sangat."],
  ["Kitchen & home", "Fold the washing together.", "Sharing the load at home is Seva for your family."],
  ["Kindness unasked", "Pick up litter on a family walk.", "Caring for the world around us is service to everyone."]
];
// Whole days since local 1 January 2024, as Dart's difference().inDays.
const today = () => Math.abs(Math.trunc((Date.now() - new Date(2024, 0, 1)) / 86400000));
export const reflection = () => REFLECTIONS[today() % REFLECTIONS.length];
const familyIdea = () => FAMILY[today() % FAMILY.length];

const head = (title, link = "", text = "See all", sub = "") => `<div class="block-head"><div><h2>${title}</h2>${sub ? `<p class="muted">${sub}</p>` : ""}</div>${link ? `<a href="#/${link}">${text}</a>` : ""}</div>`;

export function viewHome(main) {
  setTitle("Home");
  const uid = state.user?.uid, first = uid ? displayName(state.profile).split(" ")[0] : "", [line, nudge] = reflection(), level = membershipLevel(), idea = familyIdea();
  const quick = [["questions", "Answer a Question", "help", "teal"], ["create/knowledge", "Share Knowledge", "lightbulb", "blue"], ["connect", "Connect Someone", "handshake", "pink"], ["family", "Family Seva", "family_restroom", "orange"], ["requests", "Help Someone", "volunteer_activism", "green"]];
  main.innerHTML = `<div class="page home">
    <section class="hero"><div class="hero-main">${first ? `<p class="hello">Sat Sri Akal, ${escapeHtml(first)}</p>` : ""}<h1>Small acts. Big differences.</h1><p class="hero-lead">Seva begins wherever you are.</p>${uid ? "" : `<div class="row"><a class="btn btn-gold" href="#/signin">Join free or sign in</a><a class="btn btn-ghost" href="#/seva">See ways to do Seva</a></div>`}</div>
      <div class="reflection"><p class="r-label">${icon("wb_twilight")} Today's Seva reflection</p><p class="r-line">${escapeHtml(line)}</p><p class="r-nudge">${escapeHtml(nudge)}</p></div></section>
    <nav class="tiles five" aria-label="Quick actions">${quick.map(([h, l, ic, tone]) => `<a class="tile tone-${tone}" href="#/${h}">${icon(ic)}<b>${l}</b></a>`).join("")}</nav>
    <div class="cols home-cols"><div class="stack-xl">
      <section class="block" id="h-mine" hidden></section>
      <section class="block">${head("Questions waiting for you", "questions")}<div class="panel flush" id="h-q">${loading()}</div></section>
      <section class="block">${head("Seva you could do today", "requests")}<div class="feed" id="h-seva">${loading()}</div></section>
      <section class="block">${head("Shared by the Sangat", "sangat/feed", "Open the feed")}<div class="feed" id="h-shared">${loading()}</div></section>
    </div><aside class="stack-xl">
      ${uid && level.key !== "verified" ? `<section class="panel tone-panel gold">${badge(level)}<p>${escapeHtml(level.detail)}</p><a class="btn btn-surface btn-small" href="#/membership">What you can do</a></section>` : ""}
      <a class="family-card" href="#/family"><small>Family Seva idea for today</small><b>${escapeHtml(idea[1])}</b><span>More ideas for families ${icon("arrow_forward")}</span></a>
      <section class="block">${head("Coming up", "whatson")}<div class="agenda panel flush" id="h-up">${loading()}</div></section>
      <section class="block">${uid ? "" : head("Offered by members", "offers") + `<div class="stack" id="h-offers">${loading()}</div>`}</section>
    </aside></div></div>`;
  const $ = s => main.querySelector(s);
  let posts = null, events = null, requests = uid ? null : [];
  const draw = () => {
    if (posts) {
      const q = posts.filter(isQuestion).sort((a, b) => Number(a.commentCount || 0) - Number(b.commentCount || 0)).slice(0, 4);
      $("#h-q").innerHTML = q.length ? q.map(questionRow).join("") : emptyState("No open questions yet. Be the first to ask the Sangat.", `<a class="btn btn-surface" href="#/create/question">Ask a question</a>`);
      const shared = posts.filter(p => ["post", "need"].includes(p.kind)).sort((a, b) => (b.official === true) - (a.official === true)).slice(0, 4);
      $("#h-shared").innerHTML = shared.length ? shared.map(p => postCard(p)).join("") : emptyState("Share a tip, a useful video or a photo from Seva.", `<a class="btn btn-surface" href="#/create/knowledge">Share knowledge</a>`);
    }
    if (posts && events) {
      const up = [...posts.filter(p => ["event", "activity"].includes(p.kind) && toDate(p.startAt) && stillOn(p)).sort(byStart).map(p => ({ at: toDate(p.startAt), t: p.title, s: p.venue || p.locationName || "", h: `post/${enc(p.id)}` })), ...events.map(e => ({ at: e.startAt, t: e.title, s: e.gurdwaraName, h: `group/${enc(e.id)}` }))].sort((a, b) => a.at - b.at).slice(0, 6);
      $("#h-up").innerHTML = agenda(up) || emptyState("No upcoming events yet. Know of a real one? Add it.", `<a class="btn btn-surface" href="#/create/event">Add an event</a>`);
    }
    if (requests && events) {
      const cards = [...requests.slice(0, 4).map(r => requestCard(r)), ...events.slice(0, 2).map(e => groupCard(e))];
      $("#h-seva").innerHTML = cards.length ? cards.join("") : emptyState("Nobody needs help right now. Offer what you can do so people can find you.", `<a class="btn btn-surface" href="#/create/offer">Offer Seva</a>`);
    }
  };
  listenPosts([], p => { posts = p; draw(); }, () => { for (const s of ["#h-q", "#h-shared", "#h-up"]) $(s).innerHTML = emptyState("This couldn't load. Refresh to try again."); });
  listenGroupSeva(e => { events = e; draw(); }, () => { events = []; draw(); });
  if (!uid) { listenOffers([], o => { $("#h-offers").innerHTML = o.length ? o.slice(0, 3).map(offerCard).join("") : `<p class="muted">No offers yet.</p>`; }, () => { $("#h-offers").innerHTML = `<p class="muted">Offers couldn't load.</p>`; }); return; }
  listen(query(collection(db, "requests"), where("status", "==", "open"), orderBy("createdAt", "desc"), limit(20)), s => {
    const inPerson = isActiveMember(state.profile);
    // Show what this person can actually help with first.
    requests = s.docs.map(d => ({ id: d.id, data: d.data() })).filter(r => r.data.requesterId !== uid && !state.blocked.has(r.data.requesterId)).sort((a, b) => inPerson ? 0 : isOnline(b.data.serviceType) - isOnline(a.data.serviceType)); draw();
  }, () => { requests = []; draw(); });
  const mine = new Map();
  const drawMine = () => {
    const rows = [...new Map([...mine.values()].flat().map(r => [r.id, r])).values()].filter(r => ["pending_admin_approval", "accepted", "active", "in_progress"].includes(r.data.status) || (r.data.status === "open" && r.path === "mine"));
    $("#h-mine").hidden = !rows.length;
    $("#h-mine").innerHTML = rows.length ? head("Your Seva right now", "mine") + `<div class="panel flush">${rows.slice(0, 4).map(r => `<a class="agenda-row" href="#/${r.path}/${enc(r.id)}">${dateBlock(requestStart(r.data))}<span class="grow"><b>${escapeHtml(r.data.title || "Seva request")}</b><small>${r.path === "mine" ? "You asked" : "You're helping"} · ${escapeHtml(friendlyDay(requestStart(r.data)))}</small></span>${statusPill(r.data.status)}</a>`).join("")}</div>` : "";
  };
  for (const [field, path] of [["requesterId", "mine"], ["acceptedBy", "helping"], ["pendingHelperId", "helping"]])
    listen(query(collection(db, "requests"), where(field, "==", uid)), s => { mine.set(field, s.docs.map(d => ({ id: d.id, data: d.data(), path }))); drawMine(); }, () => {});
}

/* ---------- Seva hub ---------- */
const action = (href, title, text, ic, tone) => `<a class="action tone-${tone}" href="#/${href}">${icon(ic)}<span><b>${title}</b><small>${text}</small></span></a>`;
export function viewSeva(main) {
  setTitle("Seva"); const idea = familyIdea();
  main.innerHTML = `<div class="page">${pageHead({ title: "Seva", lead: "Online, at home, in person or with your community." })}
    <section class="block seva-group">${head("Online Seva", "", "", "Help from wherever you are.")}<div class="actions-grid">
      ${action("questions", "Answer questions", "Someone's stuck on something you know", "forum", "teal")}${action("create/question", "Ask a question", "Big or small, ask the Sangat", "help", "teal")}
      ${action("create/knowledge", "Share knowledge or a video", "Pass on what you've learned", "lightbulb", "blue")}${action("create/photo", "Share a photo", "A moment from Seva or your area", "photo_camera", "blue")}
      ${action("create/business", "Recommend a business", "Point people to someone good", "storefront", "pink")}${action("connect", "Connect someone", "Introduce two people who should meet", "handshake", "pink")}</div></section>
    <a class="family-banner" href="#/family"><span>${icon("family_restroom")}</span><span class="grow"><small>Family Seva</small><b>Seva starts at home: daily ideas for families</b><em>Today: ${escapeHtml(idea[1])}</em></span>${icon("arrow_forward")}</a>
    <section class="block seva-group">${head("In-person Seva", "", "", "Lifts, shopping, tech help, langar and more. For Verified Members.")}<div class="actions-grid">
      ${action("requests", "Help someone", "See who could use a hand", "volunteer_activism", "green")}${action("new", "Request Seva", "It's fine to ask", "front_hand", "green")}
      ${action("offers", "Offer Seva", "Say what you can do for others", "handshake", "green")}${action("group", "Group Seva", "Join a shift with your Sangat", "groups", "green")}
      ${action("mine", "My Seva requests and help", "Follow what you've asked for and offered", "assignment_turned_in", "gold")}${action("membership", "Become a Verified Member", "What it takes, and what it means", "verified", "gold")}</div></section>
    <section class="block seva-group">${head("Community Seva", "", "", "Ideas and resources for your area.")}<div class="actions-grid">
      ${action("needs", "Community needs", "What's missing, and who can help", "emoji_objects", "violet")}${action("resources", "Local resources", "Charities, groups and services", "local_library", "violet")}${action("knowledge", "Shared knowledge", "Tips, videos and businesses", "menu_book", "blue")}</div></section></div>`;
}

/* ---------- Create ---------- */
export function viewCreate(main) {
  setTitle("Create");
  const card = k => [`create/${k}`, PRESETS[k].title, PRESETS[k].why, PRESETS[k].icon, PRESETS[k].tone];
  const groups = [["Share or ask online", [card("question"), card("knowledge"), card("photo"), card("business"), ["connect", "Connect someone", "Introduce two friends, or invite someone new.", "handshake", "pink"]]],
    ["Get people together", [card("activity"), card("event"), card("need"), card("discussion")]],
    ["Give and receive Seva", [["new", "Ask for help", "Everyone needs a hand sometimes.", "front_hand", "green"], ["create/offer", "Offer Seva", "A skill, an hour, a lift or a listening ear.", "volunteer_activism", "green"]]]];
  main.innerHTML = `<div class="page">${pageHead({ title: "What would you like to do?" })}${groups.map(([t, items]) => `<section class="block seva-group">${head(t)}<div class="actions-grid">${items.map(i => action(...i)).join("")}</div></section>`).join("")}</div>`;
}

/* ---------- Family Seva ---------- */
export function viewFamily(main) {
  setTitle("Family Seva"); const i = today() % FAMILY.length, [theme, idea, why] = FAMILY[i];
  const icons = { "Kitchen & home": "soup_kitchen", "Siblings & grandparents": "elderly", "Learning together": "menu_book", "Kindness unasked": "favorite" };
  main.innerHTML = `<div class="page family"><header class="family-head"><div><a class="back" href="#/seva">${icon("arrow_back")} Seva</a><h1>Seva starts at home</h1><p>Everyday ideas for parents to share with their children. Do them together and talk about why they matter.</p></div>${icon("family_restroom")}</header>
    <section class="family-today"><p>Today's idea</p><h2>${escapeHtml(idea)}</h2><p>Why it is Seva: ${escapeHtml(why)}</p><small>${icon(icons[theme])} ${escapeHtml(theme)}</small></section>
    ${Object.keys(icons).map(t => `<section class="block"><h2>${icon(icons[t])} ${escapeHtml(t)}</h2><div class="family-grid">${FAMILY.filter(f => f[0] === t).map(f => `<article><h3>${escapeHtml(f[1])}</h3><p>${escapeHtml(f[2])}</p></article>`).join("")}</div></section>`).join("")}
    <p class="family-foot">These are educational suggestions from SayVah. There are no points, scores or public profiles for children. Seva is done for its own sake.</p></div>`;
}

/* ---------- Ask SayVah ---------- */
const QA = ["General", "Verification", "Temple Admin", "Requests", "Technical Issues", "Feature Requests"];
export function viewAskSayVah(main) {
  setTitle("Ask SayVah"); let docs = null, cat = "";
  main.innerHTML = `<div class="page">${pageHead({ title: "Ask SayVah", lead: "Questions about using SayVah, answered by our team where everyone can see.", back: ["questions", "Questions"], actions: `<button class="btn btn-gold" id="ask">${icon("add")} Ask SayVah</button>` })}<div class="toolbar"><div class="chips" role="group" aria-label="Topic">${["", ...QA].map(c => `<button class="chip ${c ? "" : "active"}" data-c="${c}" aria-pressed="${!c}">${c || "All"}</button>`).join("")}</div></div><div class="stack" id="qa">${loading()}</div><p class="small muted">Need help with something private? <a href="#/support">Message SayVah Support</a> instead.</p></div>`;
  const box = main.querySelector("#qa");
  const draw = () => { if (!docs) return; const r = docs.filter(q => !cat || (q.category || "General") === cat); box.innerHTML = r.length ? r.map(q => `<details class="panel qa" ${r.length < 4 ? "open" : ""}><summary><span class="grow"><b>${escapeHtml(q.title)}</b><small>${escapeHtml(q.category || "General")} · ${q.answer ? "Answered" : "Waiting for an answer"} · ${escapeHtml(shortDate(toDate(q.createdAt)))}</small></span>${icon("expand_more")}</summary>${q.details ? `<p class="post-long">${escapeHtml(q.details)}</p>` : ""}${q.answer ? `<div class="answer"><b>${icon("verified")} ${escapeHtml(q.answeredByName || "SayVah team")}</b><p class="post-long">${escapeHtml(q.answer)}</p></div>` : ""}</details>`).join("") : emptyState("No questions on this topic yet."); };
  main.querySelectorAll("[data-c]").forEach(b => b.onclick = () => { cat = b.dataset.c; main.querySelectorAll("[data-c]").forEach(x => { x.classList.toggle("active", x === b); x.setAttribute("aria-pressed", x === b); }); draw(); });
  listen(query(collection(db, "community_questions"), orderBy("createdAt", "desc"), limit(100)), s => { docs = s.docs.map(d => d.data()).filter(q => q.isPublic !== false && q.status !== "hidden"); draw(); }, () => { box.innerHTML = emptyState("These questions couldn't load. Refresh to try again."); });
  main.querySelector("#ask").onclick = async () => {
    const me = await ensureMember(); if (!me) return;
    const f = await askDialog(`<h2>Ask SayVah</h2><p class="muted">Other members can see your question and our answer.</p><label class="field"><span>Your question</span><input name="title" maxlength="160" required /></label><label class="field"><span>More detail <small class="muted">(optional)</small></span><textarea name="details" rows="4" maxlength="2000"></textarea></label><label class="field"><span>Topic</span><select name="category">${QA.map(c => `<option>${c}</option>`).join("")}</select></label>`, { ok: "Ask" });
    const title = String(f?.get("title") || "").trim(); if (!title) return;
    addDoc(collection(db, "community_questions"), { title, details: String(f.get("details") || "").trim(), category: f.get("category"), askedBy: me.uid, askedByName: me.name, answer: "", answeredBy: "", answeredByName: "", answeredAt: null, status: "open", isPublic: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
      .then(() => toast("Thank you. The SayVah team will answer here.", "ok")).catch(e => toast(friendlyError(e), "err"));
  };
}
