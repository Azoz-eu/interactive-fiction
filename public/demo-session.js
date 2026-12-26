// Visual testing only. No account, password, cookie or server authorization is created.
const key = "interactive-fiction-visual-session";
export function getDemoSession() {
  try {
    const value = JSON.parse(sessionStorage.getItem(key));
    return value && ["READER", "AUTHOR"].includes(value.role) ? value : null;
  } catch { return null; }
}
export function setDemoSession(role) {
  if (!["READER", "AUTHOR"].includes(role)) throw new Error("Unknown demonstration role");
  sessionStorage.setItem(key, JSON.stringify({ role, name: role === "AUTHOR" ? "Demo author" : "Demo reader" }));
}
export function clearDemoSession() { sessionStorage.removeItem(key); }
export function updateNavigation() {
  const session = getDemoSession();
  for (const element of document.querySelectorAll("[data-guest]")) element.hidden = Boolean(session);
  for (const element of document.querySelectorAll("[data-session]")) element.hidden = !session;
  for (const element of document.querySelectorAll("[data-author]")) element.hidden = session?.role !== "AUTHOR";
  for (const element of document.querySelectorAll("[data-session-name]")) element.textContent = session ? session.name + " (visual demo)" : "";
  for (const button of document.querySelectorAll("[data-logout]")) button.addEventListener("click", () => {
    clearDemoSession();
    window.location.href = "index.html";
  });
}
export function requireAuthorDemo() {
  if (getDemoSession()?.role === "AUTHOR") return true;
  window.location.replace("403.html");
  return false;
}
