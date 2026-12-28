import { api } from "./api.js";
import { shouldShowStoryIntro } from "./reader-state.js";
import { mediaUrl, showMessage } from "./ui.js";
const params = new URLSearchParams(location.search);
const isScenePreview = Boolean(params.get("scene"));
const isRealPlayer = !isScenePreview;
const status = document.querySelector("#status");
const content = document.querySelector("#reader-content");
const choices = document.querySelector("#reader-choices");
const fullscreen = document.querySelector("#fullscreen");
const introPanel = document.querySelector("#intro-panel");
const introVideo = document.querySelector("#intro-video");
const skipIntro = document.querySelector("#skip-intro");
let story;
let scene;
let playthrough;
let choiceBusy = false;
let introSkipped = false;
let loadGeneration = 0;

function setChoiceBusy(busy) {
  choiceBusy = busy;
  for (const button of choices.querySelectorAll("button")) button.disabled = busy || !isRealPlayer || scene?.isEnding;
}

function renderSceneMedia() {
  const art = document.querySelector("#reader-art");
  const videoSource = mediaUrl(scene?.videoPath);
  if (videoSource) {
    const video = document.createElement("video");
    video.id = "reader-scene-video";
    video.src = videoSource;
    video.controls = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.preload = "metadata";
    video.setAttribute("aria-label", scene.title);
    video.addEventListener("error", () => {
      if (scene?.imagePath) renderSceneMediaFallback();
    }, { once: true });
    art.replaceChildren(video);
    art.removeAttribute("aria-hidden");
  } else {
    renderSceneMediaFallback();
  }
}

function renderSceneMediaFallback() {
  const art = document.querySelector("#reader-art");
  const source = mediaUrl(scene?.imagePath);
  if (source) {
    const image = document.createElement("img");
    image.id = "reader-scene-image";
    image.src = source;
    image.alt = scene.title;
    art.replaceChildren(image);
    art.removeAttribute("aria-hidden");
  } else {
    const emptyState = document.createElement("span");
    emptyState.textContent = "No scene media uploaded";
    art.replaceChildren(emptyState);
    art.setAttribute("aria-hidden", "true");
  }
}

function renderIntroduction() {
  const source = shouldShowStoryIntro({ isRealPlayer, introSkipped, story, scene })
    ? mediaUrl(story.introVideoPath)
    : "";
  if (!source) {
    introPanel.hidden = true;
    introVideo.removeAttribute("src");
    skipIntro.hidden = true;
    return;
  }
  introVideo.src = source;
  introVideo.controls = true;
  introVideo.playsInline = true;
  introVideo.setAttribute("playsinline", "");
  introPanel.hidden = false;
  skipIntro.hidden = false;
}

function render(focus = false, message = "") {
  document.querySelector("#reader-story-title").textContent = story.title;
  document.title = scene.title + (isScenePreview ? " | Reader preview" : " | Reader");
  const heading = document.querySelector("#scene-title");
  heading.textContent = scene.title;
  document.querySelector("#reader-art").dataset.tone = String(scene.id % 6 + 1);
  renderSceneMedia();
  renderIntroduction();
  document.querySelector("#narrative").replaceChildren(...scene.body.split("\n").filter(Boolean).map((text) => {
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    if (text.startsWith("“") || text.startsWith('"')) paragraph.className = "dialogue";
    return paragraph;
  }));
  choices.replaceChildren();
  for (const choice of scene.choices ?? []) {
    const button = document.createElement("button");
    button.className = "reader-choice";
    button.textContent = choice.label;
    button.disabled = choiceBusy || !isRealPlayer || scene?.isEnding;
    if (isRealPlayer) button.addEventListener("click", () => move(choice.id));
    choices.append(button);
  }
  if (!(scene.choices ?? []).length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = scene.isEnding ? "The story ends here." : "No choices are available from this scene.";
    choices.append(empty);
  }
  document.querySelector("#ending-label").hidden = !scene.isEnding;
  document.querySelector("#restart").textContent = "Reload playthrough";
  document.querySelector("#progress-note").textContent = isRealPlayer ? "Persisted playthrough · current scene saved on server" : "Read-only scene preview";
  content.hidden = false;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) content.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
  if (focus) heading.focus({ preventScroll: true });
  showMessage(status, message);
}

