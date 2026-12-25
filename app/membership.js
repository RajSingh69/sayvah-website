// Membership tiers, shared by the web app and the community pages.
// Mirrors CommunityService.ensureMember in the app and communityMember() in firestore.rules.
//   Visitor:          reads public content, no account.
//   Community Member: verified email, guidelines accepted, says they are 18 or over.
//   Verified Member:  photo, area, phone confirmed by an admin, and admin approval (isActiveMember in app.js).
import { sendEmailVerification } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";

export const NOT_A_BACKGROUND_CHECK = "Approval means our team has reviewed the profile. It is not an identity or background check, so please still use your own judgement and meet in public places first.";

const GUIDELINES = `
  <p class="muted">Be kind and respectful. This is a Sikh-inspired space for everyone.</p>
  <ul class="muted small">
    <li>No abuse, hate, harassment or discrimination.</li>
    <li>No selling, spam or misleading posts.</li>
    <li>Never share anyone's private details. Don't post your own address or phone number publicly.</li>
    <li>Meet in public places first and use SayVah's request flow for in-person seva.</li>
    <li>Community posts are public and can be read without an account.</li>
    <li>Accounts are for adults. Children take part in Family Seva with a parent.</li>
    <li>Report anything that worries you. Posts that break these rules are removed.</li>
  </ul>
  <p class="muted small">In an emergency, call 999.</p>`;

export function isRestricted(profile) { return profile?.isBanned === true || profile?.banned === true; }
export function isCommunityMember(user, profile) {
  return user?.emailVerified === true && !isRestricted(profile) &&
    Boolean(profile?.communityRulesAcceptedAt) && Boolean(profile?.adultConfirmedAt);
}

// Resolves to the value of the button pressed, or "" if dismissed.
function ask(html, buttons) {
  return new Promise(resolve => {
    const dlg = document.createElement("dialog");
    dlg.className = "dialog";
    dlg.innerHTML = `<form method="dialog">${html}<div class="row end">${buttons.map(([value, label], i) =>
      `<button class="btn ${i === buttons.length - 1 ? "btn-gold" : "btn-line"} btn-small" value="${value}">${label}</button>`).join("")}</div></form>`;
    document.body.append(dlg);
    dlg.addEventListener("close", () => { dlg.remove(); resolve(dlg.returnValue); });
    dlg.showModal();
  });
}

// Walks a signed-in person through whatever is left to become a Community Member.
// Returns their profile, or null if they did not finish.
export async function ensureCommunityMember({ auth, db, toast }) {
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  while (!auth.currentUser.emailVerified) {
    const choice = await ask(`<h2>Confirm your email</h2><p class="muted">Open the link we emailed you when you joined, then come back and press "I've confirmed it". Check your junk folder too.</p>`,
      [["", "Not now"], ["send", "Send the link again"], ["done", "I've confirmed it"]]);
    if (!choice) return null;
    if (choice === "send") {
      try { await sendEmailVerification(auth.currentUser); toast("Email sent. Open the link, then come back.", "ok"); }
      catch { toast("We couldn't send that just now. Wait a minute and try again.", "err"); }
    } else {
      await auth.currentUser.reload();
      if (!auth.currentUser.emailVerified) toast("Your email isn't confirmed yet. Open the link in the email first.", "err");
    }
  }
  const user = auth.currentUser;
  // The security rules read email_verified from the sign-in token, so refresh it once confirmed.
  if ((await user.getIdTokenResult()).claims.email_verified !== true) await user.getIdToken(true);

  const ref = doc(db, "users", user.uid);
  const profile = (await getDoc(ref)).data() || {};
  if (isRestricted(profile)) { toast("Your account is currently restricted. Contact SayVah Support if you think this is a mistake.", "err"); return null; }
  const needsAge = !profile.adultConfirmedAt;
  const needsGuidelines = !profile.communityRulesAcceptedAt && !profile.termsAcceptedAt;
  if (needsAge || needsGuidelines) {
    const answer = await ask(`<h2>${needsGuidelines ? "Before you join in" : "Are you 18 or over?"}</h2>
      ${needsAge ? `<p class="muted">SayVah accounts are for adults aged 18 and over. Family Seva stays open to everyone, led by a parent.</p>` : ""}
      ${needsGuidelines ? GUIDELINES : ""}`,
      [["", "Not now"], ["yes", !needsAge ? "I agree" : needsGuidelines ? "I am 18 or over and agree" : "I am 18 or over"]]);
    if (answer !== "yes") return null;
  }
  const updates = {
    ...(needsAge ? { adultConfirmedAt: serverTimestamp() } : {}),
    ...(!profile.communityRulesAcceptedAt ? { communityRulesAcceptedAt: serverTimestamp() } : {})
  };
  if (!Object.keys(updates).length) return profile;
  await setDoc(ref, updates, { merge: true });
  return (await getDoc(ref)).data() || {};
}
