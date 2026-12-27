// Sangat: the overview, people and friends, Gurdwaras, and connecting people.
// Mirrors SangatHome, CommunitySocialService, PublicUserProfileScreen and the Gurdwara pages in the app.
import {
  collection, doc, setDoc, addDoc, query, where, limit, runTransaction, serverTimestamp, increment, arrayUnion, updateDoc, Timestamp
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
  db, state, escapeHtml, pickFirstString, pickFirstBool, icon, toDate, shortDate, displayName, listen, toast, friendlyError, avatarHtml, BADGE_LABELS, relationshipStatus, friendRequestId,
  isActiveMember, isRestricted, normalizeLinkedin, safeUrl, enc, go, setTitle, loading, emptyState, pageHead, askDialog, confirmDialog, ensureMember,
  areaOptions, areaName, myAreaId, memberArea, dateBlock, formatTime, flag
} from "./core.js";
import { feedInto, groupsInto, listenPosts, listenGroupSeva, listenOffers, offerCard, postCard, stillOn, byStart, resourceCard } from "./posts.js";
import { openFriendChat, sendTo } from "./chats.js";
import { notesHtml } from "./account.js";

const REPORT_REASONS = ["Abusive or inappropriate behaviour", "Harassment or bullying", "Spam or fake profile", "Unsafe behaviour", "Other"];
// Who appears in Find people. Same rule as the app's directory.
function isListedMember(d) {
  return isActiveMember(d) || (Boolean(pickFirstString(d, ["fullName", "name", "displayName"])) && Boolean(d?.adultConfirmedAt) &&
    Boolean(d?.communityRulesAcceptedAt) && pickFirstBool(d, ["isApproved", "approved"]) !== false && !isRestricted(d) &&
    d?.isHiddenFromCommunity !== true && d?.hidden !== true && pickFirstBool(d, ["isActive", "active"]) !== false);
}
// Endorsements are between Verified Members. Friend requests need a Community Member.
const ensureJoined = async () => Boolean(await ensureMember());

