// Chats: friends, Seva requests, SayVah Support, and the community, area and activity rooms.
// Messages and chat documents match ChatScreen, SupportChatService and CommunityService in the app,
// so the phone app and the Admin Hub see exactly the same conversations.
import {
  collection, doc, getDoc, setDoc, addDoc, deleteDoc, query, where, orderBy, limitToLast, onSnapshot, arrayUnion, arrayRemove, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
  db, state, escapeHtml, icon, toDate, ago, formatTime, listen, toast, friendlyError, enc, go, setTitle, loading, emptyState, askDialog, confirmDialog, ensureMember,
  userName, areaName, myAreaId, flag, settingsReady, reportContent, personLink
} from "./core.js";

/* ---------- Which chats have something new ---------- */
// The backend keeps no read markers, so "new" is remembered on this device only.
const readKey = () => `sv_read_${state.user?.uid}`;
let reads = {};
function loadReads() { try { reads = JSON.parse(localStorage.getItem(readKey())) || {}; } catch { reads = {}; } if (!reads.since) { reads.since = Date.now(); saveReads(); } }
function saveReads() { try { localStorage.setItem(readKey(), JSON.stringify(reads)); } catch {} }
const markRead = id => { reads[id] = Date.now(); saveReads(); document.dispatchEvent(new CustomEvent("sv-chats")); };
const when = c => toDate(c.data.lastMessageAt) || toDate(c.data.updatedAt) || toDate(c.data.createdAt);
export const isUnread = c => { const at = toDate(c.data.lastMessageAt); return Boolean(at) && c.data.lastMessageSenderId !== state.user?.uid && at.getTime() > (reads[c.id] || reads.since || 0); };
export const unreadCount = () => activeChats().filter(isUnread).length;
const isArchived = c => (c.data.archivedBy || []).includes(state.user?.uid);
const isBlockedChat = c => c.data.type === "friend" && (c.data.participantIds || []).some(p => state.blocked.has(p));
const activeChats = () => (state.chats || []).filter(c => !isArchived(c) && !isBlockedChat(c));
export function startChats(uid) {
  loadReads(); state.chats = null;
  return onSnapshot(query(collection(db, "chats"), where("participantIds", "array-contains", uid)), s => {
    state.chats = s.docs.map(d => ({ id: d.id, data: d.data() })).sort((a, b) => (when(b) || 0) - (when(a) || 0));
    document.dispatchEvent(new CustomEvent("sv-chats"));
  }, err => { console.error(err); state.chats = []; state.chatsFailed = true; document.dispatchEvent(new CustomEvent("sv-chats")); });
}

/* ---------- Opening chats ---------- */
const friendChatId = other => `friend_${[state.user.uid, other].sort().join("_")}`;
async function ensureFriendChat(other) {
  const id = friendChatId(other);
  await setDoc(doc(db, "chats", id), { type: "friend", title: "Friends chat", participantIds: [state.user.uid, other].sort(), requestId: null, updatedAt: serverTimestamp() }, { merge: true });
  return id;
}
export async function openFriendChat(other) { try { go(`chats/${enc(await ensureFriendChat(other))}`); } catch (e) { toast(friendlyError(e), "err"); } }
async function post(chatId, text) {
  const now = Timestamp.now(), senderId = state.user.uid;
  await addDoc(collection(db, "chats", chatId, "messages"), { text, senderId, createdAt: now, type: "text" });
  await setDoc(doc(db, "chats", chatId), { lastMessage: text, lastMessageSenderId: senderId, lastMessageAt: now }, { merge: true });
}
export async function sendTo(friend, text) { await post(await ensureFriendChat(friend), text); }
export async function openSupport() {
  const uid = state.user.uid, id = `support_${uid}`;
  try {
    await setDoc(doc(db, "chats", id), { type: "support", title: "SayVah Support", description: "Need help with SayVah? Message the SayVah team directly.", supportUserId: uid, participantIds: [uid, "support_team"], requestId: null, createdBy: uid, updatedAt: serverTimestamp() }, { merge: true });
    location.replace(`#/chats/${enc(id)}`);
  } catch (e) { toast(friendlyError(e), "err"); go("chats"); }
}

/* ---------- The page ---------- */
const kindOf = c => c.data.type === "support" ? ["support_agent", "gold", "Support"] : c.data.type === "friend" ? ["person", "pink", "Friend"] : ["volunteer_activism", "green", "Seva"];
const otherOf = c => (c.data.participantIds || []).find(p => p !== state.user.uid && p !== "support_team");
const titleOf = async c => c.data.type === "support" ? "SayVah Support" : c.data.type === "friend" ? userName(otherOf(c)) : c.data.requestTitle || c.data.title || "Seva chat";

