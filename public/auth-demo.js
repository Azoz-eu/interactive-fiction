import { setDemoSession, clearDemoSession } from "./demo-session.js";
import { showMessage } from "./ui.js";
const form = document.querySelector("#auth-form");
const status = document.querySelector("#status");
const button = document.querySelector("#submit-auth");
if (new URLSearchParams(location.search).get("expired") === "1") {
  clearDemoSession();
  showMessage(status, "Your demonstration session expired. Sign in again to continue.", true);
}
for (const toggle of document.querySelectorAll("[data-toggle-password]")) toggle.addEventListener("click", () => {
  const input = document.getElementById(toggle.dataset.togglePassword);
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  toggle.textContent = show ? "Hide" : "Show";
  toggle.setAttribute("aria-pressed", String(show));
});
document.querySelector("#simulate-mismatch")?.addEventListener("change", (event) => {
  document.querySelector("#sample-confirm").value = event.target.checked ? "different-demo-sample" : "demo-password";
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (form.dataset.mode === "register" && form.elements.username.value.trim().length < 2) {
    return showMessage(status, "Enter a demonstration username of at least two non-space characters.", true);
  }
  if (form.dataset.mode === "register" && document.querySelector("#simulate-mismatch").checked) {
    return showMessage(status, "The demonstration passwords do not match.", true);
  }
  button.disabled = true;
  showMessage(status, form.dataset.mode === "register" ? "Creating demonstration session…" : "Signing in to the visual demo…");
  try {
    // A visible mock delay, not an authentication request. Password values are never read.
    await new Promise((resolve) => setTimeout(resolve, 450));
    if (document.querySelector("#simulate-error").checked) {
      return showMessage(status, form.dataset.mode === "register" ? "This demonstration email is already in use." : "Demonstration sign-in is unavailable. Please try again.", true);
    }
    setDemoSession("READER");
    form.reset();
    window.location.href = "index.html";
  } catch {
    showMessage(status, "Demonstration storage is unavailable in this browser.", true);
  } finally { button.disabled = false; }
});
