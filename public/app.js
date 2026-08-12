// Autosaving grid. Every cell posts on change; the save bar reports state.
// Keyboard: Enter / arrow-down moves to the same column on the next row, so a
// column can be filled straight down without touching the mouse.

(function () {
  const bar = document.getElementById('savebar');
  const text = document.getElementById('savetext');
  let pending = 0;
  let hideTimer = null;

  function show(msg, ok) {
    if (!bar) return;
    clearTimeout(hideTimer);
    text.textContent = msg;
    bar.classList.add('show');
    bar.classList.toggle('ok', Boolean(ok));
    if (ok) hideTimer = setTimeout(() => bar.classList.remove('show'), 1600);
  }

  function whoami() {
    let name = localStorage.getItem('ob-cadence-user');
    if (!name) {
      name = prompt('Your name (recorded against the numbers you enter):') || 'unknown';
      localStorage.setItem('ob-cadence-user', name);
    }
    return name;
  }

  async function save(el) {
    const payload = {
      scope: el.dataset.scope,
      week: Number(el.dataset.week),
      segment: el.dataset.segment,
      metric: el.dataset.metric || null,
      rep: el.dataset.rep ? Number(el.dataset.rep) : null,
      by: whoami(),
    };

    if (el.dataset.scope === 'stuck') payload.note = el.value;
    else payload.value = el.value.trim();

    pending++;
    show(pending > 1 ? `Saving ${pending}…` : 'Saving…', false);

    try {
      const res = await fetch('/api/value', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(await res.text());
      el.classList.remove('dirty');
      el.classList.add('saved');
      setTimeout(() => el.classList.remove('saved'), 500);
      pending--;
      if (pending === 0) show('Saved', true);
    } catch (err) {
      pending--;
      el.classList.add('dirty');
      show('Save failed — ' + String(err.message || err).slice(0, 120), false);
      console.error(err);
    }
  }

  const debounced = new WeakMap();

  function onInput(e) {
    const el = e.target;
    if (!el.matches('input.cell, input.note')) return;
    el.classList.add('dirty');
    clearTimeout(debounced.get(el));
    debounced.set(el, setTimeout(() => save(el), 600));
  }

  function onChange(e) {
    const el = e.target;
    if (!el.matches('input.cell, input.note')) return;
    clearTimeout(debounced.get(el));
    save(el);
  }

  function moveFocus(el, dir) {
    const table = el.closest('table');
    if (!table) return;
    const cell = el.closest('td');
    const row = el.closest('tr');
    const colIndex = Array.from(row.children).indexOf(cell);
    const rows = Array.from(table.querySelectorAll('tr'));
    const rowIndex = rows.indexOf(row);

    for (let i = rowIndex + dir; i >= 0 && i < rows.length; i += dir) {
      const target = rows[i].children[colIndex];
      const input = target && target.querySelector('input');
      if (input) {
        input.focus();
        input.select?.();
        return;
      }
    }
  }

  function onKeydown(e) {
    const el = e.target;
    if (!el.matches('input.cell, input.note')) return;
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      moveFocus(el, 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveFocus(el, -1);
    }
  }

  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  document.addEventListener('keydown', onKeydown);

  window.addEventListener('beforeunload', (e) => {
    if (document.querySelector('input.dirty')) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
})();
