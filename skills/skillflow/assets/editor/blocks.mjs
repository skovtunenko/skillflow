// The same parsed nodes that draw the graph also locate blocks in the live text.
import {getLocation} from "../../scripts/_vendor/bgotink-kdl/index.js";
import {argsProps} from "../../scripts/validate.mjs";

export function blockNavigation(area, reveal) {
  const nav = document.getElementById("block-nav"), path = document.getElementById("block-path"), back = document.getElementById("block-back");
  const dialog = document.getElementById("block-list"), list = dialog.querySelector("div"), parents = path.querySelector("span"), current = path.querySelector("b");
  let blocks = [], chain = [], origin = null, indexed = "";

  function fit() {
    if (!chain.length || !path.clientWidth) return;
    current.textContent = chain.at(-1).name;
    let count = Math.min(3, chain.length);
    do {
      parents.textContent = chain.slice(-count, -1).map((block) => block.name + " › ").join("");
    } while (--count && current.scrollWidth > current.clientWidth);
  }
  const room = new ResizeObserver(fit);
  room.observe(nav.parentElement);
  room.observe(back); // A jump can change the space for names without resizing the row.

  function show() {
    const at = area.selectionDirection === "backward" ? area.selectionStart : area.selectionEnd;
    const next = blocks.filter(({start, end}) => start.offset <= at && at <= end.offset);
    if (chain.at(-1) === next.at(-1) && !path.disabled && !nav.hidden) return;
    chain = next;
    nav.hidden = !chain.length && !origin;
    back.hidden = !origin;
    path.hidden = !chain.length;
    path.disabled = false;
    path.setAttribute("aria-label", "Go to block: " + chain.map((b) => b.title).join(", "));
    fit();
  }
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === area && !path.disabled) show();
  });

  function select(start, end = start, direction = "none", left = 0) {
    area.focus({preventScroll: true});
    area.setSelectionRange(start, end, direction);
    area.scrollLeft = left;
    reveal();
    show();
  }
  back.addEventListener("click", () => {
    const saved = origin;
    origin = null;
    back.hidden = true;
    select(...saved);
  });
  function position() {
    if (!dialog.matches(":popover-open")) return;
    const rect = path.getBoundingClientRect();
    dialog.style.setProperty("--edge", rect.right + "px");
    dialog.style.setProperty("--below", rect.bottom + 6 + "px");
    dialog.style.setProperty("--above", innerHeight - rect.top + 6 + "px");
    dialog.toggleAttribute("data-above", rect.top > innerHeight - rect.bottom && rect.bottom + dialog.scrollHeight + 16 > innerHeight);
  }
  dialog.addEventListener("toggle", () => {
    position();
    if (dialog.matches(":popover-open")) {
      window.addEventListener("resize", position);
      document.addEventListener("scroll", position, true);
    } else {
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", position, true);
    }
  });
  list.addEventListener("keydown", (event) => {
    const next = {ArrowUp: event.target.previousElementSibling, ArrowDown: event.target.nextElementSibling,
      Home: list.firstElementChild, End: list.lastElementChild}[event.key];
    if (next !== undefined) {
      event.preventDefault();
      next?.focus();
    }
  });
  dialog.addEventListener("beforetoggle", (event) => {
    if (event.newState !== "open") return;
    list.replaceChildren();
    for (const block of chain) {
      const button = document.createElement("button"), number = document.createElement("span");
      button.textContent = block.title;
      button.style.setProperty("--depth", Math.min(list.childElementCount, 6));
      number.textContent = String(block.start.line);
      button.append(number);
      if (block === chain.at(-1)) {
        button.setAttribute("aria-current", "location");
        button.autofocus = true;
      }
      button.addEventListener("click", () => {
        if (!origin && (area.selectionStart !== block.start.offset || area.selectionEnd !== block.start.offset)) {
          origin = [area.selectionStart, area.selectionEnd, area.selectionDirection, area.scrollLeft];
          const line = area.value.slice(0, area.selectionStart).split("\n").length;
          back.textContent = "↩ " + line;
          back.setAttribute("aria-label", "Return to line " + line);
          back.hidden = false;
        }
        dialog.hidePopover();
        select(block.start.offset);
      });
      list.append(button);
    }
  });

  function pending() {
    if (dialog.matches(":popover-open")) dialog.hidePopover();
    blocks = [];
    origin = null;
    path.disabled = true;
    back.hidden = true;
  }
  function reset() {
    pending();
    nav.hidden = true;
  }
  function index(doc) {
    if (indexed !== area.value) reset();
    indexed = area.value;
    blocks = [];
    function visit(node) {
      if (!node.children) return;
      const kind = node.getName(), name = ["context", "catch"].includes(kind) ? kind : argsProps(node)[0][0] || kind;
      blocks.push({...getLocation(node), name, title: name === kind ? kind : kind + " " + name});
      node.children.nodes.forEach(visit);
    }
    doc.nodes.forEach(visit);
    show();
  }
  return {index, pending, reset, show};
}
