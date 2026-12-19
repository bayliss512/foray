import { expect, test, type Page } from '@playwright/test';

const shots = '../../../docs/screenshots';
const ZORINSKY = '/?at=41.2187,-96.1655&mi=4&find=berries&from=Zorinsky+Lake+Park';

const NEBRASKA = { lat: 41.25, lon: -96.15 };
/** Where the visitor's internet address says they are. Most tests need somewhere routes work. */
const from = (page: Page, at: { lat: number; lon: number } | null) => page.route('**/api/here', (r) => r.fulfill({ json: { at } }));

/** Fail on any console error or uncaught exception, whatever else the test checks. */
test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|tiles\.overturemaps\.org/.test(m.text())) problems.push(m.text()); });
  (page as Page & { problems?: string[] }).problems = problems;
  await from(page, NEBRASKA);
});
test.afterEach(async ({ page }) => expect((page as Page & { problems?: string[] }).problems).toEqual([]));

const heading = (page: Page) => page.locator('#results h3').first();
const tab = (page: Page, name: string) => page.locator(`[data-panel=${name}]`);
const draw = (page: Page) => page.waitForTimeout(4000);
async function open(page: Page, url = '/') {
  await page.goto(url);
  await expect(page.locator('#map')).toHaveAttribute('data-ready', 'true');
}
async function openRoute(page: Page, url = ZORINSKY) {
  await open(page, url);
  await expect(heading(page)).toHaveText(/mi (berry|mushroom|scenic) /);
}
/** With a route showing, the questions fold into one line. This opens them again. */
const change = (page: Page) => page.locator('#ask > summary').click();
/** A point on the map that no panel, bar or button covers. */
async function clear(page: Page, dx = 0, dy = 0) {
  const phone = page.viewportSize()!.width < 800;
  return phone ? { x: 200 + dx, y: 260 + dy } : { x: 880 + dx, y: 420 + dy };
}
async function menu(page: Page, item: string, dx = 0, dy = 0) {
  const { x, y } = await clear(page, dx, dy);
  await page.mouse.click(x, y, { button: 'right' });
  await page.getByRole('menuitem', { name: item }).click();
}

test('opens quietly: a map, no panel and no route', async ({ page }, info) => {
  await open(page);
  await expect(page.locator('#panel')).toBeHidden();
  await expect(page.locator('#trip-bar')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Mushrooms', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await draw(page);
  await page.screenshot({ path: `${shots}/${info.project.name}-map.png` });
});

/** The middle of the map, from the menu the keyboard opens there. */
async function center(page: Page) {
  await page.locator('.maplibregl-canvas').focus();
  await page.keyboard.press('Shift+F10');
  const at = (await page.getByRole('menu').getAttribute('aria-label'))!.split(', ').map(Number);
  await page.keyboard.press('Escape');
  return at;
}

test('opens near a visitor, wherever they are in the country', async ({ page }, info) => {
  await from(page, { lat: 47.6, lon: -122.3 });
  await open(page);
  await expect(page.locator('#welcome')).toContainText('Across the Pacific Northwest');
  await expect(page.locator('#welcome')).not.toContainText('Omaha');
  if (process.env.LOOK) { await draw(page); await page.screenshot({ path: `${process.env.LOOK}/seattle-${info.project.name}.png` }); }
  await page.keyboard.press('Escape');
  const [lat, lon] = await center(page);
  expect(Math.abs(lat - 47.6)).toBeLessThan(0.1);
  expect(Math.abs(lon + 122.3)).toBeLessThan(0.1);
  await tab(page, 'guide').click();
  await expect(page.getByRole('combobox', { name: 'Region' })).toHaveValue('northwest');
  await tab(page, 'plan').click();
  await expect(page.locator('#results')).toContainText('Choose where to start');
});

for (const [where, at] of [['unknown', null], ['abroad', { lat: 51.5, lon: -0.1 }]] as const)
  test(`opens on the whole country when the visitor is ${where}`, async ({ page }, info) => {
    await from(page, at);
    await open(page);
    await expect(page.locator('#welcome')).toContainText('United States');
    if (process.env.LOOK) { await draw(page); await page.screenshot({ path: `${process.env.LOOK}/${where}-${info.project.name}.png` }); }
    await page.keyboard.press('Escape');
    const [lat, lon] = await center(page);
    expect(lat).toBeGreaterThan(33);
    expect(lat).toBeLessThan(info.project.name === 'phone' ? 58 : 45);  // a tall screen also shows Canada
    expect(lon).toBeGreaterThan(-104);
    expect(lon).toBeLessThan(-88);
  });

test('prefers the device location when it is already allowed', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 35.6, longitude: -82.55 });
  await open(page);
  await page.keyboard.press('Escape');
  const [lat, lon] = await center(page);
  expect(Math.abs(lat - 35.6)).toBeLessThan(0.05);
  expect(Math.abs(lon + 82.55)).toBeLessThan(0.05);
});

