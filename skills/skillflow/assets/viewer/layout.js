  // Owns the card elements and the block layout of a flow. Fills canvas.js's els with the cards it makes.
  // ---------- node cards ----------
  // the last lines of a card: the file it runs, what it gives, the tools and the skill it uses, and its label in the skill
  function foot(n) {
    var f = el('div', 'nf'), tools = (n.tools || []).length, outputs = n.outputs || [];
    if (n.file) f.appendChild(el('code', 'nfile', n.file));
    if (outputs.length) f.appendChild(el('span', null, (outputs.length === 1 ? 'Output: ' : 'Outputs: ') + outputs.join(', ')));
    if (tools) f.appendChild(el('span', null, plural(tools, 'tool')));
    if (n.skill) f.appendChild(el('span', null, 'Skill: ' + n.skill));
    if (n.ref) f.appendChild(el('span', null, 'Ref: ' + n.ref));
    var u = unclearOf(n).length;
    if (u) f.appendChild(add(el('span', 'ask'), glyph('ask'), document.createTextNode(u + ' unclear')));
    return f.childNodes.length ? f : null;
  }
  function cardHead(mark, tone, name, kind) {
    return add(el('div', 'nh'), add(el('span', 'tile t-' + tone), glyph(mark)),
      add(el('div', 'nt'), name ? el('span', 'nm', name) : null, el('span', 'ty', kind)));
  }
  function execWord(by) { return !EXEC[by] ? '' : by === 'llm' ? 'LLM ' : by.charAt(0).toUpperCase() + by.slice(1) + ' '; }
  function kindWord(n) {
    var word = { decide: 'branch', gate: 'gate' }[n.kind] || 'step', by = execWord(n.by);
    return (by ? by + word : word.charAt(0).toUpperCase() + word.slice(1)) + (n.kind === 'decide' ? ' · ' + (n.whens.length + (n.implied || []).length) + ' ways' : '');
  }
  function askBand(n) {
    if (!(n.inputs || []).length) return null;
    return add(el('div', 'band'), glyph('input'), add.apply(null, [el('div'), el('b', null, 'Asks the user for')].concat(n.inputs.map(function (name) {
      return inline(el('span', 'bl'), plain((n.asks && n.asks[name]) || (M.data[name] && M.data[name].about) || name));
    }))));
  }
  function dataName(name) { var b = dataChip(name); b.className = 'dn'; return b; }
  function strips(list) {
    var few = list.length > 3 ? list.slice(0, 2) : list, box = el('div', 'strips');
    few.forEach(function (k) {
      var x = EXEC[k.by] ? k.by : '';
      box.appendChild(add(el('div', 'strip'), glyph(x || (k.kind === 'phase' || k.kind === 'end' ? k.kind : 'step'), x ? 'c-' + x : ''),
        el('span', null, k.kind === 'end' ? 'End' + (k.text ? ': ' + sfText.bare(k.text) : '') : k.name || sfText.bare(k.question || k.prose) || k.kind)));
    });
    if (list.length > few.length) box.appendChild(add(el('div', 'strip rest'), el('span', null, '+' + (list.length - few.length) + ' more')));
    return box;
  }
  function itemsWord(list) { return plural(list.length, list.every(function (k) { return k.kind === 'step'; }) ? 'step' : 'item'); }
  function makeNode(n) {
    var d = el('div', 'node k-' + n.kind), head = null, body = null, f = null, last = null;
    d.dataset.id = n.id;
    if (n.kind === 'start') {
      if (n.inputs.length) {
        d.classList.add('io');
        add(d, add(el('div', 'iocard'), cardHead('input', 'input', 'Inputs', 'What the skill takes at the start'), add.apply(null, [el('dl')].concat(n.inputs.reduce(function (rows, x) {
          return rows.concat(add(el('dt'), x.name ? dataName(x.name) : 'Input'), inline(el('dd'), plain(x.text)));
        }, [])))), el('i', 'iolink'));
      }
      return add(d, add(el('div', 'pin'), el('span', 'pl', 'Start')));
    }
    if (n.kind === 'done') {
      d.title = 'implied end of the flow';
      add(d, add(el('div', 'pin ring'), el('span', 'pl', 'Done')));
      if (n.outputs.length) d.classList.add('io');
      n.outputs.forEach(function (x) {
        add(d, el('i', 'iolink'), add(el('div', 'iocard out'), add(el('div', 'nh'), add(el('span', 'tile t-output'), glyph('output')),
          add(el('div', 'nt'), x.name ? dataName(x.name) : inline(el('span', 'dn'), plain(x.text)), inline(el('span', 'ty'), x.name && x.text ? 'Output · ' + plain(x.text) : 'Output')))));
      });
      return d;
    }
    d.tabIndex = 0; d.setAttribute('role', 'button');
    if (n.kind === 'phase' || n.kind === 'when') {
      var isPhase = n.kind === 'phase';
      if (!isPhase) d.className = 'node k-fold';
      head = add(cardHead(isPhase ? 'phase' : 'decide', 'track', isPhase ? n.name : n.outcome, (isPhase ? 'Phase · ' : 'Branch · ') + itemsWord(n.children) + (n.ends ? ' · ends' : '')), el('span', 'xp', 'Expand'));
      last = strips(n.children);
      d.setAttribute('aria-label', (isPhase ? 'Collapsed phase ' + n.name : 'Collapsed branch ' + n.outcome) + '. Enter expands it.'); d.setAttribute('aria-expanded', 'false');
    } else if (n.kind === 'end') {
      head = add(el('div', 'nh'), el('i', 'ringmark'), el('span', 'nm', 'End'));
      if (n.text) body = cardProse(n.text);
      d.setAttribute('aria-label', 'End' + (n.text ? ': ' + plain(n.text) : ''));
    } else if (n.kind === 'catch') {
      head = cardHead('loop', 'fail', 'catch', n.ends ? 'Stops the flow' : 'Recover');
      if (n.prose) body = cardProse(n.prose);
      f = foot(n);
      d.setAttribute('aria-label', 'Catch of ' + title(byId[n.step]));
    } else {
      d.classList.add('by-' + (EXEC[n.by] ? n.by : 'x'));
      head = cardHead(EXEC[n.by] ? n.by : 'step', EXEC[n.by] ? n.by : 'track', n.name, kindWord(n));
      if (n.kind === 'gate') head.appendChild(el('span', 'gt', 'Waits for user'));
      var text = n.kind === 'decide' || n.kind === 'gate' ? n.question || n.prose : n.prose;
      if (text) body = cardProse(text);
      f = foot(n);
      if (footnoted(n.catch)) {
        var fo = n.catch, stop = fo.children.length > 0, said = (stop && fo.children[0].text) || fo.prose;
        var note = add(el('div', 'nfail'), add(el('span', 'how ' + (stop ? 'stop' : 'recover')), stop ? '■ catch → stop' : '↻ catch'),
          el('span', 'ft', said ? plain(said).replace(/^(-|\d+\.)\s+/, '') : stop ? 'the flow stops' : 'the flow continues'));
        f = f ? add(el('div'), f, note) : note;
      }
      last = askBand(n);
      d.setAttribute('aria-label', ({ decide: 'Decision ', gate: 'Approval gate ' }[n.kind] || 'Step ') + (n.name || plain(n.question)) + ', by ' + (EXEC[n.by] || n.by));
    }
    add(d, head, body, f, last);
    if (!f) d.classList.add('nofoot');
    if (!f && !body) d.classList.add('bare');
    return d;
  }
  function measure(n, w) {
    var d = els[n.id] || (els[n.id] = makeNode(n));
    d.style.width = w + 'px'; d.style.left = '0px'; d.style.top = '0px';
    canvas.appendChild(d);
    return Math.ceil(d.offsetHeight);
  }
  function measureLabel(text, kind) {
    var d = el('div', 'elabel ' + kind, text); d.title = text;
    d.style.left = '0px'; d.style.top = '0px';
    canvas.appendChild(d);
    return { el: d, w: Math.ceil(d.offsetWidth) + 12, h: Math.ceil(d.offsetHeight) };
  }
  function leadIn(text, prose) {
    var p = text.querySelector('p');
    if (!p || p !== text.firstChild) return;
    var parts = sfText.leadSentence(parseProse(prose)[0].text);
    if (!parts) return;
    p.textContent = '';
    add(p, inline(el('span', 'glead'), parts[0]));
    if (parts[1]) inline(add(p, ' '), parts[1]);
  }
  function noteWidth(w) { return Math.min(440, w - 2 * PAD); }
  function noteLeft(w, ax) { return Math.max(PAD, Math.min(ax - noteWidth(w) / 2, w - PAD - noteWidth(w))); }
  // Measure at the final width so zoom, list spacing and font size cannot hide the last line.
  function phaseDescription(n, w, ax) {
    var text = state.descriptions && n.prose && rich(n.prose);
    if (!text) return null;
    text.classList.add('gdesc'); leadIn(text, n.prose);
    var sheet = add(el('div', 'gsheet'), text), note = add(el('div', 'gnote'), sheet, el('i', 'gfold'));
    note.style.width = noteWidth(w) + 'px';
    note.style.left = noteLeft(w, ax) + 'px';
    note.style.top = HEAD + 'px';
    canvas.appendChild(note);
    if (n._open || text.offsetHeight <= Math.ceil(6 * parseFloat(getComputedStyle(text).lineHeight))) return note;
    var expanded = !!n._showDescription, label = expanded ? 'Show less' : 'Read more';
    text.classList.toggle('preview', !expanded);
    var more = button('gmore', [label, glyph(expanded ? 'up' : 'down')], function () {
      n._showDescription = !expanded;
      relayout();
      var next = groupEls[n.id].querySelector('.gmore');
      next.focus({ preventScroll: true });
      if (expanded) next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, label + ' about ' + n.name);
    more.setAttribute('aria-expanded', String(expanded));
    sheet.appendChild(more);
    return note;
  }
  function phaseTitle(n, chevron) { return [chevron ? glyph('down') : null, el('span', 'gname', n.name), el('span', 'gtag', 'Phase · ' + itemsWord(n.children))]; }
  function measureHead(n) {
    var h = add(el('div', 'ghead measure'), add.apply(null, [el('span', 'gtoggle')].concat(phaseTitle(n, true))),
      el('span', 'ginfo', 'Details'));
    canvas.appendChild(h);
    var w = Math.ceil(h.scrollWidth);
    canvas.removeChild(h);
    return w;
  }

  // ex: x where the path leaves a block, when it differs from the entry axis ax (a fork with one open lane)
  function exitX(b) { return b.ex != null ? b.ex : b.ax; }
  function near(a, b) { return Math.abs(a - b) < 0.5; }
  // Scenario: an edge or label inside an outcome's lane carries that outcome's key (`<decide id>=<outcome>`); the edge is on the run only when the run takes every key it carries
  function tagLane(b, key) {
    b.edges.forEach(function (e) { e.cond = (e.cond || []).concat(key); });
    b.labels.forEach(function (l) { l.el.dataset.c = ((l.el.dataset.c ? l.el.dataset.c + ' ' : '') + key); });
    return b;
  }
  function leaf(n, w, ends) {
    var b = blank(), h = measure(n, w);
    b.w = w; b.h = h; b.ax = w / 2; b.nodes.push({ id: n.id, x: 0, y: 0, w: w, h: h }); b.exit = !ends;
    return b;
  }
  function series(blocks) {
    var out = blank(), placed = [];
    if (!blocks.length) return out;
    var left = 0, right = 0;
    blocks.forEach(function (b) { left = Math.max(left, b.ax); right = Math.max(right, b.w - b.ax); });
    out.w = left + right; out.ax = left;
    var y = 0, open = false;
    blocks.forEach(function (b, i) {
      if (i) {
        var ex = placed[i - 1][0] + exitX(blocks[i - 1]);
        // to: the first card of the next block, so tests can read where the path goes without geometry
        if (open) out.edges.push({ kind: 'main', arrow: true, to: b.nodes.length ? b.nodes[0].id : null, pts: near(ex, left) ? [[left, y], [left, y + GAP_Y]] : [[ex, y], [ex, y + GAP_Y / 2], [left, y + GAP_Y / 2], [left, y + GAP_Y]] });
        y += GAP_Y;
      }
      var dx = left - b.ax;
      merge(out, b, dx, y);
      if (b.loop) loopBack(out, b, dx, y, i ? blocks[i - 1] : null, i ? placed[i - 1] : null);
      placed.push([dx, y]);
      y += b.h; open = b.exit;
    });
    out.h = y; out.exit = open;
    var last = blocks.length - 1, lx = placed[last][0] + exitX(blocks[last]);
    if (open && !near(lx, left)) out.ex = lx;
    return normalize(out);
  }
  function loopBack(out, b, dx, y, prev, at) {
    var sx = dx + b.loop.x, sy = y + b.loop.y, tx, ty, xr;
    if (prev && prev.nodes.length) {
      var t = prev.nodes[0];
      tx = at[0] + t.x; ty = at[1] + t.y + Math.min(t.h / 2, 24);
      xr = Math.min(at[0], sx) - 22;
    } else {
      tx = sx; ty = y + b.loop.h - 10; sy = y + 12; xr = sx - 22;
    }
    out.edges.push({ kind: 'implied', arrow: true, cond: [b.loop.key], pts: [[sx, sy], [xr, sy], [xr, ty], [tx, ty]] });
    var lab = measureLabel('revise', 'implied');
    lab.el.dataset.c = b.loop.key; lab.el.dataset.k = b.loop.key.split('=')[0]; lab.el.dataset.o = 'revise';
    out.labels.push({ el: lab.el, w: lab.w, h: lab.h, kind: 'implied', x: xr - lab.w / 2 + 6, y: (sy + ty) / 2 });
  }
  function fork(head, lanes, align) {
    var out = blank(), x = 0, laneX = [], laneAx = [], laneW = [];
    var LH = 0, rejoin = null;
    lanes.forEach(function (l, i) {
      l.outcomes = l.shared || [l];
      l.outcomes.forEach(function (p) { p.lab = measureLabel(p.label, l.kind); });
      l.stackH = l.outcomes.reduce(function (h, p) { return h + p.lab.h; }, 0) + STACK * (l.outcomes.length - 1);
      LH = Math.max(LH, l.stackH);
      if (l.kind === 'fail' && l.block.exit) { l.back = measureLabel('then continues', 'fail'); rejoin = Math.max(rejoin || 0, l.back.h); }
      var w = Math.max.apply(null, [l.block.w, l.back ? l.back.w : 0].concat(l.outcomes.map(function (p) { return p.lab.w; })));
      if (i && l.kind === 'fail') x += GAP_BETWEEN_COLUMNS;
      laneX.push(x); laneW.push(w);
      laneAx.push(l.block.nodes.length ? x + (w - l.block.w) / 2 + l.block.ax : x + w / 2);
      x += w + GAP_BETWEEN_COLUMNS;
    });
    LH += 16;
    var joinGap = rejoin ? rejoin + 28 : JOIN;
    var W = x - GAP_BETWEEN_COLUMNS, axis = align != null ? laneAx[align] : (laneAx[0] + laneAx[laneAx.length - 1]) / 2;
    var headX = axis - head.ax, shift = Math.max(0, -headX);
    axis += shift; headX += shift;
    out.w = Math.max(W + shift, headX + head.w); out.ax = axis;
    merge(out, head, headX, 0);
    out.headX = headX;
    var yFork = head.h + FORK, yTop = head.h + FORK + LH, laneH = 0;
    lanes.forEach(function (l) { laneH = Math.max(laneH, l.block.h); });
    var yJoin = yTop + laneH + joinGap, open = lanes.filter(function (l) { return l.block.exit; }).length, single = null;
    lanes.forEach(function (l, i) {
      var ax = laneAx[i] + shift, has = l.block.nodes.length > 0;
      var ly = yFork + (LH - l.stackH) / 2;
      l.outcomes.forEach(function (p) {
        out.edges.push({ kind: l.kind, arrow: has, cond: [p.key], pts: [[axis, head.h], [axis, yFork], [ax, yFork], [ax, yTop]] });
        p.lab.el.dataset.c = p.key; p.lab.el.dataset.k = p.key.split('=')[0]; p.lab.el.dataset.o = p.key.slice(p.key.indexOf('=') + 1);
        out.labels.push({ el: p.lab.el, w: p.lab.w, h: p.lab.h, kind: l.kind, x: ax, y: ly + p.lab.h / 2 });
        ly += p.lab.h + STACK;
      });
      merge(out, l.block, laneX[i] + shift + (laneW[i] - l.block.w) / 2, yTop);
      if (l.block.exit) {
        var lx = laneX[i] + shift + (laneW[i] - l.block.w) / 2 + exitX(l.block);
        // one open lane: the path goes straight on from where it is, with no join dot
        // after: the edge leaves the lane, so it is on the run only when the run passes through the whole lane
        if (open === 1) single = lx;
        l.outcomes.forEach(function (p) {
          out.edges.push({ kind: l.kind, arrow: false, cond: [p.key], after: p.key, pts: open === 1 ? [[lx, yTop + l.block.h], [lx, yJoin]] : [[lx, yTop + l.block.h], [lx, yJoin - 10], [axis, yJoin - 10], [axis, yJoin]] });
        });
        if (l.back) { l.back.el.dataset.c = l.key; out.labels.push({ el: l.back.el, w: l.back.w, h: l.back.h, kind: 'fail', x: lx, y: (yTop + l.block.h + yJoin - 10) / 2 }); }
      }
    });
    if (open) { if (open > 1) out.joins.push([axis, yJoin]); else if (!near(single, axis)) out.ex = single; out.h = yJoin; out.exit = true; }
    else { out.h = yTop + laneH; out.exit = false; }
    return out;
  }
  function laneBlock(w, key, free) { return tagLane(w._depth && isCollapsed(w) ? leaf(w, FOLD_W, w.ends) : series(w.children.map(function (k) { return layoutNode(k, free); })), key); }
  // free: inside a phase, the sides of a block that no other lane stands beside, {l, r}; null outside every phase. An end
  // card leaves the phase frame at a side, so a lane that ends moves only when lanes that go on stand between it and every
  // free side: then it moves to a free side, the right one first, and its arrow crosses no lane that goes on. Every other
  // lane keeps the author's order.
  function endsOut(lanes, free) {
    if (!free) return lanes;
    var go = lanes.filter(function (l) { return !l.ends; });
    if (!go.length || go.length === lanes.length) return lanes;
    var first = lanes.indexOf(go[0]), last = lanes.indexOf(go[go.length - 1]);
    var before = lanes.slice(0, first), after = lanes.slice(last + 1), mid = lanes.slice(first, last + 1).filter(function (l) { return l.ends; });
    if (free.l && free.r) return before.concat(go, mid, after);
    if (free.r) return go.concat(before, mid, after);
    if (free.l) return before.concat(mid, after, go);
    return lanes;
  }
  function sideOf(free, i, count) { return free && { l: free.l && i === 0, r: free.r && i === count - 1 }; }
  function layoutNode(n, free) {
    if (n.kind === 'end') return leaf(n, END_W, true);
    if (n.kind === 'phase') {
      if (isCollapsed(n)) return leaf(n, PHASE_W, n.ends);
      var kids = n.children, tail = kids.length && kids[kids.length - 1].kind === 'end' ? kids[kids.length - 1] : null;
      if (tail) kids = kids.slice(0, -1);
      var inner = series(kids.map(function (k) { return layoutNode(k, free || { l: true, r: true }); })), out = blank(), hw = measureHead(n);
      var w = Math.max(inner.w + 2 * PAD, PHASE_W + 2 * PAD, hw + 16), ix = (w - inner.w) / 2;
      out.w = w; out.ax = inner.nodes.length ? ix + inner.ax : w / 2;
      var description = phaseDescription(n, w, out.ax), extra = description ? description.offsetHeight : 0;
      if (description) description.style.height = extra + 'px';
      var top = INNER_TOP + extra;
      out.h = top + inner.h + PAD + (inner.exit ? 8 : 0);
      out.groups.push({ id: n.id, x: 0, y: 0, w: w, h: out.h, ax: out.ax, hw: hw, description: description });
      if (inner.nodes.length) out.edges.push({ kind: 'main', arrow: true, to: inner.nodes[0].id, pts: [[out.ax, HEAD + extra], [out.ax, top]] });
      merge(out, inner, ix, top);
      var iex = ix + exitX(inner);
      if (inner.exit) out.edges.push({ kind: 'main', arrow: false, after: n.id, pts: [[iex, top + inner.h], [iex, out.h]] });
      if (inner.exit && !near(iex, out.ax)) out.ex = iex;
      out.exit = inner.exit;
      hoistEnds(out, w);
      out = normalize(out);
      return tail && inner.exit ? series([out, leaf(tail, END_W, true)]) : out;
    }
    var head = leaf(n, NODE_W, false);
    if (n.kind === 'gate' || n.kind === 'decide') {
      var bypass = (n.implied || []).filter(function (o) { return o.outcome !== 'revise'; }).map(function (o) { return { label: o.outcome, kind: 'implied', key: n.id + '=' + o.outcome, block: blank() }; });
      var written = n.whens.map(function (w) { return { label: w.outcome, kind: 'branch', key: n.id + '=' + w.outcome, when: w, ends: !!w.ends }; });
      var lanes = endsOut(n.kind === 'gate' ? bypass.concat(written) : written.concat(bypass), free);
      lanes.forEach(function (l, i) { if (l.when) l.block = laneBlock(l.when, l.key, sideOf(free, i, lanes.length)); });
      var empty = lanes.filter(function (l) { return l.when && !l.block.nodes.length && l.block.exit; });
      if (empty.length > 1) {
        var at = lanes.indexOf(empty[0]);
        lanes = lanes.filter(function (l) { return empty.indexOf(l) < 0; });
        lanes.splice(at, 0, { shared: empty, kind: 'branch', block: blank() });
      }
      var shared = lanes.map(function (l) { return !!l.shared; }).indexOf(true);
      var g = lanes.length ? fork(head, lanes, shared < 0 ? null : shared) : head;
      if ((n.implied || []).some(function (o) { return o.outcome === 'revise'; })) g.loop = { x: g.headX || 0, y: head.h / 2, h: head.h, key: n.id + '=revise' };
      return g;
    }
    if (n.kind === 'step' && n.catch && !footnoted(n.catch)) {
      var f = n.catch, failBlock = tagLane(series([leaf(f, FAIL_W, false)].concat(f.children.map(function (k) { return layoutNode(k, free && { l: false, r: free.r }); }))), f.id + '=fails');
      return fork(head, [{ label: 'ok', kind: 'main', key: f.id + '=ok', block: blank() }, { label: 'on fail', kind: 'fail', key: f.id + '=fails', block: failBlock }], 0);
    }
    return head;
  }
  // Every end card inside a phase box moves outside it (spec: End placement). An end goes beside the box on its own
  // line when that line is clear; otherwise its arrow drops down the end's branch to the first clear line and leaves the
  // box there. A card already placed outside pushes the end one column further out, and a card that reaches below the
  // box makes the block taller. The ends nearest a side go first, so an inner end never takes the place an outer end needs.
  function hoistEnds(out, boxW) {
    var ends = out.nodes.filter(function (p) { return byId[p.id] && byId[p.id].kind === 'end'; });
    function gap(p) { return Math.min(p.x, boxW - p.x - p.w); }
    ends.sort(function (a, b) { return gap(a) - gap(b); });
    ends.forEach(function (p) {
      var att = p.att || [p.x + p.w / 2, p.y];
      var inc = out.edges.filter(function (e) { var q = e.pts[e.pts.length - 1]; return Math.abs(q[0] - att[0]) < 0.5 && Math.abs(q[1] - att[1]) < 0.5; })[0];
      var spot = placeEnd(out, p, inc, att, boxW, ends.length);
      if (!spot) return;  // sfCheck reports the end as endInFrame, and the generated-layout browser test fails on it
      if (inc) inc.arrow = false;
      out.edges.push({ kind: inc ? inc.kind : 'main', arrow: true, to: p.id, cond: inc ? inc.cond : null, pts: [att].concat(spot.y === att[1] ? [] : [[att[0], spot.y]], [[spot.ax, spot.y]]) });
      p.x = spot.nx; p.y = spot.y - p.h / 2; p.att = [spot.ax, spot.y];
    });
    var bottom = ends.reduce(function (m, p) { return Math.max(m, p.y + p.h); }, out.h);
    if (bottom > out.h) {
      out.edges.forEach(function (e) { var q = e.pts[e.pts.length - 1]; if (Math.abs(q[1] - out.h) < 0.5 && Math.abs(q[0] - exitX(out)) < 0.5) q[1] = bottom; });
      out.h = bottom;
    }
  }

