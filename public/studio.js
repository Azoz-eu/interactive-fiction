// Shared presentation helpers for the author workspace.
export function renderSceneList(list, story, currentId = null) {
  list.replaceChildren(...story.scenes.map((scene) => {
    const item = document.createElement("li");
    item.classList.toggle("selected", scene.id === currentId);
    const link = document.createElement("a");
    link.href = "scene.html?id=" + scene.id;
    if (scene.id === currentId) link.setAttribute("aria-current", "page");
    const thumb = document.createElement("span");
    thumb.className = "scene-thumb"; thumb.textContent = "Image"; thumb.setAttribute("aria-hidden", "true");
    const title = document.createElement("span"); title.textContent = scene.title;
    link.append(thumb, title); item.append(link);
    const indicators = [];
    if (scene.id === story.startSceneId) indicators.push("Starting scene");
    if (scene.isEnding) indicators.push("Ending");
    if (indicators.length) { const note = document.createElement("p"); note.textContent = indicators.join(" / "); item.append(note); }
    return item;
  }));
  if (!story.scenes.length) list.textContent = "No scenes yet. Add the first scene below.";
}
export function renderDiagnostics(container, details) {
  container.replaceChildren();
  if (details.missingStart) { const p = document.createElement("p"); p.textContent = "Choose and save a starting scene."; container.append(p); }
  for (const [field, heading] of [["unreachable", "Unreachable scenes"], ["deadEnds", "Non-ending scenes without choices"]]) {
    if (!details[field]?.length) continue;
    const title = document.createElement("h3"); title.textContent = heading;
    const list = document.createElement("ul"); list.className = "validation-list";
    for (const scene of details[field]) {
      const item = document.createElement("li"); const link = document.createElement("a");
      link.href = "scene.html?id=" + scene.id; link.textContent = scene.title; item.append(link); list.append(item);
    }
    container.append(title, list);
  }
}
export function renderChoiceEditor(container, scene, scenes, { onCreate, onDelete, message = "" } = {}) {
  container.dataset.sceneId = scene.id;
  container.replaceChildren();
  const heading = document.createElement("h2"); heading.textContent = "Outgoing choices";
  const note = document.createElement("p"); note.className = "hint"; note.textContent = "Choices are saved to this scene. Adding or deleting a choice returns the story to draft.";
  container.append(heading, note);

  const status = document.createElement("p");
  status.className = "message";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.textContent = message;
  container.append(status);

  function showStatus(text, isError = false) {
    status.textContent = text;
    status.classList.toggle("error", isError);
  }

  function setChoiceBusy(busy) {
    for (const control of container.querySelectorAll("[data-choice-control]")) control.disabled = busy;
  }

  for (const choice of scene.choices) {
    const group = document.createElement("fieldset"); group.className = "choice-preview";
    const legend = document.createElement("legend"); legend.textContent = "Choice " + choice.id; legend.className = "hint";
    const name = document.createElement("h3"); name.textContent = choice.label;
    const destination = document.createElement("p");
    destination.textContent = "Destination: " + (scenes.find((target) => target.id === choice.toSceneId)?.title ?? "Unavailable scene");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary";
    remove.textContent = "Delete choice";
    remove.dataset.choiceControl = "true";
    remove.addEventListener("click", async () => {
      setChoiceBusy(true);
      showStatus("Deleting choice...");
      try {
        await onDelete(choice.id);
      } catch (error) {
        showStatus(error.message, true);
        setChoiceBusy(false);
      }
    });
    const actions = document.createElement("div"); actions.className = "actions"; actions.append(remove);
    group.append(legend, name, destination, actions); container.append(group);
  }
  if (!scene.choices.length) {
    const empty = document.createElement("p"); empty.textContent = "No outgoing choices yet."; empty.className = "muted"; container.append(empty);
  }

  const form = document.createElement("form"); form.className = "choice-create";
  const fields = document.createElement("fieldset");
  const formLegend = document.createElement("legend"); formLegend.textContent = "Add a choice"; fields.append(formLegend);
  const label = document.createElement("label"); label.textContent = "Choice label";
  const input = document.createElement("input"); input.type = "text"; input.required = true; input.name = "label"; input.dataset.choiceControl = "true"; label.append(input);
  const targetLabel = document.createElement("label"); targetLabel.textContent = "Destination scene";
  const select = document.createElement("select"); select.required = true; select.name = "toSceneId"; select.dataset.choiceControl = "true";
  const storyScenes = scenes.filter((target) => target.storyId === scene.storyId);
  for (const target of storyScenes) select.add(new Option(target.title, target.id));
  targetLabel.append(select);
  const add = document.createElement("button"); add.type = "submit"; add.className = "secondary"; add.textContent = "Add choice"; add.dataset.choiceControl = "true";
  fields.append(label, targetLabel, add); form.append(fields); container.append(form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const labelValue = input.value.trim();
    if (!labelValue) return showStatus("Choice label is required.", true);
    if (!select.value) return showStatus("Choose a destination scene.", true);
    setChoiceBusy(true);
    showStatus("Adding choice...");
    try {
      await onCreate({ label: labelValue, toSceneId: Number(select.value) });
    } catch (error) {
      showStatus(error.message, true);
      setChoiceBusy(false);
    }
  });
}
export function initImagePreview() {
  const file = document.querySelector("#image-file");
  if (!file) return;
  const image = document.querySelector("#image-preview");
  const caption = document.querySelector("#image-caption");
  const status = document.querySelector("#image-status");
  let url;
  function clear(resetInput = true) {
    if (url) URL.revokeObjectURL(url);
    url = undefined; image.removeAttribute("src"); image.hidden = true; caption.hidden = false;
    if (resetInput) file.value = "";
  }
  file.addEventListener("change", () => {
    const selected = file.files[0];
    if (!selected) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(selected.type) || selected.size > 5 * 1024 * 1024) {
      status.textContent = "Choose a JPEG, PNG or WebP of at most 5 MB for this temporary preview."; return;
    }
    clear(false);
    url = URL.createObjectURL(selected);
    image.onload = () => { image.hidden = false; caption.hidden = true; status.textContent = "Temporary image preview. Reloading discards this selection; no image was uploaded."; };
    image.onerror = () => { clear(); status.textContent = "This file could not be displayed."; };
    image.src = url;
  });
  document.querySelector("#clear-image").addEventListener("click", () => { clear(); status.textContent = "Temporary preview removed."; });
  window.addEventListener("beforeunload", () => { if (url) URL.revokeObjectURL(url); });
}
