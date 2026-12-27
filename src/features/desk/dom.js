export function el(document, tag, text = null, attributes = {}, children = []) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  for (const [key, value] of Object.entries(attributes)) if (value != null && value !== false) node.setAttribute(key, value === true ? '' : String(value));
  node.append(...children.filter(Boolean));
  return node;
}

export const sourceLink = (document, url, label = 'Source') =>
  el(document, 'a', label, { href: url, target: '_blank', rel: 'noopener noreferrer' });

export const number = (value, digits = 0) => value == null || !Number.isFinite(value) ? 'n/a'
  : new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
export const money = (value) => value == null || !Number.isFinite(value) ? 'n/a'
  : Math.abs(value) >= 1e6 ? `${value < 0 ? '-' : ''}$${number(Math.abs(value) / 1e6, 2)}M` : `${value < 0 ? '-' : ''}$${number(Math.abs(value))}`;
export const percent = (value, digits = 2) => value == null || !Number.isFinite(value) ? 'n/a' : `${number(value * 100, digits)}%`;
export const miles = (meters) => `${number(meters / 1609.344, 2)} mi`;
export const statusLabel = (status) => {
  const words = String(status ?? 'unknown').replaceAll('_', ' ');
  return words[0].toUpperCase() + words.slice(1);
};
