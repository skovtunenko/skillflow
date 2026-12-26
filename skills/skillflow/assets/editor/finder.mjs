// The search of the edit page: one field over the blocks of the text and the editor's commands. The focus stays in the field; the arrows move the selection.
import {escapeHtml} from "./highlight.mjs";
import {findBlocks} from "./outline.mjs";

export function finder({blocks, commands, iconHtml, go}) {
  const dialog = document.getElementById("finder"), field = document.getElementById("find"), list = document.getElementById("found"), none = document.getElementById("find-none");
  let rows = [], at = 0;

  function mark(index) {
    at = index;
    [...list.children].forEach((row, place) => row.setAttribute("aria-selected", String(place === at)));
    if (rows.length) { field.setAttribute("aria-activedescendant", list.children[at].id); list.children[at].scrollIntoView({block: "nearest"}); } else field.removeAttribute("aria-activedescendant");
  }
  function show() {
    const words = field.value.toLowerCase().split(/\s+/).filter(Boolean);
    rows = [...findBlocks(blocks(), field.value).map((block) => ({icon: iconHtml(block), name: block.name, note: `${block.kind} · line ${block.line}`, run: () => go(block)})),
      ...commands().filter(({name}) => words.every((word) => name.toLowerCase().includes(word))).map(({name, icon: mark, key, run}) => ({icon: mark, name, note: key ?? "", command: true, run}))];
    list.innerHTML = rows.map((row, index) => `<li role="option" id="found-${index}"${row.command ? ' class="cmd"' : ""}>${row.icon}<b>${escapeHtml(row.name)}</b><span>${escapeHtml(row.note)}</span></li>`).join("");
    none.textContent = rows.length ? "" : "No block or command has this name.";
    mark(0);
  }
  function choose(index) {
    const row = rows[index];
    if (!row) return;
    // the dialog gives the focus back first: the command or the jump then puts it where it belongs
    dialog.close();
    row.run();
  }

  field.addEventListener("input", show);
  field.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") { event.preventDefault(); return choose(at); }
    const step = {ArrowDown: 1, ArrowUp: -1}[event.key];
    if (!step || !rows.length) return;
    event.preventDefault();
    mark((at + step + rows.length) % rows.length);
  });
  const keepFieldFocus = (event) => event.preventDefault();
  list.addEventListener("mousedown", keepFieldFocus);
  list.addEventListener("click", (event) => { const row = event.target.closest("li"); if (row) choose([...list.children].indexOf(row)); });
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });

  return {
    open() {
      if (dialog.open) return dialog.close();
      if (document.querySelector("dialog[open]")) return;
      field.value = "";
      document.activeElement.closest("[popover]")?.hidePopover();
      dialog.showModal();
      show();
    },
  };
}