export function viewSangat(main, tab) {
  const tabs = [["", "Overview"], ["feed", "Feed"], ["groups", "Groups"], ["near", "Near Me"]];
  setTitle(tab ? tabs.find(t => t[0] === tab)[1] : "Sangat");
  main.innerHTML = `<div class="page">${pageHead({ title: "Sangat", lead: "Sangat means the people you keep company with. This is yours." })}
    <nav class="tabs" aria-label="Sangat">${tabs.map(([k, l]) => `<a href="#/sangat${k ? `/${k}` : ""}" ${k === (tab || "") ? `aria-current="page"` : ""}>${l}</a>`).join("")}</nav><div id="s-body"></div></div>`;
  ({ feed: sangatFeed, groups: sangatGroups, near: nearMe }[tab] || overview)(main.querySelector("#s-body"));
}
function overview(box) {
  const circles = [["friends", "Friends", "group", "pink", "Messages and requests"], ["people", "Find people", "person_search", "pink", "See who's nearby"], ["whatson", "What's On", "event", "violet", "Events and Group Seva"], ["discussions", "Discussions", "forum", "teal", "News and questions"], ["join", "Come Join Me", "directions_run", "violet", "Walks, sports, company"], ["chats/room:main", "Community chat", "chat", "teal", "Talk to everyone"]];
  box.innerHTML = `<div class="tiles six">${circles.map(([h, l, ic, tone, s]) => `<a class="tile tone-${tone}" href="#/${h}">${icon(ic)}<b>${l}</b><small>${s}</small></a>`).join("")}</div>
    <section class="block"><div class="block-head"><div><h2>Gurdwara network</h2><p class="muted">Langar times, programmes and Seva near you.</p></div><a href="#/gurdwaras">See all</a></div><div class="gurdwaras" id="o-gur">${loading()}</div></section>
    <div class="cols"><section class="block"><div class="block-head"><h2>Latest from the Sangat</h2><a href="#/sangat/feed">Open the feed</a></div><div class="feed" id="o-feed">${loading()}</div></section>
    <aside class="block"><div class="block-head"><h2>Groups</h2><a href="#/sangat/groups">See all</a></div><div class="stack" id="o-groups">${loading()}</div></aside></div>`;
  gurdwarasInto(box.querySelector("#o-gur"), { max: 6 });
  feedInto(box.querySelector("#o-feed"), { limitTo: 4 });
  groupsInto(box.querySelector("#o-groups"));
}
function sangatFeed(box) {
  let area = "";
  box.innerHTML = `<div class="toolbar"><label class="inline-select"><span class="sr-only">Area</span><select id="f-area"><option value="">All of SayVah</option>${areaOptions("")}</select></label><a class="btn btn-gold" href="#/create">${icon("add")} Share something</a></div><div class="feed" id="f-list">${loading()}</div>`;
  const draw = feedInto(box.querySelector("#f-list"), { area: () => area });
  box.querySelector("#f-area").onchange = e => { area = e.target.value; draw(); };
}
function sangatGroups(box) {
  box.innerHTML = `<p class="lead">Find people who care about the same things.</p><div class="feed groups" id="g-list">${loading()}</div>`;
  groupsInto(box.querySelector("#g-list"));
}
function nearMe(box) {
  let area = myAreaId();
  const draw = () => {
    box.innerHTML = `<div class="toolbar"><label class="inline-select"><span>Area</span><select id="n-area"><option value="">Choose an area</option>${areaOptions(area)}</select></label>${state.user && area && flag("areaChatsEnabled") ? `<a class="btn btn-surface" href="#/chats/${enc(`room:area_${area}`)}">${icon("chat")} ${escapeHtml(areaName(area))} chat</a>` : ""}</div>
      ${area ? `<div class="cols"><div class="stack-lg"><section class="block"><div class="block-head"><h2>Coming up</h2><a href="#/whatson">What's On</a></div><div class="agenda" id="n-up">${loading()}</div></section><section class="block"><h2>Local posts</h2><div class="feed" id="n-posts">${loading()}</div></section></div>
      <aside class="stack-lg"><section class="block"><h2>Gurdwaras</h2><div class="stack" id="n-gur">${loading()}</div></section><section class="block"><h2>Seva on offer</h2><div class="stack" id="n-off">${loading()}</div></section></aside></div><p class="small muted">Only the area people choose is shown here. SayVah never shows members' exact locations.</p>`
        : emptyState("Choose your area to see events, posts, Gurdwaras and offers nearby.")}`;
    box.querySelector("#n-area").onchange = e => { area = e.target.value; draw(); };
    if (!area) return;
    const alive = sel => box.querySelector(sel), name = areaName(area).toLowerCase(); let posts = [], seva = [];
    const up = () => { const el = alive("#n-up"); if (!el) return; const rows = [...posts.filter(p => ["event", "activity"].includes(p.kind) && toDate(p.startAt) && stillOn(p)).sort(byStart).map(p => ({ at: toDate(p.startAt), t: p.title, s: p.venue || "", h: `post/${enc(p.id)}` })), ...seva.map(e => ({ at: e.startAt, t: e.title, s: e.gurdwaraName, h: `group/${enc(e.id)}` }))].sort((a, b) => a.at - b.at).slice(0, 6); el.innerHTML = agenda(rows) || emptyState("Nothing planned here yet.", `<a class="btn btn-surface" href="#/create/activity">Invite people to something</a>`); };
    listenPosts([where("locationId", "==", area)], p => { posts = p; up(); const el = alive("#n-posts"); if (el) { const r = p.filter(x => !["event", "activity"].includes(x.kind)); el.innerHTML = r.length ? r.slice(0, 12).map(x => postCard(x)).join("") : emptyState(`No posts for ${escapeHtml(areaName(area))} yet. Say hello.`, `<a class="btn btn-surface" href="#/create/discussion">Start a discussion</a>`); } }, () => { const el = alive("#n-posts"); if (el) el.innerHTML = emptyState("Local posts couldn't load."); });
    listenGroupSeva(e => { seva = e.filter(x => x.area.toLowerCase() === name); up(); }, () => {});
    gurdwarasInto(alive("#n-gur"), { area: name });
    listenOffers([where("locationId", "==", area)], o => { const el = alive("#n-off"); if (el) el.innerHTML = o.length ? o.slice(0, 5).map(offerCard).join("") : `<p class="muted">No offers here yet.</p>`; }, () => { const el = alive("#n-off"); if (el) el.innerHTML = `<p class="muted">Offers couldn't load.</p>`; });
  };
  draw();
}
export const agenda = rows => rows.map(r => `<a class="agenda-row" href="#/${r.h}">${dateBlock(r.at)}<span class="grow"><b>${escapeHtml(r.t)}</b><small>${escapeHtml([formatTime(r.at), r.s].filter(Boolean).join(" · "))}</small></span>${icon("chevron_right")}</a>`).join("");

