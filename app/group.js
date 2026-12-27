// Group Seva: langar, cleaning, setup and more at a Gurdwara. Joining needs a Verified Member (firestore.rules).
import {
  collection, doc, getDoc, setDoc, updateDoc, deleteDoc, query, where, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
  db, state, escapeHtml, icon, toDate, friendlyDay, formatTime, dateBlock, listen, toast, friendlyError, toLocalInput, enc, go, setTitle,
  loading, emptyState, pageHead, confirmDialog, isActiveMember, pickFirstBool
} from "./core.js";
import { profileNotice } from "./gate.js";
import { listenGroupSeva } from "./posts.js";

// Same shape as the app's SevaEvent.fromDoc / SevaShift.fromMap.
export function sevaEventFrom(id, data) {
  const counts = data.signupCounts && typeof data.signupCounts === "object" ? data.signupCounts : {};
  const shifts = (Array.isArray(data.shifts) ? data.shifts : [])
    .filter(s => s && typeof s === "object")
    .map(s => ({ id: String(s.id ?? ""), label: String(s.label ?? ""), startAt: toDate(s.startAt), endAt: toDate(s.endAt), capacity: Math.trunc(Number(s.capacity ?? 1)) || 1 }))
    .filter(s => s.startAt && s.endAt);
  const ev = {
    id, title: String(data.title ?? "Group seva"), description: String(data.description ?? ""),
    category: String(data.category ?? "Other"), gurdwaraId: String(data.gurdwaraId ?? ""), gurdwaraName: String(data.gurdwaraName ?? ""),
    area: String(data.area ?? ""), locationText: String(data.locationText ?? ""),
    startAt: toDate(data.startAt) || new Date(), endAt: toDate(data.endAt) || new Date(),
    status: String(data.status ?? "published"), shifts,
    filled: shift => Math.trunc(Number(counts[shift.id] ?? 0)) || 0
  };
  ev.totalCapacity = shifts.reduce((t, s) => t + s.capacity, 0);
  ev.totalSignedUp = shifts.reduce((t, s) => t + ev.filled(s), 0);
  return ev;
}

export function eventWhen(ev) { return `${friendlyDay(ev.startAt).split(", ")[0]}, ${formatTime(ev.startAt)}-${formatTime(ev.endAt)}`; }

export function signupIdFor(eventId) { return `${eventId}_${state.user.uid}`; }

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
  if (!await confirmDialog("Leave this shift?", `You'll give up your place at "${ev.title}".`, { ok: "Leave shift" })) return;
  btn.disabled = true; btn.textContent = "Leaving…";
  try {
    await deleteDoc(doc(db, "sevaEventSignups", signupIdFor(ev.id)));
    toast("You have left this shift.", "ok");
  } catch (err) {
    toast(friendlyError(err), "err");
    btn.disabled = false; btn.textContent = "Leave";
  }
}

const manages = id => state.profile?.role === "admin" || (state.profile?.isTempleAdmin === true && (state.profile?.managedGurdwaraIds || []).includes(id));
const canOrganise = () => state.profile?.role === "admin" || (state.profile?.isTempleAdmin === true && (state.profile?.managedGurdwaraIds || []).length > 0);

export function groupCard(ev, going = false) {
  const left = Math.max(0, ev.totalCapacity - ev.totalSignedUp);
  const pct = ev.totalCapacity ? Math.min(100, Math.round(ev.totalSignedUp / ev.totalCapacity * 100)) : 0;
  return `<article class="post"><div class="post-body"><p class="kind tone-green">${icon("groups")} ${escapeHtml(ev.category)}</p>
    <div class="date-row">${dateBlock(ev.startAt)}<div class="grow"><h3><a class="cover" href="#/group/${enc(ev.id)}">${escapeHtml(ev.title)}</a></h3><p class="meta"><span>${escapeHtml(eventWhen(ev))}</span></p></div></div>
    <p class="meta"><span>${escapeHtml(ev.gurdwaraName || ev.area)}</span></p><span class="fill"><span style="width:${pct}%"></span></span>
    <p class="meta strong"><span>${going ? "You're going" : left ? `${left} of ${ev.totalCapacity} places left` : `All ${ev.totalCapacity} places filled`}</span></p></div></article>`;
}

