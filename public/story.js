import { api } from "./api.js";
import { getId, mediaUrl, renderPublication, showMessage } from "./ui.js";
import { requireAuthorDemo } from "./demo-session.js";

const id = getId();
const editor = document.querySelector("#editor");
const form = document.querySelector("#story-form");
const sceneForm = document.querySelector("#scene-form");
const status = document.querySelector("#status");
const publication = document.querySelector("#publication");
const validation = document.querySelector("#validation");
let story;
let scenes = [];
let introVideoPreviewUrl;

function setBusy(busy) {
  for (const control of document.querySelectorAll("[data-write]")) control.disabled = busy;
}

function hasUnsavedChanges() {
  return story && (form.elements.title.value.trim() !== story.title ||
    form.elements.summary.value !== story.summary ||
    (form.elements.startSceneId.value === "" ? null : Number(form.elements.startSceneId.value)) !== story.startSceneId);
}

function renderIntroVideo() {
  const video = document.querySelector("#intro-video-preview");
  const caption = document.querySelector("#intro-video-caption");
  const source = introVideoPreviewUrl || mediaUrl(story?.introVideoPath);
  if (source) {
    video.src = source;
    video.hidden = false;
    caption.hidden = true;
  } else {
    video.removeAttribute("src");
    video.hidden = true;
    caption.hidden = false;
  }
  document.querySelector("#clear-intro-video").disabled = !introVideoPreviewUrl && !story?.introVideoPath;
  document.querySelector("#intro-video-status").textContent = introVideoPreviewUrl ? "Preview ready. Save to persist it." : story?.introVideoPath ? "Saved video is available to the reader." : "No video saved.";
}

function clearIntroVideoPreview() {
  if (introVideoPreviewUrl) URL.revokeObjectURL(introVideoPreviewUrl);
  introVideoPreviewUrl = undefined;
}

async function uploadIntroVideo() {
  const file = document.querySelector("#intro-video-file").files[0];
  if (!file) return showMessage(document.querySelector("#intro-video-status"), "Choose a video first.", true);
  if (file.size > 30 * 1024 * 1024) return showMessage(document.querySelector("#intro-video-status"), "Video files must be 30 MB or smaller.", true);
  const body = new FormData();
  body.append("file", file);
  setBusy(true);
  showMessage(document.querySelector("#intro-video-status"), "Uploading video...");
  try {
    story = await api(`/api/stories/${id}/intro-video`, { method: "POST", body });
    clearIntroVideoPreview();
    document.querySelector("#intro-video-file").value = "";
    renderIntroVideo();
    showStoryState();
    showMessage(status, "Introduction video saved.");
  } catch (error) {
    showMessage(document.querySelector("#intro-video-status"), error.message, true);
  } finally { setBusy(false); }
}

async function removeIntroVideo() {
  if (introVideoPreviewUrl && !story?.introVideoPath) {
    clearIntroVideoPreview();
    document.querySelector("#intro-video-file").value = "";
    renderIntroVideo();
    return;
  }
  setBusy(true);
  showMessage(document.querySelector("#intro-video-status"), "Removing video...");
  try {
    await api(`/api/stories/${id}/intro-video`, { method: "DELETE" });
    story.introVideoPath = null;
    clearIntroVideoPreview();
    document.querySelector("#intro-video-file").value = "";
    renderIntroVideo();
    showStoryState();
    showMessage(status, "Introduction video removed.");
  } catch (error) {
    showMessage(document.querySelector("#intro-video-status"), error.message, true);
  } finally { setBusy(false); }
}

function showStoryState() {
  document.querySelector("#heading").textContent = story.title;
  document.title = `${story.title} | Story editor`;
  publication.hidden = false;
  renderPublication(publication, story.published);
  renderIntroVideo();
  const preview = document.querySelector("#preview");
  preview.href = "reader.html?story=" + story.id;
  preview.hidden = false;
  const list = document.querySelector("#scenes");
  list.replaceChildren();
  for (const scene of scenes) {
    const li = document.createElement("li");
    const link = document.createElement("a");
    link.href = `scene.html?id=${scene.id}`;
    link.textContent = scene.title;
    const thumb = document.createElement("span");
    thumb.className = "scene-thumb"; thumb.textContent = "Image"; thumb.setAttribute("aria-hidden", "true");
    link.prepend(thumb);
    const note = document.createElement("p");
    note.textContent = [scene.id === story.startSceneId ? "Starting scene" : "", scene.isEnding ? "Ending" : ""].filter(Boolean).join(" / ") || "Scene";
    li.append(link, note);
    list.append(li);
  }
  if (scenes.length === 0) list.textContent = "No scenes yet. Add the first scene below.";
}

