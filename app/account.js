// Signing in and joining, profile, membership, notifications and account settings.
// Field names mirror SignUpPage, EditProfileScreen, the verification checklist and NotificationInboxScreen.
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, query, where, orderBy, limit, writeBatch, deleteField, serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import {
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signOut
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import { ref as storageRef, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-storage.js";
import { callFunction } from "./firebase-init.js";
import { NOT_A_BACKGROUND_CHECK, ensureCommunityMember, isCommunityMember } from "./membership.js";
import {
  auth, db, storage, state, root, USING_EMULATORS, APP_STORE_URL, PLAY_STORE_URL, SKILLS, BADGE_LABELS, escapeHtml, pickFirstString, icon, toDate, ago, displayName, listen, toast, friendlyError,
  isActiveMember, isVerified, isRestricted, missingRequirements, verificationStatus, phoneLooksRight, normalizeLinkedin, isSelectableArea,
  enc, go, setTitle, loading, emptyState, pageHead, askDialog
} from "./core.js";
import { membershipLevel, badge } from "./gate.js";

export function renderSignIn() {
  setTitle("Sign in");
  root.innerHTML = `
    <main class="signin">
      <a class="signin-brand" href="/"><span class="mark" aria-hidden="true">ੴ</span><span>SayVah</span></a>
      <section class="signin-card" aria-labelledby="signin-title">
        <h1 id="signin-title">Sign in to SayVah</h1>
        <p>Use the same email and password as the SayVah app. Everything you do here shows up on your phone too.</p>
        ${USING_EMULATORS ? `<p class="notice notice-warn">Test mode: connected to the local emulators, not the real SayVah.</p>` : ""}
        <form id="signin-form" novalidate>
          <label class="field"><span>Email address</span><input id="si-email" type="email" autocomplete="email" required /></label>
          <label class="field"><span>Password</span><input id="si-password" type="password" autocomplete="current-password" required /></label>
          <p class="form-msg" id="si-msg" role="alert"></p>
          <button class="btn btn-gold btn-block" type="submit" id="si-submit">Sign in</button>
          <button class="link-button" type="button" id="si-forgot">Forgotten your password?</button>
        </form>
      </section>
      <section class="signin-new">
        <h2>New to SayVah?</h2>
        <p>Joining takes a minute: your name, email and a password. You can look around first without an account.</p>
        <div class="row">
          <a class="btn btn-gold" href="#/join-sayvah">Create an account</a>
          <a class="btn btn-surface" href="#/">Look around first</a>
        </div>
        <p class="small">Prefer your phone? Get the app on the <a href="${APP_STORE_URL}" target="_blank" rel="noopener noreferrer">App Store</a> or <a href="${PLAY_STORE_URL}" target="_blank" rel="noopener noreferrer">Google Play</a>.</p>
      </section>
      <a class="signin-home" href="/">${icon("arrow_back")} Back to sayvah.co.uk</a>
    </main>`;
  const form = document.getElementById("signin-form");
  const msg = document.getElementById("si-msg");
  const submit = document.getElementById("si-submit");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const email = document.getElementById("si-email").value.trim();
    const password = document.getElementById("si-password").value;
    if (!email || !password) { msg.textContent = "Enter your email address and password."; return; }
    submit.disabled = true; submit.textContent = "Signing in…"; msg.textContent = "";
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      const code = err?.code || "";
      msg.textContent = code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")
        ? "That email and password don't match a SayVah account."
        : code.includes("too-many-requests") ? "Too many attempts. Wait a few minutes, or reset your password." : friendlyError(err);
      submit.disabled = false; submit.textContent = "Sign in";
    }
  });
  document.getElementById("si-forgot").addEventListener("click", async () => {
    const email = document.getElementById("si-email").value.trim();
    if (!email) { msg.textContent = "Type your email address above first, then press this again."; return; }
    try {
      await sendPasswordResetEmail(auth, email);
      msg.textContent = `If ${email} has a SayVah account, a reset link is on its way.`;
    } catch (err) { msg.textContent = friendlyError(err); }
  });
}

// Mirrors SignUpPage in the app: no role, photo, area or phone needed to join.
export function renderSignUp() {
  setTitle("Join");
  root.innerHTML = `
    <main class="signin">
      <a class="signin-brand" href="/"><span class="mark" aria-hidden="true">ੴ</span><span>SayVah</span></a>
      <section class="signin-card" aria-labelledby="join-title">
        <h1 id="join-title">Join SayVah</h1>
        <p>Give and receive Seva online, post, join groups and make friends. You can get verified later if you want to do Seva in person.</p>
        <form id="join-form" novalidate>
          <label class="field"><span>Full name</span><input name="fullName" maxlength="100" autocomplete="name" required /></label>
          <label class="field"><span>Email address</span><input name="email" type="email" autocomplete="email" required /></label>
          <label class="field"><span>Password <small class="muted">(at least 6 characters)</small></span><input name="password" type="password" autocomplete="new-password" minlength="6" required /></label>
          <label class="check"><input type="checkbox" name="adult" /><span>I am 18 or over</span></label>
          <label class="check"><input type="checkbox" name="terms" /><span>I agree to the <a href="/terms/" target="_blank">Terms</a>, <a href="/privacy/" target="_blank">Privacy Policy</a> and <a href="/safety/code-of-conduct/" target="_blank">community guidelines</a></span></label>
          <p class="form-msg" id="join-msg" role="alert"></p>
          <button class="btn btn-gold btn-block" type="submit" id="join-submit">Create account</button>
          <a class="link-button" href="#/signin">I already have an account</a>
        </form>
      </section>
      <a class="signin-home" href="/">${icon("arrow_back")} Back to sayvah.co.uk</a>
    </main>`;
  document.getElementById("join-form").addEventListener("submit", signUp);
}