export function viewGroupSeva(main, id) {
  if (id === "new") return viewNewGroupSeva(main);
  if (id) return viewEvent(main, id);
  setTitle("Group Seva");
  main.innerHTML = `<div class="page">${pageHead({ title: "Group Seva", lead: "Join your Sangat for langar, cleaning, setup and more. Pick a shift and turn up.", back: ["seva", "Seva"], actions: canOrganise() ? `<a class="btn btn-gold" href="#/group/new">${icon("add")} New Group Seva</a>` : "" })}<div class="feed" id="g-list">${loading()}</div></div>`;
  const box = main.querySelector("#g-list"), going = new Set(); let events = null;
  const draw = () => { if (events) box.innerHTML = events.length ? events.map(e => groupCard(e, going.has(e.id))).join("") : emptyState("No Group Seva coming up right now. Check back soon, or help someone near you.", `<a class="btn btn-surface" href="#/requests">Help someone</a>`); };
  listenGroupSeva(e => { events = e; draw(); }, () => { box.innerHTML = emptyState("Group Seva couldn't load. Refresh to try again."); });
  if (state.user) listen(query(collection(db, "sevaEventSignups"), where("userId", "==", state.user.uid)), s => { going.clear(); s.docs.forEach(d => going.add(String(d.data().eventId || ""))); draw(); }, () => {});
}

function viewEvent(main, id) {
  setTitle("Group Seva");
  main.innerHTML = `<div class="page">${loading()}</div>`;
  let ev = null, mine = null, signups = [], watching = false;
  const draw = () => {
    if (ev === null) return;
    if (!ev) { main.innerHTML = `<div class="page">${emptyState("This event is no longer available.", `<a class="btn btn-surface" href="#/group">All Group Seva</a>`)}</div>`; return; }
    setTitle(ev.title);
    const ended = ev.endAt <= new Date(), cancelled = ev.status === "cancelled", organiser = manages(ev.gurdwaraId);
    const open = !mine && ev.status === "published" && !ended, canJoin = open && isActiveMember(state.profile);
    const myShift = mine && ev.shifts.find(s => s.id === mine.shiftId);
    const banner = cancelled ? `<p class="notice notice-warn">This event has been cancelled.</p>`
      : myShift ? `<p class="notice notice-ok">You're going: ${escapeHtml(myShift.label || "Seva")}, ${escapeHtml(formatTime(myShift.startAt))} to ${escapeHtml(formatTime(myShift.endAt))}. Thank you for your Seva.</p>`
      : ended ? `<p class="notice">This event has finished.</p>` : open && !canJoin ? profileNotice("In Person") : "";
    main.innerHTML = `<div class="page"><a class="back" href="#/group">${icon("arrow_back")} Group Seva</a><div class="cols"><div class="stack-lg">
      <article class="panel post-full"><p class="kind tone-green">${icon("groups")} ${escapeHtml(ev.category)}</p><h1>${escapeHtml(ev.title)}</h1>${ev.description ? `<p class="post-long">${escapeHtml(ev.description)}</p>` : ""}</article>
      <section class="panel"><h2>Shifts</h2>${banner}<div class="stack shifts">${ev.shifts.map(s => {
        const filled = ev.filled(s), full = filled >= s.capacity, isMine = mine?.shiftId === s.id;
        return `<div class="shift ${isMine ? "mine" : ""}"><div class="grow"><b>${escapeHtml(s.label || "Seva")}</b><small>${escapeHtml(formatTime(s.startAt))} to ${escapeHtml(formatTime(s.endAt))} · ${filled} of ${s.capacity} places taken</small></div>
          ${isMine && !ended ? `<button class="btn btn-line btn-small" data-leave>Leave</button>` : canJoin ? `<button class="btn btn-gold btn-small" data-join="${escapeHtml(s.id)}" ${full ? "disabled" : ""}>${full ? "Full" : "Join"}</button>` : ""}</div>`;
      }).join("") || `<p class="muted">No shifts listed yet.</p>`}</div></section>
      ${organiser ? `<section class="panel"><h2>Volunteers (${signups.length})</h2><p class="muted small">Tick people off on the day. Attended shifts count towards their Seva hours.</p><div class="stack">${signups.length ? signups.map(s => `<label class="check"><input type="checkbox" data-att="${escapeHtml(s.id)}" ${s.attended ? "checked" : ""} /><span>${escapeHtml(s.name)} <small class="muted">${escapeHtml(ev.shifts.find(x => x.id === s.shiftId)?.label || "")}</small></span></label>`).join("") : `<p class="muted">No sign-ups yet.</p>`}</div></section>` : ""}
      </div><aside class="stack-lg"><section class="panel side-facts"><div class="fact">${dateBlock(ev.startAt)}<div><b>${escapeHtml(friendlyDay(ev.startAt).split(", ")[0])}</b><small>${escapeHtml(formatTime(ev.startAt))} to ${escapeHtml(formatTime(ev.endAt))}</small></div></div>
        ${ev.gurdwaraName ? `<div class="fact">${icon("temple_buddhist")}<div>${ev.gurdwaraId ? `<a href="#/gurdwaras/${enc(ev.gurdwaraId)}">${escapeHtml(ev.gurdwaraName)}</a>` : escapeHtml(ev.gurdwaraName)}</div></div>` : ""}
        ${ev.locationText || ev.area ? `<div class="fact">${icon("place")}<div>${escapeHtml(ev.locationText || ev.area)}</div></div>` : ""}</section>
        ${organiser && !cancelled && !ended ? `<section class="panel quiet"><button class="link-button danger" id="g-cancel">${icon("event_busy")} Cancel this event</button></section>` : ""}
        <section class="panel quiet"><p class="small muted">New to a Gurdwara? Cover your head, take off your shoes and ask for the organiser. Everyone is welcome. The Gurdwara runs this Seva, not SayVah.</p></section></aside></div></div>`;
    main.querySelectorAll("[data-join]").forEach(b => b.onclick = () => joinShift(b, ev, ev.shifts.find(s => s.id === b.dataset.join)));
    main.querySelector("[data-leave]")?.addEventListener("click", e => leaveShift(e.currentTarget, ev));
    main.querySelectorAll("[data-att]").forEach(b => b.onchange = () => updateDoc(doc(db, "sevaEventSignups", b.dataset.att), { attended: b.checked, attendanceMarkedBy: state.user.uid }).then(() => toast(b.checked ? "Marked as attended." : "Attendance removed.", "ok")).catch(e => { b.checked = !b.checked; toast(friendlyError(e), "err"); }));
    main.querySelector("#g-cancel")?.addEventListener("click", async () => { if (await confirmDialog("Cancel this event?", "Volunteers will see it as cancelled. This can't be undone.", { ok: "Cancel event", cancel: "Keep it", danger: true })) updateDoc(doc(db, "sevaEvents", id), { status: "cancelled", cancelledAt: serverTimestamp() }).then(() => toast("Event cancelled.", "ok")).catch(e => toast(friendlyError(e), "err")); });
  };
  listen(doc(db, "sevaEvents", id), s => {
    ev = s.exists() ? sevaEventFrom(s.id, s.data()) : false; draw();
    if (ev && state.user && manages(ev.gurdwaraId) && !watching) { watching = true; listen(query(collection(db, "sevaEventSignups"), where("eventId", "==", id)), x => { signups = x.docs.map(d => ({ id: d.id, ...d.data() })); draw(); }, () => {}); }
  }, () => { main.innerHTML = `<div class="page">${emptyState("This event couldn't load.")}</div>`; });
  if (state.user) listen(doc(db, "sevaEventSignups", signupIdFor(id)), s => { mine = s.exists() ? s.data() : null; draw(); }, () => {});
}

