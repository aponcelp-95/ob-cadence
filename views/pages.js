import {
  layout, esc, navLinks, weekPicker, submitBanner, brainChip, empty,
  monthName, fmtDate,
} from './layout.js';
import { formatValue, formatDelta, GROUPS, metricLabel } from '../lib/metrics.js';

// ------------------------------------------------------------------ helpers

function deltaSpan(d, unit) {
  if (!d || d.value === null) return '';
  const cls =
    d.magnitude === 'flat' ? 'flat' : d.improvement === null ? 'flat' : d.improvement ? 'up' : 'down';
  const dot = d.dot ? ` ${d.dot}` : '';
  return `<span class="d ${cls}">${esc(formatDelta(d.value, unit))}${dot}</span>`;
}

function spark(values) {
  const nums = values.filter((v) => v !== null && v !== undefined).map(Number);
  if (nums.length < 2) return '';
  const max = Math.max(...nums, 0);
  const min = Math.min(...nums, 0);
  const range = max - min || 1;
  return `<span class="spark">${values
    .map((v) =>
      v === null || v === undefined
        ? '<i style="height:1px;opacity:.2"></i>'
        : `<i style="height:${Math.max(2, ((Number(v) - min) / range) * 18)}px"></i>`
    )
    .join('')}</span>`;
}

function segChip(segment) {
  return `<span class="chip seg-${segment.code}">${segment.emoji ?? ''} ${esc(segment.name)}</span>`;
}

function metricHeader(grid) {
  const m = grid.metric;
  const bits = [brainChip(m.brain)];
  if (m.northStar) bits.push('<span class="chip warn">north star</span>');
  if (m.leading) bits.push('<span class="chip">leading indicator</span>');
  if (m.mmCritical) bits.push('<span class="chip seg-MM">MM-critical</span>');
  if (m.timing === 'm3') bits.push('<span class="chip">cohort</span>');
  const base = grid.baselineText ? `Baseline ${grid.baselineText}` : '';
  return `<header id="m-${m.key}">
    <div>
      <h3>${m.n}. ${esc(grid.label)}</h3>
      <div class="metric-meta">${bits.join('')}${
        base ? `<span class="chip">${esc(base)}</span>` : ''
      }</div>
    </div>
    <div class="agenda-side">${esc(m.source ?? '')}</div>
  </header>`;
}

// ------------------------------------------------------------------ /  home

export function dashboardPage({ weeks, current, stats, agendaPreview, openActions, gapsCount }) {
  const nav = navLinks('', { weekId: current?.id });
  const submitted = weeks.filter((w) => w.submitted_at);

  const body = `
  <h1>Weekly cadence</h1>
  <p class="lede">Enter the week’s numbers, submit, and the insights, comparisons
  and reports open up for that week. Everything stays editable afterwards.</p>

  ${weekPicker({ weeks, current, path: '/fill' })}

  <div style="height:16px"></div>
  ${submitBanner(current)}

  <div class="grid3">
    <div class="stat"><div class="k">Cells filled · ${esc(current?.label ?? '')}</div>
      <div class="n">${stats.filled}</div>
      <div class="sub">of ${stats.possible} possible rep cells</div></div>
    <div class="stat"><div class="k">Metrics with data</div>
      <div class="n">${stats.metricsWithData}<span style="font-size:15px;color:var(--ink-3)">/17</span></div>
      <div class="sub">${gapsCount} blocked by missing data sources</div></div>
    <div class="stat"><div class="k">Needs discussion</div>
      <div class="n">${agendaPreview.length}</div>
      <div class="sub">moves of 10 points or more</div></div>
    <div class="stat"><div class="k">Open actions</div>
      <div class="n">${openActions}</div>
      <div class="sub"><a href="/actions">review the list</a></div></div>
    <div class="stat"><div class="k">Weeks submitted</div>
      <div class="n">${submitted.length}</div>
      <div class="sub">of ${weeks.length} tracked</div></div>
  </div>

  <h2 class="section">Top of the agenda ${
    current?.submitted_at ? '' : '<span class="chip warn">submit the week to finalise</span>'
  }</h2>
  <div class="panel">
    ${
      agendaPreview.length
        ? agendaPreview.slice(0, 6).map(agendaItem).join('')
        : empty('Nothing crosses the 10-point discuss threshold yet.')
    }
  </div>
  ${agendaPreview.length > 6 ? `<p><a href="/insights?week=${current.id}">See all ${agendaPreview.length} items →</a></p>` : ''}

  <h2 class="section">How this runs</h2>
  <div class="panel pad">
    <dl class="kv">
      <dt>Monday am</dt><dd>The segment owners fill the grid from the source of truth only. If a metric is not in the brain, leave it empty and flag it in <code>#weekly-onboarding-reporting</code>.</dd>
      <dt>Monday 12pm</dt><dd>60 minutes. Walk only the cells that moved 10+ points. Every move gets a hypothesis and an action item.</dd>
      <dt>Tue / Wed</dt><dd>1:1s. Open the rep view — the numbers are the agenda.</dd>
      <dt>Month end</dt><dd>Close out the monthly roll-up per sub-team.</dd>
    </dl>
  </div>`;

  return layout({ title: 'Cadence', nav, body });
}

function agendaItem(item, i = 0) {
  const dir = item.delta?.improvement === null ? '' : item.delta?.improvement ? 'up' : 'down';
  const unit = item.metric.unit;
  const who = item.scope === 'team' ? `${item.segment.name} team` : item.rep.name;
  const move =
    item.delta && item.delta.value !== null
      ? `${formatValue(item.prev, unit)} → ${formatValue(item.curr, unit)} (${formatDelta(item.delta.value, unit)})`
      : `${formatValue(item.curr, unit)}`;

  const why = [];
  if (item.peerGap) {
    why.push(
      `<span class="tag">${item.peerGap.better ? 'Ahead of sub-team' : 'Behind sub-team'}:</span> ${esc(item.peerGap.text)}`
    );
  }
  if (item.targets?.target) {
    why.push(
      `<span class="tag">Target:</span> ${formatValue(item.curr, unit)} vs ${formatValue(item.targets.target.value, unit)} (${formatDelta(item.targets.target.delta, unit)})${
        item.targets.target.meets ? ' — met' : ''
      }`
    );
  }
  if (item.maturity?.warning) why.push(`<span class="tag">Maturity:</span> ${esc(item.maturity.warning)}`);
  if (item.volume?.text) why.push(`<span class="tag">Volume:</span> ${esc(item.volume.text)}`);
  for (const c of item.context ?? []) why.push(`<span class="tag">Context:</span> ${esc(c)}`);
  if (item.metric.watch) why.push(`<span class="tag">Watch:</span> ${esc(item.metric.watch)}`);

  return `<div class="agenda-item ${dir}">
    <div class="agenda-rank">${item.delta?.dot || (dir === 'up' ? '↑' : dir === 'down' ? '↓' : '•')}</div>
    <div>
      <div class="agenda-head">
        <strong>${esc(who)}</strong>
        ${segChip(item.segment)}
        <span class="agenda-metric">${esc(metricLabel(item.metric, item.segment.code))}</span>
      </div>
      <div class="agenda-move">${esc(move)}</div>
      ${why.length ? `<div class="agenda-why">${why.join('<br>')}</div>` : ''}
    </div>
    <div class="agenda-side">
      ${item.rep ? `<a href="/rep/${item.rep.id}">rep view</a><br>` : ''}
      <a href="/fill?week=${item.weekId ?? ''}&segment=${item.segment.code}#m-${item.metric.key}">grid</a>
    </div>
  </div>`;
}

