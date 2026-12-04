import { setDemoSession, clearDemoSession } from "./demo-session.js";
import { showMessage } from "./ui.js";
for (const role of ["READER", "AUTHOR"]) document.querySelector(role === "AUTHOR" ? "#author-session" : "#reader-session").addEventListener("click", () => {
  try {
    setDemoSession(role);
    window.location.href = role === "AUTHOR" ? "author.html" : "index.html";
  } catch { showMessage(document.querySelector("#status"), "Demonstration storage is unavailable.", true); }
});
document.querySelector("#clear-session").addEventListener("click", () => {
  clearDemoSession();
  showMessage(document.querySelector("#status"), "Demonstration session cleared.");
});