export async function viewChats(main, id) {
  setTitle("Chats");
  main.innerHTML = `<div class="chat-page ${id ? "has-chat" : ""}"><section class="chat-list" aria-label="Your chats"><header><h1>Chats</h1><a class="icon-btn" href="#/friends" aria-label="Message a friend">${icon("edit_square")}</a></header>
    <div class="chips" role="group" aria-label="Show">${[["all", "All"], ["friend", "Friends"], ["seva", "Seva"], ["archived", "Archived"]].map(([k, l], i) => `<button class="chip ${i ? "" : "active"}" data-f="${k}" aria-pressed="${!i}">${l}</button>`).join("")}</div><div class="chat-rows" id="rows">${loading()}</div></section>
    <section class="chat-pane" id="pane" aria-label="Conversation"></section></div>`;
  let filter = "all";
  const rows = main.querySelector("#rows"), here = location.hash;
  await settingsReady;
  if (location.hash !== here) return;
  const rooms = [["room:main", "Community chat", "Everyone on SayVah", "forum"], ...(myAreaId() && flag("areaChatsEnabled") ? [[`room:area_${myAreaId()}`, `${areaName(myAreaId())} chat`, "People in your area", "place"]] : [])];
  const draw = async () => {
    if (!rows.isConnected) { document.removeEventListener("sv-chats", draw); return; }
    if (!state.chats) return;
    const list = (filter === "archived" ? state.chats.filter(isArchived) : activeChats()).filter(c => filter === "friend" ? c.data.type === "friend" : filter === "seva" ? !["friend", "support"].includes(c.data.type) : true);
    const titles = await Promise.all(list.map(titleOf));
    if (!rows.isConnected) return;
    rows.innerHTML = (filter === "all" ? rooms.map(([rid, t, s, ic]) => `<a class="chat-row ${rid === id ? "active" : ""}" href="#/chats/${enc(rid)}"><span class="badge-ic tone-teal">${icon(ic)}</span><span class="grow"><b>${escapeHtml(t)}</b><small>${escapeHtml(s)}</small></span></a>`).join("") + (state.chats.some(c => c.data.type === "support") ? "" : `<a class="chat-row" href="#/support"><span class="badge-ic tone-gold">${icon("support_agent")}</span><span class="grow"><b>SayVah Support</b><small>Ask our team anything</small></span></a>`) : "")
      + list.map((c, i) => { const [ic, tone, label] = kindOf(c), unread = c.id !== id && isUnread(c); return `<a class="chat-row ${c.id === id ? "active" : ""} ${unread ? "unread" : ""}" href="#/chats/${enc(c.id)}"><span class="badge-ic tone-${tone}">${icon(ic)}</span><span class="grow"><b>${escapeHtml(titles[i])}</b><small>${escapeHtml(c.data.lastMessage || `${label} chat`)}</small></span><span class="chat-side"><time>${when(c) ? escapeHtml(ago(when(c))) : ""}</time>${unread ? `<span class="dot"><span class="sr-only">New messages</span></span>` : ""}</span></a>`; }).join("")
      + (list.length || filter === "all" ? "" : `<p class="muted pad">${{ friend: "No friend chats yet.", seva: "Seva chats open once an admin approves the connection.", archived: "Nothing archived." }[filter]}</p>`)
      + (state.chatsFailed ? `<p class="muted pad">Your chats couldn't load. Refresh to try again.</p>` : "");
  };
  document.addEventListener("sv-chats", draw);
  main.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { filter = b.dataset.f; main.querySelectorAll("[data-f]").forEach(x => { x.classList.toggle("active", x === b); x.setAttribute("aria-pressed", x === b); }); draw(); });
  draw();
  const pane = main.querySelector("#pane");
  if (!id) pane.innerHTML = `<div class="chat-empty">${icon("chat")}<h2>Pick a chat</h2><p class="muted">Or say hello in the community chat. Someone's usually about.</p><a class="btn btn-surface" href="#/chats/room:main">Community chat</a></div>`;
  else if (id.startsWith("room:")) openRoom(pane, id.slice(5)); else openChat(pane, id);
}

