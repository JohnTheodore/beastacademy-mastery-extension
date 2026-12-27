'use strict';

globalThis.BAProgressView = (() => {
  const { percent, duration } = BAMasteryScoring;
  const labels = {
    none: 'Not started', unavailable: 'Score unavailable', progress: 'In progress',
    mastered: 'Mastered', needswork: 'Needs work',
  };
  const gray = '#b2b2b2';
  const green = '#56bd4e';

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function color(score, threshold) {
    if (score === null) return gray;
    if (score >= threshold) return green;
    const middle = Math.min(0.5, threshold * 0.75);
    const orange = [255, 140, 20];
    const [from, to, t] = score < middle
      ? [[220, 50, 50], orange, score / middle]
      : [orange, [245, 200, 30], (score - middle) / (threshold - middle)];
    return `rgb(${from.map((v, i) => Math.round(v + (to[i] - v) * t)).join(',')})`;
  }

  function openHelp({ masteryPct, minAttempts, lastN }) {
    const dialog = element('dialog', 'ba-ext-help');
    dialog.id = 'ba-ext-modal';
    dialog.setAttribute('aria-labelledby', 'ba-ext-title');
    const title = element('h2', '', 'Mastery Tracker');
    title.id = 'ba-ext-title';
    const close = element('button', 'ba-ext-close', '×');
    close.setAttribute('aria-label', 'Close');
    close.onclick = () => dialog.close();
    dialog.append(title, close);
    const sections = [
      ['Status', `A green check means the average reached ${masteryPct}% with at least ${minAttempts} scored completions. A red, orange or yellow cross means the average is below that threshold. Yellow is closest to mastery.`],
      ['In progress', 'A blue dot means there are too few scored attempts to decide mastery. Gray means no completed attempts or no scores available.'],
      ['Avg', `The average uses the last ${lastN} completed attempts. Missing scores are skipped. A dash means there are no scores in that window.`],
      ['Best Time ≥ Mastery', `Green shows the fastest fully completed attempt scoring at least ${masteryPct}%. Otherwise, the fastest scored time is colored by its score. A dash means no eligible time.`],
    ];
    for (const [heading, body] of sections) {
      const p = element('p', '');
      p.append(element('strong', '', heading), ' — ' + body);
      dialog.append(p);
    }
    dialog.addEventListener('close', () => dialog.remove());
    dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
    document.body.append(dialog);
    dialog.showModal();
  }

  // Match lesson links to the current chapter, even while the old table
  // is still present during client-side navigation.
  function readTable(route) {
    for (const table of document.querySelectorAll('table')) {
      const rows = new Map();
      for (const row of table.rows) {
        const link = row.querySelector('a[href*="/progress/"]');
        if (!link?.pathname.startsWith(route.pathname + '/')) continue;
        const id = link.pathname.slice(route.pathname.length + 1);
        if (id === 'test' || /^\d+$/.test(id)) rows.set(row, id === 'test' ? id : Number(id));
      }
      if (!rows.size) continue;
      const group = [...table.rows].find(row =>
        row.querySelector('td[colspan]:not(.ba-ext-header-group),th[colspan]:not(.ba-ext-header-group)'));
      const sub = group?.nextElementSibling;
      return { table, rows, group, sub: sub?.tagName === 'TR' && !rows.has(sub) ? sub : null };
    }
    return null;
  }

  function intact(previous, next) {
    if (previous?.table !== next.table || previous.rows.size !== next.rows.size ||
        previous.group !== next.group || previous.sub !== next.sub) return false;
    if (next.group && !next.group.querySelector('.ba-ext-header-group')) return false;
    if (next.sub && next.sub.querySelectorAll('.ba-ext-subheader').length !== 3) return false;
    if (!document.getElementById('ba-ext-summary')) return false;
    const oldRows = previous.rows.keys();
    for (const [row, id] of next.rows) {
      if (oldRows.next().value !== row || previous.rows.get(row) !== id ||
          row.querySelectorAll('.ba-ext-cell').length !== 3) return false;
    }
    return true;
  }

  function clear() {
    document.querySelectorAll('.ba-ext-cell,.ba-ext-subheader,.ba-ext-header-group,#ba-ext-summary,#ba-ext-modal')
      .forEach(node => node.remove());
  }

  function addHeaders({ group, sub }, settings) {
    if (group?.cells.length) {
      const cell = group.cells[0].cloneNode(false);
      cell.removeAttribute('id');
      cell.classList.add('ba-ext-header-group');
      cell.colSpan = 3;
      const help = element('button', 'ba-ext-help-button', '?');
      help.type = 'button';
      help.setAttribute('aria-label', 'About mastery scores');
      help.onclick = event => { event.stopPropagation(); openHelp(settings); };
      cell.append(help, 'Mastery');
      group.cells[0].after(cell);
    }
    if (!sub) return;
    const headers = ['Status', 'Avg', 'Best Time\n≥ Mastery'].map(text => {
      const cell = element('th', 'ba-ext-subheader', text);
      cell.scope = 'col';
      return cell;
    });
    headers[2].classList.add('ba-ext-best');
    const anchor = sub.cells[2] ?? sub.lastElementChild;
    anchor?.after(...headers);
  }

  function render(snapshot, lessons, settings, error) {
    clear();
    const { table, rows } = snapshot;
    addHeaders(snapshot, settings);
    const threshold = settings.masteryPct / 100;
    const summary = document.createElement('div');
    summary.id = 'ba-ext-summary';
    const track = element('div', 'ba-ext-track');
    let mastered = 0;
    for (const [row, id] of rows) {
      const cells = Array.from({ length: 3 }, () => element('td', 'ba-ext-cell', '—'));
      cells[2].classList.add('ba-ext-best');
      const anchor = row.cells[2] ?? row.lastElementChild;
      anchor.after(...cells);
      if (id === 'test') continue;
      if (!lessons) {
        for (const cell of cells) {
          cell.textContent = error ? '!' : '…';
          cell.title = error || 'Loading scores';
        }
        continue;
      }

      const { status = 'none', avgScore = null, best } = lessons.get(id) ?? {};
      const title = labels[status] + (avgScore === null ? '' : ' — ' + percent(avgScore));
      const shade = status === 'progress' ? '#3b82f6' : color(avgScore, threshold);
      const symbol = { mastered: '✓', needswork: '✗', progress: '…' }[status] ?? '';
      const dot = element('span', 'ba-ext-dot', symbol);
      dot.title = title;
      dot.setAttribute('aria-label', title);
      if (status === 'progress') dot.classList.add('ba-ext-pending');
      else dot.style.background = shade;
      cells[0].replaceChildren(dot);
      cells[1].textContent = percent(avgScore);
      cells[1].style.color = shade;
      if (best) {
        cells[2].textContent = duration(best.seconds);
        cells[2].style.color = color(best.score, threshold);
        cells[2].title = percent(best.score);
      }

      if (status === 'mastered') mastered++;
      const segment = document.createElement('span');
      segment.style.background = shade;
      segment.title = title;
      track.append(segment);
    }
    const total = track.childElementCount;
    if (total) {
      const pct = Math.round(100 * mastered / total);
      summary.append(`${mastered} of ${total} lessons mastered (${pct}%)`, track);
    }
    table.after(summary);
  }

  return { readTable, intact, render, clear };
})();