async function move(choiceId) {
  if (choiceBusy || scene.isEnding || !playthrough) return;
  const requestGeneration = loadGeneration;
  const persistedScene = scene;
  setChoiceBusy(true);
  showMessage(status, "Selecting choice...");
  try {
    const nextPlaythrough = await api(`/api/plays/${playthrough.id}/choices`, {
      method: "POST", body: { choiceId },
    });
    if (requestGeneration !== loadGeneration) return;
    playthrough = nextPlaythrough;
    scene = playthrough.currentScene;
    choiceBusy = false;
    render(true, "Choice selected.");
  } catch (error) {
    if (requestGeneration !== loadGeneration) return;
    scene = persistedScene;
    choiceBusy = false;
    setChoiceBusy(false);
    showMessage(status, error.message, true);
  }
}

function storePlaythroughUrl(id) {
  const url = new URL(location.href);
  url.searchParams.delete("story");
  url.searchParams.set("play", id);
  history.replaceState(null, "", url);
}
async function load() {
  const requestGeneration = ++loadGeneration;
  content.hidden = true;
  document.querySelector("#reader-stage").setAttribute("aria-busy", "true");
  document.querySelector("#retry").hidden = true;
  setChoiceBusy(true);
  introSkipped = false;
  showMessage(status, "Loading scene…");
  try {
    if (isScenePreview) {
      const sceneId = params.get("scene");
      scene = await api("/api/scenes/" + encodeURIComponent(sceneId));
      story = await api("/api/stories/" + scene.storyId);
      document.querySelector("#preview-notice").textContent = "Read-only scene preview · no playthrough is created and choice movement is not connected. Try a published story to start a real playthrough.";
      if (requestGeneration !== loadGeneration) return;
      choiceBusy = false;
      render();
    } else {
      const currentParams = new URLSearchParams(location.search);
      const playId = currentParams.get("play");
      if (playId) {
        playthrough = await api("/api/plays/" + encodeURIComponent(playId));
        story = await api("/api/stories/" + playthrough.storyId);
        scene = playthrough.currentScene;
        document.querySelector("#preview-notice").textContent = "Persistent reader · current scene and choices are saved to the server.";
        if (requestGeneration !== loadGeneration) return;
        choiceBusy = false;
        render(false, "Playthrough loaded.");
      } else {
        const storyId = currentParams.get("story");
        if (!storyId) throw new Error("Open a published story to begin a playthrough.");
        story = await api("/api/stories/" + encodeURIComponent(storyId));
        if (!story.published) throw new Error("This story is not published.");
        playthrough = await api("/api/plays", { method: "POST", body: { storyId: story.id } });
        storePlaythroughUrl(playthrough.id);
        scene = playthrough.currentScene;
        document.querySelector("#preview-notice").textContent = "Persistent reader · current scene and choices are saved to the server.";
        if (requestGeneration !== loadGeneration) return;
        choiceBusy = false;
        render(false, "Playthrough started.");
      }
    }
  } catch (error) {
    if (requestGeneration !== loadGeneration) return;
    showMessage(status, error.message, true);
    document.querySelector("#retry").hidden = false;
  } finally {
    if (requestGeneration === loadGeneration) {
      document.querySelector("#reader-stage").setAttribute("aria-busy", "false");
      setChoiceBusy(false);
    }
  }
}
document.querySelector("#restart").addEventListener("click", () => {
  load();
});
document.querySelector("#retry").addEventListener("click", load);
function completeIntroduction(message) {
  if (introSkipped) return;
  introSkipped = true;
  introVideo.pause();
  render(true, message);
}
skipIntro.addEventListener("click", () => completeIntroduction("Introduction skipped."));
introVideo.addEventListener("ended", () => completeIntroduction("Introduction complete."));
if (!document.fullscreenEnabled || !document.documentElement.requestFullscreen) {
  fullscreen.disabled = true;
  fullscreen.textContent = "Fullscreen unavailable";
  fullscreen.title = "The reader still works in this viewport.";
}
fullscreen.addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { showMessage(status, "Fullscreen could not be opened. You can continue in this viewport.", true); }
});
document.addEventListener("fullscreenchange", () => {
  fullscreen.textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
});
load();