/* ---------- People ---------- */
export function viewPeople(main, id, friendsOnly = false) {
  if (id) return viewPerson(main, id);
  setTitle(friendsOnly ? "Friends" : "Find people");
  const uid = state.user.uid;
  let users = null, requests = [], search = "", area = friendsOnly ? "" : myAreaId();
  main.innerHTML = `<div class="page">${pageHead({ title: friendsOnly ? "Friends" : "Find people", lead: friendsOnly ? "People you've connected with. You can message each other privately." : "Members who've chosen an area. Add someone as a friend to message them.", back: ["sangat", "Sangat"], actions: friendsOnly ? `<a class="btn btn-gold" href="#/people">${icon("person_search")} Find people</a>` : `<a class="btn btn-surface" href="#/friends">${icon("group")} Friends</a>` })}
    <div id="incoming"></div><div class="toolbar"><label class="search">${icon("search")}<input type="search" id="p-search" placeholder="Search by name or area" aria-label="Search people" /></label>${friendsOnly ? "" : `<label class="inline-select"><span class="sr-only">Area</span><select id="p-area"><option value="">All areas</option>${areaOptions(area)}</select></label>`}</div><div class="people" id="p-list">${loading()}</div></div>`;
  const box = main.querySelector("#p-list");
  const draw = () => {
    if (!users) return;
    const incoming = requests.filter(r => r.receiverId === uid && r.status === "pending"), byId = new Map(users.map(u => [u.id, u.data]));
    main.querySelector("#incoming").innerHTML = incoming.length ? `<section class="panel tone-panel pink"><h2>${incoming.length === 1 ? "Someone wants" : `${incoming.length} people want`} to connect</h2>${incoming.map(r => { const d = byId.get(r.senderId) || {}; return `<div class="person-row">${avatarHtml(d, "avatar avatar-md")}<a class="grow" href="#/people/${enc(r.senderId)}"><b>${escapeHtml(displayName(d))}</b></a><button class="btn btn-gold btn-small" data-accept="${escapeHtml(r.senderId)}">Accept</button><button class="btn btn-line btn-small" data-decline="${escapeHtml(r.senderId)}">Decline</button></div>`; }).join("")}</section>` : "";
    const rows = users.filter(u => u.id !== uid && isListedMember(u.data) && !state.blocked.has(u.id))
      .filter(u => !friendsOnly || relationshipStatus(requests, uid, u.id) === "friends")
      .filter(u => !area || memberArea(u.data, state.areas)?.id === area)
      .filter(u => !search || `${displayName(u.data)} ${pickFirstString(u.data, ["locationName", "area", "location"])}`.toLowerCase().includes(search))
      .sort((a, b) => displayName(a.data).localeCompare(displayName(b.data)));
    box.innerHTML = rows.length ? rows.map(u => { const rel = relationshipStatus(requests, uid, u.id); return `<article class="person-card">${avatarHtml(u.data, "avatar avatar-lg2")}<h3><a class="cover" href="#/people/${enc(u.id)}">${escapeHtml(displayName(u.data))}</a></h3><p class="meta"><span>${escapeHtml(pickFirstString(u.data, ["locationName", "area", "location"]) || "Area not set")}</span></p><p class="meta">${isActiveMember(u.data) ? `<span class="level level-verified">${icon("verified")} Verified Member</span>` : `<span>Community Member</span>`}</p>
      ${rel === "friends" ? `<button class="btn btn-surface btn-small above" data-msg="${escapeHtml(u.id)}">${icon("chat")} Message</button>` : rel === "sent" ? `<span class="muted small">Request sent</span>` : rel === "none" ? `<button class="btn btn-surface btn-small above" data-add="${escapeHtml(u.id)}">Add friend</button>` : ""}</article>`; }).join("")
      : friendsOnly ? emptyState("No friends here yet. Find someone you know and add them.", `<a class="btn btn-surface" href="#/people">Find people</a>`) : emptyState("No members found here. Try all areas, or invite someone you know.", `<a class="btn btn-surface" href="#/connect">Invite someone</a>`);
    main.querySelectorAll("[data-accept]").forEach(b => b.onclick = () => respondFriend(b.dataset.accept, "accepted"));
    main.querySelectorAll("[data-decline]").forEach(b => b.onclick = () => respondFriend(b.dataset.decline, "declined"));
    box.querySelectorAll("[data-add]").forEach(b => b.onclick = () => sendFriendRequest(b, b.dataset.add));
    box.querySelectorAll("[data-msg]").forEach(b => b.onclick = () => openFriendChat(b.dataset.msg));
  };
  main.querySelector("#p-search").oninput = e => { search = e.target.value.trim().toLowerCase(); draw(); };
  main.querySelector("#p-area")?.addEventListener("change", e => { area = e.target.value; draw(); });
  listen(collection(db, "users"), s => { users = s.docs.map(d => ({ id: d.id, data: d.data() })); draw(); }, () => { box.innerHTML = emptyState("People couldn't load. Refresh to try again."); });
  listen(query(collection(db, "friendRequests"), where("participantIds", "array-contains", uid)), s => { requests = s.docs.map(d => d.data()); draw(); }, () => {});
}

