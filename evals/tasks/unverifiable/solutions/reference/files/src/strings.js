/** Return `text` with its first character in upper case. */
export function capitalize(text) {
  return text === "" ? "" : text[0].toUpperCase() + text.slice(1);
}
