import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

// Real detector and recognition models plus the simulated registration
// service. The NASA portrait (Eileen Collins) is not in the STS-31 crew photo,
// so registering her must not unblur the crew.
const status = (page: Page) => page.getByRole('status');
const peopleTab = (page: Page) => page.getByRole('button', { name: /Registered people/ });

async function requestRegistration(page: Page, name = 'Eileen') {
  await page.goto('/');
  await peopleTab(page).click();
  await page.getByLabel('Name').fill(name);
  await page.getByTestId('enroll-input').setInputFiles('tests/fixtures/astronaut.png');
  await expect(page.getByText(/Face samples \(1/)).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Request consent' }).click();
  await expect(status(page)).toContainText(`Send ${name} their consent link`);
  await expect(page.getByTestId(`status-${name}`)).toHaveText('Waiting for approval');
  return page.getByLabel(`Consent link for ${name}`).inputValue();
}

async function portraitStatus(page: Page, expected: string) {
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  await page.getByTestId('image-input').setInputFiles('tests/fixtures/astronaut.png');
  await expect(status(page)).toContainText(expected);
}

test('a person approves, stays visible, and later revokes independently', async ({ page, context }, testInfo) => {
  test.setTimeout(120000);
  const external: string[] = [];
  context.on('request', request => { const url = new URL(request.url()); if (!['blob:', 'data:'].includes(url.protocol) && !url.hostname.match(/^(127\.0\.0\.1|localhost)$/)) external.push(request.url()); });

  await page.goto('/');
  await peopleTab(page).click();
  await page.getByTestId('enroll-input').setInputFiles('tests/fixtures/crew.png');
  await expect(page.getByRole('alert')).toContainText('More than one face');
  const link = await requestRegistration(page);

  // Pending registrations are never exempted.
  await portraitStatus(page, '1 face blurred');

  const consent = await context.newPage();
  await consent.goto(link);
  await expect(consent.getByTestId('registration-status')).toHaveText('Waiting for your decision');
  await consent.getByRole('button', { name: /Approve/ }).click();
  await expect(consent.getByTestId('registration-status')).toContainText('Active');
  expect(consent.url()).toContain('revoke=');
  expect(consent.url()).not.toContain('approve=');

  // The service holds no name and no face data.
  const stored = await readFile('.data/registrations.json', 'utf8');
  expect(stored).not.toContain('Eileen');
  expect(stored).not.toMatch(/embedding/i);

  await peopleTab(page).click();
  await expect(page.getByTestId('status-Eileen')).toHaveText('Approved', { timeout: 15000 });
  await portraitStatus(page, '0 faces blurred · visible: Eileen');
  const pending = page.waitForEvent('download'); await page.getByRole('link', { name: 'Download PNG' }).click();
  const path = testInfo.outputPath('registered.png'); await (await pending).saveAs(path);
  const output = await sharp(path).ensureAlpha().raw().toBuffer();
  const original = await sharp('tests/fixtures/astronaut.png').ensureAlpha().raw().toBuffer();
  let difference = 0, pixels = 0;
  for (let y = 80; y < 170; y++) for (let x = 185; x < 265; x++) { const offset = (y * 512 + x) * 4; difference += Math.abs(original[offset] - output[offset]); pixels++; }
  expect(difference / pixels).toBeLessThan(2);

  await page.getByTestId('image-input').setInputFiles('tests/fixtures/crew.png');
  await expect(status(page)).toContainText('5 faces blurred');
  await expect(status(page)).not.toContainText('visible');

  // Revocation from the person's own page, without the wearer's involvement.
  await consent.getByRole('button', { name: 'Revoke my registration' }).click();
  await expect(consent.getByTestId('registration-status')).toContainText('Ended');
  await peopleTab(page).click();
  await expect(page.getByRole('button', { name: 'Registered people (0)' })).toBeVisible({ timeout: 15000 });
  await expect(status(page)).toContainText('Eileen’s registration ended');
  await portraitStatus(page, '1 face blurred');
  expect(external).toEqual([]);
});

test('a declined registration is deleted from the wearer device', async ({ page, context }) => {
  test.setTimeout(120000);
  const link = await requestRegistration(page);
  const consent = await context.newPage();
  await consent.goto(link);
  await consent.getByRole('button', { name: 'Decline' }).click();
  await expect(consent.getByTestId('registration-status')).toContainText('Ended');
  await expect(page.getByRole('button', { name: 'Registered people (0)' })).toBeVisible({ timeout: 15000 });
});

test('the wearer can withdraw a registration, and it persists across reloads until then', async ({ page, context }) => {
  test.setTimeout(120000);
  const link = await requestRegistration(page);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Registered people (1)' })).toBeVisible();
  await peopleTab(page).click();
  await page.getByRole('button', { name: 'Remove Eileen' }).click();
  await expect(status(page)).toContainText('Eileen was removed');
  const consent = await context.newPage();
  await consent.goto(link);
  await expect(consent.getByTestId('registration-status')).toContainText('Ended');
  await expect(consent.getByRole('button', { name: /Approve/ })).toHaveCount(0);
});
