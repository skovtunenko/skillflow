// The strip above the header of the public websites: it shows the reader the other works of the author.
// Each website has this file at site/works.mjs. Its build puts worksCss into the page and worksNav("<repository>") before the header.
// The strip takes its colours from the text colour of the page, so it follows each theme. A site sets --works-gutter to line it up with its header.
const WORKS = [
  {id: "fieldcraft", name: "Fieldcraft", is: "skill collection", mark: `<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="#5d7048"/><text x="16" y="23" text-anchor="middle" font-family="Georgia,serif" font-style="italic" font-size="21" fill="#fffdf5">f</text></svg>`},
  {id: "skillflow", name: "SkillFlow", is: "workflow specs", mark: `<svg viewBox="0 0 16 16"><rect width="16" height="16" rx="4.8" fill="#115bcd"/><path d="M3 2.5h4v3H3zM9 10.5h4v3H9zM5 5.5V8h6v2.5" transform="translate(2.4 2.4) scale(.7)" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`},
  {id: "d2-workbench", name: "D2 Workbench", is: "diagram editor", mark: `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"><rect width="24" height="24" rx="7.2" fill="#0d32b2" stroke="none"/><rect x="5" y="5" width="8.5" height="6" rx="1.6"/><path d="M9.2 11v3.3a2.2 2.2 0 002.2 2.2h2.4"/><circle cx="16.6" cy="16.5" r="2.8" fill="#fff" stroke="none"/></svg>`},
  {id: "unbox-concepts", name: "Unbox Concepts", is: "agent skill to learn a topic", mark: `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.7" stroke-linejoin="round"><rect width="24" height="24" rx="7.2" fill="#ae4b29" stroke="none"/><rect x="5" y="5" width="14" height="14" rx="2.4"/><rect x="9" y="9" width="6" height="6" rx="1" fill="#fff" stroke="none"/></svg>`},
];

export const worksCss = `.works{box-sizing:border-box;display:flex;align-items:center;gap:4px;height:38px;padding-inline:var(--works-gutter,12px);border-bottom:1px solid color-mix(in srgb,currentColor 16%,transparent);font:500 13px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;white-space:nowrap}
.works a{display:flex;align-items:center;gap:7px;height:28px;padding:0 10px 0 6px;border-radius:8px;color:color-mix(in srgb,currentColor 72%,transparent);text-decoration:none}
.works a[aria-current]{color:inherit;font-weight:650;background:color-mix(in srgb,currentColor 9%,transparent)}
.works small{font-size:12px;font-weight:400}
.works [aria-current] small{color:color-mix(in srgb,currentColor 72%,transparent)}
.works svg{width:20px;height:20px;flex:none}
@media (hover:hover){.works a:not([aria-current]):hover{color:inherit;background:color-mix(in srgb,currentColor 5%,transparent)}}
@media (max-width:1080px){.works small{display:none}}
@media (max-width:720px){.works{gap:0;padding-inline:8px}.works a{gap:5px;padding:0 7px;font-size:12px}}
@media (max-width:480px){.works svg{display:none}.works{justify-content:space-between;padding-inline:4px}.works a{padding:0 5px;white-space:normal;text-align:center}}
@media print{.works{display:none}}`;

export const worksNav = (here) => `<nav class="works" aria-label="Projects">${WORKS.map(({id, name, is, mark}) =>
  `<a href="https://skovtunenko.github.io/${id}/"${id === here ? ' aria-current="page"' : ""}>${mark.replace("<svg", '<svg aria-hidden="true"')}<span>${name}</span> <small>${is}</small></a>`).join("")}</nav>`;
