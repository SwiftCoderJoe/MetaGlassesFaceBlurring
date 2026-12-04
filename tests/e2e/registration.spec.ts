import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { BLURRED_PHOTO_DIFFERENCE, dataUrl, groupPath, MISSING_FACES, portraitPath, snapshotDifference, syntheticCamera } from './support';

// Real detector and recognition models plus the simulated registration
// service. The group photo must not contain the portrait's person, so
// registering the portrait must not unblur anyone in the group.
const NAME = 'Alex';
const status = (page: Page) => page.getByRole('status');
const peopleTab = (page: Page) => page.getByRole('button', { name: /Registered people/ });

test.beforeEach(async ({ page }) => {
  test.skip(!portraitPath || !groupPath, MISSING_FACES);
  await syntheticCamera(page, { wide: true, images: { portrait: dataUrl(portraitPath!), group: dataUrl(groupPath!) }, initialImage: 'portrait' });
});

async function requestRegistration(page: Page, name = NAME) {
  await page.goto('/');
  await peopleTab(page).click();
  await page.getByLabel('Name').fill(name);
  await page.getByTestId('enroll-input').setInputFiles(portraitPath!);
  await expect(page.getByText(/Face samples \(1/)).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Request consent' }).click();
  await expect(status(page)).toContainText(`Send ${name} their consent link`);
  await expect(page.getByTestId(`status-${name}`)).toHaveText('Waiting for approval');
  return page.getByLabel(`Consent link for ${name}`).inputValue();
}

// Shows the portrait on the synthetic live camera and checks whether it is exempted.
async function startPortraitCamera(page: Page, visible: boolean) {
  await page.evaluate(() => { window.cameraTest.image = 'portrait'; });
  await page.getByRole('button', { name: 'Live camera' }).click();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(status(page)).toContainText('1 face detected', { timeout: 60000 });
  if (visible) await expect(status(page)).toContainText(`visible: ${NAME}`);
  else await expect(status(page)).not.toContainText('visible');
}

test('a person approves, stays visible, and later revokes independently', async ({ page, context }) => {
  test.setTimeout(180000);
  const external: string[] = [];
  context.on('request', request => { const url = new URL(request.url()); if (!['blob:', 'data:'].includes(url.protocol) && !url.hostname.match(/^(127\.0\.0\.1|localhost)$/)) external.push(request.url()); });

  await page.goto('/');
  await peopleTab(page).click();
  await page.getByTestId('enroll-input').setInputFiles(groupPath!);
  await expect(page.getByRole('alert')).toContainText('More than one face');
  const link = await requestRegistration(page);

  // Pending registrations are never exempted.
  await startPortraitCamera(page, false);

  const consent = await context.newPage();
  await consent.goto(link);
  await expect(consent.getByTestId('registration-status')).toHaveText('Waiting for your decision');
  await consent.getByRole('button', { name: /Approve/ }).click();
  await expect(consent.getByTestId('registration-status')).toContainText('Active');
  expect(consent.url()).toContain('revoke=');
  expect(consent.url()).not.toContain('approve=');

  // The service holds no name and no face data.
  const stored = await readFile('.data/registrations.json', 'utf8');
  expect(stored).not.toContain(NAME);
  expect(stored).not.toMatch(/embedding/i);

  await peopleTab(page).click();
  await expect(page.getByTestId(`status-${NAME}`)).toHaveText('Approved', { timeout: 15000 });
  await startPortraitCamera(page, true);
  await page.getByRole('button', { name: 'Take snapshot' }).click();
  await expect(page.getByRole('link', { name: 'Download PNG' })).toBeVisible();
  expect((await snapshotDifference(page)).photo).toBeLessThan(0.5);

  // Other people stay blurred.
  await page.evaluate(() => { window.cameraTest.image = 'group'; });
  await expect(status(page)).toContainText(/([2-9]|\d\d+) faces detected/, { timeout: 30000 });
  await expect(status(page)).not.toContainText('visible');
  await page.getByRole('button', { name: 'Stop camera' }).click();

  // Revocation from the person's own page, without the wearer's involvement.
  await consent.getByRole('button', { name: 'Revoke my registration' }).click();
  await expect(consent.getByTestId('registration-status')).toContainText('Ended');
  await peopleTab(page).click();
  await expect(page.getByRole('button', { name: 'Registered people (0)' })).toBeVisible({ timeout: 15000 });
  await expect(status(page)).toContainText(`${NAME}’s registration ended`);
  await startPortraitCamera(page, false);
  await page.getByRole('button', { name: 'Take snapshot' }).click();
  await expect(page.getByRole('link', { name: 'Download PNG' })).toBeVisible();
  expect((await snapshotDifference(page)).photo).toBeGreaterThan(BLURRED_PHOTO_DIFFERENCE);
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
  await page.getByRole('button', { name: `Remove ${NAME}` }).click();
  await expect(status(page)).toContainText(`${NAME} was removed`);
  const consent = await context.newPage();
  await consent.goto(link);
  await expect(consent.getByTestId('registration-status')).toContainText('Ended');
  await expect(consent.getByRole('button', { name: /Approve/ })).toHaveCount(0);
});

test('camera enrollment captures a single-face sample from a 16:9 stream', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/');
  await peopleTab(page).click();
  await page.getByLabel('Name').fill(NAME);
  await page.getByRole('button', { name: 'Use camera' }).click();
  await expect(page.getByRole('button', { name: 'Capture sample' })).toBeVisible();
  await page.getByRole('button', { name: 'Capture sample' }).click();
  await expect(page.getByText(/Face samples \(1/)).toBeVisible({ timeout: 60000 });
  await expect(page.getByRole('alert')).toHaveCount(0);

  // A frame with several people is rejected as a sample.
  await page.evaluate(() => { window.cameraTest.image = 'group'; });
  await page.getByRole('button', { name: 'Capture sample' }).click();
  await expect(page.getByRole('alert')).toContainText('More than one face', { timeout: 60000 });

  await page.getByRole('button', { name: 'Request consent' }).click();
  await expect(status(page)).toContainText(`Send ${NAME} their consent link`);
  await expect(page.getByTestId(`status-${NAME}`)).toHaveText('Waiting for approval');
});
