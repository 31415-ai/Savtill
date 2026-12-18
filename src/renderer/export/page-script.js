const { sources, passages } = JSON.parse(
  document.getElementById('savtill-data').textContent,
);
const popup = document.getElementById('popup');
const body = popup.firstElementChild;
const icons = {
  web: '<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2.6 12h18.8"/>',
  close: '<path d="m5.8 5.8 12.4 12.4m0-12.4L5.8 18.2"/>',
};
const icon = (name, size) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const escape = (text) =>
  String(text ?? '').replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );
let open = null;

function close() {
  open?.setAttribute('aria-expanded', 'false');
  open = null;
  popup.hidden = true;
}

function show(chip) {
  const source = sources[chip.dataset.source];
  const cited = chip.dataset.citations.split(' ').map((n) => passages[n]);
  body.innerHTML =
    `<div class="top">${icon('web', 16)}<h2>${escape(source.site)}${source.year ? ` (${source.year})` : ''}</h2>` +
    `<button class="close" type="button" aria-label="Close source">${icon('close', 15)}</button></div>` +
    `<h3>${escape(source.title)}</h3>` +
    cited
      .map(
        (p) =>
          `<p class="location">${escape(p.where)}</p>` +
          (p.text ? `<p class="passage" dir="auto">${escape(p.text)}</p>` : ''),
      )
      .join('') +
    (source.url
      ? `<a class="open" href="${escape(source.url)}" target="_blank" rel="noreferrer noopener">Open source</a>`
      : '');
  popup.hidden = false;
  const rect = chip.getBoundingClientRect();
  const width = popup.offsetWidth;
  popup.style.left =
    Math.max(
      13,
      Math.min(rect.left + scrollX - 16, scrollX + innerWidth - width - 13),
    ) + 'px';
  popup.style.top = rect.bottom + scrollY + 8 + 'px';
  chip.setAttribute('aria-expanded', 'true');
  open = chip;
}

document.addEventListener('click', (event) => {
  if (event.target.closest('.close')) return close();
  const chip = event.target.closest('.chip');
  if (!chip) {
    if (!popup.contains(event.target)) close();
    return;
  }
  const same = open === chip;
  close();
  if (!same) show(chip);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') close();
});
window.addEventListener('message', (event) => {
  const frame = [...document.querySelectorAll('.study-frame')].find(
    (f) => f.contentWindow === event.source,
  );
  const { kind, height } = event.data ?? {};
  if (!frame) return;
  if (kind === 'failed') {
    const note = document.createElement('p');
    note.className = 'study';
    note.textContent = frame.title;
    frame.replaceWith(note);
  } else if (Number.isFinite(height) && height > 0)
    frame.style.height = Math.min(Math.ceil(height), 8192) + 'px';
});