// Mirrors GroupSevaService.create. Admins, and temple admins for their own Gurdwara only (rules: organiserFor).
async function viewNewGroupSeva(main) {
  setTitle("New Group Seva");
  if (!canOrganise()) { main.innerHTML = `<div class="page">${pageHead({ title: "New Group Seva", back: ["group", "Group Seva"] })}${emptyState("Group Seva is set up by a Gurdwara's own SayVah admin. Want to run something yourself? Invite people with Come Join Me.", `<a class="btn btn-surface" href="#/create/activity">Come Join Me</a>`)}</div>`; return; }
  main.innerHTML = `<div class="page">${loading()}</div>`;
  const day = new Date(); day.setDate(day.getDate() + 7); day.setHours(9, 0, 0, 0);
  const gurdwaras = new Map();
  listen(collection(db, "gurdwaras"), snap => {
    if (gurdwaras.size) return;
    snap.docs.filter(d => manages(d.id) && pickFirstBool(d.data(), ["isActive", "active"]) !== false).forEach(d => gurdwaras.set(d.id, d.data()));
    main.innerHTML = `<div class="page">${pageHead({ title: "New Group Seva", lead: "Members sign up for one shift each.", back: ["group", "Group Seva"] })}<form class="panel form narrow" id="gs-form" novalidate>
      <label class="field"><span>Title</span><input name="title" maxlength="120" placeholder="e.g. Sunday langar Seva" required /></label>
      <div class="grid2"><label class="field"><span>Type of Seva</span><select name="category">${["Langar", "Cleaning", "Setup & pack-down", "Kitchen", "Kirtan & programme", "Community outreach", "Other"].map(c => `<option>${c}</option>`).join("")}</select></label>
      <label class="field"><span>Gurdwara</span><select name="gurdwaraId">${[...gurdwaras].map(([gid, x]) => `<option value="${escapeHtml(gid)}">${escapeHtml(x.name || gid)}</option>`).join("")}</select></label></div>
      <label class="field"><span>Where</span><input name="locationText" maxlength="200" placeholder="Address, or e.g. Main hall" /></label>
      <label class="field"><span>Details <small class="muted">(optional)</small></span><textarea name="description" rows="3" maxlength="2000" placeholder="What to bring, who to ask for, dress code"></textarea></label>
      <fieldset class="field"><legend>Shifts</legend><div class="stack" id="gs-shifts"></div><button type="button" class="btn btn-line btn-small" id="gs-add">${icon("add")} Add another shift</button></fieldset>
      <p class="form-msg" role="alert"></p><div class="row end"><a class="btn btn-line" href="#/group">Cancel</a><button class="btn btn-gold" type="submit">Post event</button></div></form></div>`;
    const form = main.querySelector("#gs-form"), shifts = main.querySelector("#gs-shifts");
    const setPlace = () => { const x = gurdwaras.get(form.gurdwaraId.value) || {}; form.locationText.value = [x.address, x.postcode].filter(Boolean).join(", "); };
    form.gurdwaraId.onchange = setPlace; setPlace();
    const add = () => {
      if (shifts.children.length >= 20) return;
      const start = new Date(day.getTime() + shifts.children.length * 3 * 3600000), row = document.createElement("div");
      row.className = "shift-edit";
      row.innerHTML = `<label class="field"><span>Shift name</span><input class="s-label" maxlength="60" placeholder="e.g. Langar prep" /></label><label class="field"><span>Starts</span><input type="datetime-local" class="s-start" value="${toLocalInput(start)}" /></label><label class="field"><span>Ends</span><input type="datetime-local" class="s-end" value="${toLocalInput(new Date(start.getTime() + 3 * 3600000))}" /></label><label class="field"><span>Volunteers</span><input type="number" class="s-cap" min="1" max="200" value="5" /></label><button type="button" class="link-button">Remove</button>`;
      row.querySelector("button").onclick = () => { if (shifts.children.length > 1) row.remove(); };
      shifts.append(row);
    };
    add(); main.querySelector("#gs-add").onclick = add;
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const msg = form.querySelector(".form-msg"), btn = form.querySelector("[type=submit]"), g = gurdwaras.get(form.gurdwaraId.value);
      const list = [...shifts.children].map((r, i) => ({ id: `shift_${Date.now()}_${i}`, label: r.querySelector(".s-label").value.trim() || `Shift ${i + 1}`, start: new Date(r.querySelector(".s-start").value), end: new Date(r.querySelector(".s-end").value), capacity: Math.trunc(Number(r.querySelector(".s-cap").value)) })).sort((a, b) => a.start - b.start);
      msg.textContent = !form.title.value.trim() ? "Please add a title." : !g ? "Please choose the Gurdwara." : list.some(s => isNaN(s.start) || isNaN(s.end) || s.end <= s.start) ? "Each shift must end after it starts." : list.some(s => s.start <= new Date()) ? "Shifts must be in the future." : list.some(s => !(s.capacity >= 1)) ? "Each shift needs at least one volunteer place." : "";
      if (msg.textContent) return;
      btn.disabled = true;
      try {
        const ref = doc(collection(db, "sevaEvents"));
        await setDoc(ref, { title: form.title.value.trim(), description: form.description.value.trim(), category: form.category.value, gurdwaraId: form.gurdwaraId.value, gurdwaraName: String(g.name || ""), area: String(g.area ?? g.city ?? g.locationName ?? ""), locationText: form.locationText.value.trim(),
          startAt: Timestamp.fromDate(list[0].start), endAt: Timestamp.fromDate(new Date(Math.max(...list.map(s => s.end)))), shifts: list.map(s => ({ id: s.id, label: s.label, startAt: Timestamp.fromDate(s.start), endAt: Timestamp.fromDate(s.end), capacity: s.capacity })),
          signupCounts: Object.fromEntries(list.map(s => [s.id, 0])), shiftCapacities: Object.fromEntries(list.map(s => [s.id, s.capacity])), status: "published", createdBy: state.user.uid, createdAt: serverTimestamp() });
        toast("Group Seva posted.", "ok"); go(`group/${ref.id}`);
      } catch (err) { msg.textContent = friendlyError(err); btn.disabled = false; }
    });
  });
}
