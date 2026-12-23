/** Collapses all whitespace runs (including newlines) to single spaces. */
export function collapse(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

export function truncate(value, max) {
  const text = collapse(value);
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}\u2026`;
}

/** Greedy word wrap that returns the wrapped text joined with newlines. */
export function wrap(value, width = 88) {
  const words = collapse(value).split(' ').filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) current = word;
    else if (current.length + 1 + word.length <= width) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.join('\n');
}

/** Returns the YYYY-MM-DD part of an ISO timestamp, or '' when absent. */
export function dateOnly(value) {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(String(value ?? ''));
  return match ? match[0] : '';
}

export function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
