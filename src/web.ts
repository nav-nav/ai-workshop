import { createBrowserBackend, type WebScanResult } from './browser.ts';

const backend = createBrowserBackend();

const form = document.getElementById('scan-form') as HTMLFormElement;
const input = document.getElementById('repo-url') as HTMLInputElement;
const filter = document.getElementById('filter') as HTMLInputElement;
const status = document.getElementById('status') as HTMLElement;
const results = document.getElementById('results') as HTMLElement;

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = input.value.trim();
  if (!url) return;

  status.textContent = 'Scanning…';
  status.className = 'status loading';
  results.innerHTML = '';
  filter.value = '';
  filter.hidden = true;

  try {
    const result = await backend.scan(url);
    status.textContent = '';
    status.className = 'status';
    render(result);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
    status.className = 'status error';
  }
});

filter.addEventListener('input', () => {
  const query = filter.value.toLowerCase();
  const cards = results.querySelectorAll('.skill-card') as NodeListOf<HTMLElement>;
  for (const card of cards) {
    const name = card.dataset.name ?? '';
    const description = card.dataset.description ?? '';
    card.hidden = !!query && !name.includes(query) && !description.includes(query);
  }
});

function render(result: WebScanResult) {
  const header = document.createElement('div');
  header.className = 'repo-header';
  const count = result.skills.length;
  header.innerHTML = `<h2><a href="${esc(result.repository.url)}" target="_blank" rel="noopener">${esc(result.repository.id)}</a></h2>
    <span class="skill-count">${count} ${count === 1 ? 'skill' : 'skills'}</span>`;
  results.appendChild(header);

  if (result.warnings.length > 0) {
    const warnings = document.createElement('div');
    warnings.className = 'warnings';
    for (const w of result.warnings) {
      const p = document.createElement('p');
      p.textContent = `⚠ ${w}`;
      warnings.appendChild(p);
    }
    results.appendChild(warnings);
  }

  if (count === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'No SKILL.md files found in this repository.';
    results.appendChild(empty);
    return;
  }

  filter.hidden = false;

  const list = document.createElement('div');
  list.className = 'skills';
  for (const skill of result.skills) {
    const card = document.createElement('details') as HTMLDetailsElement;
    card.className = 'skill-card';
    card.dataset.name = skill.name.toLowerCase();
    card.dataset.description = (skill.description ?? '').toLowerCase();
    const summary = document.createElement('summary');
    summary.innerHTML = `<strong>${esc(skill.name)}</strong>${skill.description ? ` — ${esc(skill.description)}` : ''}`;
    card.appendChild(summary);

    const meta = document.createElement('div');
    meta.className = 'skill-meta';
    meta.innerHTML = `<a href="${esc(skill.link)}" target="_blank" rel="noopener">${esc(skill.path)}</a>`;
    if (skill.copies.length > 0) {
      meta.innerHTML += `<br><span class="copies">also in ${skill.copies.map(esc).join(', ')}</span>`;
    }
    card.appendChild(meta);

    if (skill.body) {
      const body = document.createElement('pre');
      body.className = 'skill-body';
      body.textContent = skill.body;
      card.appendChild(body);
    }

    list.appendChild(card);
  }
  results.appendChild(list);
}

function esc(text: string): string {
  const div = document.createElement('span');
  div.textContent = text;
  return div.innerHTML;
}