async function signUp(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const msg = document.getElementById("join-msg");
  const button = document.getElementById("join-submit");
  const fullName = form.fullName.value.trim(), email = form.email.value.trim();
  const password = form.password.value.trim(); // The app trims it too.
  msg.textContent = !fullName || !email || !password ? "Please add your name, email and a password."
    : password.length < 6 ? "Password must be at least 6 characters."
    : !form.adult.checked || !form.terms.checked ? "Please tick both boxes to continue." : "";
  if (msg.textContent) return;
  button.disabled = true; button.textContent = "Creating your account…";
  state.joining = true;
  try {
    // If an earlier try made the login but couldn't save the profile, carry on with it.
    let user = auth.currentUser;
    if (user?.email?.toLowerCase() !== email.toLowerCase()) user = (await createUserWithEmailAndPassword(auth, email, password)).user;
    await setDoc(doc(db, "users", user.uid), {
      uid: user.uid,
      fullName,
      role: "both", // Everyone can give and receive Seva. Older app versions still read this field.
      adultConfirmedAt: serverTimestamp(),
      termsAcceptedAt: serverTimestamp(),
      createdAt: serverTimestamp()
    }, { merge: true });
    try { await touchTrustProfile(user); } catch { /* retried when the profile is saved */ }
    try { await sendEmailVerification(user); } catch { /* they can ask for another link */ }
    state.joining = false;
    document.dispatchEvent(new CustomEvent("sv-joined"));
  } catch (err) {
    state.joining = false;
    const code = err?.code || "";
    msg.textContent = code.includes("email-already-in-use") ? "That email already has a SayVah account. Sign in instead."
      : code.includes("invalid-email") ? "That email address doesn't look right."
      : code.includes("weak-password") ? "Please choose a stronger password." : friendlyError(err);
    button.disabled = false; button.textContent = "Create account";
  }
}