test('says hello once, and never gets in the way', async ({ page }) => {
  await open(page);
  const hello = page.getByRole('region', { name: 'Find something wild' });
  await expect(hello).toBeVisible();
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 600 });  // a small phone or a short window
  const box = (await hello.boundingBox())!;
  expect(box.y).toBeGreaterThan(90);
  expect(box.y + box.height).toBeLessThan(600);
  await page.setViewportSize(size);
  const { x, y } = await clear(page);
  await page.mouse.click(x, y - 100);  // looking around the map doesn't lose it
  await expect(hello).toBeVisible();
  await hello.getByRole('button', { name: 'Close the welcome' }).click();
  await expect(hello).toBeHidden();
  await page.reload();
  await expect(page.locator('#map')).toHaveAttribute('data-ready', 'true');
  await expect(hello).toBeHidden();
  await page.evaluate(() => localStorage.removeItem('welcomed'));
  await page.reload();
  await page.getByRole('button', { name: 'Plan a walk' }).click();
  await expect(page.getByRole('slider', { name: 'Distance' })).toBeVisible();
  await expect(hello).toBeHidden();
});

test('says what is in season, or what comes next', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2026-12-16T12:00:00'));
  await open(page);
  await page.locator('#welcome').getByRole('button', { name: /^Oyster mushrooms/ }).click();
  await expect(page.locator('.species details[open] strong').first()).toHaveText('Oyster mushrooms');
  await expect(page.getByText('not enough to identify anything')).toBeAttached();
  await tab(page, 'plan').click();
  await expect(page.locator('#results .season')).toContainText('In season now, in December');
  if (process.env.LOOK) await page.screenshot({ path: `${process.env.LOOK}/season-${info.project.name}.png` });
  await page.getByRole('radio', { name: 'Berries' }).check({ force: true });
  await expect(page.locator('#results .season')).toContainText('Few berries and fruits are in season');
  await page.clock.setFixedTime(new Date('2027-02-10T12:00:00'));
  await page.evaluate(() => localStorage.removeItem('welcomed'));
  await page.goto('/');
  await expect(page.locator('#welcome .season')).toContainText(/Next up: .*, from (March|April)/);
});

test('a suggested start leads to a route, with the details folded away', async ({ page }, info) => {
  await open(page);
  await tab(page, 'plan').click();
  await page.getByRole('button', { name: 'Fontenelle Forest' }).click();
  await expect(heading(page)).toHaveText(/mi mushroom loop/);
  await expect(page.locator('#results').getByText('never eat anything')).toBeVisible();
  for (const section of await page.locator('#results .more').all()) await expect(section).not.toHaveAttribute('open');
  await draw(page);
  await page.screenshot({ path: `${shots}/${info.project.name}-route.png` });
  await page.locator('.spots summary').click();
  await page.locator('.spots li button').nth(1).click();
  await expect(page.locator('.spot-pin.active')).toHaveText('2');
});

test('changes what to look for, distance and route', async ({ page }) => {
  await openRoute(page);
  await change(page);
  await page.getByRole('radio', { name: 'Mushrooms' }).check({ force: true });
  await expect(heading(page)).toHaveText(/mushroom/);
  await page.getByRole('slider', { name: 'Distance' }).fill('6');
  await expect(heading(page)).toHaveText(/^(5\.[4-9]|6\.[0-6]) mi/);
  // On a phone the answer scrolls into view, and a click that lands mid-scroll can go nowhere; click again until it takes.
  await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false');
  const second = page.getByRole('button', { name: /Option 2/ });
  await expect(async () => {
    await second.click();
    await expect(second).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  expect(page.url()).toContain('route=2');
});

/** The welcome shows once, over the bottom of the map on a phone. These tests are about what's under it. */
const welcomed = (page: Page) => page.addInitScript(() => localStorage.setItem('welcomed', '1'));

test('shows where the visitor is when they ask', async ({ page }) => {
  await welcomed(page);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude: 41.2187, longitude: -96.1655 });
  await open(page);
  await expect(page.locator('.maplibregl-user-location-dot')).toHaveCount(0);
  await page.getByRole('button', { name: 'Find my location' }).click();
  await expect(page.locator('.maplibregl-user-location-dot')).toBeVisible();
});

