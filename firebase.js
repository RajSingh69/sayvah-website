import { initializeApp } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js";
import {
  getFirestore,
  collection,
  onSnapshot,
  query,
  where,
  limit,
  addDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyC2gzxxVo1WEHr8_BynpuyvxVry0WwqV7Q",
  authDomain: "seva-app-b6a18.firebaseapp.com",
  projectId: "seva-app-b6a18",
  storageBucket: "seva-app-b6a18.firebasestorage.app",
  messagingSenderId: "1046020854100",
  appId: "1:1046020854100:web:eec028446676e8141178c1",
  measurementId: "G-5FBW6MM28K"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const locationsList = document.getElementById("live-locations");
const ALLOWED_LAUNCH_INTERESTS = new Set([
  "Volunteer / Sevadaar",
  "I may use SayVah for support",
  "Gurdwara / Organisation",
  "Keep me updated"
]);

const launchForm = document.getElementById("launch-form");
const launchSubmit = document.getElementById("launch-submit");
const launchStatus = document.getElementById("launch-form-status");
let launchSubmitting = false;

// Firestore rules should allow public create only on launchSignups.
// Public reads, updates and deletes must remain blocked, and existing protected collections must not be weakened.
if (launchForm) {
  launchForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (launchSubmitting) return;

    const formData = new FormData(launchForm);
    const signup = {
      name: String(formData.get("name") || "").trim(),
      email: String(formData.get("email") || "").trim(),
      area: String(formData.get("area") || "").trim(),
      interest: String(formData.get("interest") || "").trim(),
      message: String(formData.get("message") || "").trim(),
      consent: formData.get("consent") === "on"
    };

    if (!signup.name || !signup.email || !signup.area || !ALLOWED_LAUNCH_INTERESTS.has(signup.interest) || !signup.consent) {
      setLaunchStatus("Please complete the required fields and consent checkbox.", "error");
      return;
    }

    if (!launchForm.reportValidity()) return;

    launchSubmitting = true;
    launchForm.classList.add("is-submitting");
    if (launchSubmit) {
      launchSubmit.disabled = true;
      launchSubmit.textContent = "Sending...";
    }
    setLaunchStatus("Adding you to the launch list...", "");

    try {
      await addDoc(collection(db, "launchSignups"), {
        name: signup.name,
        email: signup.email,
        area: signup.area,
        interest: signup.interest,
        message: signup.message,
        consent: true,
        createdAt: serverTimestamp(),
        source: "website"
      });

      launchForm.reset();
      setLaunchStatus("You're on the list. Thank you for supporting SayVah.", "success");
    } catch (error) {
      console.error("Unable to submit SayVah launch signup.", error?.code || error?.name || "unknown-error");
      setLaunchStatus("Sorry, we couldn't add you right now. Please try again in a moment.", "error");
    } finally {
      launchSubmitting = false;
      launchForm.classList.remove("is-submitting");
      if (launchSubmit) {
        launchSubmit.disabled = false;
        launchSubmit.textContent = "Send my details";
      }
    }
  });
}

function setLaunchStatus(message, type) {
  if (!launchStatus) return;
  launchStatus.textContent = message;
  launchStatus.classList.remove("success", "error");
  if (type) launchStatus.classList.add(type);
}


// Latest public community posts (published only; the rules allow reading these without an account).
const communityLatest = document.getElementById("community-latest");
const KIND_LABELS = { post: "Community feed", discussion: "Discussion", activity: "Come Join Me", event: "What's On", need: "Community need" };
if (communityLatest) {
  const quiet = `<p>See the latest posts, events and activities on the community page.</p>`;
  const fallback = setTimeout(() => { communityLatest.innerHTML = quiet; }, 8000);
  onSnapshot(
    query(collection(db, "communityPosts"), where("status", "==", "published"), limit(30)),
    (snapshot) => {
      clearTimeout(fallback);
      const posts = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
        .slice(0, 3);
      communityLatest.innerHTML = posts.length
        ? posts.map((post) => `
            <a href="/community/#post/${encodeURIComponent(post.id)}">
              <small>${escapeHtml(post.official === true ? "SayVah update" : KIND_LABELS[post.kind] || "Post")}</small>
              <b>${escapeHtml(post.title)}</b>
              <span>${escapeHtml(post.scope === "area" ? post.locationName : "All of SayVah")}</span>
            </a>`).join("")
        : `<p>Nothing posted yet. Be the first to start a conversation.</p>`;
    },
    () => { clearTimeout(fallback); communityLatest.innerHTML = quiet; }
  );
}

if (locationsList) {
  // Same rule as the app's AreaService.isSelectableArea: older area records use
  // "active", newer ones "isActive", so filter here rather than in the query.
  onSnapshot(
    collection(db, "locations"),
    (snapshot) => {
      const locations = snapshot.docs
        .map((doc) => doc.data())
        .filter(isSelectableArea)
        .map((item) => ({ ...item, name: String(item.name || item.title || item.area || "").trim() }))
        .filter((item) => item.name)
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

      if (locations.length === 0) {
        locationsList.innerHTML = `
          <div class="live-location-empty">
            No active SayVah areas are currently listed.
          </div>
        `;
        return;
      }

      locationsList.innerHTML = locations
        .map(
          (location) => `
            <div class="live-location-card">
              <div class="live-location-icon">⌖</div>

              <div>
                <strong>${escapeHtml(location.name)}</strong>
                <span>${escapeHtml(location.region || "Active SayVah area")}</span>
              </div>

              <div class="live-location-status">
                Live
              </div>
            </div>
          `
        )
        .join("");
    },
    (error) => {
      console.error("Unable to load SayVah locations:", error);

      locationsList.innerHTML = `
        <div class="live-location-empty">
          Areas could not be loaded right now.
        </div>
      `;
    }
  );
}

function isSelectableArea(data) {
  const status = String(data.status || "").trim().toLowerCase();
  const active = data.isActive ?? data.active;
  const visible = data.isVisible ?? data.visible;
  return !["rejected", "inactive", "disabled", "hidden"].includes(status) && active !== false && visible !== false;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}