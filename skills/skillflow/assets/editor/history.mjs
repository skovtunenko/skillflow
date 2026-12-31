// The history of one visit to the editor, as an undo line. Each function is pure: it takes a history and returns a new one.
// A history is {edits, at}. `edits` is a list of {text, ok, time, open}; `at` is the index of the edit now shown, -1 for none.
// `open` marks an edit that the next typed text may join: a run of typing with short pauses is one edit, not one edit for each key.

export const LIMIT = 400;
export const PAUSE_THAT_ENDS_A_RUN_MS = 1000;

export const noEdits = () => ({edits: [], at: -1});

const closed = (edit) => (edit.open ? {...edit, open: false} : edit);

export function record({edits, at}, text, ok, time, source = "set") {
  const shown = edits[at], keep = (history) => ({history, replaced: 0});
  if (shown?.text === text) return keep({edits: edits.with(at, {...shown, ok}), at});
  if (source === "undo") {
    const nearestWithThisText = edits.map((edit, index) => (edit.text === text ? index : -1)).filter((index) => index >= 0).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0];
    if (nearestWithThisText !== undefined) return keep({edits: edits.map(closed).with(nearestWithThisText, {...closed(edits[nearestWithThisText]), ok}), at: nearestWithThisText});
  }
  if (source !== "set" && shown?.open && at === edits.length - 1 && time - shown.time < PAUSE_THAT_ENDS_A_RUN_MS) return keep({edits: edits.with(at, {text, ok, time, open: true}), at});
  const next = [...edits.slice(0, at + 1).map(closed), {text, ok, time, open: source !== "set"}].slice(-LIMIT);
  return {history: {edits: next, at: next.length - 1}, replaced: edits.length - at - 1};
}

export const goTo = ({edits}, index) => (edits[index] ? {edits: edits.map(closed), at: index} : null);

export const atLast = ({edits}) => ({edits, at: edits.length - 1});
