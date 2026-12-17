import { test } from '@playwright/test';

/** Draws the picture people see when they share a link. Run it after changing the artwork: PREVIEW=1 npx playwright test preview --project=desktop */
test('draws the link preview', async ({ page }) => {
  test.skip(!process.env.PREVIEW, 'only when asked');
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.waitForSelector('#welcome .scene');
  await page.evaluate(() => {
    const picture = document.createElement('div'), words = document.createElement('div');
    picture.style.cssText = 'position:fixed;inset:0;z-index:99;overflow:hidden;background:linear-gradient(#0c2219,#2a5a41);color:#f8f7e8;font-family:var(--head)';
    words.style.cssText = 'position:absolute;left:72px;top:52px';
    words.innerHTML = '<div style="font-size:128px;font-weight:900;line-height:1">Foray</div><div style="font-size:45px;font-weight:700;margin-top:14px">Find something wild.</div><div style="font-size:29px;font-weight:600;color:#c9dccb;margin-top:8px">Mushroom and berry maps, a field guide, and walks to find them.</div>';
    const scene = document.querySelector('#welcome .scene')!;
    (scene as SVGElement).style.cssText = 'position:absolute;left:0;bottom:0;width:1200px;height:auto';
    scene.querySelector('circle')!.remove();  // the moon would sit behind the words
    picture.append(scene, words);
    document.body.append(picture);
  });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'public/preview.png' });
});
