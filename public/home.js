import { api } from "./api.js";
import { showMessage } from "./ui.js";
import { demoStory } from "./demo-story.js";
const status = document.querySelector("#status");
const previous = document.querySelector("#previous");
const next = document.querySelector("#next");
const retry = document.querySelector("#retry");
let page = 1;
let hasFeatured = false;
async function load(requestedPage = page) {
  previous.disabled = next.disabled = retry.disabled = true;
  document.querySelector(".featured").setAttribute("aria-busy", "true");
  showMessage(status, "Loading published stories…");
  try {
    const query = new URLSearchParams({ published: "true", page: String(requestedPage), perPage: "6" });
    const stories = await api("/api/stories?" + query);
    if (!Array.isArray(stories)) throw new Error("The story list could not be read");
    page = requestedPage;
    if (!hasFeatured && stories.length) {
      const story = stories[0];
      document.querySelector("#featured-title").textContent = story.title;
      document.querySelector("#featured-summary").textContent = story.summary || "Discover this published interactive story.";
      const start = document.querySelector("#start-reading");
      start.href = "reader.html?story=" + story.id;
      start.hidden = false;
      hasFeatured = true;
    }
    if (!hasFeatured && !stories.length) {
      document.querySelector("#featured-title").textContent = "A new chapter is on its way.";
      document.querySelector("#featured-summary").textContent = "No stories are published yet. Explore the visual demonstration while the library takes shape.";
    }
    document.querySelector("#published-list").replaceChildren(...stories.map((story) => {
      const item = document.createElement("li");
      item.className = "story-card";
      const media = document.createElement("div");
      media.className = "media-placeholder";
      media.dataset.tone = String(story.id % 6 + 1);
      const placeholder = document.createElement("span");
      placeholder.textContent = "Illustration placeholder";
      media.append(placeholder);
      const content = document.createElement("div");
      content.className = "story-card-content";
      const title = document.createElement("h3");
      title.textContent = story.title;
      const summary = document.createElement("p");
      summary.textContent = story.summary || "An interactive story.";
      const link = document.createElement("a");
      link.href = "reader.html?story=" + story.id;
      link.textContent = "Start reading · preview";
      content.append(title, summary, link);
      item.append(media, content);
      return item;
    }));
    document.querySelector("#page").textContent = "Page " + page;
    showMessage(status, stories.length ? "" : page > 1 ? "No more published stories. Return to the previous page." : "No published stories yet.");
    retry.hidden = true;
    next.disabled = stories.length < 6;
  } catch (error) {
    showMessage(status, error.message, true);
    retry.hidden = false;
    next.disabled = true;
    if (!hasFeatured) document.querySelector("#featured-summary").textContent = "The library could not be loaded. Please try again.";
  } finally {
    previous.disabled = page === 1;
    retry.disabled = false;
    document.querySelector(".featured").setAttribute("aria-busy", "false");
  }
}
previous.addEventListener("click", () => load(page - 1));
next.addEventListener("click", () => load(page + 1));
retry.addEventListener("click", () => load());
try {
  const progress = JSON.parse(sessionStorage.getItem("interactive-fiction-reader-demo"));
  const scene = demoStory.scenes.find((item) => item.id === progress?.sceneId);
  if (scene) {
    document.querySelector("#continue").hidden = false;
    document.querySelector("#continue-text").textContent = demoStory.title + " — " + scene.title + ". Session-only demonstration progress.";
  }
} catch { /* Missing/unavailable demo storage does not prevent browsing the library. */ }
load();
