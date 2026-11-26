// Filter skills by name and description; clearing restores all cards.
// Covers: spec/web.md "Filter".
import type { QAScript } from '../run.ts';

export default {
  name: 'filter-skills',
  description: 'Filter field appears after scan, filters cards by name/description, clearing restores all',
  steps: async ({ page, pause, expect }) => {
    await page.locator('#repo-url').pressSequentially('https://github.com/JetBrains/koog', { delay: 40 });
    await page.getByRole('button', { name: 'Scan' }).click();
    await page.locator('.skill-card').first().waitFor({ timeout: 10000 });
    await pause(500);

    const filter = page.locator('#filter');
    expect(await filter.isVisible(), 'filter field is visible after a scan with skills');

    const totalCards = await page.evaluate(() =>
      document.querySelectorAll('.skill-card').length);

    // Filter by a term that matches some but not all.
    await filter.pressSequentially('java', { delay: 80 });
    await pause(1000);

    const visibleAfterFilter = await page.evaluate(() =>
      [...document.querySelectorAll('.skill-card')].filter((c) => !(c as HTMLElement).hidden).length);
    expect(visibleAfterFilter > 0, 'at least one card matches "java"');
    expect(visibleAfterFilter < totalCards, 'some cards are hidden by the filter');

    // Clear the filter: all cards return.
    await filter.fill('');
    await filter.dispatchEvent('input');
    await pause(500);

    const visibleAfterClear = await page.evaluate(() =>
      [...document.querySelectorAll('.skill-card')].filter((c) => !(c as HTMLElement).hidden).length);
    expect(visibleAfterClear === totalCards, `clearing restores all ${totalCards} cards, got ${visibleAfterClear}`);
    await pause(500);
  },
} satisfies QAScript;
