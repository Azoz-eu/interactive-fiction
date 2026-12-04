import { api } from "./api.js";
import { getId, renderPublication, showMessage } from "./ui.js";

const id = getId();
const editor = document.querySelector("#editor");
const form = document.querySelector("#scene-form");
const status = document.querySelector("#status");
const publication = document.querySelector("#publication");
let scene;

function setBusy(busy) {
  for (const control of editor.querySelectorAll("fieldset, button")) control.disabled = busy;
}

function hasUnsavedChanges() {
  return scene && (form.elements.title.value.trim() !== scene.title ||
    form.elements.body.value !== scene.body || form.elements.isEnding.checked !== scene.isEnding);
}

async function refreshStory() {
  publication.hidden = true;
  const story = await api(`/api/stories/${scene.storyId}`);
  document.querySelector("#story-name").textContent = `Part of ${story.title}`;
  renderPublication(publication, story.published);
  publication.hidden = false;
}

async function load() {
  if (id === null) return showMessage(status, "Invalid scene ID. Open a scene from its story editor.", true);
  try {
    scene = await api(`/api/scenes/${id}`);
    await refreshStory();
    form.elements.title.value = scene.title;
    form.elements.body.value = scene.body;
    form.elements.isEnding.checked = scene.isEnding;
    document.querySelector("#heading").textContent = scene.title;
    document.title = `${scene.title} | Scene editor`;
    const storyLink = document.querySelector("#story-link");
    storyLink.href = `story.html?id=${scene.storyId}`;
    storyLink.hidden = false;
    // Reserved for Partner B. No Choice operations are wired here.
    document.querySelector("#choices").dataset.sceneId = scene.id;
    editor.hidden = false;
    showMessage(status, "");
  } catch (err) {
    scene = undefined;
    showMessage(status, `${err.message}. Return to the library or reload to try again.`, true);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setBusy(true);
  showMessage(status, "Saving scene...");
  try {
    scene = await api(`/api/scenes/${id}`, {
      method: "PATCH",
      body: { title: form.elements.title.value, body: form.elements.body.value, isEnding: form.elements.isEnding.checked },
    });
    form.elements.title.value = scene.title;
    document.querySelector("#heading").textContent = scene.title;
    document.title = `${scene.title} | Scene editor`;
    showMessage(status, "Scene saved.");
    try {
      await refreshStory();
    } catch (err) {
      showMessage(status, `Scene saved, but publication status could not be refreshed: ${err.message}. Reload to try again.`, true);
    }
  } catch (err) {
    showMessage(status, err.message, true);
  } finally {
    setBusy(false);
  }
});

document.querySelector("#delete").addEventListener("click", async () => {
  if (!window.confirm("Delete this scene and its connected choices? This cannot be undone.")) return;
  setBusy(true);
  try {
    await api(`/api/scenes/${id}`, { method: "DELETE" });
    const storyId = scene.storyId;
    scene = undefined;
    window.location.href = `story.html?id=${storyId}`;
  } catch (err) {
    showMessage(status, err.message, true);
  } finally {
    setBusy(false);
  }
});

window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedChanges()) event.preventDefault();
});

load();
