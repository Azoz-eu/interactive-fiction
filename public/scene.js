import { api } from "./api.js";
import { getId, mediaUrl, renderPublication, showMessage } from "./ui.js";
import { renderSceneList, renderDiagnostics, renderChoiceEditor } from "./studio.js";

const id = getId();
const editor = document.querySelector("#editor");
const form = document.querySelector("#scene-form");
const status = document.querySelector("#status");
const publication = document.querySelector("#publication");
let scene;
let parentStory;
let outgoingChoices = [];
let imagePreviewUrl;
let videoPreviewUrl;

function setBusy(busy) {
  for (const control of document.querySelectorAll("[data-write]")) control.disabled = busy;
}

function hasUnsavedChanges() {
  return scene && (form.elements.title.value.trim() !== scene.title ||
    form.elements.body.value !== scene.body || form.elements.isEnding.checked !== scene.isEnding);
}

function renderSceneImage() {
  const image = document.querySelector("#image-preview");
  const caption = document.querySelector("#image-caption");
  const source = imagePreviewUrl || mediaUrl(scene?.imagePath);
  if (source) {
    image.src = source;
    image.hidden = false;
    caption.hidden = true;
  } else {
    image.removeAttribute("src");
    image.hidden = true;
    caption.hidden = false;
  }
  document.querySelector("#clear-image").disabled = !imagePreviewUrl && !scene?.imagePath;
  document.querySelector("#image-status").textContent = imagePreviewUrl ? "Preview ready. Save to persist it." : scene?.imagePath ? "Saved image is available to the reader." : "No image saved.";
}

function clearImagePreview() {
  if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
  imagePreviewUrl = undefined;
}

function renderSceneVideo() {
  const video = document.querySelector("#video-preview");
  const caption = document.querySelector("#video-caption");
  const source = videoPreviewUrl || mediaUrl(scene?.videoPath);
  if (source) {
    video.src = source;
    video.hidden = false;
    caption.hidden = true;
  } else {
    video.removeAttribute("src");
    video.hidden = true;
    caption.hidden = false;
  }
  document.querySelector("#clear-video").disabled = !videoPreviewUrl && !scene?.videoPath;
  document.querySelector("#video-status").textContent = videoPreviewUrl ? "Preview ready. Save to persist it." : scene?.videoPath ? "Saved video is available to the reader." : "No video saved.";
}

function clearVideoPreview() {
  if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
  videoPreviewUrl = undefined;
}

async function uploadImage() {
  const file = document.querySelector("#image-file").files[0];
  if (!file) return showMessage(document.querySelector("#image-status"), "Choose an image first.", true);
  if (file.size > 5 * 1024 * 1024) return showMessage(document.querySelector("#image-status"), "Image files must be 5 MB or smaller.", true);
  const body = new FormData();
  body.append("file", file);
  setBusy(true);
  showMessage(document.querySelector("#image-status"), "Uploading image...");
  try {
    scene = await api(`/api/scenes/${id}/image`, { method: "POST", body });
    clearImagePreview();
    document.querySelector("#image-file").value = "";
    renderSceneImage();
    await refreshStory();
    showMessage(status, "Scene image saved.");
  } catch (error) {
    showMessage(document.querySelector("#image-status"), error.message, true);
  } finally { setBusy(false); }
}

async function removeImage() {
  if (imagePreviewUrl && !scene?.imagePath) {
    clearImagePreview();
    document.querySelector("#image-file").value = "";
    renderSceneImage();
    return;
  }
  setBusy(true);
  showMessage(document.querySelector("#image-status"), "Removing image...");
  try {
    await api(`/api/scenes/${id}/image`, { method: "DELETE" });
    scene.imagePath = null;
    clearImagePreview();
    document.querySelector("#image-file").value = "";
    renderSceneImage();
    await refreshStory();
    showMessage(status, "Scene image removed.");
  } catch (error) {
    showMessage(document.querySelector("#image-status"), error.message, true);
  } finally { setBusy(false); }
}

async function uploadVideo() {
  const file = document.querySelector("#video-file").files[0];
  if (!file) return showMessage(document.querySelector("#video-status"), "Choose a video first.", true);
  if (file.size > 30 * 1024 * 1024) return showMessage(document.querySelector("#video-status"), "Video files must be 30 MB or smaller.", true);
  const body = new FormData();
  body.append("file", file);
  setBusy(true);
  showMessage(document.querySelector("#video-status"), "Uploading video...");
  try {
    scene = await api(`/api/scenes/${id}/video`, { method: "POST", body });
    clearVideoPreview();
    document.querySelector("#video-file").value = "";
    renderSceneVideo();
    await refreshStory();
    showMessage(status, "Scene video saved.");
  } catch (error) {
    showMessage(document.querySelector("#video-status"), error.message, true);
  } finally { setBusy(false); }
}

async function removeVideo() {
  if (videoPreviewUrl && !scene?.videoPath) {
    clearVideoPreview();
    document.querySelector("#video-file").value = "";
    renderSceneVideo();
    return;
  }
  setBusy(true);
  showMessage(document.querySelector("#video-status"), "Removing video...");
  try {
    await api(`/api/scenes/${id}/video`, { method: "DELETE" });
    scene.videoPath = null;
    clearVideoPreview();
    document.querySelector("#video-file").value = "";
    renderSceneVideo();
    await refreshStory();
    showMessage(status, "Scene video removed.");
  } catch (error) {
    showMessage(document.querySelector("#video-status"), error.message, true);
  } finally { setBusy(false); }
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
    renderSceneImage();
    renderSceneVideo();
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
document.querySelector("#image-file").addEventListener("change", () => {
  const file = document.querySelector("#image-file").files[0];
  clearImagePreview();
  if (file) {
    if (file.size > 5 * 1024 * 1024) {
      renderSceneImage();
      showMessage(document.querySelector("#image-status"), "Image files must be 5 MB or smaller.", true);
      return;
    }
    imagePreviewUrl = URL.createObjectURL(file);
  }
  renderSceneImage();
});
document.querySelector("#upload-image").addEventListener("click", uploadImage);
document.querySelector("#clear-image").addEventListener("click", removeImage);
document.querySelector("#video-file").addEventListener("change", () => {
  const file = document.querySelector("#video-file").files[0];
  clearVideoPreview();
  if (file) {
    if (file.size > 30 * 1024 * 1024) {
      renderSceneVideo();
      showMessage(document.querySelector("#video-status"), "Video files must be 30 MB or smaller.", true);
      return;
    }
    videoPreviewUrl = URL.createObjectURL(file);
  }
  renderSceneVideo();
});
document.querySelector("#upload-video").addEventListener("click", uploadVideo);
document.querySelector("#clear-video").addEventListener("click", removeVideo);
load();
