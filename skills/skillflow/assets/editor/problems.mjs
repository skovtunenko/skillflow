// The validator's report as the editor shows it: one list in line order, the worst problem of each line, and the steps from one problem to the next.
const WORST = ["warning", "todo", "error"];
const lineNumber = (at) => (at ? parseInt(String(at), 10) || 0 : 0);

export function problemList(report) {
  return [["error", report.errors], ["todo", report.todos], ["warning", report.warnings]]
    .flatMap(([kind, items]) => items.map(([at, message, hint, fix]) => ({kind, line: lineNumber(at), at: at ? String(at) : "", message, hint: hint ?? "", fix: fix ?? null})))
    .sort((x, y) => x.line - y.line);
}

export function byLine(problems) {
  const lines = new Map();
  for (const problem of problems) {
    const entry = lines.get(problem.line) ?? {kind: problem.kind, items: []};
    entry.items.push(problem);
    if (WORST.indexOf(problem.kind) > WORST.indexOf(entry.kind)) entry.kind = problem.kind;
    lines.set(problem.line, entry);
  }
  return lines;
}

export function stepProblem(problems, active, line, step) {
  const count = problems.length, shown = problems[active];
  if (!count) return -1;
  if (shown && (shown.line === line || !shown.line)) return (active + step + count) % count;
  if (step > 0) return Math.max(0, problems.findIndex((problem) => problem.line > line));
  const before = problems.findLastIndex((problem) => problem.line < line);
  return before < 0 ? count - 1 : before;
}

export function problemAt(problems, active, line) {
  return problems[active]?.line === line ? active : problems.findIndex((problem) => problem.line === line);
}