/* ---------- Profile ---------- */
export async function viewProfile(main) {
  setTitle("Edit profile");
  const user = state.user;
  const uid = user.uid;
  main.innerHTML = `<div class="page">${loading("Loading your profile…")}</div>`;

  const [userSnap, contactSnap, areasSnap, gurdwarasSnap] = await Promise.all([
    getDoc(doc(db, "users", uid)),
    getDoc(doc(db, "users", uid, "private", "contact")).catch(() => null),
    getDocs(collection(db, "locations")).catch(() => null),
    getDocs(query(collection(db, "gurdwaras"), orderBy("name"))).catch(() => null)
  ]);
  if (!location.hash.startsWith("#/profile")) return;
  const p = userSnap.data() || {};
  const contact = contactSnap?.data() || {};
  // Older app versions kept contact details on the public profile.
  const phone = contact.phone || p.phone || "";
  state.phone = phone;
  const homePostcode = contact.homePostcode || p.homePostcode || "";
  const areas = (areasSnap?.docs || []).map(d => ({ id: d.id, data: d.data() }))
    .filter(a => isSelectableArea(a.data))
    .map(a => ({ id: a.id, name: pickFirstString(a.data, ["name", "title", "area"]), region: pickFirstString(a.data, ["region", "county", "serviceRegion", "serviceArea"]) }))
    .filter(a => a.name).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const gurdwaras = (gurdwarasSnap?.docs || []).map(d => ({ id: d.id, name: String(d.data().name || "Unnamed Gurdwara") }));

  let areaId = pickFirstString(p, ["locationId"]);
  const areaName = pickFirstString(p, ["locationName", "area", "location"]);
  if (!areas.some(a => a.id === areaId)) areaId = areas.find(a => a.name.toLowerCase() === areaName.toLowerCase())?.id || "";
  const originalOrgId = String(p.organisationId || "");
  const originalOrgStatus = String(p.organisationStatus || "none");
  const skills = new Set(Array.isArray(p.skills) ? p.skills.map(String) : []);
  const photoUrl = String(p.photoUrl || "");
  const radius = Math.round(Number(p.preferredRadiusMiles ?? 10)) || 10;
  const orgStatusText = { pending: "Waiting for the Gurdwara to confirm", approved: "Confirmed", rejected: "Not confirmed" }[originalOrgStatus] || "";

  main.innerHTML = `
    <div class="page profile-page">
      ${pageHead({ title: "Edit profile", lead: "This is what other members see. Changes show up in the app straight away.", actions: `<a class="btn btn-surface" href="#/people/${enc(uid)}">${icon("visibility")} See how it looks</a>` })}
      <form id="profile-form" class="new-form profile-grid" novalidate>
        <div class="stack-lg">
          <section class="panel">
            <h2>Photo</h2>
            <div class="photo-row">
              <span id="avatar-preview" class="avatar-lg">${escapeHtml(displayName(p).charAt(0))}${photoUrl ? `<img src="${escapeHtml(photoUrl)}" alt="Your profile picture" onerror="this.remove()" />` : ""}</span>
              <div class="stack">
                <label class="btn btn-surface btn-small file-btn">Choose a new photo<input type="file" name="photo" accept="image/*" /></label>
                <button type="button" class="link-button" id="remove-photo" ${photoUrl ? "" : "hidden"}>Remove photo</button>
                <p class="muted small">A clear photo of your face helps people trust who they're meeting.</p>
              </div>
            </div>
          </section>
          <section class="panel">
            <h2>About you</h2>
            <label class="field"><span>Full name</span><input name="fullName" maxlength="80" required value="${escapeHtml(p.fullName || "")}" /></label>
            <label class="field"><span>Your SayVah area</span>
              <select name="areaId" required>
                <option value="">Choose your area</option>
                ${areas.map(a => `<option value="${escapeHtml(a.id)}" ${a.id === areaId ? "selected" : ""}>${escapeHtml(a.name)}${a.region ? ` (${escapeHtml(a.region)})` : ""}</option>`).join("")}
              </select></label>
            ${!areaId && areaName ? `<p class="muted small">Your profile currently says "${escapeHtml(areaName)}". Pick the matching area from the list.</p>` : ""}
            <label class="field"><span>Gurdwara or organisation</span>
              <select name="organisationId">
                <option value="">No affiliation</option>
                ${gurdwaras.map(g => `<option value="${escapeHtml(g.id)}" ${g.id === originalOrgId ? "selected" : ""}>${escapeHtml(g.name)}</option>`).join("")}
              </select></label>
            <p class="muted small" id="org-note">${orgStatusText ? `Status: ${escapeHtml(orgStatusText)}.` : "Choosing one asks that Gurdwara's admin to confirm you."}</p>
            <label class="field"><span>About you <small class="muted">(optional)</small></span><textarea name="about" rows="4" maxlength="600" placeholder="A little about you and how you like to help">${escapeHtml(p.about || "")}</textarea></label>
            <label class="field"><span>LinkedIn profile <small class="muted">(optional)</small></span><input name="linkedinUrl" inputmode="url" placeholder="linkedin.com/in/your-name" value="${escapeHtml(p.linkedinUrl || "")}" /></label>
          </section>
          <section class="panel">
            <h2>Skills you can offer</h2>
            <p class="muted small">Requests that match your skills are shown to you first.</p>
            <div class="chips">${SKILLS.map(sk => `<label class="chip-check"><input type="checkbox" name="skills" value="${escapeHtml(sk)}" ${skills.has(sk) ? "checked" : ""} /><span>${escapeHtml(sk)}</span></label>`).join("")}</div>
            <label class="field"><span>How far you're happy to travel: <b id="radius-out">${radius} miles</b></span>
              <input type="range" name="radius" min="1" max="50" step="1" value="${radius}" class="range" /></label>
          </section>
        </div>

        <div class="stack-lg">
          <section class="panel tone-panel gold"><h2>Want to do Seva in person?</h2><p>Your photo, area and phone number are what our team checks first.</p><a class="btn btn-surface" href="#/membership">Membership and verification</a></section>
          <section class="panel">
            <h2>Private contact details</h2>
            <p class="muted small">Only you, SayVah admins and your Gurdwara's admin can see these. Other members never do. We ring your phone number to confirm it before approving you for in-person Seva.</p>
            <label class="field"><span>Phone number</span><input name="phone" type="tel" maxlength="40" autocomplete="tel" value="${escapeHtml(phone)}" /></label>
            <label class="field"><span>Home postcode</span><input name="homePostcode" maxlength="16" autocomplete="postal-code" value="${escapeHtml(homePostcode)}" /></label>
            <label class="field"><span>Emergency contact name</span><input name="emergencyContactName" maxlength="80" value="${escapeHtml(contact.emergencyContactName || "")}" /></label>
            <label class="field"><span>Emergency contact phone</span><input name="emergencyContactPhone" type="tel" maxlength="40" value="${escapeHtml(contact.emergencyContactPhone || "")}" /></label>
            <p class="muted small">Sign-in email: ${escapeHtml(user.email || "")}</p>
          </section>
        </div>

        <div class="submit-bar profile-submit">
          <p class="form-msg" id="profile-msg" role="alert"></p>
          <button class="btn btn-gold" type="submit" id="profile-save">Save changes</button>
        </div>
      </form>
    </div>`;

  const form = document.getElementById("profile-form");
  let removePhoto = false;
  form.radius.addEventListener("input", () => { document.getElementById("radius-out").textContent = `${form.radius.value} miles`; });
  form.organisationId.addEventListener("change", () => {
    const id = form.organisationId.value;
    document.getElementById("org-note").textContent = !id ? "No affiliation."
      : id === originalOrgId && orgStatusText ? `Status: ${orgStatusText}.` : "That Gurdwara's admin will be asked to confirm you.";
  });
  form.photo.addEventListener("change", () => {
    const file = form.photo.files[0];
    if (!file) return;
    removePhoto = false;
    const img = new Image();
    img.src = URL.createObjectURL(file);
    img.alt = "Your new profile picture";
    document.getElementById("avatar-preview").replaceChildren(img);
    document.getElementById("remove-photo").hidden = false;
  });
  document.getElementById("remove-photo").addEventListener("click", () => {
    removePhoto = true;
    form.photo.value = "";
    document.getElementById("avatar-preview").textContent = displayName(p).charAt(0);
    document.getElementById("remove-photo").hidden = true;
  });
  form.addEventListener("submit", e => saveProfile(e, { form, areas, gurdwaras, originalOrgId, originalOrgStatus, photoUrl, getRemovePhoto: () => removePhoto }));
}

