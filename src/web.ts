import { createBrowserBackend, type WebOwnerResult, type WebScanResult, type WebSkill } from './browser.ts';

const backend = createBrowserBackend();

const form = document.getElementById('scan-form') as HTMLFormElement;
const input = document.getElementById('repo-url') as HTMLInputElement;
const filter = document.getElementById('filter') as HTMLInputElement;
const status = document.getElementById('status') as HTMLElement;
const results = document.getElementById('results') as HTMLElement;
const detailPanel = document.getElementById('detail-panel') as HTMLElement;

/**
 * Counts the scans pressed. A scan's answer is shown only if no newer scan was pressed since: one
 * that answers late (a double-click, a slow repository, a corrected URL) is dropped (issue #35).
 */
let scans = 0;

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = input.value.trim();
  if (!url) return;
  const scanned = ++scans;

  status.textContent = 'Scanning…';
  status.className = 'status loading';
  results.innerHTML = '';
  detailPanel.innerHTML = '';
  detailPanel.hidden = true;
  filter.value = '';
  filter.hidden = true;

  try {
    const result = await backend.scan(url);
    if (scanned !== scans) return;
    status.textContent = '';
    status.className = 'status';
    render(result);
  } catch (error) {
    if (scanned !== scans) return;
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
  // An owner's scan: a repository without a matching skill is hidden with its cards.
  const groups = results.querySelectorAll('.repo-group') as NodeListOf<HTMLElement>;
  for (const group of groups) {
    const groupCards = [...(group.querySelectorAll('.skill-card') as NodeListOf<HTMLElement>)];
    group.hidden = !!query && groupCards.every((card) => card.hidden);
  }
});

function render(result: WebScanResult | WebOwnerResult) {
  if ('owner' in result) return renderOwner(result);
  if (renderRepository(results, result, 'h2') > 0) filter.hidden = false;
}

/** The owner, then each of its repositories with skills, as a group the filter can hide. */
function renderOwner(result: WebOwnerResult) {
  const repositories = result.repositories.length;
  const skills = result.repositories.reduce((sum, repository) => sum + repository.skills.length, 0);
  const header = document.createElement('div');
  header.className = 'repo-header';
  header.innerHTML = `<h2><a href="${esc(result.owner.url)}" target="_blank" rel="noopener">${esc(result.owner.login)}</a></h2>
    <span class="skill-count">${count(repositories, 'repository', 'repositories')} · ${count(skills, 'skill', 'skills')}</span>`;
  results.appendChild(header);
  renderWarnings(results, result.warnings);

  if (repositories === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    const whose = result.owner.type === 'Organization' ? "this organization's" : "this user's";
    empty.textContent = `No SKILL.md files found in ${whose} repositories.`;
    results.appendChild(empty);
    return;
  }

  for (const repository of result.repositories) {
    const group = document.createElement('section');
    group.className = 'repo-group';
    renderRepository(group, repository, 'h3');
    results.appendChild(group);
  }
  if (skills > 0) filter.hidden = false;
}

/** One repository's header, warnings and skill cards; returns how many skills it has. */
function renderRepository(container: HTMLElement, result: WebScanResult, heading: 'h2' | 'h3'): number {
  const header = document.createElement('div');
  header.className = 'repo-header';
  const skills = result.skills.length;
  header.innerHTML = `<${heading}><a href="${esc(result.repository.url)}" target="_blank" rel="noopener">${esc(result.repository.id)}</a></${heading}>
    <span class="skill-count">${count(skills, 'skill', 'skills')}</span>`;
  container.appendChild(header);
  renderWarnings(container, result.warnings);

  if (skills === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'No SKILL.md files found in this repository.';
    container.appendChild(empty);
    return 0;
  }

  const list = document.createElement('div');
  list.className = 'skills';
  for (const skill of result.skills) {
    // A button, so the card can be focused and activated with Enter or Space, not only clicked.
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'skill-card';
    card.dataset.name = skill.name.toLowerCase();
    card.dataset.description = (skill.description ?? '').toLowerCase();
    card.innerHTML = `<strong>${esc(skill.name)}</strong>${skill.description ? ` — ${esc(skill.description)}` : ''}`;
    card.addEventListener('click', () => selectSkill(card, skill));
    list.appendChild(card);
  }
  container.appendChild(list);
  return skills;
}

function selectSkill(card: HTMLElement, skill: WebSkill) {
  const previous = results.querySelector('.skill-card.selected') as HTMLElement | null;
  if (previous) previous.className = 'skill-card';
  card.className = 'skill-card selected';

  detailPanel.hidden = false;
  detailPanel.innerHTML = '';

  const name = document.createElement('div');
  name.className = 'detail-name';
  name.textContent = skill.name;
  detailPanel.appendChild(name);

  if (skill.description) {
    const desc = document.createElement('div');
    desc.className = 'detail-description';
    desc.textContent = skill.description;
    detailPanel.appendChild(desc);
  }

  const meta = document.createElement('div');
  meta.className = 'detail-meta';
  meta.innerHTML = `<a href="${esc(skill.link)}" target="_blank" rel="noopener">${esc(skill.path)}</a>`;
  if (skill.copies.length > 0) {
    meta.innerHTML += `<br><span class="copies">also in ${skill.copies.map(esc).join(', ')}</span>`;
  }
  detailPanel.appendChild(meta);

  if (skill.body) {
    const body = document.createElement('pre');
    body.className = 'detail-body';
    body.textContent = skill.body;
    detailPanel.appendChild(body);
  }
}

function renderWarnings(container: HTMLElement, warnings: string[]) {
  if (warnings.length === 0) return;
  const element = document.createElement('div');
  element.className = 'warnings';
  for (const w of warnings) {
    const p = document.createElement('p');
    p.textContent = `⚠ ${w}`;
    element.appendChild(p);
  }
  container.appendChild(element);
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function esc(text: string): string {
  const div = document.createElement('span');
  div.textContent = text;
  return div.innerHTML;
}
