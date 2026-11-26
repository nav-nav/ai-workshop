import { createBrowserBackend, isOrganizationUrl, type WebOrganizationScanResult, type WebScanResult, type WebSkill } from './browser.ts';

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
    const result = isOrganizationUrl(url) ? await backend.scanOrganization(url) : await backend.scan(url);
    status.textContent = '';
    status.className = 'status';
    if ('organization' in result) renderOrganization(result);
    else render(result);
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
  const count = result.skills.length;
  results.appendChild(header('h2', result.repository.url, result.repository.id, plural(count, 'skill', 'skills')));
  renderWarnings(result.warnings);

  if (count === 0) {
    renderEmpty('No SKILL.md files found in this repository.');
    return;
  }

  filter.hidden = false;
  results.appendChild(skillList(result.skills));
}

/** The organization, then each of its repositories with skills: a header and its cards. */
function renderOrganization(result: WebOrganizationScanResult) {
  const count = result.repositories.reduce((sum, repository) => sum + repository.skills.length, 0);
  const summary = `${plural(count, 'skill', 'skills')} in ${plural(result.repositories.length, 'repository', 'repositories')}`;
  results.appendChild(header('h2', result.organization.url, result.organization.id, summary));
  // The repositories' warnings are in the organization's, each with its repository's id.
  renderWarnings(result.warnings);

  if (count === 0) {
    renderEmpty("No SKILL.md files found in this organization's repositories.");
    return;
  }

  filter.hidden = false;
  for (const repository of result.repositories) {
    const sub = header('h3', repository.repository.url, repository.repository.id, plural(repository.skills.length, 'skill', 'skills'));
    sub.className = 'repo-header repository';
    results.appendChild(sub);
    results.appendChild(skillList(repository.skills));
  }
}

function header(tag: 'h2' | 'h3', url: string, title: string, count: string): HTMLElement {
  const header = document.createElement('div');
  header.className = 'repo-header';
  header.innerHTML = `<${tag}><a href="${esc(url)}" target="_blank" rel="noopener">${esc(title)}</a></${tag}>
    <span class="skill-count">${esc(count)}</span>`;
  return header;
}

function renderWarnings(list: string[]) {
  if (list.length === 0) return;
  const warnings = document.createElement('div');
  warnings.className = 'warnings';
  for (const w of list) {
    const p = document.createElement('p');
    p.textContent = `⚠ ${w}`;
    warnings.appendChild(p);
  }
  results.appendChild(warnings);
}

function renderEmpty(text: string) {
  const empty = document.createElement('p');
  empty.className = 'empty';
  empty.textContent = text;
  results.appendChild(empty);
}

function skillList(skills: WebSkill[]): HTMLElement {
  const list = document.createElement('div');
  list.className = 'skills';
  for (const skill of skills) {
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
  return list;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function esc(text: string): string {
  const div = document.createElement('span');
  div.textContent = text;
  return div.innerHTML;
}
