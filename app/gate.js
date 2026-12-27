// Explains what someone needs before they can do something, and what to do next.
import { state, escapeHtml, icon, isActiveMember, isVerified, isRestricted, isCommunityMember, canTakePartIn, isOnline, pickFirstString, auth } from "./core.js";

// "" when they can take part in this type of Seva; otherwise a notice with the next step.
export function profileNotice(serviceType) {
  const p = state.profile || {};
  if (!state.user) return `<div class="notice gate-notice"><p><b>Sign in to take part.</b> It's free, and takes a minute.</p><a class="btn btn-gold btn-small" href="#/signin">Join free or sign in</a></div>`;
  if (canTakePartIn(serviceType, p)) return "";
  if (isRestricted(p)) return `<p class="notice notice-warn">Your account is restricted at the moment. <a href="#/support">Contact SayVah Support</a> if you think this is a mistake.</p>`;
  if (isOnline(serviceType)) return `<div class="notice gate-notice"><p><b>Finish joining first.</b> Confirm your email and agree the community guidelines.</p><button class="btn btn-gold btn-small" data-finish>Continue</button></div>`;
  const pending = !isVerified(p) && pickFirstString(p, ["verificationStatus"]).toLowerCase() === "pending_review";
  return `<div class="notice gate-notice"><p><b>${pending ? "We're reviewing your profile." : "This one is for Verified Members."}</b> ${pending ? "In-person Seva opens once our team approves you." : "Add your photo, area and phone number, and our team will review your profile."} You can give and receive Seva online now.</p><a class="btn btn-surface btn-small" href="#/membership">${pending ? "See your status" : "Become verified"}</a></div>`;
}

export function membershipLevel() {
  const p = state.profile || {};
  if (!state.user) return { key: "visitor", label: "Visitor", detail: "Browse freely. Join to take part." };
  if (isRestricted(p)) return { key: "restricted", label: "Account restricted", detail: "Contact SayVah Support if you think this is wrong." };
  if (isActiveMember(p)) return { key: "verified", label: "Verified Member", detail: "You can use everything on SayVah." };
  if (isCommunityMember(auth.currentUser, p)) return { key: "community", label: "Community Member", detail: pickFirstString(p, ["verificationStatus"]) === "pending_review" ? "We are reviewing your profile." : "Give and receive Seva online, post, and join groups." };
  return { key: "joining", label: "Nearly there", detail: "Finish joining to take part." };
}
export const badge = level => `<span class="level level-${level.key}">${icon({ verified: "verified", community: "favorite", restricted: "block", joining: "hourglass_top", visitor: "visibility" }[level.key])} ${escapeHtml(level.label)}</span>`;
