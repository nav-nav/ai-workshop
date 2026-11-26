// Scan an organization and verify the grouped layout.
// Covers: spec/web.md "Organization or user".
import type { QAScript } from '../run.ts';

export default {
  name: 'scan-organization',
  description: 'Scan an organization URL → owner header with counts, each repository grouped with its skills',
  steps: async ({ page, pause, expect }) => {
    await page.locator('#repo-url').pressSequentially('https://github.com/Kotlin', { delay: 40 });
    await page.getByRole('button', { name: 'Scan' }).click();
    await page.locator('#status.loading').waitFor({ timeout: 2000 });

    // Wait for the owner header to appear.
    await page.locator('.repo-header h2 a[href="https://github.com/Kotlin"]').waitFor({ timeout: 15000 });
    await pause(500);

    const statusText = await page.locator('#status').textContent();
    expect(!statusText?.trim(), 'status is empty after a successful organization scan');

    // Owner header: "Kotlin" linked, with repository and skill counts.
    const headerText = await page.locator('.repo-header').first().textContent();
    expect(!!headerText?.includes('Kotlin'), 'owner name is shown');
    expect(!!headerText?.includes('4 repositories'), 'repository count is shown');
    expect(!!headerText?.includes('30 skills'), 'total skill count is shown');

    // Each repository is a group with its own header.
    const groups = await page.locator('.repo-group').count();
    expect(groups === 4, `expected 4 repository groups, got ${groups}`);

    const firstGroupHeader = await page.locator('.repo-group .repo-header').first().textContent();
    expect(!!firstGroupHeader?.includes('Kotlin/'), 'each group shows the repository name');

    // Cards exist in every group.
    const totalCards = await page.locator('.skill-card').count();
    expect(totalCards === 30, `expected 30 skill cards across all groups, got ${totalCards}`);

    expect(await page.locator('#filter').isVisible(), 'filter is visible');
    await pause(1000);
  },
} satisfies QAScript;
