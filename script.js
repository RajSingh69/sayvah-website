const SUPPORT_EMAIL = 'rajan@s3dsystems.com';

const LAUNCH_DATE = new Date('2026-08-31T23:00:00.000Z'); // 2026-09-01 00:00 Europe/London, which is 23:00 UTC during BST.
const countdown = document.getElementById('launch-countdown');
const countdownParts = {
  days: document.querySelector('[data-countdown="days"]'),
  hours: document.querySelector('[data-countdown="hours"]'),
  minutes: document.querySelector('[data-countdown="minutes"]'),
  seconds: document.querySelector('[data-countdown="seconds"]')
};

function updateCountdown() {
  if (!countdown) return;
  const remaining = LAUNCH_DATE.getTime() - Date.now();
  if (remaining <= 0) {
    countdown.innerHTML = '<div class="countdown-live">SayVah is now live.</div>';
    countdown.dataset.launched = 'true';
    countdown.setAttribute('aria-label', 'SayVah is now live.');
    if (countdownTimer) window.clearInterval(countdownTimer);
    return;
  }

  const totalSeconds = Math.floor(remaining / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (countdownParts.days) countdownParts.days.textContent = String(days);
  if (countdownParts.hours) countdownParts.hours.textContent = String(hours).padStart(2, '0');
  if (countdownParts.minutes) countdownParts.minutes.textContent = String(minutes).padStart(2, '0');
  if (countdownParts.seconds) countdownParts.seconds.textContent = String(seconds).padStart(2, '0');
  countdown.setAttribute('aria-label', `${days} days, ${hours} hours, ${minutes} minutes and ${seconds} seconds until the SayVah community launch.`);
}

let countdownTimer = null;
updateCountdown();
if (countdown?.dataset.launched !== 'true') {
  countdownTimer = setInterval(updateCountdown, 1000);
}

document.querySelectorAll('.volunteer-jump').forEach(link => {
  link.addEventListener('click', event => {
    const interest = link.dataset.interest;
    const form = document.getElementById('launch-form');
    const nameField = document.getElementById('launch-name');
    const interestField = document.getElementById('launch-interest');
    if (interestField && interest) interestField.value = interest;
    if (!form) return;

    event.preventDefault();
    form.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    window.setTimeout(() => nameField?.focus({ preventScroll: true }), 450);
  });
});


const menuToggle = document.querySelector('.menu-toggle');
const mainNav = document.querySelector('.main-nav');
menuToggle?.addEventListener('click', () => {
  const open = mainNav.classList.toggle('open');
  menuToggle.setAttribute('aria-expanded', String(open));
});
mainNav?.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
  mainNav.classList.remove('open');
  menuToggle?.setAttribute('aria-expanded', 'false');
}));

const pathButtons = document.querySelectorAll('.path-button');
const pathPanels = document.querySelectorAll('.path-panel');
pathButtons.forEach(button => button.addEventListener('click', () => {
  const id = button.dataset.tab;
  pathButtons.forEach(b => { b.classList.remove('active'); b.setAttribute('aria-selected','false'); });
  pathPanels.forEach(panel => { panel.classList.remove('active'); panel.hidden = true; });
  button.classList.add('active');
  button.setAttribute('aria-selected','true');
  const panel = document.getElementById(id);
  if (panel) { panel.hidden = false; panel.classList.add('active'); }
}));