// ------------------------------------------------------------------- /fill

export function fillPage({ week, weeks, segment, segments, grids, stuckRows, monthWeeks, editable }) {
  const nav = navLinks('fill', { weekId: week?.id, month: week?.month });

  const subnav = `
    ${weekPicker({ weeks, current: week, path: '/fill', extra: `&segment=${segment.code}` })}
    <div class="jump">
      ${segments
        .map(
          (s) =>
            `<a href="/fill?week=${week.id}&segment=${s.code}"${
              s.code === segment.code ? ' class="on"' : ''
            }>${s.emoji ?? ''} ${esc(s.name)}</a>`
        )
        .join('')}
    </div>
    <div class="jump" style="margin-left:auto">
      <a href="/export/notion?month=${week.month}&segment=${segment.code}">Copy for Notion</a>
      <a href="/paste?week=${week.id}&segment=${segment.code}">Bulk paste</a>
    </div>`;

  const groupOrder = Object.keys(GROUPS);
  const byGroup = {};
  for (const g of grids) {
    byGroup[g.metric.group] ??= [];
    byGroup[g.metric.group].push(g);
  }

  const body = `
  <h1>${segment.emoji ?? ''} ${esc(segment.name)} — ${esc(monthName(week.month))}</h1>
  <p class="lede">Manager: ${esc(segment.manager)} · Lead: ${esc(segment.lead)}.
  Every rep appears in every segment they carry accounts in, so blanks are normal.
  Type into any week column — it saves as you go.</p>

  ${segment.note ? `<div class="notice"><strong>Reading this segment:</strong> ${esc(segment.note)}</div>` : ''}
  ${submitBanner(week)}

  <div class="jump" style="margin-bottom:16px">
    ${grids.map((g) => `<a href="#m-${g.metric.key}">${g.metric.n}</a>`).join('')}
    <a href="#stuck">🚧</a>
  </div>

  ${groupOrder
    .filter((g) => byGroup[g]?.length)
    .map(
      (g) => `<h2 class="section">${esc(GROUPS[g])}</h2>
      ${byGroup[g].map((grid) => gridPanel(grid, { editable, segment })).join('')}`
    )
    .join('')}

  <h2 class="section" id="stuck">🚧 Biggest stuck account</h2>
  <div class="panel">
    <div class="scroll"><table class="grid">
      <thead><tr><th class="rep">Rep</th>${monthWeeks
        .map((w) => `<th style="text-align:left">${esc(w.label)}</th>`)
        .join('')}</tr></thead>
      <tbody>
        ${stuckRows
          .map(
            (r) => `<tr><td class="rep">${esc(r.rep.name)}</td>${r.cells
              .map(
                (c) =>
                  `<td style="text-align:left">${
                    editable
                      ? `<input class="note" data-scope="stuck" data-week="${c.weekId}" data-segment="${segment.code}" data-rep="${r.rep.id}" value="${esc(c.note)}" placeholder="—">`
                      : esc(c.note || '—')
                  }</td>`
              )
              .join('')}</tr>`
          )
          .join('')}
      </tbody>
    </table></div>
  </div>

  <div class="savebar" id="savebar"><span class="dot"></span><span id="savetext">Saving…</span></div>`;

  return layout({ title: `${segment.name} · ${week.label}`, nav, subnav, body });
}

