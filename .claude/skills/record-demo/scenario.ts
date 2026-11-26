// The default demo: scan a recorded repository, filter the skills, open one.
import type { Scenario } from './record.ts';

const scenario: Scenario = async ({ page, pause }) => {
  await pause();
  await page.locator('#repo-url').pressSequentially('https://github.com/JetBrains/koog', { delay: 40 });
  await pause(400);
  await page.getByRole('button', { name: 'Scan' }).click();
  await page.locator('.skill-card').first().waitFor();
  await pause(1500);

  await page.locator('#filter').pressSequentially('java', { delay: 80 });
  await pause(1500);
  await page.locator('#filter').fill('');
  await pause();

  await page.locator('.skill-card summary').first().click();
  await pause(2000);
};

export default scenario;