test('says so when location is turned off', async ({ page }) => {
  await welcomed(page);
  await open(page);
  await page.getByRole('button', { name: 'Find my location' }).click();
  await expect(page.getByText('Location is turned off for this site.')).toBeVisible();
  await expect(page.locator('.maplibregl-user-location-dot')).toHaveCount(0);
  // Once blocked, the button looks unavailable but still says why when pressed.
  await page.locator('#toast').evaluate((t) => { (t as HTMLElement).hidden = true; });
  const blocked = page.getByRole('button', { name: 'Location not available' });
  await expect(blocked).toBeEnabled();
  await blocked.click();
  await expect(page.getByText('Location is turned off for this site.')).toBeVisible();
});

test('a click never moves a start that is already set', async ({ page }) => {
  await openRoute(page);
  await page.locator('#panel-close').click();
  await draw(page);
  const before = page.url(), { x, y } = await clear(page);
  await page.mouse.click(x, y);
  await page.waitForTimeout(800);
  expect(page.url()).toBe(before);
});

test('the route can be hidden, shown, cleared and brought back', async ({ page }) => {
  await openRoute(page);
  await page.locator('#panel-close').click();
  const bar = page.locator('#trip-bar');
  await bar.getByRole('button', { name: 'Hide' }).click();
  for (const gone of ['.spot-pin', '.start-pin']) await expect(page.locator(gone)).toHaveCount(0);
  await expect(bar).toBeHidden();
  await tab(page, 'plan').click();
  await expect(page.locator('.spot-pin').first()).toBeVisible();
  await page.locator('#panel-close').click();
  await bar.getByRole('button', { name: 'Clear' }).click();
  await expect(bar).toBeHidden();
  await expect(page.locator('.start-pin')).toHaveCount(0);
  expect(new URL(page.url()).search).toBe('');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.start-pin')).toHaveCount(1);
});