function gridPanel(grid, { editable, segment }) {
  const m = grid.metric;
  const unit = m.unit;
  const mat = grid.maturity?.find((x) => x.warning);

  return `<div class="panel">
    ${metricHeader(grid)}
    <div class="pad" style="padding-bottom:0">
      <p class="metric-def">${esc(m.definition ?? '')}</p>
      ${m.targetNote ? `<p class="metric-def"><strong>Target:</strong> ${esc(m.targetNote)}</p>` : ''}
      ${m.brainNote && m.brain !== 'in' ? `<p class="metric-def" style="color:var(--warn)"><strong>Blocked:</strong> ${esc(m.brainNote)}</p>` : ''}
      ${mat?.warning ? `<p class="metric-def" style="color:var(--warn)"><strong>${esc(mat.label)}:</strong> ${esc(mat.warning)}</p>` : ''}
    </div>
    <div class="scroll"><table class="grid">
      <thead><tr>
        <th class="rep">Rep</th><th class="lead" style="text-align:left">Lead</th>
        ${grid.weekCols.map((w) => `<th>${esc(w.label)}</th>`).join('')}
        <th>Δ</th><th>Month avg</th><th></th>
      </tr></thead>
      <tbody>
      ${grid.rows
        .map((r) => {
          const cells = r.cells
            .map((c) => {
              const cls = [c.delta?.discuss ? 'discuss' : '', c.note ? 'has-note' : '']
                .filter(Boolean)
                .join(' ');
              const inner = editable
                ? `<input class="cell" inputmode="decimal" data-scope="rep" data-week="${c.weekId}" data-segment="${segment.code}" data-metric="${m.key}" data-rep="${r.rep.id}" value="${c.value ?? ''}" placeholder="—" title="${esc(c.note ?? '')}">`
                : `<span class="val">${esc(formatValue(c.value, unit))}</span>`;
              return `<td class="${cls}">${inner}${deltaSpan(c.delta, unit)}</td>`;
            })
            .join('');
          const span = r.summary.span;
          return `<tr class="${r.hasAnyData ? '' : 'nodata'}">
            <td class="rep"><a href="/rep/${r.rep.id}">${esc(r.rep.name)}</a>${
              r.flags.length ? ` <span class="chip warn" title="${esc(r.flags.map((f) => f.note).join(' · '))}">!</span>` : ''
            }</td>
            <td class="lead">${esc(r.rep.lead ?? '')}</td>
            ${cells}
            <td class="${span?.discuss ? 'discuss' : 'dim'}">${
              span && span.value !== null ? esc(formatDelta(span.value, unit)) + (span.dot ? ' ' + span.dot : '') : '—'
            }</td>
            <td class="dim">${esc(r.summary.monthAvgText)}</td>
            <td class="dim">${spark(r.cells.map((c) => c.value))}</td>
          </tr>`;
        })
        .join('')}
      </tbody>
      <tfoot><tr class="footer">
        <td class="rep">${esc(grid.aggregateLabel)}</td><td class="lead"></td>
        ${grid.footer
          .map((f) => {
            const inner = editable
              ? `<input class="cell" inputmode="decimal" data-scope="team" data-week="${f.weekId}" data-segment="${segment.code}" data-metric="${m.key}" value="${f.entered ?? ''}" placeholder="—">`
              : `<span class="val">${esc(formatValue(f.entered, unit))}</span>`;
            return `<td title="${esc(
              f.computed !== null ? `From the rep rows: ${Math.round(f.computed * 10) / 10}` : ''
            )}">${inner}${f.driftWarning ? ' <span class="chip warn" title="' + esc(f.driftWarning) + '">≠</span>' : ''}</td>`;
          })
          .join('')}
        <td>${
          grid.footerSummary.span && grid.footerSummary.span.value !== null
            ? esc(formatDelta(grid.footerSummary.span.value, unit))
            : '—'
        }</td>
        <td>${esc(grid.footerSummary.monthAvgText)}</td>
        <td>${spark(grid.footer.map((f) => f.entered))}</td>
      </tr></tfoot>
    </table></div>
  </div>`;
}

// --------------------------------------------------------------- /insights

export function insightsPage({ week, weeks, agenda, highlights, lowlights, teamMoves, coverage, meetingNote, editTrail, anomalies = [], anomalySummary = null, anomalyKinds = {} }) {
  const nav = navLinks('insights', { weekId: week.id, month: week.month });
  const subnav = weekPicker({ weeks, current: week, path: '/insights' });

  if (!week.submitted_at) {
    return layout({
      title: `Insights · ${week.label}`,
      nav,
      subnav,
      body: `<h1>Insights · ${esc(week.label)}</h1>
        ${submitBanner(week)}
        <div class="notice warn"><strong>This week is not submitted.</strong>
        The numbers below are provisional and will change as cells are filled in.
        Submit the week to lock in a version to walk through on Monday.</div>
        ${agenda.length ? `<div class="panel">${agenda.slice(0, 10).map(agendaItem).join('')}</div>` : empty('No data entered for this week yet.')}`,
    });
  }

  const filledPct = Math.round(
    (coverage.filter((c) => c.filled > 0).length / coverage.length) * 100
  );

  const body = `
  <h1>Insights · ${esc(week.label)}</h1>
  <p class="lede">Only moves of 10 points or more, plus anything sitting far from target.
  Everything at baseline is deliberately hidden — if it is not here, do not spend the meeting on it.</p>

  ${submitBanner(week)}

  <div class="grid3">
    <div class="stat"><div class="k">Needs discussion</div><div class="n">${agenda.length}</div>
      <div class="sub">${teamMoves.length} at team level</div></div>
    <div class="stat"><div class="k">Improved</div><div class="n" style="color:var(--good)">${highlights.length}</div></div>
    <div class="stat"><div class="k">Deteriorated</div><div class="n" style="color:var(--bad)">${lowlights.length}</div></div>
    <div class="stat"><div class="k">Grid coverage</div><div class="n">${filledPct}%</div>
      <div class="sub"><a href="/gaps?week=${week.id}">what is missing</a></div></div>
  </div>

  <h2 class="section">Anomalies <span class="chip">${anomalies.length}</span></h2>
  <p class="lede">Five kinds of "this looks wrong", each explained in plain language with what to do
  about it. Ranked by size so the worst thing is first, whatever kind it is.</p>
  ${anomalySummary ? anomaliesSection({ anomalies, summary: anomalySummary, kinds: anomalyKinds, week }) : ''}

  ${
    teamMoves.length
      ? `<h2 class="section">Team-level moves</h2><div class="panel">${teamMoves.map(agendaItem).join('')}</div>`
      : `<div class="notice"><strong>Team-level numbers are flat.</strong> Nothing moved enough to report at sub-team level this week.</div>`
  }

  <h2 class="section">Walk the grid <span class="chip">${agenda.length} items</span></h2>
  <div class="panel">
    ${agenda.length ? agenda.map(agendaItem).join('') : empty('Nothing crosses the discuss threshold.')}
  </div>

  <div class="grid2">
    <div class="panel">
      <header><h3>🟢 Highlights</h3></header>
      ${highlights.length ? highlights.map(agendaItem).join('') : empty('No qualifying improvements.')}
    </div>
    <div class="panel">
      <header><h3>🔴 Lowlights</h3></header>
      ${lowlights.length ? lowlights.map(agendaItem).join('') : empty('No qualifying deteriorations.')}
    </div>
  </div>

  <h2 class="section">Meeting notes</h2>
  <div class="panel pad">
    <form method="post" action="/week/${week.id}/note">
      <label class="field">Attendees
        <input type="text" name="attendees" value="${esc(meetingNote?.attendees ?? '')}">
      </label>
      <div style="height:10px"></div>
      <textarea name="body" style="min-height:180px">${esc(meetingNote?.body ?? '')}</textarea>
      <div style="height:10px"></div>
      <button class="primary" type="submit">Save notes</button>
    </form>
  </div>

  ${
    editTrail.length
      ? `<h2 class="section">Changed after submit <span class="chip warn">${editTrail.filter((e) => e.after_submit).length}</span></h2>
      <div class="panel"><ul class="plain" style="padding:0 15px">
      ${editTrail
        .filter((e) => e.after_submit)
        .slice(0, 25)
        .map(
          (e) =>
            `<li><strong>${esc(e.rep_name ?? e.scope)}</strong> · ${esc(e.segment_code ?? '')} · ${esc(e.metric_key ?? '')}
             — ${esc(String(e.old_value ?? '—'))} → ${esc(String(e.new_value ?? '—'))}
             <span class="agenda-side">${esc(e.edited_by ?? '')} ${esc(fmtDate(e.edited_at))}</span></li>`
        )
        .join('')}
      </ul></div>`
      : ''
  }`;

  return layout({ title: `Insights · ${week.label}`, nav, subnav, body });
}

// ------------------------------------------------------------------- /team

export function teamPage({ month, months, segments, weeks, table }) {
  const nav = navLinks('team', { month });
  const subnav = `<div class="jump">${months
    .map((m) => `<a href="/team?month=${m}"${m === month ? ' class="on"' : ''}>${esc(monthName(m))}</a>`)
    .join('')}</div>`;

  const body = `
  <h1>Team grid · ${esc(monthName(month))}</h1>
  <p class="lede">All 17 KPIs at segment level, week by week, against baseline and target.
  This is the view that mirrors the Team-Level Metrics Notion template.</p>

  ${segments
    .map(
      (seg) => `<h2 class="section">${segChip(seg)}</h2>
    <div class="panel"><div class="scroll"><table class="grid">
      <thead><tr>
        <th class="rep">KPI</th>
        ${weeks.map((w) => `<th>${esc(w.label)}</th>`).join('')}
        <th>Baseline</th><th>Target</th><th>Status</th><th></th>
      </tr></thead>
      <tbody>
      ${table[seg.code]
        .map(
          (r) => `<tr class="${r.cells.some((c) => c.value !== null) ? '' : 'nodata'}">
          <td class="rep">${r.metric.n}. ${esc(r.label)} ${brainChip(r.metric.brain)}</td>
          ${r.cells
            .map(
              (c) =>
                `<td class="${c.delta?.discuss ? 'discuss' : ''}"><span class="val">${esc(
                  formatValue(c.value, r.metric.unit)
                )}</span>${deltaSpan(c.delta, r.metric.unit)}</td>`
            )
            .join('')}
          <td class="dim">${esc(r.baseline === null ? '—' : formatValue(r.baseline, r.metric.unit))}</td>
          <td class="dim">${esc(r.target === null ? '—' : formatValue(r.target, r.metric.unit))}</td>
          <td>${
            r.status === null
              ? '<span class="chip">—</span>'
              : r.status
                ? '<span class="chip ok">at / above</span>'
                : '<span class="chip bad">below</span>'
          }</td>
          <td class="dim">${spark(r.cells.map((c) => c.value))}</td>
        </tr>`
        )
        .join('')}
      </tbody>
    </table></div></div>`
    )
    .join('')}`;

  return layout({ title: `Team grid · ${monthName(month)}`, nav, subnav, body });
}

// ------------------------------------------------------------------- /reps

export function repsListPage({ reps, flagsByRep }) {
  const nav = navLinks('reps');
  const body = `
  <h1>Reps</h1>
  <p class="lede">Open a rep before a 1:1 — the grid is the agenda.</p>
  <div class="panel"><ul class="plain" style="padding:0 15px">
  ${reps
    .map((r) => {
      const flags = flagsByRep.get(r.name) ?? [];
      return `<li>
      <div class="agenda-head">
        <strong><a href="/rep/${r.id}">${esc(r.name)}</a></strong>
        <span class="chip">Lead ${esc(r.lead)}</span>
        <span class="chip">Mgr ${esc(r.manager)}</span>
        ${flags.map((f) => `<span class="chip warn">${esc(f.kind.replace(/_/g, ' '))}</span>`).join('')}
      </div>
      ${flags.length ? `<div class="agenda-why">${flags.map((f) => esc(f.note)).join('<br>')}</div>` : ''}
    </li>`;
    })
    .join('')}
  </ul></div>`;
  return layout({ title: 'Reps', nav, body });
}

export function repPage({ rep, flags, monthWeeks, segmentsCarried, month, months }) {
  const nav = navLinks('reps', { month });
  const subnav = `<div class="jump">${months
    .map((m) => `<a href="/rep/${rep.id}?month=${m}"${m === month ? ' class="on"' : ''}>${esc(monthName(m))}</a>`)
    .join('')}</div>`;

  const body = `
  <h1>${esc(rep.name)}</h1>
  <p class="lede">Lead ${esc(rep.lead)} · Manager ${esc(rep.manager)} · ${esc(monthName(month))}.
  Read a row left to right for this rep’s trend. Only segments where they carry accounts are shown.</p>

  ${
    flags.length
      ? `<div class="notice warn"><strong>Read these numbers with context:</strong><br>${flags
          .map((f) => esc(f.note))
          .join('<br><br>')}</div>`
      : ''
  }

  ${
    segmentsCarried.length === 0
      ? empty('No data for this rep in this month.')
      : segmentsCarried
          .map(
            (s) => `<h2 class="section">${segChip(s.segment)}</h2>
    <div class="panel"><div class="scroll"><table class="grid">
      <thead><tr><th class="rep">KPI</th>${monthWeeks
        .map((w) => `<th>${esc(w.label)}</th>`)
        .join('')}<th>Δ</th><th>Month avg</th><th></th></tr></thead>
      <tbody>
      ${s.metricRows
        .filter((r) => r.hasAnyData)
        .map(
          (r) => `<tr>
        <td class="rep">${r.metric.n}. ${esc(r.label)}</td>
        ${r.cells
          .map(
            (c) =>
              `<td class="${c.delta?.discuss ? 'discuss' : ''}"><span class="val">${esc(
                formatValue(c.value, r.metric.unit)
              )}</span>${deltaSpan(c.delta, r.metric.unit)}</td>`
          )
          .join('')}
        <td class="dim">${
          r.summary.span && r.summary.span.value !== null
            ? esc(formatDelta(r.summary.span.value, r.metric.unit))
            : '—'
        }</td>
        <td class="dim">${esc(r.summary.monthAvgText)}</td>
        <td class="dim">${spark(r.cells.map((c) => c.value))}</td>
      </tr>`
        )
        .join('')}
      </tbody>
    </table></div>
    ${
      s.stuckNotes.some((n) => n.note)
        ? `<div class="pad"><strong>Biggest stuck account</strong><br>${s.stuckNotes
            .filter((n) => n.note)
            .map((n) => `<em>${esc(n.label)}:</em> ${esc(n.note)}`)
            .join('<br>')}</div>`
        : ''
    }
    </div>`
          )
          .join('')
  }`;

  return layout({ title: rep.name, nav, subnav, body });
}

// ----------------------------------------------------------------- /trends

export function trendsPage({ series, months, segments, segmentFilter }) {
  const nav = navLinks('trends');
  const subnav = `<div class="jump">
    <a href="/trends"${!segmentFilter ? ' class="on"' : ''}>All segments</a>
    ${segments
      .map(
        (s) =>
          `<a href="/trends?segment=${s.code}"${segmentFilter === s.code ? ' class="on"' : ''}>${
            s.emoji ?? ''
          } ${esc(s.name)}</a>`
      )
      .join('')}
  </div>`;

  const shown = segmentFilter ? series.filter((s) => s.segment.code === segmentFilter) : series;

  const body = `
  <h1>Trends</h1>
  <p class="lede">Week over week within a month, and the same week number across months.
  August is the first month with three to four genuinely comparable weeks — everything earlier
  was recorded while the brain migration was still moving underneath the numbers.</p>

  <div class="notice warn"><strong>Cohort metrics need equal maturity.</strong>
  A 30-day metric read on day 3 of a month is not comparable to the same metric read on day 25.
  Compare month to month at the same maturity window, and if the current month has fewer than
  seven days of maturity, use last month’s number instead.</div>

  ${
    shown.length === 0
      ? empty('No team-level data yet.')
      : shown
          .map(
            (s) => `<div class="panel">
      <header>
        <div><h3>${esc(s.label)}</h3>
        <div class="metric-meta">${segChip(s.segment)}${brainChip(s.metric.brain)}${
              s.metric.timing === 'm3' ? '<span class="chip">cohort</span>' : ''
            }</div></div>
        <div class="agenda-side">${spark(s.points.map((p) => p.value))}</div>
      </header>
      <div class="scroll"><table class="grid">
        <thead><tr><th class="rep">Week #</th>${months
          .map((m) => `<th>${esc(monthName(m))}</th>`)
          .join('')}<th>MoM at same week</th></tr></thead>
        <tbody>
        ${[1, 2, 3, 4]
          .map((wn) => {
            const row = s.byWeekNo[wn] ?? {};
            const vals = months.map((m) => row[m] ?? null);
            const last = vals[vals.length - 1];
            const prev = vals[vals.length - 2];
            const mom =
              last !== null && prev !== null && prev !== undefined
                ? formatDelta(Number(last) - Number(prev), s.metric.unit)
                : '—';
            return `<tr><td class="rep">W${wn}</td>${vals
              .map((v) => `<td><span class="val">${esc(formatValue(v, s.metric.unit))}</span></td>`)
              .join('')}<td class="dim">${esc(mom)}</td></tr>`;
          })
          .join('')}
        </tbody>
      </table></div>
      ${s.maturityWarning ? `<div class="pad" style="color:var(--warn);font-size:12.5px">${esc(s.maturityWarning)}</div>` : ''}
    </div>`
          )
          .join('')
  }`;

  return layout({ title: 'Trends', nav, subnav, body });
}

// ---------------------------------------------------------------- /actions

export function actionsPage({ items, reps, segments, metrics, weeks }) {
  const nav = navLinks('actions');
  const byCat = {};
  for (const i of items) {
    byCat[i.category] ??= [];
    byCat[i.category].push(i);
  }

  const body = `
  <h1>Action items</h1>
  <p class="lede">Every discussed move should leave the meeting with a hypothesis and an owner.
  A number that moved without a stated reason is not finished business.</p>

  ${['Coaching', 'Operational', 'Data Review']
    .filter((c) => byCat[c]?.length)
    .map(
      (c) => `<h2 class="section">${c} <span class="chip">${byCat[c].length}</span></h2>
    <div class="panel"><ul class="plain" style="padding:0 15px">
    ${byCat[c]
      .map(
        (i) => `<li>
      <div class="agenda-head">
        <strong>${esc(i.title)}</strong>
        <span class="chip ${i.status === 'Open' ? 'warn' : i.status === 'Done' ? 'ok' : ''}">${esc(i.status)}</span>
        ${i.owner ? `<span class="chip">${esc(i.owner)}</span>` : ''}
        ${i.rep_name ? `<span class="chip">${esc(i.rep_name)}</span>` : ''}
        ${i.segment_code ? `<span class="chip seg-${i.segment_code}">${esc(i.segment_code)}</span>` : ''}
        ${i.due_date ? `<span class="chip">due ${esc(String(i.due_date).slice(0, 10))}</span>` : ''}
      </div>
      ${i.hypothesis ? `<div class="agenda-why"><span class="tag">Why:</span> ${esc(i.hypothesis)}</div>` : ''}
      ${i.detail ? `<div class="agenda-why">${esc(i.detail)}</div>` : ''}
      <form method="post" action="/actions/${i.id}" style="display:flex;gap:8px;margin-top:8px;align-items:center">
        <select name="status">
          ${['Open', 'In progress', 'Blocked', 'Done']
            .map((s) => `<option${s === i.status ? ' selected' : ''}>${s}</option>`)
            .join('')}
        </select>
        <input type="text" name="owner" value="${esc(i.owner ?? '')}" placeholder="Owner" style="width:150px">
        <input type="date" name="due_date" value="${i.due_date ? esc(String(i.due_date).slice(0, 10)) : ''}">
        <button type="submit">Update</button>
      </form>
    </li>`
      )
      .join('')}
    </ul></div>`
    )
    .join('')}

  <h2 class="section">Add an action item</h2>
  <div class="panel pad">
    <form method="post" action="/actions">
      <div class="grid3">
        <label class="field">Title<input type="text" name="title" required></label>
        <label class="field">Category
          <select name="category">
            <option>Coaching</option><option>Operational</option><option>Data Review</option>
          </select></label>
        <label class="field">Owner<input type="text" name="owner"></label>
        <label class="field">Due<input type="date" name="due_date"></label>
        <label class="field">Rep
          <select name="rep_id"><option value="">—</option>
          ${reps.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}
          </select></label>
        <label class="field">Segment
          <select name="segment_code"><option value="">—</option>
          ${segments.map((s) => `<option value="${s.code}">${esc(s.name)}</option>`).join('')}
          </select></label>
        <label class="field">Metric
          <select name="metric_key"><option value="">—</option>
          ${metrics.map((m) => `<option value="${m.key}">${m.n}. ${esc(typeof m.label === 'string' ? m.label : m.label.SMB)}</option>`).join('')}
          </select></label>
        <label class="field">Week
          <select name="week_id"><option value="">—</option>
          ${weeks.map((w) => `<option value="${w.id}">${esc(w.label)}</option>`).join('')}
          </select></label>
      </div>
      <div style="height:10px"></div>
      <label class="field">Hypothesis — why did this move?<textarea name="hypothesis"></textarea></label>
      <div style="height:10px"></div>
      <label class="field">Detail<textarea name="detail"></textarea></label>
      <div style="height:12px"></div>
      <button class="primary" type="submit">Add</button>
    </form>
  </div>`;

  return layout({ title: 'Action items', nav, body });
}

// ------------------------------------------------------------------- /gaps

export function gapsPage({ week, weeks, gaps, blockedAndEmpty, emptyButAvailable, segments }) {
  const nav = navLinks('gaps', { weekId: week.id, month: week.month });
  const subnav = weekPicker({ weeks, current: week, path: '/gaps' });

  const slack = blockedAndEmpty
    .map((g) => `• ${typeof g.metric.label === 'string' ? g.metric.label : g.metric.label.SMB} — ${g.metric.brainNote ?? 'not in the brain'}`)
    .join('\n');

  const body = `
  <h1>Data gaps · ${esc(week.label)}</h1>
  <p class="lede">Cells are left empty on purpose when the brain cannot supply the number.
  This is the list to post in <code>#weekly-onboarding-reporting</code> so the data team can
  pick it up — not a list of things anyone forgot.</p>

  <div class="grid3">
    <div class="stat"><div class="k">Blocked on data</div><div class="n">${blockedAndEmpty.length}</div>
      <div class="sub">no source available yet</div></div>
    <div class="stat"><div class="k">Available but empty</div><div class="n">${emptyButAvailable.length}</div>
      <div class="sub">these ones are fillable</div></div>
    <div class="stat"><div class="k">Populated</div><div class="n">${gaps.filter((g) => !g.empty).length}</div></div>
  </div>

  ${
    emptyButAvailable.length
      ? `<div class="notice bad"><strong>These are in the brain but still empty for ${esc(week.label)}:</strong><br>
      ${emptyButAvailable.map((g) => esc(typeof g.metric.label === 'string' ? g.metric.label : g.metric.label.SMB)).join(' · ')}</div>`
      : `<div class="notice"><strong>Nothing fillable is missing.</strong> Every metric the brain can supply has data for ${esc(week.label)}.</div>`
  }

  <h2 class="section">Every metric</h2>
  <div class="panel"><div class="scroll"><table class="grid">
    <thead><tr><th class="rep">KPI</th><th style="text-align:left">Source</th>
    ${segments.map((s) => `<th>${esc(s.name)}</th>`).join('')}<th>Status</th></tr></thead>
    <tbody>
    ${gaps
      .map(
        (g) => `<tr class="${g.empty ? 'nodata' : ''}">
      <td class="rep">${g.metric.n}. ${esc(typeof g.metric.label === 'string' ? g.metric.label : g.metric.label.SMB)}</td>
      <td class="lead">${esc(g.metric.source ?? '')}</td>
      ${g.perSegment.map((p) => `<td>${p.filled}</td>`).join('')}
      <td>${brainChip(g.metric.brain)}</td>
    </tr>`
      )
      .join('')}
    </tbody>
  </table></div></div>

  ${
    slack
      ? `<h2 class="section">Paste into Slack</h2>
      <pre class="export">Data gaps for ${esc(week.label)} — cells left empty because the brain cannot supply them:

${esc(slack)}</pre>`
      : ''
  }`;

  return layout({ title: `Data gaps · ${week.label}`, nav, subnav, body });
}

// -------------------------------------------------------------- /reference

export function referencePage({ notes, metrics }) {
  const nav = navLinks('reference');
  const byKind = {};
  for (const n of notes) {
    byKind[n.kind] ??= [];
    byKind[n.kind].push(n);
  }

  const titles = {
    data_quality: 'Data-quality issues found in the Notion source',
    discrepancy: 'Roster discrepancies',
    anomaly: 'Known anomalies — do not re-litigate these',
    lead_context: 'Lead coverage',
    retired_metric: 'Retired metrics and why they went away',
  };

  const body = `
  <h1>Reference</h1>
  <p class="lede">The context that keeps the Monday meeting from re-deriving the same conclusions.</p>

  ${Object.entries(titles)
    .filter(([k]) => byKind[k]?.length)
    .map(
      ([k, title]) => `<h2 class="section">${esc(title)} <span class="chip">${byKind[k].length}</span></h2>
    <div class="panel"><ul class="plain" style="padding:0 15px">
    ${byKind[k]
      .map(
        (n) => `<li>
      ${n.subject ? `<div class="agenda-head"><strong>${esc(n.subject)}</strong></div>` : ''}
      <div class="agenda-why">${esc(n.body)}</div>
      ${n.extra ? `<div class="agenda-why" style="color:var(--accent)">${esc(n.extra)}</div>` : ''}
    </li>`
      )
      .join('')}
    </ul></div>`
    )
    .join('')}

  <h2 class="section">The 17 KPIs</h2>
  <div class="panel"><ul class="plain" style="padding:0 15px">
  ${metrics
    .map(
      (m) => `<li>
    <div class="agenda-head">
      <strong>${m.n}. ${esc(typeof m.label === 'string' ? m.label : `${m.label.MM} (MM) / ${m.label.SMB}`)}</strong>
      ${brainChip(m.brain)}
      <span class="chip">${esc(GROUPS[m.group])}</span>
      <span class="chip">${esc(m.unit)}</span>
      <span class="chip">${m.direction === 'down_good' ? 'lower is better' : m.direction === 'up_good' ? 'higher is better' : 'context'}</span>
      ${m.timing === 'm3' ? '<span class="chip">cohort</span>' : '<span class="chip">weekly</span>'}
    </div>
    <div class="agenda-why">${esc(m.definition ?? '')}</div>
    <div class="agenda-why">
      ${m.baseline !== null && m.baseline !== undefined ? `<span class="tag">Baseline:</span> ${esc(JSON.stringify(m.baseline))} ${esc(m.baselineNote ?? '')} ` : ''}
      ${m.targetNote ? `<span class="tag">Target:</span> ${esc(m.targetNote)}` : ''}
    </div>
    ${m.brainNote ? `<div class="agenda-why" style="color:var(--warn)"><span class="tag">Data:</span> ${esc(m.brainNote)}</div>` : ''}
    ${m.watch ? `<div class="agenda-why" style="color:var(--bad)"><span class="tag">Watch:</span> ${esc(m.watch)}</div>` : ''}
  </li>`
    )
    .join('')}
  </ul></div>

  <h2 class="section">Thresholds</h2>
  <div class="panel pad"><dl class="kv">
    <dt>Dot (±5)</dt><dd>Colour the cell. 5pp for percentages, 5 for counts, 5 days for times.</dd>
    <dt>Discuss (±10)</dt><dd>Raise it in the standup. Added Aug 10 — at ±5 the meeting drowns in noise.</dd>
    <dt>Direction</dt><dd>For Calendar Days Out, Avg Tenure, % No Touchpoints, Risk/CR and both cancellation rates, a decrease is the good outcome.</dd>
    <dt>Low volume</dt><dd>Percentages over fewer than 10 accounts are suppressed from the agenda — 100% of one account is not a signal.</dd>
    <dt>Segments</dt><dd>Never compare a rep across segments. Rep-vs-rep only inside a sub-team.</dd>
  </dl></div>`;

  return layout({ title: 'Reference', nav, body });
}

// ------------------------------------------------------------ /paste, /export

export function pastePage({ week, weeks, segment, segments, metrics, reps, result }) {
  const nav = navLinks('fill', { weekId: week.id, month: week.month });
  const subnav = weekPicker({ weeks, current: week, path: '/paste', extra: `&segment=${segment.code}` });

  const body = `
  <h1>Bulk paste · ${esc(segment.name)} · ${esc(week.label)}</h1>
  <p class="lede">Copy a block out of the dashboard and drop it here. One row per rep.
  First column is the rep name (nicknames work), remaining columns are the metrics in the order
  you pick below. Tabs, commas or multiple spaces all work as separators. Use <code>—</code> or
  leave blank for no data.</p>

  ${result ? `<div class="notice ${result.errors.length ? 'warn' : ''}">
    <strong>${result.saved} cells saved.</strong>
    ${result.matched.length ? `Matched ${result.matched.length} reps.` : ''}
    ${result.errors.length ? `<br><br><strong>Could not read:</strong><br>${result.errors.map(esc).join('<br>')}` : ''}
  </div>` : ''}

  <div class="panel pad">
    <form method="post" action="/paste">
      <input type="hidden" name="week" value="${week.id}">
      <input type="hidden" name="segment" value="${segment.code}">
      <label class="field">Columns after the rep name, in order
        <input type="text" name="columns" value="accounts,avg_tenure_days,data_entry_30d,stripe_30d,setup_complete_30d" style="width:100%;font-family:var(--mono)">
      </label>
      <p class="metric-def">Available keys: ${metrics.map((m) => `<code>${m.key}</code>`).join(' · ')}</p>
      <div style="height:10px"></div>
      <label class="field">Paste here
        <textarea name="data" style="min-height:220px;font-family:var(--mono)" placeholder="Rep Name	76	51	25	37.5	12.5
