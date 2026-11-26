// Filter across an organization's repositories; a repository without a match is hidden.
// Covers: spec/web.md "Filter" for organizations.
import type { QAScript } from '../run.ts';

export default {
  name: 'filter-organization',
  description: 'Filter across repositories — non-matching cards and their empty repositories are hidden',
  steps: async ({ page, pause, expect }) => {
    await page.locator('#repo-url').pressSequentially('https://github.com/Kotlin', { delay: 40 });
    await page.getByRole('button', { name: 'Scan' }).click();
    await page.locator('.repo-group').first().waitFor({ timeout: 15000 });
    await pause(500);

    const filter = page.locator('#filter');
    await filter.pressSequentially('KDOC', { delay: 80 });
    await pause(1000);

    // Only cards matching "kdoc" (case-insensitive) in name or description remain.
    const visibleCards = await page.locator('.skill-card:not([hidden])').count();
    expect(visibleCards === 3, `expected 3 cards matching "KDOC", got ${visibleCards}`);

    // Repositories without a match are hidden.
    const hiddenGroups = await page.locator('.repo-group[hidden]').count();
    expect(hiddenGroups === 2, `expected 2 hidden repository groups, got ${hiddenGroups}`);

    // Clear: all 30 cards and all 4 groups return.
    await filter.fill('');
    await filter.dispatchEvent('input');
    await pause(500);

    const restoredCards = await page.locator('.skill-card:not([hidden])').count();
    expect(restoredCards === 30, `expected 30 cards after clearing, got ${restoredCards}`);

    const restoredGroups = await page.locator('.repo-group:not([hidden])').count();
    expect(restoredGroups === 4, `expected 4 visible groups after clearing, got ${restoredGroups}`);
    await pause(500);
  },
} satisfies QAScript;
