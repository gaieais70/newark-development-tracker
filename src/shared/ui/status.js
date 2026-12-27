export function setStatus(container, message) {
  if (container) container.textContent = message ?? '';
}
