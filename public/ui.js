// Small DOM helpers shared by the author pages.
export function showMessage(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("error", isError);
}

export function getId() {
  const values = new URLSearchParams(window.location.search).getAll("id");
  const value = values[0] ?? "";
  const id = Number(value);
  return values.length === 1 && /^[0-9]+$/.test(value) && id > 0 && id <= 2147483647 ? id : null;
}

export function renderPublication(element, published) {
  element.textContent = published ? "Published" : "Draft";
  element.classList.toggle("published", published);
}

export function mediaUrl(reference) {
  return reference ? "/media/" + reference.split("/").map(encodeURIComponent).join("/") : "";
}
