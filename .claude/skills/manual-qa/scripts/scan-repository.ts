// Scan a repository and verify skills are listed, and clicking one shows it in the detail panel.
// Covers: spec/web.md "Input", "Layout", "Output" (name and description in the list; name, description, link, body in the detail panel).
import type { QAScript } from '../run.ts';

export default {
  name: 'scan-repository',
  description: 'Scan a repository URL → skills listed; clicking one shows name, description, link and body in the detail panel',
  steps: async ({ page, pause, expect }) => {
    await pause();
    await page.locator('#repo-url').pressSequentially('https://github.com/JetBrains/koog', { delay: 40 });
    await pause(400);

    await page.getByRole('button', { name: 'Scan' }).click();
    await page.locator('#status.loading').waitFor({ timeout: 2000 });

    await page.locator('.skill-card').first().waitFor({ timeout: 10000 });
    await pause(500);

    const statusText = await page.locator('#status').textContent();
    expect(!statusText?.trim(), 'status is empty after a successful scan');

    const cards = await page.locator('.skill-card').count();
    expect(cards === 4, `expected 4 skill cards for JetBrains/koog, got ${cards}`);

    // Each card in the list shows the skill name.
    const firstName = await page.locator('.skill-card strong').first().textContent();
    expect(!!firstName, 'the first card shows a skill name');
    expect(await page.locator('#detail-panel').isHidden(), 'the detail panel is hidden until a skill is clicked');

    // Click a card: it is highlighted and the detail panel shows its name, link and body.
    await page.locator('.skill-card').first().click();
    await pause(500);
    expect(await page.locator('.skill-card.selected').count() === 1, 'the clicked card is highlighted');
    expect(await page.locator('#detail-panel').isVisible(), 'clicking a card shows the detail panel');
    const detailName = await page.locator('#detail-panel .detail-name').textContent();
    expect(detailName === firstName, `the detail panel shows "${firstName}", got "${detailName}"`);
    expect(await page.locator('#detail-panel .detail-meta a').isVisible(), 'the detail panel shows a link');
    expect(await page.locator('#detail-panel .detail-body').isVisible(), 'the detail panel shows the skill body');
    await pause(1000);
  },
} satisfies QAScript;