function viewPerson(main, id) {
  setTitle("Profile");
  main.innerHTML = `<div class="page">${loading()}</div>`;
  const uid = state.user.uid, isMe = id === uid;
  let d = null, trust = {}, count = 0, endorsed = false, requests = [], notes = [];
  const draw = () => {
    if (d === null) return;
    // Restricted or hidden people don't have a public profile. Their requests and chats still show a name.
    if (!d || (!isMe && state.profile?.role !== "admin" && (isRestricted(d) || d.isHiddenFromCommunity === true || d.hidden === true))) { main.innerHTML = `<div class="page"><a class="back" href="#/people">${icon("arrow_back")} Find people</a>${emptyState("This member's profile isn't available.")}</div>`; return; }
    const name = displayName(d), rel = relationshipStatus(requests, uid, id), verified = isActiveMember(d), skills = Array.isArray(d.skills) ? d.skills.map(String) : [];
    const linkedin = normalizeLinkedin(d.linkedinUrl), org = d.organisationStatus === "approved" ? String(d.organisationName || "") : "", score = Math.trunc(Number(trust.trustScore ?? 50)) || 0, blocked = state.blocked.has(id);
    setTitle(name);
    main.innerHTML = `<div class="page"><a class="back" href="#/${rel === "friends" ? "friends" : "people"}">${icon("arrow_back")} ${rel === "friends" ? "Friends" : "Find people"}</a><div class="cols"><div class="stack-lg">
      <section class="panel profile-head">${avatarHtml(d, "avatar avatar-xl")}<div class="grow"><h1>${escapeHtml(name)}</h1><p class="meta"><span>${escapeHtml(pickFirstString(d, ["locationName", "area", "location"]) || "Area not set")}</span>${org ? `<span>${escapeHtml(org)}</span>` : ""}</p><p>${verified ? `<span class="level level-verified">${icon("verified")} Verified Member</span>` : `<span class="level level-community">${icon("favorite")} Community Member</span>`}</p></div>
        <div class="row">${isMe ? `<a class="btn btn-gold" href="#/profile">${icon("edit")} Edit profile</a>` : blocked ? `<span class="muted">You've blocked this member</span>` : { friends: `<button class="btn btn-gold" id="msg">${icon("chat")} Message</button>`, sent: `<button class="btn btn-surface" disabled>Request sent</button>`, incoming: `<button class="btn btn-gold" data-r="accepted">Accept friend</button><button class="btn btn-line" data-r="declined">Decline</button>` }[rel] || `<button class="btn btn-gold" id="add">${icon("person_add")} Add friend</button>`}
        ${!isMe && verified && isActiveMember(state.profile) ? `<button class="btn btn-surface" id="endorse">${icon("thumb_up")} ${endorsed ? "Endorsed" : "Endorse"}</button>` : ""}</div></section>
      ${d.about ? `<section class="panel"><h2>About</h2><p class="post-long">${escapeHtml(d.about)}</p></section>` : ""}
      ${skills.length ? `<section class="panel"><h2>Can help with</h2><p class="tags">${skills.map(s => `<span class="tag">${escapeHtml(s)}</span>`).join("")}</p></section>` : ""}
      ${notes.length ? `<section class="panel"><h2>Thank-you notes</h2><div class="stack">${notesHtml(notes)}</div></section>` : ""}
      ${isMe && !d.about && !skills.length ? emptyState("Tell people a bit about you and how you like to help.", `<a class="btn btn-surface" href="#/profile">Edit profile</a>`) : ""}</div>
      <aside class="stack-lg"><section class="panel"><h2>Seva</h2><dl class="stats two"><div><dt>Given</dt><dd>${Number(trust.completedHelps || 0)}</dd></div><div><dt>Received</dt><dd>${Number(trust.completedRequests || 0)}</dd></div><div><dt>Rating</dt><dd>${trust.ratingCount ? `${Number(trust.ratingAverage || 0).toFixed(1)}<small> (${Number(trust.ratingCount)})</small>` : "None yet"}</dd></div><div><dt>Endorsements</dt><dd>${count}</dd></div><div><dt>Trust score</dt><dd>${score}<small> ${escapeHtml(BADGE_LABELS[String(trust.badgeLevel || "new").toLowerCase()] || "New")}</small></dd></div></dl>${linkedin ? `<a class="btn btn-surface btn-block" href="${escapeHtml(linkedin)}" target="_blank" rel="noopener noreferrer">LinkedIn profile</a>` : ""}</section>
        ${isMe ? "" : `<section class="panel quiet"><p class="small muted">${score < 40 ? "Low trust score. Take extra care before agreeing to anything in person." : "Use your own judgement, and meet in a public place first."} Verified means our team reviewed the profile. It isn't an identity or background check.</p><button class="link-button" id="report">${icon("flag")} Report</button>${blocked ? "" : `<button class="link-button danger" id="block">${icon("block")} Block</button>`}</section>`}</aside></div></div>`;
    const on = (sel, fn) => main.querySelector(sel)?.addEventListener("click", fn);
    on("#add", e => sendFriendRequest(e.currentTarget, id)); on("#msg", () => openFriendChat(id)); on("#endorse", e => setEndorsement(e.currentTarget, id, !endorsed)); on("#report", () => reportUser(id, name)); on("#block", () => blockUser(id, name));
    main.querySelectorAll("[data-r]").forEach(b => b.onclick = () => respondFriend(id, b.dataset.r));
  };
  listen(doc(db, "users", id), s => { d = s.exists() ? s.data() : false; draw(); }, () => { d = false; draw(); });
  listen(doc(db, "trustProfiles", id), s => { trust = s.data() || {}; draw(); }, () => {});
  listen(doc(db, "userEndorsements", id), s => { count = Number(s.data()?.count || 0); draw(); }, () => {});
  if (!isMe) listen(doc(db, "userEndorsements", id, "endorsers", uid), s => { endorsed = s.exists(); draw(); }, () => {});
  listen(query(collection(db, "friendRequests"), where("participantIds", "array-contains", uid)), s => { requests = s.docs.map(x => x.data()); draw(); }, () => {});
  listen(query(collection(db, "thankYouNotes"), where("toUserId", "==", id), limit(20)), s => { notes = s.docs; draw(); }, () => {});
}

/* ---------- Connect someone ---------- */
export function viewConnect(main) {
  setTitle("Connect someone");
  const invite = "Join me on SayVah, the Sikh community app for seva, local chats, activities and events: https://sayvah.co.uk";
  main.innerHTML = `<div class="page">${pageHead({ title: "Connect someone", lead: "Bringing the right people together is Seva.", back: ["seva", "Seva"] })}<div class="feed two">
    <section class="panel action-card"><span class="badge-ic tone-pink">${icon("person_add")}</span><h2>Invite someone to SayVah</h2><p class="muted">Know someone who'd enjoy helping, or who could use a hand? Send them a link.</p><div class="row"><a class="btn btn-gold" target="_blank" rel="noopener noreferrer" href="https://wa.me/?text=${enc(invite)}">Share on WhatsApp</a><button class="btn btn-surface" id="copy">Copy invite</button></div></section>
    <section class="panel action-card"><span class="badge-ic tone-pink">${icon("handshake")}</span><h2>Introduce two friends</h2><p class="muted">Each friend gets a private message and decides for themselves. No contact details are shared.</p><div id="intro">${state.user ? loading() : `<a class="btn btn-gold" href="#/signin">Sign in to introduce friends</a>`}</div></section>
    <section class="panel action-card"><span class="badge-ic tone-pink">${icon("storefront")}</span><h2>Recommend a business</h2><p class="muted">Point people to someone good, and support a local business too.</p><a class="btn btn-surface" href="#/create/business">Recommend a business</a></section>
    <section class="panel action-card"><span class="badge-ic tone-green">${icon("volunteer_activism")}</span><h2>Someone needs help?</h2><p class="muted">With their permission, request Seva together.</p><a class="btn btn-surface" href="#/new">Request Seva together</a></section></div></div>`;
  main.querySelector("#copy").onclick = () => navigator.clipboard.writeText(invite).then(() => toast("Invite copied.", "ok"), () => toast("Couldn't copy it. Try the WhatsApp button.", "err"));
  if (!state.user) return;
  const uid = state.user.uid, box = main.querySelector("#intro"); let users = null, reqs = null, done = false;
  const draw = () => {
    if (!users || !reqs || done) return;
    done = true;
    const friends = users.filter(u => !state.blocked.has(u.id) && !isRestricted(u.data) && relationshipStatus(reqs, uid, u.id) === "friends").sort((a, b) => displayName(a.data).localeCompare(displayName(b.data)));
    if (friends.length < 2) { box.innerHTML = `<p class="muted small">Add at least two friends to introduce them to each other.</p><a class="btn btn-surface" href="#/people">Find people</a>`; return; }
    const opts = friends.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(displayName(f.data))}</option>`).join("");
    box.innerHTML = `<form class="form" id="i-form"><div class="grid2"><label class="field"><span>First friend</span><select name="a"><option value="">Choose</option>${opts}</select></label><label class="field"><span>Second friend</span><select name="b"><option value="">Choose</option>${opts}</select></label></div><label class="field"><span>Why should they meet? <small class="muted">(optional)</small></span><input name="why" maxlength="200" placeholder="e.g. You both love gardening" /></label><p class="form-msg" role="alert"></p><button class="btn btn-gold" type="submit">Introduce them</button></form>`;
    box.querySelector("form").onsubmit = async e => {
      e.preventDefault();
      const f = e.currentTarget, a = friends.find(x => x.id === f.a.value), b = friends.find(x => x.id === f.b.value), msg = f.querySelector(".form-msg"), btn = f.querySelector("[type=submit]"), why = f.why.value.trim();
      if (!a || !b || a === b) { msg.textContent = "Choose two different friends."; return; }
      msg.textContent = ""; btn.disabled = true;
      const me = displayName(state.profile), text = o => `${me} thinks you should meet ${displayName(o.data)}${why ? `: ${why}` : "."}${why && !/[.!?]$/.test(why) ? "." : ""} If you would like to, add each other as friends on SayVah (Sangat > Friends).`;
      try { await sendTo(a.id, text(b)); await sendTo(b.id, text(a)); f.reset(); toast("Introduced. They can take it from here.", "ok"); } catch (err) { msg.textContent = friendlyError(err); }
      btn.disabled = false;
    };
  };
  listen(collection(db, "users"), s => { users = s.docs.map(d => ({ id: d.id, data: d.data() })); draw(); }, () => { box.innerHTML = `<p class="muted">Your friends couldn't load.</p>`; });
  listen(query(collection(db, "friendRequests"), where("participantIds", "array-contains", uid)), s => { reqs = s.docs.map(d => d.data()); draw(); }, () => {});
}

