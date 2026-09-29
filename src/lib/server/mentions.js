export function extractMentionNames(text = "") {
  return Array.from(
    new Set((text.match(/@([a-zA-Z0-9._-]+)/g) || []).map((entry) => entry.slice(1).toLowerCase())),
  );
}
