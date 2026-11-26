// Scan a repository with no SKILL.md files.
// Covers: spec/web.md "Output" (no skills → empty message, filter hidden).
import type { QAScript } from '../run.ts';

export default {
  name: 'no-skills',
  description: 'Scan a repository with no skills → empty message, filter stays hidden',
  steps: async ({ page, pause, expect }) => {
    await page.locator('#repo-url').pressSequentially('https://github.com/JetBrains/android', { delay: 40 });
    await page.getByRole('button', { name: 'Scan' }).click();
    await page.locator('#status.loading').waitFor({ timeout: 2000 });

    // Wait for the scan to finish: status clears or an error appears.
    await page.waitForFunction(() => {
      const s = document.getElementById('status');
      return s && s.className !== 'status loading';
    }, { timeout: 10000 });
    await pause(500);

    const cards = await page.locator('.skill-card').count();
    expect(cards === 0, `expected 0 skill cards, got ${cards}`);

    expect(await page.locator('#filter').isHidden(), 'filter is hidden when there are no skills');

    const resultsText = await page.locator('#results').textContent();
    expect(!!resultsText?.includes('No SKILL.md files found'), 'empty message is shown');
    await pause(500);
  },
} satisfies QAScript;