const guides = {
  account: { title: 'Create your account', steps: ['Open SayVah in the app or on this website and choose to join.', 'Enter your name, email and a password.', 'Confirm you are 18 or over and agree to the terms and guidelines.', 'Open the link we email you. You can now give and receive Seva online, post and join groups.', 'For Seva in person, add your photo, area and phone number, then submit for approval. We ring you to confirm the number.'] },
  request: { title: 'Create a request', steps: ['Open the Requests tab.', 'Tap Create Request.', 'Choose the most suitable request type.', 'Describe exactly what practical support you need.', 'Add the relevant date, time and general area. A photo is optional.', 'Review the request before publishing it.'] },
  offer: { title: 'Offer to help', steps: ['Open Browse Requests.', 'Choose a request that genuinely suits your availability and ability.', 'Read every detail carefully.', 'Use the app to offer your help.', 'Wait for the requester or admin process before proceeding.', 'Confirm the agreed details in chat.'] },
  chat: { title: 'Use chat safely', steps: ['Keep messages relevant to the request.', 'Do not share unnecessary private information.', 'Confirm the task, timing and meeting arrangements clearly.', 'If something becomes inappropriate, stop the conversation and use the safety tools.'] },
  report: { title: 'Report or block a user', steps: ['Open the relevant user, request or conversation.', 'Choose the report option and select the closest reason.', 'Add a clear explanation where needed.', 'Block the user if you do not want further contact.', 'If someone is in immediate danger, contact the appropriate emergency service.'] },
  delete: { title: 'Delete your account', steps: ['Open the Account tab.', 'Open Edit Profile.', 'Scroll to Account & Security.', 'Tap Delete Account.', 'Read the warning carefully.', 'Type DELETE when prompted and confirm permanent deletion.'] }
};

const detailTitle = document.getElementById('guide-title');
const detailSteps = document.getElementById('guide-steps');
function showGuide(key) {
  const guide = guides[key];
  if (!guide || !detailTitle || !detailSteps) return;
  detailTitle.textContent = guide.title;
  detailSteps.innerHTML = guide.steps.map(step => `<li>${step}</li>`).join('');
  document.querySelectorAll('.guide-card').forEach(card => card.classList.toggle('active', card.dataset.guide === key));
}
document.querySelectorAll('.guide-card').forEach(card => card.addEventListener('click', () => showGuide(card.dataset.guide)));
showGuide('account');


const privacyToggle = document.querySelector('.privacy-toggle');
const privacyContent = document.getElementById('privacy-content');
const privacyToggleLabel = document.querySelector('[data-privacy-toggle-label]');
privacyToggle?.addEventListener('click', () => {
  const isOpen = privacyToggle.getAttribute('aria-expanded') === 'true';
  const nextOpen = !isOpen;
  privacyToggle.setAttribute('aria-expanded', String(nextOpen));
  if (privacyToggleLabel) privacyToggleLabel.textContent = nextOpen ? 'Hide Privacy & Data Information' : 'View Privacy & Data Information';
  if (!privacyContent) return;

  if (nextOpen) {
    privacyContent.hidden = false;
    window.requestAnimationFrame(() => privacyContent.classList.add('is-open'));
    return;
  }

  privacyContent.classList.remove('is-open');
  window.setTimeout(() => {
    if (privacyToggle.getAttribute('aria-expanded') !== 'true') privacyContent.hidden = true;
  }, 260);
});

document.querySelectorAll('.accordion article').forEach(item => {
  const button = item.querySelector('button');
  button?.addEventListener('click', () => {
    const isOpen = item.classList.toggle('open');
    button.setAttribute('aria-expanded', String(isOpen));
    const symbol = button.querySelector('span:last-child');
    if (symbol) symbol.textContent = isOpen ? '-' : '+';
  });
});

// The website doesn't send email itself: it opens the visitor's own email app with the
// message filled in. We can't tell whether they sent it, so never show a "sent" message.
document.getElementById('contact-form')?.addEventListener('submit', event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const status = document.getElementById('contact-status');
  if (status) {
    status.textContent = `Your email app should now open with your message ready. It isn't sent until you press send there. If nothing opened, email us directly at ${SUPPORT_EMAIL}.`;
  }
  const subject = encodeURIComponent(`SayVah website enquiry - ${form.get('topic')}`);
  const body = encodeURIComponent(`Name: ${form.get('name')}\nEmail: ${form.get('email')}\nTopic: ${form.get('topic')}\n\n${form.get('message')}`);
  window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
});

document.getElementById('year').textContent = new Date().getFullYear();
