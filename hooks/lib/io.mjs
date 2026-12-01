// Shared input and output helpers for the praxis hook adapters.

/**
 * Read the hook's JSON input from stdin. A guard that cannot read its input must refuse rather than allow,
 * so empty input, invalid JSON and anything but a JSON object are reported as `{ unreadable: message }` for
 * the adapter to turn into a denial.
 */
export async function readInput() {
  let raw = "";
  for await (const chunk of process.stdin) {
    raw += chunk;
  }
  if (raw.trim() === "") {
    return { unreadable: "no input" };
  }
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? parsed
      : { unreadable: "input is not a JSON object" };
  } catch (error) {
    return { unreadable: String(error.message) };
  }
}

export function write(value) {
  process.stdout.write(JSON.stringify(value));
}

/** The reason a guard gives when it cannot check an action. */
export function unreadableReason(input) {
  return `the guard could not read its input (${input.unreadable}), so the action is refused`;
}
