// Scan a repository and verify skills are displayed in collapsible cards.
// Covers: spec/web.md "Input", "Output" (name, description, link, body in a card).
import type { QAScript } from '../run.ts';

export default {
  name: 'scan-repository',
  description: 'Scan a repository URL → skills shown in collapsible cards with name, description, link and body',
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

    // Each card has a summary with the skill name.
    const firstName = await page.locator('.skill-card summary strong').first().textContent();
    expect(!!firstName, 'the first card shows a skill name');

    // Open a card: the body and the link appear.
    await page.locator('.skill-card summary').first().click();
    await pause(500);
    expect(await page.locator('.skill-card[open] .skill-body').first().isVisible(), 'opening a card shows the skill body');
    expect(await page.locator('.skill-card[open] .skill-meta a').first().isVisible(), 'the card shows a link');
    await pause(1000);
  },
} satisfies QAScript;
