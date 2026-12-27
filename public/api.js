// Every request goes through here, so res.ok is always checked.
export async function api(path, { method = "GET", body } = {}) {
  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  const res = await fetch(path, {
    method,
    headers: body && !isFormData ? { "Content-Type": "application/json" } : {},
    body: body ? isFormData ? body : JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null; // no body to parse
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new Error(data?.error ?? `request failed (${res.status})`);
    error.details = data?.details;
    throw error;
  }
  return data;
}