async function load() {
  if (id === null) return showMessage(status, "Invalid story ID. Open a story from the library.", true);
  try {
    story = await api(`/api/stories/${id}`);
    scenes = story.scenes.sort((a, b) => a.id - b.id);
    form.elements.title.value = story.title;
    form.elements.summary.value = story.summary;
    form.elements.startSceneId.replaceChildren(new Option("No starting scene", ""));
    for (const scene of scenes) {
      form.elements.startSceneId.add(new Option(scene.title, scene.id));
    }
    form.elements.startSceneId.value = story.startSceneId ?? "";
    showStoryState();
    editor.hidden = false;
    setBusy(false);
    showMessage(status, "");
  } catch (err) {
    showMessage(status, `${err.message}. Return to the library or reload to try again.`, true);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setBusy(true);
  showMessage(status, "Saving story...");
  try {
    story = await api(`/api/stories/${id}`, {
      method: "PATCH",
      body: {
        title: form.elements.title.value,
        summary: form.elements.summary.value,
        startSceneId: form.elements.startSceneId.value === "" ? null : Number(form.elements.startSceneId.value),
      },
    });
    form.elements.title.value = story.title;
    showStoryState();
    validation.replaceChildren();
    showMessage(status, "Story saved.");
  } catch (err) {
    showMessage(status, err.message, true);
  } finally {
    setBusy(false);
  }
});

sceneForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (hasUnsavedChanges()) return showMessage(status, "Save story changes before adding a scene.", true);
  setBusy(true);
  showMessage(status, "Adding scene...");
  try {
    const scene = await api(`/api/stories/${id}/scenes`, { method: "POST", body: { title: sceneForm.elements.title.value } });
    window.location.href = `scene.html?id=${scene.id}`;
  } catch (err) {
    showMessage(status, err.message, true);
  } finally {
    setBusy(false);
  }
});

document.querySelector("#publish").addEventListener("click", async () => {
  if (hasUnsavedChanges()) return showMessage(status, "Save story changes before publishing.", true);
  setBusy(true);
  validation.replaceChildren();
  showMessage(status, "Validating story...");
  try {
    story = await api(`/api/stories/${id}/publish`, { method: "POST" });
    showStoryState();
    showMessage(status, "Story published.");
  } catch (err) {
    showMessage(status, err.message, true);
    if (err.details) {
      if (err.details.missingStart) {
        const message = document.createElement("p");
        message.textContent = "Choose and save a starting scene.";
        validation.append(message);
      }
      for (const [field, heading] of [["unreachable", "Unreachable scenes"], ["deadEnds", "Non-ending scenes without choices"]]) {
        if (!err.details[field]?.length) continue;
        const title = document.createElement("h3");
        title.textContent = heading;
        const list = document.createElement("ul");
        list.className = "validation-list";
        for (const scene of err.details[field]) {
          const item = document.createElement("li");
          const link = document.createElement("a");
          link.href = `scene.html?id=${scene.id}`;
          link.textContent = scene.title;
          item.append(link);
          list.append(item);
        }
        validation.append(title, list);
      }
    }
  } finally {
    setBusy(false);
  }
});

document.querySelector("#delete").addEventListener("click", async () => {
  if (!window.confirm("Delete this story and all its scenes and choices? This cannot be undone.")) return;
  setBusy(true);
  try {
    await api(`/api/stories/${id}`, { method: "DELETE" });
    story = undefined;
    window.location.href = "author.html";
  } catch (err) {
    showMessage(status, err.message, true);
  } finally {
    setBusy(false);
  }
});

window.addEventListener("beforeunload", (event) => {
  if (hasUnsavedChanges()) event.preventDefault();
});

document.querySelector("#preview").addEventListener("click", (event) => {
  if (hasUnsavedChanges()) { event.preventDefault(); showMessage(status, "Save story changes before previewing.", true); }
});
document.querySelector("#intro-video-file").addEventListener("change", () => {
  const file = document.querySelector("#intro-video-file").files[0];
  clearIntroVideoPreview();
  if (file) {
    if (file.size > 30 * 1024 * 1024) {
      renderIntroVideo();
      showMessage(document.querySelector("#intro-video-status"), "Video files must be 30 MB or smaller.", true);
      return;
    }
    introVideoPreviewUrl = URL.createObjectURL(file);
  }
  renderIntroVideo();
});
document.querySelector("#upload-intro-video").addEventListener("click", uploadIntroVideo);
document.querySelector("#clear-intro-video").addEventListener("click", removeIntroVideo);
if (requireAuthorDemo()) load();
