// "Copy for Notion" — emits the same enhanced-markdown table shape the live
// Notion page uses, so the Notion doc stays populated while the app and Notion
// run in parallel through August.
//
// Deliberately matches the existing page: header row, Rep · Lead · W1..W4 ·
// Δ · Month Avg, a bolded footer row, and a Biggest Stuck Account table per
// segment section.

import { formatValue, formatDelta, metricLabel } from './metrics.js';

function cell(v) {
  return `<td>${v === null || v === undefined || v === '' ? '—' : v}</td>`;
}

function valueCell(value, unit, d) {
  if (value === null || value === undefined) return cell('—');
  const base = formatValue(value, unit);
  if (!d || d.value === null || d.magnitude === 'none') return cell(base);
  const dot = d.dot ? ` ${d.dot}` : '';
  return cell(`${base} (${formatDelta(d.value, unit)})${dot}`);
}

export function gridToNotion(grid) {
  const { metric, segment, weekCols, rows, footer, footerSummary } = grid;
  const unit = metric.unit;

  const head =
    '<tr>' +
    ['Rep', 'Lead', ...weekCols.map((w) => `W${w.week_no}`), 'Δ', 'Month Avg']
      .map((h) => `<td>${h}</td>`)
      .join('') +
    '</tr>';

  const body = rows
    .map((r) => {
      const cells = r.cells.map((c) => valueCell(c.value, unit, c.delta)).join('');
      const span = r.summary.span;
      return (
        '<tr>' +
        cell(r.rep.name) +
        cell(r.rep.lead) +
        cells +
        cell(span && span.value !== null ? formatDelta(span.value, unit) : '—') +
        cell(r.summary.monthAvgText) +
        '</tr>'
      );
    })
    .join('\n');

  const foot =
    '<tr>' +
    cell(`**${grid.aggregateLabel}**`) +
    cell('—') +
    footer.map((f) => cell(f.entered === null ? '—' : formatValue(f.entered, unit))).join('') +
    cell(
      footerSummary.span && footerSummary.span.value !== null
        ? formatDelta(footerSummary.span.value, unit)
        : '—'
    ) +
    cell(footerSummary.monthAvgText) +
    '</tr>';

  return [
    `### ${metricLabel(metric, segment.code)}`,
    '<table header-row="true">',
    head,
    body,
    foot,
    '</table>',
  ].join('\n');
}

export function stuckToNotion(stuckRows, monthWeeks) {
  const head =
    '<tr>' +
    ['Rep', ...monthWeeks.map((w) => `W${w.week_no}`)].map((h) => `<td>${h}</td>`).join('') +
    '</tr>';
  const body = stuckRows
    .map(
      (r) =>
        '<tr>' + cell(r.rep.name) + r.cells.map((c) => cell(c.note || '—')).join('') + '</tr>'
    )
    .join('\n');
  return [
    '### 🚧 Biggest Stuck Account (weekly notes)',
    '<table header-row="true">',
    head,
    body,
    '</table>',
  ].join('\n');
}

export function segmentMonthToNotion({ segment, monthWeeks, grids, stuckRows }) {
  const header = [
    `## ${segment.label ?? `${segment.emoji ?? ''} ${segment.name} — Onboarding`.trim()}`,
    `**Manager:** ${segment.manager} · **Lead:** ${segment.lead}`,
  ].join('\n');

  return [
    header,
    ...grids.filter((g) => g.metric.active !== false).map(gridToNotion),
    stuckToNotion(stuckRows, monthWeeks),
  ].join('\n');
}

export function monthPreamble({ owners } = {}) {
  return [
    '*Duplicate this once per month. Rename to "\\[Month Year\\] — Per-Rep".*',
    owners ? `**Owners:** ${owners}` : '**Owners:** as assigned per stage.',
    '**Deltas:** show `value (+/−Δ)` in each week cell after Wk 1. 🟢 if move ≥ +5 units, 🔴 if ≤ −5. Below threshold, no dot. Thresholds: ±5pp for %, ±5 for counts, ±5 days for time.',
    '**Discuss rule:** only raise a cell in the Monday standup if it moved ≥ 10 points.',
    '---',
  ].join('\n');
}