export function renderStatusPanel() {
  const panel = document.getElementById("status-panel");
  if (!panel) return;
  const p = state.profile || {};
  const status = verificationStatus(p);
  const missing = missingRequirements(p);
  const review = pickFirstString(p, ["verificationReviewMessage"]);
  if (!phoneLooksRight(state.phone)) missing.push("a phone number (10 to 15 digits)");
  const submit = `<button type="button" class="btn btn-gold btn-small" id="submit-review">Submit for approval</button>`;
  const inPersonNeeds = `<p class="notice notice-warn">For in-person Seva, your profile still needs ${escapeHtml(missing.join(", ") || "approval")}. <a href="#/profile">Edit your profile</a>, then come back and submit it.</p>`;
  const body = `<p>${badge(membershipLevel())}</p>` + (
    status === "verified" ? (missingRequirements(p).length ? `<p class="notice notice-warn">You're approved, but your profile still needs ${escapeHtml(missingRequirements(p).join(", "))}.</p>` : `<p class="notice notice-ok">You're approved for Seva in person and online.</p>`)
    : status === "pending_review" ? `<p class="notice">Thanks, a SayVah admin is checking your details and will ring your number. In-person Seva opens once you're approved.</p>`
    : (status === "changes_requested" ? `<p class="notice notice-warn">An admin asked for some changes${review ? `: “${escapeHtml(review)}”` : "."} Update your profile, then submit it again.</p>` : "")
      + (status === "incomplete" || missing.length ? inPersonNeeds : status === "changes_requested" ? submit : `<p class="notice">Your profile is ready. Send it to a SayVah admin for approval.</p>${submit}`)
  ) + `<p class="muted small">${escapeHtml(NOT_A_BACKGROUND_CHECK)}</p>`;
  panel.innerHTML = `<h2>Account status</h2>${body}`;
  document.getElementById("submit-review")?.addEventListener("click", submitForReview);
}

// Mirrors the verification checklist's submit in the app.
async function submitForReview(e) {
  const btn = e.currentTarget;
  btn.disabled = true; btn.textContent = "Sending…";
  try {
    const uid = state.user.uid;
    const latest = (await getDoc(doc(db, "users", uid))).data() || {};
    if (verificationStatus(latest) === "pending_review") return;
    const contact = (await getDoc(doc(db, "users", uid, "private", "contact"))).data() || {};
    if (!phoneLooksRight(contact.phone || latest.phone)) throw new Error("Please add and save a phone number we can ring to confirm.");
    if (missingRequirements(latest).length || isVerified(latest)) throw new Error("Please complete the missing profile items and save first.");
    await setDoc(doc(db, "users", uid), {
      verificationStatus: "pending_review",
      verificationRequestedAt: serverTimestamp(),
      verificationReviewMessage: null,
      isVerified: false,
      updatedAt: serverTimestamp()
    }, { merge: true });
    toast("Sent. A SayVah admin will check your account.", "ok");
  } catch (err) {
    toast(friendlyError(err), "err");
    btn.disabled = false; btn.textContent = "Submit for approval";
  }
}

