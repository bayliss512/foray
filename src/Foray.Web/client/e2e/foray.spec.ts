import { expect, test, type Page } from '@playwright/test';

const shots = '../../../docs/screenshots';

/** Fail on any console error or uncaught exception, whatever else the test checks. */
test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  (page as Page & { problems?: string[] }).problems = problems;
});
test.afterEach(async ({ page }) => expect((page as Page & { problems?: string[] }).problems).toEqual([]));

const heading = (page: Page) => page.locator('#results h2');
const settled = (page: Page) => expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false');
const draw = (page: Page) => page.waitForTimeout(3500);

test('opens on a finished example loop', async ({ page }, info) => {
  await page.goto('/');
  await expect(heading(page)).toHaveText(/mi berry loop/);
  await expect(page.locator('.spots li').first()).toBeVisible();
  await expect(page.getByText('Never eat anything')).toBeAttached();
  await expect(page.getByText('Check the land manager')).toBeAttached();
  await draw(page);
  await page.screenshot({ path: `${shots}/${info.project.name}-berries.png` });
});

test('changes mode, distance and route', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await page.getByRole('radio', { name: 'Mushrooms' }).check();
  await expect(heading(page)).toHaveText(/mushroom/);
  await page.getByRole('slider', { name: 'Distance' }).fill('6');
  await expect(heading(page)).toHaveText(/^(5\.[4-9]|6\.[0-6]) mi/);
  await page.getByRole('button', { name: /Option 2/ }).click();
  await expect(page.getByRole('button', { name: /Option 2/ })).toHaveAttribute('aria-pressed', 'true');
  expect(page.url()).toContain('route=2');
  await page.getByRole('radio', { name: 'Scenic' }).check();
  await expect(heading(page)).toHaveText(/scenic/);
  await expect(page.locator('.cautions')).toHaveCount(0);
});

test('the Start label leaves numbered spots readable', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await page.getByRole('radio', { name: 'Scenic' }).check();
  await expect(heading(page)).toHaveText(/scenic/);
  await draw(page);
  const label = (await page.locator('.pin span').boundingBox())!;
  for (const spot of await page.locator('.spot-pin').all()) {
    const b = (await spot.boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2;
    expect(x > label.x && x < label.x + label.width && y > label.y && y < label.y + label.height).toBe(false);
  }
});

test('searches by keyboard and shares the result', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  const box = page.getByRole('combobox', { name: 'Start from' });
  await box.fill('fontenelle fo');
  await expect(page.getByRole('option').first()).toContainText('Fontenelle Forest');
  await box.press('Enter');
  await expect(page.locator('.through')).toContainText('Fontenelle Forest');
  const before = await heading(page).textContent();
  await page.goto(page.url());
  await expect(heading(page)).toHaveText(before!);
  await expect(box).toHaveValue('Fontenelle Forest');
  await box.fill('zzzz');
  await expect(page.getByText('No match.')).toBeVisible();
  await box.press('Escape');
  await expect(box).toHaveValue('Fontenelle Forest');
});

test('starts from a tap on the map', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await draw(page);
  const map = (await page.locator('#map').boundingBox())!;
  const answer = page.waitForResponse('**/api/loops');
  await page.mouse.click(map.x + map.width * 0.3, map.y + map.height * 0.25);
  await answer;
  await settled(page);
  await expect(page.getByRole('combobox')).toHaveValue('Chosen spot on the map');
});

test('picks spots from the list and the map', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await page.locator('.spots li button').nth(1).click();
  await expect(page.locator('.spots li').nth(1)).toHaveClass(/active/);
  await expect(page.locator('.spot-pin.active')).toHaveText('2');
});

test('downloads a GPX file', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download GPX' }).click();
  expect((await download).suggestedFilename()).toBe('foray-berries-4mi.gpx');
});

test('explains itself when there is no route', async ({ page }) => {
  await page.goto('/?at=40.81,-96.70&mi=4&find=scenic');
  await expect(heading(page)).toHaveText('Off the edge of the map');
  await page.locator('.suggestions button').first().click();
  await expect(heading(page)).toHaveText(/scenic loop/);
});

test('admits when there is nothing to forage', async ({ page }) => {
  await page.goto('/?at=41.2587,-95.9378&mi=2&find=mushrooms');
  await expect(page.locator('.note')).toContainText('on public land');
  await expect(page.locator('.suggestions button')).toHaveCount(3);
});

test('recovers when the server is unreachable', async ({ page }) => {
  await page.route('**/api/loops', (r) => r.abort());
  await page.goto('/');
  await expect(heading(page)).toHaveText("Can't connect");
  await page.unroute('**/api/loops');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(heading(page)).toHaveText(/berry loop/);
});

test('handles location being turned off', async ({ page, context }) => {
  await context.clearPermissions();
  await page.goto('/');
  await settled(page);
  await page.getByRole('button', { name: 'Start from my location' }).click();
  await expect(page.locator('.start-message')).toContainText('Search or tap the map instead.', { timeout: 15_000 });
});

test('looks right in the other mode and theme', async ({ page }, info) => {
  await page.goto('/?at=41.1828,-95.8960&mi=4&find=mushrooms&from=Fontenelle+Forest');
  await settled(page);
  await draw(page);
  await page.screenshot({ path: `${shots}/${info.project.name}-mushrooms.png` });
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await draw(page);
  await page.screenshot({ path: `${shots}/${info.project.name}-dark.png` });
});

test('never scrolls sideways', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  const spill = await page.evaluate(() => [document.documentElement, document.querySelector('#sheet-body')!].map((n) => n.scrollWidth - n.clientWidth));
  expect(spill).toEqual([0, 0]);
});

test('the phone panel slides away and back', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await page.goto('/');
  await settled(page);
  const tall = (await page.locator('#map').boundingBox())!.height;
  await page.getByRole('button', { name: 'Show more map' }).click();
  await expect.poll(async () => (await page.locator('#map').boundingBox())!.height).toBeGreaterThan(tall + 200);
  await page.getByRole('button', { name: 'Show the plan' }).click();
  await expect.poll(async () => (await page.locator('#map').boundingBox())!.height).toBe(tall);
});
