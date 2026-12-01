import { api } from "./api.js";

const form = document.querySelector("#create");
const status = document.querySelector("#status");
const list = document.querySelector("#list");

async function load() {
  status.textContent = "Loading...";
  try {
    const stories = await api("/api/stories");
    list.replaceChildren(...stories.map((story) => {
      const li = document.createElement("li");
      li.textContent = story.title;
      return li;
    }));
    status.textContent = stories.length ? "" : "No stories yet.";
  } catch (err) {
    status.textContent = err.message;
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  status.textContent = "Saving...";
  try {
    await api("/api/stories", { method: "POST", body: { title: form.elements.title.value } });
    form.reset();
    await load();
  } catch (err) {
    status.textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

load();
