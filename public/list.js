import { api } from "./api.js";
import { showMessage } from "./ui.js";
import { requireAuthorDemo, updateNavigation } from "./demo-session.js";
updateNavigation();

const form = document.querySelector("#create");
const status = document.querySelector("#status");
const list = document.querySelector("#list");
const filter = document.querySelector("#filter");
const previous = document.querySelector("#previous");
const next = document.querySelector("#next");
const createStatus = document.querySelector("#create-status");
let page = 1;
let lastPageSize = 0;

async function load(requestedPage = page) {
  filter.disabled = previous.disabled = next.disabled = true;
  showMessage(status, "Loading stories...");
  try {
    const query = new URLSearchParams({ page: requestedPage, perPage: 10 });
    if (filter.value !== "") query.set("published", filter.value);
    const stories = await api(`/api/stories?${query}`);
    page = requestedPage;
    lastPageSize = stories.length;
    list.replaceChildren(...stories.map((story) => {
      const li = document.createElement("li");
      const link = document.createElement("a");
      link.href = `story.html?id=${story.id}`;
      link.textContent = story.title;
      const badge = document.createElement("span");
      badge.className = `badge${story.published ? " published" : ""}`;
      badge.textContent = story.published ? "Published" : "Draft";
      const summary = document.createElement("p");
      summary.textContent = story.summary || "No summary yet.";
      li.append(link, badge, summary);
      return li;
    }));
    document.querySelector("#page").textContent = `Page ${page}`;
    showMessage(status, stories.length ? "" : page > 1 ? "No more stories. Return to the previous page." : "No matching stories yet.");
  } catch (err) {
    list.replaceChildren();
    lastPageSize = 0;
    showMessage(status, `${err.message}. Try changing the filter or page again.`, true);
  } finally {
    filter.disabled = false;
    previous.disabled = page === 1;
    next.disabled = lastPageSize < 10;
  }
}

filter.addEventListener("change", () => load(1));
previous.addEventListener("click", () => load(page - 1));
next.addEventListener("click", () => load(page + 1));

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  showMessage(createStatus, "Creating story...");
  try {
    const story = await api("/api/stories", {
      method: "POST", body: { title: form.elements.title.value, summary: form.elements.summary.value },
    });
    window.location.href = `story.html?id=${story.id}`;
  } catch (err) {
    showMessage(createStatus, err.message, true);
  } finally {
    button.disabled = false;
  }
});

if (requireAuthorDemo()) load();