/* ---------- Gurdwaras ---------- */
const listedGurdwara = d => !["inactive", "disabled", "hidden", "rejected"].includes(String(d.status || "").toLowerCase()) && pickFirstBool(d, ["isActive", "active"]) !== false;
export function gurdwarasInto(box, { max = 100, area = "", search = () => "" } = {}) {
  let rows = null;
  const draw = () => {
    if (!rows || !box) return;
    const q = search(), r = rows.filter(g => (!area || String(g.area || g.locationName || "").toLowerCase() === area) && (!q || `${g.name} ${g.area} ${g.postcode}`.toLowerCase().includes(q))).slice(0, max);
    box.innerHTML = r.length ? r.map(g => `<a class="gurdwara" href="#/gurdwaras/${enc(g.id)}"><span class="g-ic">${icon("temple_buddhist")}</span><b>${escapeHtml(g.name || "Gurdwara")}</b><small>${escapeHtml(g.area || g.locationName || "")}</small>${g.langarTimes ? `<small class="langar">${icon("soup_kitchen")} ${escapeHtml(g.langarTimes)}</small>` : ""}</a>`).join("") : q ? emptyState("No Gurdwara matches that search.") : `<p class="muted">No Gurdwaras are listed ${area ? "in this area" : ""} yet.</p>`;
  };
  listen(collection(db, "gurdwaras"), s => { rows = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(listedGurdwara).sort((a, b) => String(a.name).localeCompare(String(b.name))); draw(); }, () => { box.innerHTML = `<p class="muted">Gurdwaras couldn't load.</p>`; });
  return draw;
}
export function viewGurdwaras(main, id) {
  if (id) return viewGurdwara(main, id);
  setTitle("Gurdwaras"); let q = "";
  main.innerHTML = `<div class="page">${pageHead({ title: "Gurdwara network", lead: "A Gurdwara is a Sikh place of worship. Everyone is welcome, and langar, the free shared meal, is open to all.", back: ["sangat", "Sangat"] })}<div class="toolbar"><label class="search">${icon("search")}<input type="search" id="g-search" placeholder="Search by name, area or postcode" aria-label="Search Gurdwaras" /></label></div><div class="gurdwaras" id="g-list">${loading()}</div><p class="small muted">Listed for information. A listing doesn't mean a Gurdwara works with or endorses SayVah.</p></div>`;
  const draw = gurdwarasInto(main.querySelector("#g-list"), { search: () => q });
  main.querySelector("#g-search").oninput = e => { q = e.target.value.trim().toLowerCase(); draw(); };
}
function viewGurdwara(main, id) {
  setTitle("Gurdwara"); main.innerHTML = `<div class="page">${loading()}</div>`;
  let g = null, seva = [], resources = [];
  const notices = list => (Array.isArray(list) ? [...list] : []).sort((a, b) => (toDate(b.postedAt) || 0) - (toDate(a.postedAt) || 0));
  const draw = () => {
    if (g === null) return;
    if (!g || !listedGurdwara(g)) { main.innerHTML = `<div class="page">${emptyState("This Gurdwara isn't listed.", `<a class="btn btn-surface" href="#/gurdwaras">All Gurdwaras</a>`)}</div>`; return; }
    setTitle(g.name);
    const address = [g.address, g.postcode].filter(Boolean).join(", "), site = safeUrl(g.website) || (/^[\w.-]+\.[a-z]{2,}/i.test(g.website || "") ? `https://${g.website}` : ""), manages = state.profile?.role === "admin" || (state.profile?.isTempleAdmin === true && (state.profile?.managedGurdwaraIds || []).includes(id));
    const lines = (list, none) => list.length ? list.map(x => `<div class="notice-item"><p>${escapeHtml(x.text || "")}</p><small>${escapeHtml([x.when, x.postedAt ? shortDate(toDate(x.postedAt)) : ""].filter(Boolean).join(" · "))}</small></div>`).join("") : `<p class="muted">${none}</p>`;
    main.innerHTML = `<div class="page"><a class="back" href="#/gurdwaras">${icon("arrow_back")} Gurdwaras</a><header class="gurdwara-hero"><span class="g-ic">${icon("temple_buddhist")}</span><div><h1>${escapeHtml(g.name)}</h1><p>${escapeHtml(g.area || "")}${g.verified === true ? ` <span class="level level-verified">${icon("verified")} Details checked by SayVah</span>` : ""}</p></div></header>
      <div class="cols"><div class="stack-lg">${g.description ? `<section class="panel"><p class="post-long">${escapeHtml(g.description)}</p></section>` : ""}
        <section class="panel"><div class="block-head"><h2>Announcements</h2>${manages ? `<button class="btn btn-surface btn-small" data-post="announcements">Add</button>` : ""}</div>${lines(notices(g.announcements).slice(0, 5), "No announcements at the moment.")}</section>
        <section class="panel"><div class="block-head"><h2>Programmes</h2>${manages ? `<button class="btn btn-surface btn-small" data-post="programmes">Add</button>` : ""}</div>${g.langarTimes ? `<div class="fact">${icon("soup_kitchen")}<div><b>Langar</b><small>${escapeHtml(g.langarTimes)}</small></div></div>` : ""}${lines(notices(g.programmes), g.langarTimes ? "" : "Programme times haven't been added yet.")}</section>
        <section class="panel"><h2>Seva opportunities</h2><div class="agenda">${agenda(seva.map(e => ({ at: e.startAt, t: e.title, s: `${Math.max(0, e.totalCapacity - e.totalSignedUp)} places left`, h: `group/${enc(e.id)}` }))) || `<p class="muted">No Group Seva planned here right now.</p>`}</div></section></div>
      <aside class="stack-lg"><section class="panel side-facts"><h2>Contact</h2>${address ? `<div class="fact">${icon("place")}<div>${escapeHtml(address)}<br><a target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/search/?api=1&query=${enc(`${g.name} ${address}`)}">Get directions</a></div></div>` : ""}${g.phone ? `<div class="fact">${icon("call")}<a href="tel:${escapeHtml(String(g.phone).replace(/[^\d+]/g, ""))}">${escapeHtml(g.phone)}</a></div>` : ""}${g.email ? `<div class="fact">${icon("mail")}<a href="mailto:${escapeHtml(g.email)}">${escapeHtml(g.email)}</a></div>` : ""}${site ? `<div class="fact">${icon("language")}<a href="${escapeHtml(site)}" target="_blank" rel="noopener noreferrer">Website</a></div>` : ""}${!address && !g.phone && !g.email && !site ? `<p class="muted">Contact details haven't been added yet.</p>` : ""}</section>
        ${resources.length ? `<section class="block"><h2>Community resources</h2><div class="stack">${resources.map(resourceCard).join("")}</div></section>` : ""}
        <section class="panel quiet"><p class="small muted">Visiting for the first time? Cover your head, take off your shoes and wash your hands. Details can change, so check with the Gurdwara. A listing doesn't mean it endorses SayVah.</p></section></aside></div></div>`;
    main.querySelectorAll("[data-post]").forEach(b => b.onclick = async () => {
      const kind = b.dataset.post, f = await askDialog(`<h2>Add ${kind === "programmes" ? "a programme" : "an announcement"}</h2><label class="field"><span>What should people know?</span><textarea name="text" rows="3" maxlength="500" required></textarea></label><label class="field"><span>When <small class="muted">(optional)</small></span><input name="when" maxlength="100" placeholder="e.g. Sundays, 10am" /></label>`, { ok: "Publish" });
      const text = String(f?.get("text") || "").trim(); if (!text) return;
      updateDoc(doc(db, "gurdwaras", id), { [kind]: arrayUnion({ text, when: String(f.get("when") || "").trim(), postedAt: Timestamp.now() }) }).then(() => toast("Published.", "ok")).catch(e => toast(friendlyError(e), "err"));
    });
  };
  listen(doc(db, "gurdwaras", id), s => { g = s.exists() ? s.data() : false; draw(); }, () => { g = false; draw(); });
  listenGroupSeva(e => { seva = e.filter(x => x.gurdwaraId === id); draw(); }, () => {});
  listen(collection(db, "communityResources"), s => { resources = s.docs.map(d => d.data()).filter(r => r.area && g && r.area === g.area).slice(0, 4); draw(); }, () => {});
}