// Mirrors EditProfileScreen.saveProfile in the app.
async function saveProfile(event, ctx) {
  event.preventDefault();
  const { form, areas, gurdwaras, originalOrgId, originalOrgStatus } = ctx;
  const msg = document.getElementById("profile-msg");
  const button = document.getElementById("profile-save");
  const user = state.user;
  const val = name => String(form[name]?.value || "").trim();
  const fullName = val("fullName");
  const area = areas.find(a => a.id === form.areaId.value);
  const linkedinRaw = val("linkedinUrl");
  const linkedinUrl = normalizeLinkedin(linkedinRaw);
  const file = form.photo.files[0];
  msg.textContent = "";

  if (!fullName || !area) { msg.textContent = "Please fill in at least your full name and area."; return; }
  if (linkedinRaw && !linkedinUrl) { msg.textContent = "That LinkedIn link doesn't look right. Use your profile address, e.g. linkedin.com/in/your-name."; return; }
  if (file && !file.type.startsWith("image/")) { msg.textContent = "Your photo needs to be an image file."; return; }
  if (file && file.size >= 10 * 1024 * 1024) { msg.textContent = "That photo is too big. Please use one under 10 MB."; return; }

  button.disabled = true; button.textContent = "Saving…";
  try {
    let photoUrl = ctx.getRemovePhoto() ? "" : ctx.photoUrl;
    if (file) {
      const uploaded = await uploadBytes(storageRef(storage, `profile_pictures/${user.uid}/profile_${Date.now()}.jpg`), file, { contentType: file.type || "image/jpeg" });
      photoUrl = await getDownloadURL(uploaded.ref);
    }
    const orgId = form.organisationId.value;
    const orgName = gurdwaras.find(g => g.id === orgId)?.name || "";
    const orgStatus = !orgId ? "none" : orgId === originalOrgId ? originalOrgStatus : "pending";

    // Role is deliberately not saved here, as in the app.
    await setDoc(doc(db, "users", user.uid), {
      fullName,
      // Contact details are saved privately below; clear any legacy public copies.
      phone: deleteField(),
      email: deleteField(),
      homePostcode: deleteField(),
      area: area.name,
      locationName: area.name,
      locationId: area.id,
      affiliation: orgName,
      organisationId: orgId,
      organisationName: orgName,
      organisationStatus: orgStatus,
      about: val("about"),
      linkedinUrl: linkedinUrl || deleteField(),
      photoUrl,
      skills: [...form.querySelectorAll("input[name=skills]:checked")].map(i => i.value),
      preferredRadiusMiles: Number(form.radius.value)
    }, { merge: true });

    await setDoc(doc(db, "users", user.uid, "private", "contact"), {
      phone: val("phone"),
      email: user.email ?? null,
      homePostcode: val("homePostcode"),
      emergencyContactName: val("emergencyContactName"),
      emergencyContactPhone: val("emergencyContactPhone"),
      updatedAt: serverTimestamp()
    }, { merge: true });

    try { await touchTrustProfile(user); } catch { /* the server keeps it in sync anyway */ }

    toast("Profile saved.", "ok");
    go(`people/${user.uid}`);
  } catch (err) {
    msg.textContent = friendlyError(err);
    button.disabled = false; button.textContent = "Save changes";
  }
}