function shell(pane, { title, sub = "", menu = "", note = "" }) {
  pane.innerHTML = `<header class="chat-head"><a class="icon-btn only-small" href="#/chats" aria-label="Back to chats">${icon("arrow_back")}</a><div class="grow"><h2 id="c-title">${escapeHtml(title)}</h2><p class="muted small" id="c-sub">${sub}</p></div><div class="row" id="c-menu">${menu}</div></header>${note ? `<p class="chat-note">${note}</p>` : ""}<div id="c-gate"></div>
    <div class="messages" id="msgs" role="log" aria-live="polite" tabindex="0" aria-label="Messages">${loading()}</div><form class="chat-form" id="c-form"><textarea id="c-in" rows="1" maxlength="1000" placeholder="Write a message" aria-label="Message"></textarea><button class="btn btn-gold" type="submit" aria-label="Send">${icon("send")}</button></form>`;
}
function bubbles(box, list, { names = false } = {}) {
  const uid = state.user.uid, atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 120 || !box.querySelector(".bubble");
  let day = "", last = "";
  box.innerHTML = list.length ? list.map(m => {
    const at = toDate(m.createdAt), d = at ? at.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : day, mine = m.by === uid;
    const divider = d !== day ? `<p class="day">${escapeHtml(d)}</p>` : ""; if (d !== day) last = ""; day = d;
    if (m.system) { last = ""; return `${divider}<p class="system">${escapeHtml(m.text)}</p>`; }
    const who = names && !mine && last !== m.by ? `<span class="who">${personLink(m.by, m.name)}</span>` : ""; last = m.by;
    return `${divider}<div class="bubble ${mine ? "mine" : ""}">${who}<p>${escapeHtml(m.text)}</p><footer><time>${escapeHtml(at ? formatTime(at) : "Sending")}</time>${names ? mine ? `<button data-del="${escapeHtml(m.id)}">Delete</button>` : `<button data-rep="${escapeHtml(m.id)}">Report</button>` : ""}</footer></div>`;
  }).join("") : `<p class="system">No messages yet. Say hello.</p>`;
  if (atEnd) box.scrollTop = box.scrollHeight;
}
function composer(pane, send) {
  const form = pane.querySelector("#c-form"), input = pane.querySelector("#c-in"); let busy = false;
  input.oninput = () => { input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight, 160)}px`; };
  input.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
  form.onsubmit = async e => {
    e.preventDefault(); const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    try { if (await send(text) !== false) { input.value = ""; input.style.height = "auto"; } } catch (err) { toast(`Message not sent. ${friendlyError(err)}`, "err"); }
    busy = false; input.focus();
  };
}

function openChat(pane, id) {
  const uid = state.user.uid; let chat = null, open = false, reqUnsub = false;
  shell(pane, { title: "Chat", menu: `<button class="icon-btn" id="arch" aria-label="Archive chat">${icon("archive")}</button><button class="icon-btn" id="rep" aria-label="Report chat">${icon("flag")}</button>` });
  const gate = html => { pane.querySelector("#c-gate").innerHTML = html; pane.querySelector("#c-form").hidden = !open; };
  pane.querySelector("#c-form").hidden = true;
  listen(doc(db, "chats", id), async s => {
    if (!s.exists()) { pane.innerHTML = emptyState("This chat isn't available.", `<a class="btn btn-surface" href="#/chats">All chats</a>`); return; }
    const d = s.data(), other = otherOf({ data: d }), first = !chat; chat = d;
    const title = await titleOf({ data: d });
    if (!pane.querySelector("#c-title")) return;
    pane.querySelector("#c-title").textContent = title; setTitle(title);
    const arch = pane.querySelector("#arch"), archived = (d.archivedBy || []).includes(uid);
    arch.innerHTML = icon(archived ? "unarchive" : "archive"); arch.setAttribute("aria-label", archived ? "Move back to chats" : "Archive chat");
    arch.onclick = () => setDoc(s.ref, { archivedBy: archived ? arrayRemove(uid) : arrayUnion(uid), updatedAt: serverTimestamp() }, { merge: true }).then(() => { toast(archived ? "Moved back to your chats." : "Archived.", "ok"); if (!archived) go("chats"); }).catch(e => toast(friendlyError(e), "err"));
    if (d.type === "support") { open = true; pane.querySelector("#rep").hidden = true; pane.querySelector("#c-sub").textContent = "Our team replies here. In an emergency, call 999."; gate(""); return; }
    if (d.type === "friend") {
      pane.querySelector("#c-sub").innerHTML = `<a href="#/people/${enc(other)}">View profile</a>`;
      open = !state.blocked.has(other); gate(open ? "" : `<p class="notice notice-warn">You've blocked this member, so you can't message each other.</p>`); return;
    }
    if (d.requestId && first && !reqUnsub) {
      reqUnsub = true;
      const name = other ? await userName(other) : "";
      if (!pane.querySelector("#c-sub")) return;
      listen(doc(db, "requests", d.requestId), r => {
        const q = r.data() || {}, mine = q.requesterId === uid;
        pane.querySelector("#c-sub").innerHTML = `${name ? `With ${escapeHtml(name)}. ` : ""}<a href="#/${mine ? "mine" : "helping"}/${enc(d.requestId)}">View the request</a>`;
        // Same as the app: open while the Seva is agreed or finished.
        open = ["accepted", "active", "in_progress", "completed"].includes(String(q.status || "").toLowerCase());
        gate(open ? "" : `<p class="notice">${icon("lock")} ${q.status === "cancelled" ? "This request was cancelled, so the chat is closed." : "This chat opens once a SayVah admin approves the connection."}</p>`);
      }, () => { open = false; gate(`<p class="notice">${icon("lock")} This request isn't available any more.</p>`); });
    } else if (!d.requestId) { open = true; gate(""); }
  }, () => { pane.innerHTML = emptyState("You don't have access to this chat.", `<a class="btn btn-surface" href="#/chats">All chats</a>`); });
  const box = pane.querySelector("#msgs");
  listen(query(collection(db, "chats", id, "messages"), orderBy("createdAt", "asc"), limitToLast(200)), s => {
    bubbles(box, s.docs.map(d => { const m = d.data(); return { id: d.id, by: m.senderId, text: m.text || m.message || "", createdAt: m.createdAt, system: m.type && m.type !== "text" || m.senderId === "system" }; }));
    markRead(id);
  }, () => { box.innerHTML = `<p class="system">Messages couldn't load.</p>`; });
  composer(pane, text => { if (!open) { toast("This chat is locked at the moment.", "err"); return false; } return post(id, text); });
  pane.querySelector("#rep").onclick = async () => {
    const f = await askDialog(`<h2>Report this chat</h2><p class="muted">The SayVah team will be able to look into it. We don't tell the other person. If anyone is in danger, call 999.</p><label class="field"><span>Reason</span><select name="reason">${["Abusive or inappropriate", "Harassment or bullying", "Asking for money", "Unsafe behaviour", "Spam", "Other"].map(r => `<option>${r}</option>`).join("")}</select></label><label class="field"><span>Details <small class="muted">(optional)</small></span><textarea name="details" rows="3" maxlength="1000"></textarea></label>`, { ok: "Send report" });
    if (!f || !chat) return;
    addDoc(collection(db, "reports"), { type: "chat", chatId: id, chatTitle: pane.querySelector("#c-title")?.textContent || "Chat", reporterId: uid, reportedUserId: otherOf({ data: chat }) || null, reason: f.get("reason"), details: String(f.get("details") || "").trim(), status: "open", createdAt: serverTimestamp() })
      .then(() => toast("Thank you. The SayVah team will review this.", "ok")).catch(e => toast(friendlyError(e), "err"));
  };
}

