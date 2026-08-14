export function esc(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function layout({ title, nav = '', body, subnav = '', scripts = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · OB Cadence</title>
<link rel="stylesheet" href="/app.css">
</head>
<body>
<header class="topbar">
  <a class="brand" href="/">
    <span class="brand-mark">OB</span>
    <span class="brand-text">Operational Cadence</span>
  </a>
  <nav class="mainnav">${nav}</nav>
</header>
${subnav ? `<div class="subbar">${subnav}</div>` : ''}
<main>${body}</main>
<footer class="foot">
  <span>Mondays, 12pm ET</span>
  <a href="/reference">How this works</a>
</footer>
<script src="/app.js"></script>
${scripts}
</body>
</html>`;
}

// Three things you do every week, then everything else behind one menu.
// Ten top-level tabs made the app look harder than it is.
export function navLinks(active, { weekId, month } = {}) {
  const w = weekId ? `?week=${weekId}` : '';
  const m = month ? `?month=${month}` : '';

  const primary = [
    ['fill', `/fill${w}`, 'Enter numbers'],
    ['insights', `/insights${w}`, 'What needs attention'],
    ['ask', `/ask${w}`, 'Ask a question'],
  ];

  const more = [
    ['team', `/team${m}`, 'Sub-team totals'],
    ['reps', '/reps', 'One rep at a time'],
    ['trends', '/trends', 'Month by month'],
    ['actions', '/actions', 'Follow-ups'],
    ['data', `/data${m}`, 'All the raw numbers'],
    ['gaps', `/gaps${w}`, "What's missing"],
    ['reference', '/reference', 'How this works'],
  ];

  const inMore = more.some(([k]) => k === active);

  return (
    primary
      .map(
        ([key, href, label]) =>
          `<a href="${href}"${active === key ? ' class="on"' : ''}>${esc(label)}</a>`
      )
      .join('') +
    `<details class="more"${inMore ? ' open' : ''}>
      <summary${inMore ? ' class="on"' : ''}>More</summary>
      <div class="more-menu">
        ${more
          .map(
            ([key, href, label]) =>
              `<a href="${href}"${active === key ? ' class="on"' : ''}>${esc(label)}</a>`
          )
          .join('')}
      </div>
    </details>`
  );
}

/**
 * Explanation that is there when wanted and invisible when not. Everything the
 * app knows but does not need to say up front goes in one of these.
 */
export function help(summary, body) {
  return `<details class="help">
    <summary>${esc(summary)}</summary>
    <div class="help-body">${body}</div>
  </details>`;
}

export function weekPicker({ weeks, current, path = '/fill', extra = '' }) {
  const byMonth = {};
  for (const w of weeks) {
    byMonth[w.month] ??= [];
    byMonth[w.month].push(w);
  }
  return `<div class="weekpicker">
  ${Object.entries(byMonth)
    .map(
      ([month, ws]) => `<span class="wp-month">${esc(monthName(month))}</span>
      ${ws
        .map((w) => {
          const on = current && w.id === current.id;
          const state = w.submitted_at ? 'done' : 'todo';
          return `<a class="wp ${state}${on ? ' on' : ''}" href="${path}?week=${w.id}${extra}" title="${
            w.submitted_at ? 'Submitted' : 'Not submitted'
          }">W${w.week_no}</a>`;
        })
        .join('')}`
    )
    .join('<span class="wp-sep"></span>')}
</div>`;
}

export function monthName(month) {
  const [y, m] = month.split('-');
  const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${names[Number(m) - 1]} ${y}`;
}

export function submitBanner(week) {
  if (!week) return '';
  if (!week.submitted_at) {
    return `<div class="banner todo">
      <div><strong>${esc(week.label)} isn't submitted yet</strong></div>
      <form method="post" action="/week/${week.id}/submit">
        <input type="text" name="by" placeholder="Your name" required>
        <button class="primary" type="submit">Submit ${esc(week.label)}</button>
      </form>
    </div>`;
  }
  return `<div class="banner done">
    <div><strong>${esc(week.label)} is submitted</strong>
      ${week.edited_after_submit ? '<span class="chip warn">edited since</span>' : ''}
    </div>
    <div class="banner-actions">
      <a class="btn primary" href="/insights?week=${week.id}">See what needs attention</a>
      <form method="post" action="/week/${week.id}/reopen">
        <button class="ghost" type="submit">Edit again</button>
      </form>
    </div>
  </div>`;
}

export function fmtDate(d) {
  if (!d) return '';
  const dt = new Date(d);
  return dt.toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

export function brainChip(brain) {
  const map = {
    in: ['ok', 'in brain'],
    partial: ['warn', 'partial'],
    missing: ['bad', 'not in brain'],
    not_built: ['bad', 'not built'],
  };
  const [cls, label] = map[brain] ?? ['', brain];
  return `<span class="chip ${cls}">${esc(label)}</span>`;
}

export function empty(msg) {
  return `<p class="empty">${esc(msg)}</p>`;
}