test('the map can be explored without the route tools', async ({ page }, info) => {
  const place = () => page.locator('.maplibregl-ctrl-scale').textContent();
  await openRoute(page);
  await page.getByRole('combobox', { name: 'Search the map' }).fill('asheville');
  await page.getByRole('option').first().click();
  await expect(page.locator('.card')).toContainText('Asheville');
  await page.locator('.card .maplibregl-popup-close-button').click();
  await page.locator('#panel-close').click();
  await draw(page);
  await expect(page.locator('#trip-bar')).toBeHidden();  // the route is a thousand miles away
  const { x, y } = await clear(page);
  await page.mouse.click(x, y, { button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Save a pin' })).toBeVisible();
  // Routes work everywhere now, so the start can move here, but nothing moves until asked.
  await expect(page.getByRole('menuitem', { name: 'Move the start here' })).toBeVisible();
  await page.keyboard.press('Escape');
  if (info.project.name === 'desktop') {
    const before = await place();
    await page.locator('#home').click();
    await draw(page);
    expect(await place()).toBe(before);  // Foray puts the route away but stays here
    await expect(page.locator('.start-pin')).toHaveCount(0);
    await page.mouse.click(x, y, { button: 'right' });
    const at = await page.getByRole('menu').getAttribute('aria-label');
    expect(Number(at!.split(', ')[1])).toBeGreaterThan(-84);
    await page.keyboard.press('Escape');
  }
  await tab(page, 'plan').click();
  await page.getByRole('button', { name: 'See on map' }).click();
  await draw(page);
  await expect(page.locator('.spot-pin').first()).toBeInViewport();
});

test('a plain click never starts a route, even with the planner open', async ({ page }) => {
  await open(page);
  await tab(page, 'plan').click();
  await draw(page);
  const { x, y } = await clear(page);
  await page.mouse.click(x, y);
  await page.waitForTimeout(500);
  await expect(page.locator('.start-pin')).toHaveCount(0);
  await page.getByRole('button', { name: 'Choose the start on the map' }).click();
  await page.mouse.click(x, y);
  await expect(page.locator('.start-pin')).toHaveCount(1);
});

test('right-click starts and shapes a route', async ({ page }) => {
  await openRoute(page);
  await page.locator('#panel-close').click();
  await draw(page);
  await menu(page, 'Pass through here');
  await expect(page).toHaveURL(/via=/);
  await expect(page.locator('#points li')).toHaveCount(1);
  await expect(page.locator('.trip-point.through')).toHaveCount(1);
  await page.locator('#panel-close').click();
  await menu(page, 'Avoid this area', 40, -60);
  await expect(page).toHaveURL(/avoid=/);
  await page.getByRole('button', { name: 'Remove: Pass through point 1' }).click();
  await expect(page).not.toHaveURL(/via=/);
  const before = page.url();
  await page.locator('#panel-close').click();
  await menu(page, 'Move the start here', -30, 20);
  await expect(page).not.toHaveURL(before);
  await expect(page.getByRole('combobox', { name: 'Start' })).toHaveValue('Chosen spot on the map');
});

test('the menu works from the keyboard', async ({ page }) => {
  await open(page);
  await page.locator('.maplibregl-canvas').focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Start a route here' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Save a pin' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('suggests somewhere to park', async ({ page }) => {
  await openRoute(page);
  await tab(page, 'plan').click();
  await tab(page, 'plan').click();
  await change(page);
  await page.getByRole('combobox', { name: 'Start' }).fill('zorinsky');
  await page.getByRole('option').first().click();
  await page.locator('#parking summary').click();
  await expect(page.locator('#parking-list li').first()).toBeVisible();
  await page.locator('#parking-list button').first().click();
  await expect(page.getByRole('combobox', { name: 'Start' })).not.toHaveValue('Zorinsky Lake Park');
});

test('saves pins for this browser, then to an account', async ({ page }, info) => {
  await open(page);
  await draw(page);
  await page.getByRole('button', { name: 'Just explore' }).click();
  await menu(page, 'Save a pin');
  await page.getByRole('textbox', { name: 'Name' }).fill('Oak ridge');
  await page.getByRole('button', { name: 'Save pin' }).click();
  await expect(page.locator('.my-pin')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.my-pin')).toHaveCount(1);

  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Username').fill(`walker-${info.project.name}`);
  await page.getByLabel('Password', { exact: false }).first().fill('only-for-tests-1');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('#account')).toHaveAttribute('aria-label', `Account: walker-${info.project.name}`);
  await expect(page.locator('.my-pin')).toHaveCount(1);

  await tab(page, 'pins').click();
  await page.getByRole('button', { name: 'Remove Oak ridge' }).click();
  await expect(page.locator('.my-pin')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.my-pin')).toHaveCount(1);
  await page.locator('#account').click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('.my-pin')).toHaveCount(0);
});

test('a saved pin points at the place it was saved', async ({ page }) => {
  await open(page);
  await draw(page);
  await page.getByRole('button', { name: 'Just explore' }).click();
  const { x, y } = await clear(page);
  await menu(page, 'Save a pin');
  await page.getByRole('textbox', { name: 'Name' }).fill('Oak ridge');
  await page.getByRole('button', { name: 'Save pin' }).click();
  const pin = page.locator('.my-pin');
  await expect(pin).toBeInViewport({ ratio: 1 });
  const tip = async () => { const b = (await pin.boundingBox())!; return [b.x + b.width / 2, b.y + b.height]; };
  await expect.poll(async () => Math.abs((await tip())[0] - x)).toBeLessThan(3);
  await expect.poll(async () => Math.abs((await tip())[1] - y)).toBeLessThan(3);
  await pin.click();
  await expect(page.getByRole('heading', { name: 'Oak ridge' })).toBeVisible();
});

test('the guide follows the region and the season', async ({ page }, info) => {
  const large: string[] = [];
  page.on('request', (r) => { if (/\/map\/photos\/.*(?<!-small)\.webp$/.test(r.url())) large.push(r.url()); });
  await open(page);
  await tab(page, 'guide').click();
  const region = page.getByRole('combobox', { name: 'Region' });
  await expect(region).toHaveValue('plains');
  await expect(page.getByText('not enough to identify anything')).toBeVisible();
  const all = await page.locator('.species > li').count();
  await page.getByRole('checkbox', { name: /in season/ }).check();
  expect(await page.locator('.species > li').count()).toBeLessThan(all);
  await page.getByRole('checkbox', { name: /in season/ }).uncheck();
  await region.selectOption('northwest');
  await page.getByText('Chanterelles', { exact: true }).click();
  await expect(page.locator('.species details[open] dd').first()).toBeVisible();
  const photo = page.getByRole('img', { name: /^Cantharellus .* one example/ });
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(400);
  expect(large).toHaveLength(1);  // the list itself only loads small photos
  await expect(page.locator('.species details[open]').getByRole('link', { name: /^Photo: / })).toHaveAttribute('href', /inaturalist\.org\/observations\/\d+$/);
  await page.getByRole('button', { name: 'Berries' }).last().click();
  await expect(page.getByText('Salmonberry', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mushrooms' }).last().click();
  await page.screenshot({ path: `${shots}/${info.project.name}-guide.png` });
});

test('layers switch on and off and are remembered', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Berries' }).click();
  await page.getByRole('button', { name: 'Layers' }).click();
  await expect(page.getByRole('checkbox', { name: 'Berries' })).toBeChecked();
  await page.getByRole('radio', { name: 'Hatched' }).check({ force: true });
  await page.getByRole('checkbox', { name: 'Best ground only' }).check();
  await page.getByRole('radio', { name: 'Dark' }).check({ force: true });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Berries' })).toHaveAttribute('aria-pressed', 'true');
});

test('searches the whole country, and offers a start anywhere', async ({ page }) => {
  await open(page);
  const box = page.getByRole('combobox', { name: 'Search the map' });
  await box.fill('asheville');
  await expect(page.getByRole('option').first()).toContainText('Asheville, NC');
  await box.press('Enter');
  await expect(page.locator('.card').getByRole('button', { name: 'Start here' })).toBeVisible();
  await page.locator('.card').getByRole('button', { name: 'What grows here' }).click();
  await expect(page.getByRole('combobox', { name: 'Region' })).toHaveValue('southeast');
});

test('finds mushrooms by name and opens them in the guide', async ({ page }) => {
  await open(page);
  const box = page.getByRole('combobox', { name: 'Search the map' });
  await box.fill('lions mane');
  await expect(page.getByRole('option').first()).toContainText("Lion's mane and kin");
  await box.press('Enter');
  const entry = page.locator('.species details[open]');
  await expect(entry.locator('summary')).toContainText("Lion's mane and kin");
  await expect(entry.locator('summary')).toBeInViewport();
  await expect(entry.locator('summary')).toBeFocused();
  await expect(page.getByRole('combobox', { name: 'Region' })).toHaveValue('plains');
  // Not listed in the Northern Plains, so the guide goes where it is.
  await box.fill('death cap');
  await expect(page.getByRole('option').first()).toContainText('Can be deadly');
  await page.getByRole('option').first().click();
  await expect(entry.locator('summary')).toContainText('Death cap');
  await expect(page.getByRole('combobox', { name: 'Region' })).not.toHaveValue('plains');
  await expect(page.locator('#toast')).toContainText("doesn't list that here");
  // Half a word may be a town, so places stay first.
  await box.fill('chic');
  await expect(page.getByRole('option').filter({ hasText: 'Chicken of the woods' })).toBeVisible();
  await expect(page.getByRole('option').first()).not.toContainText('Chicken');
});

test('has truffles, nuts and greens, and says where the guide comes from', async ({ page }, info) => {
  await open(page);
  const box = page.getByRole('combobox', { name: 'Search the map' });
  await box.fill('truffle');
  await expect(page.getByRole('option').filter({ hasText: 'Oregon truffles' })).toBeVisible();
  await page.getByRole('option').filter({ hasText: 'Pecan and eastern truffles' }).click();
  const entry = page.locator('.species details[open]');
  await expect(entry.locator('summary')).toContainText('Pecan and eastern truffles');
  await expect(entry.getByRole('link', { name: /^Photo: / })).toHaveAttribute('href', /commons\.wikimedia\.org/);
  await box.fill('oregon truffle');
  await page.getByRole('option').filter({ hasText: 'Oregon truffles' }).click();
  await expect(entry).toContainText('as identified by its photographer');
  await page.getByRole('combobox', { name: 'Region' }).selectOption('midwest');
  await page.getByRole('button', { name: 'Nuts and greens' }).click();
  for (const name of ['Ramps (wild leeks)', 'Lily of the valley', 'Black walnut']) await expect(page.getByText(name, { exact: true })).toBeAttached();
  await expect(page.getByText("This guide isn't from Overture Maps")).toBeAttached();
  await page.waitForTimeout(1500);
  if (process.env.LOOK) await page.screenshot({ path: `${process.env.LOOK}/plants-${info.project.name}.png` });
});

test('shares a route by link', async ({ page }) => {
  await openRoute(page, `${ZORINSKY}&via=41.2166,-96.1755`);
  const before = await heading(page).textContent();
  await page.goto(page.url());
  await expect(heading(page)).toHaveText(before!);
  await change(page);
  await expect(page.getByRole('combobox', { name: 'Start' })).toHaveValue('Zorinsky Lake Park');
});

test('downloads a GPX file', async ({ page }) => {
  await openRoute(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download GPX' }).click();
  expect((await download).suggestedFilename()).toBe('foray-berries-4mi.gpx');
});

test('admits when there is nothing to forage', async ({ page }) => {
  await open(page, '/?at=41.2587,-95.9378&mi=2&find=mushrooms');
  await expect(page.locator('.note')).toContainText('on public land');
  await expect(page.locator('.suggestions button')).toHaveCount(3);
});

test('plans a walk outside the prebuilt area, from Overture tiles', async ({ page }) => {
  // The test server reads saved tiles around Wilderness Park in Lincoln, Nebraska.
  await open(page, '/?at=40.7560,-96.7185&mi=2&find=mushrooms');
  await expect(heading(page)).toHaveText(/mi mushroom /);
  await expect(page.locator('#results')).toContainText('Salt Creek');
  await expect(page.locator('#results')).toContainText('Wilderness Park');
});

test('says so when nothing is mapped near a start', async ({ page }) => {
  await open(page, '/?at=47.6,-122.3&mi=2&find=scenic');
  await expect(heading(page)).toHaveText('No way to walk from there');
});

test('recovers when the server is unreachable', async ({ page }) => {
  await page.route('**/api/loops', (r) => r.abort());
  await open(page, ZORINSKY);
  await expect(heading(page)).toHaveText("Can't connect");
  await page.unroute('**/api/loops');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(heading(page)).toHaveText(/berry loop/);
});

test('keeps working when the national map detail is unreachable', async ({ page }) => {
  await page.route('https://tiles.overturemaps.org/**', (r) => r.abort());
  await open(page);
  await page.getByRole('combobox', { name: 'Search the map' }).fill('asheville');
  await page.getByRole('option').first().click();
  await expect(page.locator('#toast')).toContainText("isn't loading right now");
  await page.keyboard.press('Escape');
  await tab(page, 'plan').click();
  await expect(page.locator('#results')).toContainText('Choose where to start');
  await openRoute(page);  // routes don't need Overture's tiles inside the prebuilt area
});

test('handles location being turned off', async ({ page, context }) => {
  await context.clearPermissions();
  await open(page);
  await tab(page, 'plan').click();
  await page.getByRole('button', { name: 'Start from my location' }).click();
  await expect(page.locator('#toast')).toContainText('Search or choose a spot on the map instead.');
});

test('the map buttons stay in one row at any window size', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'phones have their own layout');
  await open(page);
  for (const panel of [false, true]) {
    if (panel) await tab(page, 'pins').click();
    for (const width of [810, 1000, 1240, 1260, 1310, 1330, 1360, 1690, 1710, 1920]) {
      await page.setViewportSize({ width, height: 700 });
      const at = await page.evaluate(() => {
        const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
        const chips = [...document.querySelectorAll('#chips button')].map((b) => b.getBoundingClientRect());
        const row = box('#chips'), account = box('#account'), under = row.top >= box('#search').bottom - 4;
        return { rows: new Set(chips.map((c) => Math.round(c.top))).size, inside: row.right <= innerWidth, apart: under || Math.max(...chips.map((c) => c.right)) <= account.left, accountOnTop: account.top < 30 };
      });
      expect(at, `${width}, panel ${panel}`).toEqual({ rows: 1, inside: true, apart: true, accountOnTop: true });
    }
  }
  await page.setViewportSize({ width: 810, height: 600 });
  if (process.env.LOOK) await page.screenshot({ path: `${process.env.LOOK}/narrow.png` });
  await page.getByRole('button', { name: 'Restrooms' }).click();
  await expect(page.getByRole('button', { name: 'Restrooms' })).toHaveAttribute('aria-pressed', 'true');
});

test('never scrolls sideways', async ({ page }) => {
  await openRoute(page);
  for (const name of ['plan', 'guide', 'pins', 'about']) {
    if ((await tab(page, name).getAttribute('aria-expanded')) !== 'true') await tab(page, name).click();
    expect(await page.evaluate(() => [document.documentElement, document.querySelector('#sheet')!].map((n) => n.scrollWidth - n.clientWidth)), name).toEqual([0, 0]);
  }
});