async function openRoom(pane, room) {
  const activity = room.startsWith("activity_") ? room.slice(9) : "", area = room.startsWith("area_") ? room.slice(5) : "";
  shell(pane, { title: activity ? "Group chat" : area ? `${areaName(area) || "Area"} chat` : "Community chat", sub: activity ? "For everyone who's going" : "Open to all SayVah members", note: "Everyone here can read this. Keep phone numbers and addresses out of it." });
  const box = pane.querySelector("#msgs"), path = `communityRooms/${room}/messages`; let list = [];
  setTitle(pane.querySelector("#c-title").textContent);
  if (activity) getDoc(doc(db, "communityPosts", activity)).then(s => { const t = s.data()?.title; if (t && pane.querySelector("#c-title")) { pane.querySelector("#c-title").textContent = t; pane.querySelector("#c-sub").innerHTML = `<a href="#/post/${enc(activity)}">For everyone who's going</a>`; } }).catch(() => {});
  if (!flag("chatEnabled")) { pane.querySelector("#c-form").hidden = true; pane.querySelector("#c-gate").innerHTML = `<p class="notice">The SayVah team has paused community chat for now.</p>`; }
  listen(query(collection(db, path), orderBy("createdAt", "asc"), limitToLast(200)), s => {
    list = s.docs.map(d => ({ id: d.id, by: d.data().authorId, name: d.data().authorName, text: d.data().text, createdAt: d.data().createdAt })).filter(m => !state.blocked.has(m.by));
    bubbles(box, list, { names: true });
  }, () => { pane.querySelector("#c-form").hidden = true; box.innerHTML = activity ? `<p class="system">Join the activity first, then its chat opens here. <a href="#/post/${enc(activity)}">See the activity</a></p>` : `<p class="system">Chat couldn't load. Refresh to try again.</p>`; });
  box.onclick = async e => {
    const del = e.target.closest("[data-del]")?.dataset.del, rep = e.target.closest("[data-rep]")?.dataset.rep;
    if (del && await confirmDialog("Delete this message?", "It will be removed for everyone.", { ok: "Delete", danger: true })) deleteDoc(doc(db, path, del)).catch(err => toast(friendlyError(err), "err"));
    if (rep) { const m = list.find(x => x.id === rep); reportContent(`${path}/${rep}`, "Community chat message", m.by); }
  };
  composer(pane, async text => { const me = await ensureMember(); if (!me) return false; await addDoc(collection(db, path), { authorId: me.uid, authorName: me.name, text, createdAt: serverTimestamp() }); });
}