Other Rep	62	39	29.2	62.5	16.7"></textarea>
      </label>
      <div style="height:12px"></div>
      <button class="primary" type="submit">Import</button>
      <a class="btn" href="/fill?week=${week.id}&segment=${segment.code}">Back to the grid</a>
    </form>
  </div>

  <h2 class="section">Recognised rep names</h2>
  <div class="panel pad"><p class="metric-def">${reps.map((r) => esc(r.name)).join(' · ')}</p></div>`;

  return layout({ title: 'Bulk paste', nav, subnav, body });
}

export function exportPage({ month, segment, segments, markdown, weeks, week }) {
  const nav = navLinks('fill', { weekId: week?.id, month });
  const subnav = `<div class="jump">${segments
    .map(
      (s) =>
        `<a href="/export/notion?month=${month}&segment=${s.code}"${
          s.code === segment.code ? ' class="on"' : ''
        }>${s.emoji ?? ''} ${esc(s.name)}</a>`
    )
    .join('')}</div>`;

  const body = `
  <h1>Copy for Notion · ${esc(segment.name)} · ${esc(monthName(month))}</h1>
  <p class="lede">Paste this straight into the Notion per-rep page. It matches the existing table
  shape, so the Notion doc stays populated while the app and Notion run in parallel through August.</p>
  <button class="primary" onclick="navigator.clipboard.writeText(document.getElementById('md').textContent).then(()=>{this.textContent='Copied'})">Copy to clipboard</button>
  <div style="height:12px"></div>
  <pre class="export" id="md">${esc(markdown)}</pre>`;

  return layout({ title: 'Copy for Notion', nav, subnav, body });
}

// ------------------------------------------------------------- anomaly cards

function anomalyCard(a) {
  const tone = a.good ? 'up' : 'down';
  const badge = a.good ? '🟢' : a.severity >= 66 ? '🔴' : '🟠';
  return `<div class="anom ${tone}">
    <div class="anom-head">
      <span class="anom-badge">${badge}</span>
      <strong>${esc(a.title)}</strong>
      ${segChip(a.segment)}
      ${a.rep ? `<a class="chip" href="/rep/${a.rep.id}">${esc(a.rep.name)}</a>` : '<span class="chip">sub-team</span>'}
      <span class="anom-sev" title="Relative size, 0–100">${a.severity}</span>
    </div>
    <p class="anom-plain">${esc(a.plain)}</p>
    ${a.soWhat ? `<p class="anom-so"><strong>What to do:</strong> ${esc(a.soWhat)}</p>` : ''}
    ${
      a.evidence?.length
        ? `<div class="anom-ev">${a.evidence
            .map((e) => `<span><em>${esc(e.label)}</em>${esc(e.value)}</span>`)
            .join('')}</div>`
        : ''
    }
    ${
      a.context?.length
        ? `<p class="anom-ctx"><strong>Read with context:</strong> ${a.context.map(esc).join(' ')}</p>`
        : ''
    }
    ${a.maturity ? `<p class="anom-ctx"><strong>Caveat:</strong> ${esc(a.maturity)}</p>` : ''}
  </div>`;
}

export function anomaliesSection({ anomalies, summary, kinds, week }) {
  if (!anomalies.length) {
    return `<div class="notice"><strong>No anomalies in ${esc(week.label)}.</strong>
      Nothing moved 10+ points week over week, no sub-team is unusually spread, no month-over-month
      gap is large enough to call out, and no team figure disagrees with its rep rows.</div>`;
  }

  const order = ['wow', 'spread', 'mom', 'sustained', 'drift'];
  const byKind = {};
  for (const a of anomalies) (byKind[a.kind] ??= []).push(a);

  return `
  <div class="grid3">
    ${order
      .filter((k) => byKind[k]?.length)
      .map(
        (k) => `<div class="stat">
          <div class="k">${esc(kinds[k].label)}</div>
          <div class="n">${byKind[k].length}</div>
          <div class="sub">${byKind[k].filter((a) => !a.good).length} need attention</div>
        </div>`
      )
      .join('')}
  </div>

  ${
    summary.worst.length
      ? `<h2 class="section">Start here</h2>
         <p class="lede">The five biggest problems in ${esc(week.label)}, ranked across every kind
         of anomaly rather than metric by metric.</p>
         <div class="panel pad">${summary.worst.map(anomalyCard).join('')}</div>`
      : ''
  }

  ${order
    .filter((k) => byKind[k]?.length)
    .map(
      (k) => `<h2 class="section">${esc(kinds[k].label)} <span class="chip">${byKind[k].length}</span></h2>
      <div class="notice">${esc(kinds[k].blurb)}</div>
      <div class="panel pad">${byKind[k].map(anomalyCard).join('')}</div>`
    )
    .join('')}`;
}

// ------------------------------------------------------------------- /data

export function dataPage({ rows, truncated, filters, months, segments, metrics, reps, weeks, queryString }) {
  const nav = navLinks('data', { month: filters.month });
  const opt = (v, label, selected) =>
    `<option value="${esc(v)}"${selected === v ? ' selected' : ''}>${esc(label)}</option>`;

  const body = `
  <h1>All data</h1>
  <p class="lede">Every value in the database, filterable and exportable. This is the raw record —
  one row per number entered, at rep or sub-team level, with who entered it and when.</p>

  <div class="panel pad">
    <form method="get" action="/data" class="grid3">
      <label class="field">Month
        <select name="month">${opt('', 'All', filters.month)}${months
          .map((m) => opt(m, monthName(m), filters.month))
          .join('')}</select></label>
      <label class="field">Week
        <select name="week">${opt('', 'All', filters.week)}${weeks
          .map((w) => opt(String(w.id), w.label, filters.week))
          .join('')}</select></label>
      <label class="field">Sub-team
        <select name="segment">${opt('', 'All', filters.segment)}${segments
          .map((s) => opt(s.code, s.name, filters.segment))
          .join('')}</select></label>
      <label class="field">Metric
        <select name="metric">${opt('', 'All', filters.metric)}${metrics
          .map((m) => opt(m.key, `${m.n}. ${typeof m.label === 'string' ? m.label : m.label.SMB}`, filters.metric))
          .join('')}</select></label>
      <label class="field">Rep
        <select name="rep">${opt('', 'All', filters.rep)}${reps
          .map((r) => opt(String(r.id), r.name, filters.rep))
          .join('')}</select></label>
      <label class="field">Level
        <select name="scope">${opt('', 'Rep and sub-team', filters.scope)}${opt('rep', 'Rep only', filters.scope)}${opt('team', 'Sub-team only', filters.scope)}</select></label>
    </form>
    <div style="height:12px"></div>
    <button class="primary" onclick="this.closest('.pad').querySelector('form').submit()">Apply filters</button>
    <a class="btn" href="/data">Clear</a>
    <a class="btn" href="/data.csv${queryString ? '?' + queryString : ''}">Download CSV</a>
    <span class="metric-def" style="margin-left:10px">${rows.length} row${rows.length === 1 ? '' : 's'}${
      truncated ? ' (capped — narrow the filters to see the rest)' : ''
    }</span>
  </div>

  ${
    rows.length === 0
      ? empty('No rows match those filters.')
      : `<div class="panel"><div class="scroll"><table class="grid">
        <thead><tr>
          <th class="rep">Week</th><th style="text-align:left">Sub-team</th>
          <th style="text-align:left">Metric</th><th style="text-align:left">Level</th>
          <th>Value</th><th style="text-align:left">Note</th>
          <th style="text-align:left">Entered by</th>
        </tr></thead>
        <tbody>
        ${rows
          .map(
            (r) => `<tr>
            <td class="rep">${esc(r.week)}</td>
            <td class="lead">${esc(r.segment)}</td>
            <td class="lead">${esc(r.metric)}</td>
            <td class="lead">${r.rep ? esc(r.rep) : '<em>sub-team total</em>'}</td>
            <td><span class="val">${r.value === null ? '—' : esc(String(r.value))}</span></td>
            <td class="lead">${esc(r.note ?? '')}</td>
            <td class="lead">${esc(r.filled_by ?? '')}</td>
          </tr>`
          )
          .join('')}
        </tbody></table></div></div>`
  }`;

  return layout({ title: 'All data', nav, body });
}

// -------------------------------------------------------------------- /ask

export function askPage({ week, weeks, question, result, llm, examples, llmAvailable }) {
  const nav = navLinks('ask', { weekId: week.id, month: week.month });
  const subnav = weekPicker({ weeks, current: week, path: '/ask' });

  const answerBlock = () => {
    if (!question) return '';
    if (result) {
      return `<div class="panel">
        <header><h3>${esc(result.headline)}</h3><span class="chip ok">from the data</span></header>
        <div class="pad">
          ${result.body ? `<p class="anom-plain" style="white-space:pre-wrap">${esc(result.body)}</p>` : ''}
          ${
            result.rows?.length
              ? `<div class="scroll"><table class="grid"><thead><tr>${Object.keys(result.rows[0])
                  .filter((k) => k !== 'meets' && k !== 'weeks')
                  .map((k) => `<th style="text-align:left">${esc(k)}</th>`)
                  .join('')}${result.rows[0].weeks ? (result.weekLabels ?? []).map((l) => `<th>${esc(l)}</th>`).join('') : ''}</tr></thead>
                <tbody>${result.rows
                  .map(
                    (r) =>
                      `<tr>${Object.entries(r)
                        .filter(([k]) => k !== 'meets' && k !== 'weeks')
                        .map(([, v]) => `<td style="text-align:left">${esc(String(v))}</td>`)
                        .join('')}${
                        r.weeks
                          ? r.weeks.map((w) => `<td>${esc(w.value)}</td>`).join('')
                          : ''
                      }</tr>`
                  )
                  .join('')}</tbody></table></div>`
              : ''
          }
          ${result.anomalies?.length ? result.anomalies.map(anomalyCard).join('') : ''}
        </div>
      </div>`;
    }
    if (llm?.answer) {
      return `<div class="panel">
        <header><h3>Answer</h3><span class="chip">${esc(llm.model ?? 'model')}</span></header>
        <div class="pad"><p class="anom-plain" style="white-space:pre-wrap">${esc(llm.answer)}</p>
        <p class="metric-def" style="margin-top:12px">Answered by a model reading the same data you
        can see in <a href="/data">All data</a>. Check any figure that would change a decision.</p></div>
      </div>`;
    }
    if (llm?.error) {
      return `<div class="notice bad"><strong>Could not answer that.</strong> ${esc(llm.error)}</div>`;
    }
    return `<div class="notice warn">
      <strong>I can't answer that one from the data on my own.</strong>
      ${
        llmAvailable
          ? 'Try rephrasing it, or use one of the examples below.'
          : `Free-form questions need an <code>ANTHROPIC_API_KEY</code> set on the app. Without it,
             I can still answer the shapes listed below — those run straight against the database.`
      }
    </div>`;
  };

  const body = `
  <h1>Ask about the data</h1>
  <p class="lede">Questions about outliers, rankings, a single rep, or a single metric are answered
  directly from the database — no model involved, so the numbers are exactly what is stored.
  ${
    llmAvailable
      ? 'Anything else goes to a model that is given the same data to read.'
      : 'Free-form questions need an API key configured.'
  }</p>

  <div class="panel pad">
    <form method="get" action="/ask">
      <input type="hidden" name="week" value="${week.id}">
      <input type="text" name="q" value="${esc(question ?? '')}" placeholder="e.g. who is weakest on Setup Complete in SMB?"
        style="width:100%;font-size:15px;padding:10px 12px" autofocus>
      <div style="height:10px"></div>
      <button class="primary" type="submit">Ask</button>
      <span class="metric-def" style="margin-left:10px">Answering against ${esc(week.label)}</span>
    </form>
  </div>

  ${answerBlock()}

  <h2 class="section">Answered straight from the database</h2>
  <div class="panel pad">
    <div class="jump">${examples
      .map((e) => `<a href="/ask?week=${week.id}&q=${encodeURIComponent(e)}">${esc(e)}</a>`)
      .join('')}</div>
    <div style="height:14px"></div>
    <dl class="kv">
      <dt>Outliers</dt><dd>"what changed this week", "what looks wrong", "any anomalies"</dd>
      <dt>Rankings</dt><dd>"who is best/worst on &lt;metric&gt;", optionally "in &lt;sub-team&gt;"</dd>
      <dt>One rep</dt><dd>A rep's name, or a nickname the team uses</dd>
      <dt>One metric</dt><dd>A metric name — returns it by sub-team across the month</dd>
      <dt>Coverage</dt><dd>"what's missing", "which metrics have no data"</dd>
    </dl>
  </div>`;

  return layout({ title: 'Ask', nav, subnav, body });
}

export function emptyPage() {
  return layout({
    title: 'No data yet',
    nav: navLinks(''),
    body: `
    <h1>Nothing imported yet</h1>
    <p class="lede">The database is connected and the schema is in place, but no
    roster, metrics or weeks have been loaded, so there is nothing to show.</p>

    <div class="banner todo">
      <div><strong>Load the dataset from your browser.</strong>
      The database is not reachable from outside this network, so the import runs
      in here instead.</div>
      <a class="btn primary" href="/import">Open the importer</a>
    </div>

    <div class="panel pad">
      <p class="metric-def">If you are on a machine that can reach the database
      directly and has <code>db/seed-data.js</code>, the command-line route also
      works: <code>DATABASE_URL='…' npm run seed</code>.</p>
    </div>`,
  });
}

export function importPage({ weeks, reps, result }) {
  const hasData = weeks > 0 || reps > 0;
  return layout({
    title: 'Import dataset',
    nav: navLinks(''),
    body: `
    <h1>Import dataset</h1>
    <p class="lede">Generate the file on the machine that holds
    <code>db/seed-data.js</code> with <code>npm run export-payload</code>, then
    drop it here. The app writes it to the database from inside the network, so no
    database credentials or VPN route are needed from your side.</p>

    ${
      hasData
        ? `<div class="notice warn"><strong>This database already holds data</strong>
           — ${reps} reps, ${weeks} weeks. Importing merges on top: values are
           upserted by (week, segment, metric, rep), and rep flags, reference
           notes and action items are replaced wholesale. Nothing you have typed
           into the grid is deleted.</div>`
        : `<div class="notice"><strong>This database is empty.</strong> The import
           will populate the roster, metrics, weeks and values.</div>`
    }

    <div class="panel pad">
      <label class="field">Choose <code>ob-cadence-dataset.json</code>
        <input type="file" id="file" accept="application/json,.json">
      </label>
      <p class="metric-def" style="margin:10px 0">…or paste its contents:</p>
      <textarea id="json" style="min-height:150px;font-family:var(--mono);font-size:11px"
        placeholder='{"REPS":[…],"WEEKS":[…],"VALUES":{…}}'></textarea>
      <div style="height:12px"></div>
      <button class="primary" id="go">Import</button>
      <span id="status" class="metric-def" style="margin-left:12px"></span>
    </div>

    <div class="panel pad">
      <strong>What lands in the database</strong>
      <dl class="kv" style="margin-top:8px">
        <dt>Upserted</dt><dd>Segments, reps, aliases, metric detail, weeks, and every
        rep/team value — keyed so a re-import updates rather than duplicates.</dd>
        <dt>Replaced</dt><dd>Rep context flags, reference notes and action items.</dd>
        <dt>Untouched</dt><dd>Anything typed into the grid, submit state, the edit
        trail, and stuck-account notes.</dd>
      </dl>
    </div>`,
    scripts: `<script>
    (function () {
      const fileEl = document.getElementById('file');
      const jsonEl = document.getElementById('json');
      const status = document.getElementById('status');
      const go = document.getElementById('go');

      fileEl.addEventListener('change', async () => {
        const f = fileEl.files && fileEl.files[0];
        if (!f) return;
        status.textContent = 'Reading ' + f.name + '…';
        jsonEl.value = await f.text();
        status.textContent = f.name + ' loaded (' + Math.round(f.size / 1024) + ' KB). Press Import.';
      });

      go.addEventListener('click', async () => {
        let payload;
        try {
          payload = JSON.parse(jsonEl.value);
        } catch (e) {
          status.textContent = 'That is not valid JSON: ' + e.message;
          return;
        }
        go.disabled = true;
        status.textContent = 'Importing…';
        try {
          const res = await fetch('/api/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const out = await res.json();
          if (!res.ok) throw new Error(out.error || res.status);
          status.innerHTML = 'Imported ' + out.repCells + ' rep cells and ' +
            out.teamCells + ' team cells. Database now holds ' + out.counts.reps +
            ' reps and ' + out.counts.weeks + ' weeks. <a href="/">Open the cadence →</a>';
        } catch (e) {
          status.textContent = 'Import failed: ' + e.message;
        } finally {
          go.disabled = false;
        }
      });
    })();
    </script>`,
  });
}

export function errorPage({ code, message }) {
  const missingTable = /relation .* does not exist/i.test(message ?? '');
  return layout({
    title: `Error ${code}`,
    nav: navLinks(''),
    body: `<h1>${code}</h1>
      <p class="lede">${esc(message)}</p>
      ${
        missingTable
          ? `<div class="notice warn"><strong>The schema is missing a table.</strong>
             The app applies <code>db/schema.sql</code> on every boot, so a redeploy
             usually fixes this. If it persists, run <code>npm run migrate</code>
             against the same <code>DATABASE_URL</code>.</div>`
          : ''
      }
      <p><a href="/">Back to the cadence</a></p>`,
  });
}