// Mirrors TrustService.syncAndRecalculate: make sure the trust profile exists, then nudge it.
export async function touchTrustProfile(user) {
  const trustRef = doc(db, "trustProfiles", user.uid);
  if (!(await getDoc(trustRef)).exists()) {
    await setDoc(trustRef, {
      userId: user.uid, trustScore: 50, ratingAverage: 0.0, ratingCount: 0, ratingTotal: 0,
      completedRequests: 0, completedHelps: 0, cancelCount: 0, reportCount: 0, noShowCount: 0,
      emailVerified: user.emailVerified, phoneVerified: false, idVerified: false, photoVerified: false,
      backgroundCheckVerified: false, badgeLevel: "new", createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
  }
  await setDoc(trustRef, { userId: user.uid, emailVerified: user.emailVerified, updatedAt: serverTimestamp() }, { merge: true });
}

/* ---------- Membership and verification ---------- */
export async function viewMembership(main) {
  setTitle("Membership and verification");
  main.innerHTML = `<div class="page">${pageHead({ title: "Membership and verification", lead: "What you can do now, and how to open up the rest." })}
    <div class="cols"><div class="stack-lg"><section class="panel" id="status-panel">${state.user ? loading() : `<h2>You're looking around as a visitor</h2><p class="muted">Create a free account to ask, answer, post and help.</p><a class="btn btn-gold" href="#/signin">Join free or sign in</a>`}</section>
      <div class="tiers"><section class="panel tier"><h2>${icon("favorite")} Community Member</h2><p class="muted small">Confirm your email and agree the community guidelines.</p><ul class="ticks">${["Give and receive Seva online", "Ask and answer questions, post and react", "Join groups and Community Chat", "Add friends and message them once they accept"].map(t => `<li>${icon("check")} ${t}</li>`).join("")}</ul></section>
      <section class="panel tier gold"><h2>${icon("verified")} Verified Member</h2><p class="muted small">Add your photo, area and phone number, then our team reviews your profile.</p><ul class="ticks">${["Everything a Community Member can do", "Request or offer Seva in person", "Join Group Seva shifts", "Share your live location during Seva, in the phone app"].map(t => `<li>${icon("check")} ${t}</li>`).join("")}</ul></section></div></div>
    <aside class="stack-lg"><section class="panel quiet"><h2>What approval means</h2><p>${escapeHtml(NOT_A_BACKGROUND_CHECK)}</p></section><section class="panel quiet"><h2>Your phone number</h2><p>Our team may call or text to confirm it. Other members never see it.</p></section><section class="panel quiet"><h2>Stuck?</h2><p>If something looks wrong with your membership, tell us and we'll sort it out.</p><a class="btn btn-surface" href="#/support">Message SayVah Support</a></section></aside></div></div>`;
  if (!state.user) return;
  const contact = (await getDoc(doc(db, "users", state.user.uid, "private", "contact")).catch(() => null))?.data() || {};
  state.phone = contact.phone || state.profile?.phone || "";
  renderStatusPanel();
}

/* ---------- Seva record ---------- */
export function viewActivity(main) {
  setTitle("Seva record");
  main.innerHTML = `<div class="page">${pageHead({ title: "My Seva", lead: "The Seva you've given and the thanks you've had.", back: ["seva", "Seva"] })}
    <nav class="tabs" aria-label="My Seva"><a href="#/mine">My requests</a><a href="#/helping">Helping</a><a href="#/activity" aria-current="page">Seva record</a></nav>
    <div class="cols"><div class="stack-lg"><section class="panel" id="rec">${loading()}</section><section class="panel"><h2>Thank-you notes</h2><div id="notes" class="stack">${loading()}</div></section></div>
    <aside><section class="panel quiet"><h2>Seva certificate</h2><p>A record of the Seva hours logged through SayVah: completed Seva and attended Group Seva shifts.</p><button class="btn btn-surface" id="cert">Get my certificate</button><div id="cert-out" aria-live="polite"></div></section></aside></div></div>`;
  const uid = state.user.uid;
  listen(doc(db, "trustProfiles", uid), s => { const t = s.data() || {}; main.querySelector("#rec").innerHTML = `<h2>So far</h2><dl class="stats"><div><dt>Seva given</dt><dd>${Number(t.completedHelps || 0)}</dd></div><div><dt>Help received</dt><dd>${Number(t.completedRequests || 0)}</dd></div><div><dt>Rating</dt><dd>${t.ratingCount ? `${Number(t.ratingAverage || 0).toFixed(1)}<small> from ${Number(t.ratingCount)}</small>` : "None yet"}</dd></div><div><dt>Trust score</dt><dd>${Number(t.trustScore ?? 50)}<small> ${escapeHtml(BADGE_LABELS[t.badgeLevel] || "New")}</small></dd></div></dl>`; }, () => { main.querySelector("#rec").innerHTML = emptyState("Your record couldn't load."); });
  listen(query(collection(db, "thankYouNotes"), where("toUserId", "==", uid), limit(20)), s => { main.querySelector("#notes").innerHTML = notesHtml(s.docs) || `<p class="muted">Notes from people you've helped will appear here.</p>`; }, () => { main.querySelector("#notes").innerHTML = `<p class="muted">Notes couldn't load.</p>`; });
  main.querySelector("#cert").onclick = async e => {
    const btn = e.currentTarget, out = main.querySelector("#cert-out"); btn.disabled = true; btn.textContent = "Preparing…";
    try {
      const c = await callFunction("issueSevaCertificate"), day = v => new Date(v).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
      const hours = c.sevaMinutes / 60;
      out.innerHTML = `<div class="certificate"><p>${icon("workspace_premium")}</p><h3>${escapeHtml(c.name)}</h3><p><b>${Number.isInteger(hours) ? hours : hours.toFixed(1)} hours</b> of Seva across ${Number(c.sevaCount)} ${Number(c.sevaCount) === 1 ? "occasion" : "occasions"}</p><p class="small">${c.firstSevaAt ? `${escapeHtml(day(c.firstSevaAt))} to ${escapeHtml(day(c.lastSevaAt))}` : ""}</p><p class="small muted">Certificate ${escapeHtml(c.certificateId)}. Recorded by SayVah from members' own activity.</p></div><button class="btn btn-line btn-small" id="print">Print or save as PDF</button>`;
      out.querySelector("#print").onclick = () => { document.body.classList.add("print-cert"); window.print(); document.body.classList.remove("print-cert"); };
    } catch (err) { out.innerHTML = `<p class="form-msg">${escapeHtml(friendlyError(err))}</p>`; }
    btn.disabled = false; btn.textContent = "Get my certificate";
  };
}
export const notesHtml = docs => docs.map(d => d.data()).sort((a, b) => (toDate(b.createdAt) || 0) - (toDate(a.createdAt) || 0)).map(n => `<blockquote class="note"><p>${escapeHtml(n.message)}</p><cite>${escapeHtml(n.fromName || "A SayVah member")}</cite></blockquote>`).join("");

/* ---------- Notifications ---------- */
const SCREENS = { browse_requests: "requests", my_requests: "mine", profile: "membership", home: "" };
export const notificationsQuery = uid => query(collection(db, "user_notifications"), where("recipientUserId", "==", uid), orderBy("createdAt", "desc"), limit(100));
export function viewNotifications(main) {
  setTitle("Notifications");
  main.innerHTML = `<div class="page">${pageHead({ title: "Notifications", lead: "Updates on your Seva, account and messages from the SayVah team.", actions: `<button class="btn btn-surface" id="all-read" hidden>Mark all as read</button>` })}<section class="panel flush" id="n-list">${loading()}</section></div>`;
  const box = main.querySelector("#n-list"), all = main.querySelector("#all-read"); let docs = [];
  const read = d => updateDoc(d.ref, { isRead: true, readAt: serverTimestamp() });
  listen(notificationsQuery(state.user.uid), s => {
    docs = s.docs; const unread = docs.filter(d => d.data().isRead !== true); all.hidden = !unread.length;
    box.innerHTML = docs.length ? docs.map(d => { const n = d.data(), screen = SCREENS[n.relatedScreen] ?? "notifications"; return `<a class="q-row ${n.isRead ? "" : "unread"}" href="#/${screen}" data-n="${escapeHtml(d.id)}"><span class="badge-ic tone-gold">${icon("notifications")}</span><span class="grow"><b>${escapeHtml(n.title || "SayVah")}</b><small>${escapeHtml(n.message || n.body || "")}</small></span><span class="go">${n.isRead ? "" : `<span class="sr-only">Unread. </span>`}${escapeHtml(ago(toDate(n.createdAt)))}</span></a>`; }).join("") : emptyState("Nothing yet. We'll let you know when something needs you.");
    box.querySelectorAll("[data-n]").forEach(a => a.addEventListener("click", () => { const d = docs.find(x => x.id === a.dataset.n); if (d.data().isRead !== true) read(d).catch(() => {}); }));
  }, () => { box.innerHTML = emptyState("Notifications couldn't load. Refresh to try again."); });
  all.onclick = () => { const b = writeBatch(db); docs.filter(d => d.data().isRead !== true).forEach(d => b.update(d.ref, { isRead: true, readAt: serverTimestamp() })); b.commit().catch(e => toast(friendlyError(e), "err")); };
}

/* ---------- Account settings ---------- */
const PREFS = [["newRequestsInMyArea", "New requests in my area"], ["requestUpdates", "Request updates"], ["chatMessages", "Chat messages"], ["organisationUpdates", "Organisation and Gurdwara updates"], ["platformAnnouncements", "Platform announcements"]];
export async function viewAccount(main) {
  setTitle("Account settings");
  const u = auth.currentUser, prefs = state.profile?.notificationPreferences || {};
  main.innerHTML = `<div class="page">${pageHead({ title: "Account settings" })}<div class="cols"><div class="stack-lg">
      <section class="panel"><h2>Sign-in</h2><div class="fact">${icon("mail")}<div><b>${escapeHtml(u.email || "")}</b><small id="mail-state">${u.emailVerified ? "Confirmed" : "Not confirmed yet"}</small></div></div><div class="row">${u.emailVerified ? "" : `<button class="btn btn-gold btn-small" data-finish>Confirm email</button>`}<button class="btn btn-surface btn-small" id="pw">Email me a link to change my password</button></div></section>
      <section class="panel"><h2>Phone notifications</h2><p class="muted small">These control alerts from the SayVah phone app. The website doesn't send push notifications.</p><div class="stack">${PREFS.map(([k, l]) => `<label class="switch"><span>${l}</span><input type="checkbox" role="switch" data-pref="${k}" ${prefs[k] !== false ? "checked" : ""} /></label>`).join("")}</div></section>
      <section class="panel"><h2>Blocked members</h2><div id="blocked" class="stack">${loading()}</div></section>
    </div><aside class="stack-lg"><section class="panel quiet"><h2>Your information</h2><p>See how we use it in the <a href="/privacy/">Privacy Policy</a>, or ask us for a copy through <a href="#/support">SayVah Support</a>.</p></section>
      <section class="panel quiet"><h2>Leave SayVah</h2><p>Deletes your account and profile. This can't be undone.</p><button class="link-button danger" id="del">${icon("delete")} Delete my account</button></section></aside></div></div>`;
  main.querySelector("#pw").onclick = async () => { try { await sendPasswordResetEmail(auth, u.email); toast("Check your email for a link to set a new password.", "ok"); } catch (e) { toast(friendlyError(e), "err"); } };
  main.querySelectorAll("[data-pref]").forEach(c => c.onchange = () => setDoc(doc(db, "users", u.uid), { notificationPreferences: { [c.dataset.pref]: c.checked }, notificationPreferencesUpdatedAt: serverTimestamp() }, { merge: true }).then(() => toast("Saved.", "ok")).catch(e => { c.checked = !c.checked; toast(friendlyError(e), "err"); }));
  listen(collection(db, "users", u.uid, "blockedUsers"), s => {
    const box = main.querySelector("#blocked");
    box.innerHTML = s.size ? s.docs.map(d => `<div class="row between"><span>${escapeHtml(d.data().blockedUserName || "SayVah member")}</span><button class="btn btn-line btn-small" data-un="${escapeHtml(d.id)}">Unblock</button></div>`).join("") : `<p class="muted">You haven't blocked anyone.</p>`;
    box.querySelectorAll("[data-un]").forEach(b => b.onclick = () => unblock(b.dataset.un));
  }, () => {});
  main.querySelector("#del").onclick = async () => {
    const f = await askDialog(`<h2>Delete your account?</h2><p>Your profile, sign-in and requests will be removed. This can't be undone. Some records, such as safety reports, may be kept as the <a href="/privacy/" target="_blank">Privacy Policy</a> explains.</p><label class="field"><span>Type DELETE to confirm</span><input name="sure" autocomplete="off" /></label>`, { ok: "Delete my account", danger: true });
    if (!f) return;
    if (String(f.get("sure")).trim() !== "DELETE") { toast("Your account wasn't deleted. Type DELETE exactly to confirm.", "err"); return; }
    try { await auth.currentUser.getIdToken(true); await callFunction("deleteMyAccount"); await signOut(auth).catch(() => {}); toast("Your account has been deleted. Thank you for your Seva.", "ok"); go(""); }
    catch (e) { toast(/recent|sign in again|log in again/i.test(String(e?.message)) ? "For your security, sign out, sign in again and retry within 10 minutes." : friendlyError(e), "err"); }
  };
}
async function unblock(id) {
  const uid = state.user.uid, { deleteDoc, arrayRemove } = await import("https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js");
  try { await deleteDoc(doc(db, "users", uid, "blockedUsers", id)); await setDoc(doc(db, "users", uid), { blockedUserIds: arrayRemove(id), updatedAt: serverTimestamp() }, { merge: true }); toast("Unblocked.", "ok"); } catch (e) { toast(friendlyError(e), "err"); }
}

/* ---------- Finishing joining ---------- */
// The email state shown here is Firebase's own. It is re-read whenever the person comes back to this tab,
// and the sign-in token is refreshed so the security rules agree with what they see.
let lastSent = 0, checking = false;
export async function refreshMembership() {
  const u = auth.currentUser;
  if (!u || checking || state.joining) return;
  checking = true;
  try {
    if (!u.emailVerified) await u.reload();
    if (!auth.currentUser?.emailVerified) return;
    if ((await u.getIdTokenResult()).claims.email_verified !== true) await u.getIdToken(true);
    const p = state.profile || {};
    // Same as the app: age and terms were agreed when they joined, so there is nothing left to ask.
    if (!isRestricted(p) && !p.communityRulesAcceptedAt && p.adultConfirmedAt && p.termsAcceptedAt) {
      await setDoc(doc(db, "users", u.uid), { communityRulesAcceptedAt: serverTimestamp() }, { merge: true });
      toast("Your email is confirmed. Welcome to SayVah!", "ok");
    }
  } catch (e) { console.warn("Membership check", e?.code || e); }
  finally { checking = false; renderJoinBanner(); }
}
export function renderJoinBanner() {
  const box = document.getElementById("join-banner");
  if (!box) return;
  const p = state.profile || {}, u = auth.currentUser;
  let hidden = false; try { hidden = sessionStorage.getItem("sv_banner") === "hidden"; } catch {}
  if (!u || isRestricted(p) || isCommunityMember(u, p) || (hidden && !/^#\/(account|membership)/.test(location.hash))) { box.innerHTML = ""; return; }
  const legacy = isActiveMember(p);
  const [text, action] = !u.emailVerified
    ? [`<b>Confirm your email${legacy ? " to post and comment" : " to join in"}.</b> Open the link we send to ${escapeHtml(u.email || "your email")}.${legacy ? " Your in-person Seva isn't affected." : " You can keep looking around meanwhile."}`, `<button class="btn btn-gold btn-small" data-act="done">I've confirmed it</button><button class="btn btn-surface btn-small" data-act="send">Email me a link</button>`]
    : [`<b>One last step.</b> Read the community guidelines and confirm you're 18 or over to start posting.`, `<button class="btn btn-gold btn-small" data-act="finish">Continue</button>`];
  box.innerHTML = `<div class="join-banner">${icon("mark_email_unread")}<p>${text}</p><div class="row">${action}<button class="icon-btn" data-act="hide" aria-label="Hide for now">${icon("close")}</button></div></div>`;
  box.onclick = async e => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "hide") { try { sessionStorage.setItem("sv_banner", "hidden"); } catch {} box.innerHTML = ""; }
    if (act === "done") { await refreshMembership(); if (!auth.currentUser?.emailVerified) toast("It isn't confirmed yet. Open the link in the email, then try again.", "err"); }
    if (act === "send") {
      const wait = Math.ceil((60000 - (Date.now() - lastSent)) / 1000);
      if (wait > 0) { toast(`We've just sent one. Check your junk folder, or try again in ${wait} seconds.`); return; }
      try { await sendEmailVerification(u); lastSent = Date.now(); toast("Sent. Check your inbox and junk folder.", "ok"); } catch (err) { toast(friendlyError(err), "err"); }
    }
    if (act === "finish") finishJoining();
  };
}
export async function finishJoining() {
  try { const p = await ensureCommunityMember({ auth, db, toast }); if (p) { state.profile = { ...state.profile, ...p }; renderJoinBanner(); toast("You're a Community Member. Welcome!", "ok"); return true; } } catch (e) { toast(friendlyError(e), "err"); }
  return false;
}
