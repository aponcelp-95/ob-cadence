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
  <span>Monday 12pm ET · <code>#weekly-onboarding-reporting</code></span>
  <span>Dots at ±5 · discussed at ±10 · compare within segment only</span>
</footer>
<script src="/app.js"></script>
${scripts}
</body>
</html>`;
}

export function navLinks(active, { weekId, month } = {}) {
  const items = [
    ['fill', `/fill${weekId ? `?week=${weekId}` : ''}`, 'Enter data'],
    ['insights', `/insights${weekId ? `?week=${weekId}` : ''}`, 'Insights'],
    ['ask', `/ask${weekId ? `?week=${weekId}` : ''}`, 'Ask'],
    ['data', `/data${month ? `?month=${month}` : ''}`, 'All data'],
    ['team', `/team${month ? `?month=${month}` : ''}`, 'Team grid'],
    ['reps', '/reps', 'Reps'],
    ['trends', '/trends', 'Trends'],
    ['actions', '/actions', 'Actions'],
    ['gaps', `/gaps${weekId ? `?week=${weekId}` : ''}`, 'Data gaps'],
    ['reference', '/reference', 'Reference'],
  ];
  return items
    .map(
      ([key, href, label]) =>
        `<a href="${href}"${active === key ? ' class="on"' : ''}>${label}</a>`
    )
    .join('');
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
      <div>
        <strong>${esc(week.label)} is not submitted yet.</strong>
        Insights, reports and charts unlock for this week once you submit it.
      </div>
      <form method="post" action="/week/${week.id}/submit">
        <input type="text" name="by" placeholder="Your name" required>
        <button class="primary" type="submit">Submit week</button>
      </form>
    </div>`;
  }
  return `<div class="banner done">
    <div>
      <strong>${esc(week.label)} submitted</strong>
      ${week.submitted_by ? `by ${esc(week.submitted_by)}` : ''}
      · ${esc(fmtDate(week.submitted_at))}
      ${week.edited_after_submit ? '<span class="chip warn">edited after submit</span>' : ''}
    </div>
    <div class="banner-actions">
      <a class="btn" href="/insights?week=${week.id}">Open insights</a>
      <form method="post" action="/week/${week.id}/reopen">
        <button class="ghost" type="submit">Reopen for editing</button>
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