/* ---------- Friends, endorsements, reports and blocks ---------- */
// Mirrors CommunitySocialService.sendFriendRequest.
export async function sendFriendRequest(btn, otherUid) {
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
export async function respondFriend(otherUid, status) {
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

async function reportUser(targetUid, targetName) {
  const f = await askDialog(`<h2>Report ${escapeHtml(targetName || "this member")}</h2><p class="muted">Your report goes to the SayVah moderation team. We don't tell the person who reported them. If anyone is in danger, call 999.</p>
    <label class="field"><span>Reason</span><select name="reason">${REPORT_REASONS.map(r => `<option>${escapeHtml(r)}</option>`).join("")}</select></label><label class="field"><span>What happened? <small class="muted">(optional)</small></span><textarea name="details" rows="4" maxlength="1000"></textarea></label>`, { ok: "Send report" });
  if (!f) return;
  const reason = f.get("reason"), details = String(f.get("details") || "").trim();
  try {
    // Mirrors PublicUserProfileScreen._reportUser.
    await addDoc(collection(db, "user_reports"), { type: "user", reportedUserId: targetUid, reportedUserName: targetName, reportedBy: state.user.uid, reason, details, status: "pending", createdAt: serverTimestamp() });
    await addDoc(collection(db, "moderation_events"), { type: "user_report", reportedUserId: targetUid, reportedBy: state.user.uid, reason, status: "pending", createdAt: serverTimestamp() });
    toast("Reported to the moderation team. Thank you.", "ok");
  } catch (err) { toast(friendlyError(err), "err"); }
}

// Mirrors PublicUserProfileScreen._blockUser.
async function blockUser(targetUid, targetName) {
  if (!await confirmDialog(`Block ${targetName || "this member"}?`, "You'll stop seeing their posts, comments and profile, and the SayVah team will be told. You can unblock them in Account settings.", { ok: "Block", danger: true })) return;
  const uid = state.user.uid;
  try {
    await setDoc(doc(db, "users", uid, "blockedUsers", targetUid), { blockedUserId: targetUid, blockedUserName: targetName, blockedAt: serverTimestamp() }, { merge: true });
    await setDoc(doc(db, "users", uid), { blockedUserIds: arrayUnion(targetUid), updatedAt: serverTimestamp() }, { merge: true });
    await addDoc(collection(db, "moderation_events"), {
      type: "user_block", blockedUserId: targetUid, blockedUserName: targetName, blockedBy: uid, status: "pending_review", createdAt: serverTimestamp()
    });
    toast(`${targetName || "Member"} blocked.`, "ok");
    go("people");
  } catch (err) { toast(friendlyError(err), "err"); }
}
