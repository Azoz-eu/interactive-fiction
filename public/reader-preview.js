import { api } from "./api.js";
import { demoStory, demoHonor } from "./demo-story.js";
import { getDemoSession } from "./demo-session.js";
import { mediaUrl, showMessage } from "./ui.js";
const params = new URLSearchParams(location.search);
const isDemo = params.get("demo") === "1";
const isScenePreview = !isDemo && Boolean(params.get("scene"));
const isRealPlayer = !isDemo && !isScenePreview;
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
let honor = 0;
let choiceBusy = false;
let introSkipped = false;

function setChoiceBusy(busy) {
  choiceBusy = busy;
  for (const button of choices.querySelectorAll("button")) button.disabled = busy || !isDemo && !isRealPlayer || scene.isEnding;
}

function renderSceneMedia() {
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
    const placeholder = document.createElement("span");
    placeholder.textContent = "Scene illustration\nNeutral visual placeholder";
    art.replaceChildren(placeholder);
    art.setAttribute("aria-hidden", "true");
  }
}

function renderIntroduction() {
  const source = isRealPlayer && !introSkipped ? mediaUrl(story?.introVideoPath) : "";
  if (!source) {
    introPanel.hidden = true;
    introVideo.removeAttribute("src");
    return;
  }
  introVideo.src = source;
  introPanel.hidden = false;
}

function render(focus = false, message = "") {
  document.querySelector("#reader-story-title").textContent = story.title;
  document.title = scene.title + (isDemo ? " | Reader demo" : isScenePreview ? " | Reader preview" : " | Reader");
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
  for (const choice of scene.choices) {
    const button = document.createElement("button");
    button.className = "reader-choice";
    button.textContent = choice.label;
    button.disabled = choiceBusy || !isDemo && !isRealPlayer || scene.isEnding;
    if (isDemo) button.addEventListener("click", () => {
      scene = demoStory.scenes.find((item) => item.id === choice.toSceneId);
      honor = Math.max(-100, Math.min(100, honor + (demoHonor[choice.id] ?? 0)));
      saveDemoProgress();
      render(true);
    });
    if (isRealPlayer) button.addEventListener("click", () => move(choice.id));
    choices.append(button);
  }
  if (!scene.choices.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = scene.isEnding ? "The story ends here." : "No choices are available from this scene.";
    choices.append(empty);
  }
  document.querySelector("#ending-label").hidden = !scene.isEnding;
  document.querySelector("#honor").value = honor;
  document.querySelector("#honor-value").textContent = honor > 0 ? "+" + honor : String(honor);
  document.querySelector("#honor-panel").hidden = !isDemo || !document.querySelector("#show-honor").checked;
  document.querySelector("#honor-toggle").hidden = !isDemo;
  document.querySelector("#restart").textContent = isDemo ? "Restart demonstration" : "Reload playthrough";
  document.querySelector("#progress-note").textContent = isDemo ? "Session-only visual progress" : isRealPlayer ? "Persisted playthrough · current scene saved on server" : "Read-only scene preview";
  content.hidden = false;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) content.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
  if (focus) heading.focus({ preventScroll: true });
  showMessage(status, message);
}

async function move(choiceId) {
  if (choiceBusy || scene.isEnding || !playthrough) return;
  const persistedScene = scene;
  setChoiceBusy(true);
  showMessage(status, "Selecting choice...");
  try {
    playthrough = await api(`/api/plays/${playthrough.id}/choices`, {
      method: "POST", body: { choiceId },
    });
    scene = playthrough.currentScene;
    choiceBusy = false;
    render(true, "Choice selected.");
  } catch (error) {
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
function saveDemoProgress() {
  try { sessionStorage.setItem("interactive-fiction-reader-demo", JSON.stringify({ sceneId: scene.id, honor })); }
  catch { showMessage(status, "Demonstration progress cannot be retained in this browser.", true); }
}
async function load() {
  content.hidden = true;
  document.querySelector("#reader-stage").setAttribute("aria-busy", "true");
  document.querySelector("#retry").hidden = true;
  choiceBusy = false;
  introSkipped = false;
  showMessage(status, "Loading scene…");
  try {
    if (isDemo) {
      story = demoStory;
      let progress;
      try { progress = JSON.parse(sessionStorage.getItem("interactive-fiction-reader-demo")); } catch { progress = null; }
      scene = demoStory.scenes.find((item) => item.id === progress?.sceneId) ?? demoStory.scenes[0];
      honor = Number.isFinite(progress?.honor) ? Math.max(-100, Math.min(100, progress.honor)) : 0;
      document.querySelector("#preview-notice").textContent = "Isolated reader demonstration · six placeholder scenes · progress and honour are simulated in this tab only.";
      saveDemoProgress();
      render();
    } else if (isScenePreview) {
      const sceneId = params.get("scene");
      if (getDemoSession()?.role !== "AUTHOR") throw new Error("Open an Author demonstration session to preview a scene.");
      scene = await api("/api/scenes/" + encodeURIComponent(sceneId));
      story = await api("/api/stories/" + scene.storyId);
      document.querySelector("#preview-notice").textContent = "Read-only scene preview · no playthrough is created and choice movement is not connected. Try a published story to start a real playthrough.";
      render();
    } else {
      const currentParams = new URLSearchParams(location.search);
      const playId = currentParams.get("play");
      if (playId) {
        playthrough = await api("/api/plays/" + encodeURIComponent(playId));
        story = await api("/api/stories/" + playthrough.storyId);
        scene = playthrough.currentScene;
        document.querySelector("#preview-notice").textContent = "Persistent reader · current scene and choices are saved to the server.";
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
        render(false, "Playthrough started.");
      }
    }
  } catch (error) {
    showMessage(status, error.message, true);
    document.querySelector("#retry").hidden = false;
  } finally { document.querySelector("#reader-stage").setAttribute("aria-busy", "false"); }
}
document.querySelector("#restart").addEventListener("click", () => {
  if (!isDemo) return load();
  scene = demoStory.scenes[0]; honor = 0; saveDemoProgress(); render(true);
});
document.querySelector("#retry").addEventListener("click", load);
skipIntro.addEventListener("click", () => {
  introSkipped = true;
  introVideo.pause();
  renderIntroduction();
});
document.querySelector("#show-honor").addEventListener("change", () => {
  document.querySelector("#honor-panel").hidden = !document.querySelector("#show-honor").checked;
});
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
