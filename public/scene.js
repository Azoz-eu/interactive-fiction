import { api } from "./api.js";
import { getId, renderPublication, showMessage } from "./ui.js";
import { requireAuthorDemo } from "./demo-session.js";
import { renderSceneList, renderDiagnostics, renderChoiceEditor, initImagePreview } from "./studio.js";

const id = getId();
const editor = document.querySelector("#editor");
const form = document.querySelector("#scene-form");
const status = document.querySelector("#status");
const publication = document.querySelector("#publication");
let scene;
let parentStory;
let outgoingChoices = [];

function setBusy(busy) {
  for (const control of document.querySelectorAll("[data-write]")) control.disabled = busy;
}

function hasUnsavedChanges() {
  return scene && (form.elements.title.value.trim() !== scene.title ||
    form.elements.body.value !== scene.body || form.elements.isEnding.checked !== scene.isEnding);
}

async function refreshStory(choiceMessage = "") {
  publication.hidden = true;
  const story = await api(`/api/stories/${scene.storyId}`);
  document.querySelector("#story-name").textContent = `Part of ${story.title}`;
  renderPublication(publication, story.published);
  parentStory = story;
  story.scenes.sort((a, b) => a.id - b.id);
  renderSceneList(document.querySelector("#scenes"), story, scene.id);
  renderChoiceEditor(document.querySelector("#choices"), { ...scene, choices: outgoingChoices }, story.scenes, {
    message: choiceMessage,
    onCreate: createChoice,
    onDelete: deleteChoice,
  });
  const isStart = story.startSceneId === scene.id;
  document.querySelector("#start-status").textContent = isStart ? "This is the story's starting scene." : "Choose where this story begins.";
  document.querySelector("#start-toggle").textContent = isStart ? "Clear starting scene" : "Use as starting scene";
  publication.hidden = false;
}

async function reloadChoiceEditor(message) {
  scene = await api(`/api/scenes/${id}`);
  outgoingChoices = scene.choices;
  await refreshStory(message);
}

async function createChoice(choice) {
  await api(`/api/scenes/${scene.id}/choices`, { method: "POST", body: choice });
  await reloadChoiceEditor("Choice added.");
}

async function deleteChoice(choiceId) {
  await api(`/api/choices/${choiceId}`, { method: "DELETE" });
  await reloadChoiceEditor("Choice deleted.");
}

async function load() {
  if (id === null) return showMessage(status, "Invalid scene ID. Open a scene from its story editor.", true);
  try {
    scene = await api(`/api/scenes/${id}`);
    outgoingChoices = scene.choices;
    await refreshStory();
    form.elements.title.value = scene.title;
    form.elements.body.value = scene.body;
    form.elements.isEnding.checked = scene.isEnding;
    document.querySelector("#heading").textContent = scene.title;
    document.title = `${scene.title} | Scene editor`;
    const storyLink = document.querySelector("#story-link");
    storyLink.href = `story.html?id=${scene.storyId}`;
    storyLink.hidden = false;
    editor.hidden = false;
    const preview = document.querySelector("#preview");
    preview.href = "reader.html?scene=" + scene.id; preview.hidden = false;
    setBusy(false);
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

document.querySelector("#new-scene-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (hasUnsavedChanges()) return showMessage(status, "Save scene changes before adding a scene.", true);
  setBusy(true);
  try {
    const created = await api("/api/stories/" + scene.storyId + "/scenes", {
      method: "POST", body: { title: event.target.elements.title.value },
    });
    window.location.href = "scene.html?id=" + created.id;
  } catch (error) { showMessage(status, error.message, true); }
  finally { setBusy(false); }
});
document.querySelector("#start-toggle").addEventListener("click", async () => {
  setBusy(true);
  try {
    await api("/api/stories/" + scene.storyId, {
      method: "PATCH", body: { startSceneId: parentStory.startSceneId === scene.id ? null : scene.id },
    });
    await refreshStory();
    showMessage(status, "Starting scene saved.");
  } catch (error) { showMessage(status, error.message, true); }
  finally { setBusy(false); }
});
document.querySelector("#publish").addEventListener("click", async () => {
  if (hasUnsavedChanges()) return showMessage(status, "Save scene changes before publishing.", true);
  setBusy(true);
  document.querySelector("#validation").replaceChildren();
  try {
    await api("/api/stories/" + scene.storyId + "/publish", { method: "POST" });
    await refreshStory();
    showMessage(status, "Story published.");
  } catch (error) {
    showMessage(status, error.message, true);
    if (error.details) renderDiagnostics(document.querySelector("#validation"), error.details);
  } finally { setBusy(false); }
});
document.querySelector("#preview").addEventListener("click", (event) => {
  if (hasUnsavedChanges()) { event.preventDefault(); showMessage(status, "Save scene changes before previewing.", true); }
});
if (requireAuthorDemo()) { initImagePreview(); load(); }
