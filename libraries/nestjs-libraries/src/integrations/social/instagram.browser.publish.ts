import { rmSync } from 'fs';
import {
  BadBody,
  Disconnect,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { setHeartbeatDetails } from '@gitroom/nestjs-libraries/temporal/temporal.heartbeat';
import type { Browser, BrowserContext, Locator, Page } from 'playwright';
import {
  INSTAGRAM_CHECKPOINT,
  INSTAGRAM_SESSION_EXPIRED,
  INSTAGRAM_TWO_FACTOR,
  InstagramSession,
  instagramApiFailure,
  instagramBrowserHeadless,
  instagramBrowserUserAgent,
  instagramRelease,
  instagramWall,
} from './instagram.browser.session';

const IDENTIFIER = 'instagram-browser';

let browserChain: Promise<unknown> = Promise.resolve();

// The Instagram worker queue is shared with the official provider, so this
// process only launches one Chromium at a time.
const withBrowserLock = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = browserChain.then(fn, fn);
  browserChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
};

const reconnectError = (message: string) => {
  if (message === INSTAGRAM_CHECKPOINT || message === INSTAGRAM_TWO_FACTOR) {
    return new Disconnect(IDENTIFIER, '{}', '{}', message);
  }
  return new Disconnect(
    IDENTIFIER,
    '{}',
    '{}',
    message || INSTAGRAM_SESSION_EXPIRED
  );
};

const composerError = (message: string) =>
  new BadBody(IDENTIFIER, '{}', '{}', message);

const chromiumMissing = (err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  return /Executable doesn't exist|browserType\.launch|Failed to launch/i.test(
    message
  );
};

const dismissBanners = async (page: Page) => {
  const buttons = [
    /allow all cookies/i,
    /decline optional cookies/i,
    /only allow essential/i,
    /^not now$/i,
  ];
  for (const name of buttons) {
    const button = page.getByRole('button', { name }).first();
    if (await button.isVisible().catch(() => false)) {
      await button.click().catch(() => undefined);
    }
  }
};

const assertLoggedIn = async (page: Page) => {
  const url = page.url();
  const text = await page.locator('body').innerText({ timeout: 8000 }).catch(() => '');
  const wall = instagramWall(url, text.slice(0, 4000));
  if (wall) {
    throw reconnectError(wall);
  }
  const loginForm = page.locator('input[name="username"]');
  if (
    (await loginForm.count().catch(() => 0)) > 0 &&
    (await loginForm.first().isVisible().catch(() => false))
  ) {
    throw reconnectError(INSTAGRAM_SESSION_EXPIRED);
  }
};

const enabledButton = async (page: Page, name: RegExp, timeout: number) => {
  const found = await page
    .waitForFunction(
      (pattern) => {
        const expression = new RegExp(pattern, 'i');
        return Array.from(document.querySelectorAll('[role="button"], button')).some(
          (node) => {
            const text = (node.textContent || '').trim();
            return (
              expression.test(text) &&
              node.getAttribute('aria-disabled') !== 'true'
            );
          }
        );
      },
      name.source,
      { timeout }
    )
    .then(() => true)
    .catch(() => false);
  if (!found) {
    return undefined;
  }
  const button = page.getByRole('button', { name }).first();
  if (await button.isVisible().catch(() => false)) {
    return button;
  }
  return undefined;
};

const clickButton = async (button: Locator) => {
  await button.click({ timeout: 15000 });
};

const captionBox = (page: Page) =>
  page
    .locator(
      '[aria-label="Write a caption..."], [aria-label="Write a caption"], textarea[aria-label*="caption" i], div[role="textbox"][aria-label*="caption" i]'
    )
    .first();

const openComposer = async (page: Page) => {
  setHeartbeatDetails('instagram-browser: open composer');
  const trigger = page
    .getByRole('link', { name: 'New post' })
    .or(page.getByRole('button', { name: 'New post' }))
    .or(page.locator('[aria-label="New post"]'))
    .first();
  await trigger.click({ timeout: 20000 });
  const input = page.locator('input[type="file"]').first();
  await input.waitFor({ state: 'attached', timeout: 20000 });
  return input;
};

const advanceToCaption = async (page: Page, video: boolean) => {
  setHeartbeatDetails('instagram-browser: composer steps');
  const stepTimeout = video ? 120_000 : 45_000;
  for (let step = 0; step < 6; step++) {
    const caption = captionBox(page);
    if (await caption.isVisible().catch(() => false)) {
      return caption;
    }
    const ok = page.getByRole('button', { name: /^ok$/i }).first();
    if (
      (await ok.isVisible().catch(() => false)) &&
      (await ok.getAttribute('aria-disabled')) !== 'true'
    ) {
      await clickButton(ok);
      continue;
    }
    const next = await enabledButton(page, /^next$/i, stepTimeout);
    if (!next) {
      break;
    }
    await clickButton(next);
    // The next screen renders another Next button; let this click land first.
    await page.waitForTimeout(600);
  }
  const caption = captionBox(page);
  if (await caption.isVisible().catch(() => false)) {
    return caption;
  }
  throw composerError(
    'Instagram opened, but the create-post steps did not reach the caption. If Instagram is showing a login or security check, reconnect this channel with a fresh session. Otherwise try a JPG, PNG, or MP4.'
  );
};

const readConfigure = async (page: Page, video: boolean) => {
  const timeout = video ? 8 * 60 * 1000 : 3 * 60 * 1000;
  return page
    .waitForResponse(
      (response) => {
        if (response.request().method() !== 'POST') {
          return false;
        }
        return /\/media\/configure/.test(response.url());
      },
      { timeout }
    )
    .catch(() => undefined);
};

const releaseFromPage = async (page: Page, username: string) => {
  const shared = page.getByText(/has been shared/i).first();
  const confirmed = await shared
    .waitFor({ state: 'visible', timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  if (!confirmed || !username) {
    return undefined;
  }
  setHeartbeatDetails('instagram-browser: read new post');
  await page
    .goto(`https://www.instagram.com/${encodeURIComponent(username)}/`, {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    })
    .catch(() => undefined);
  const href = await page
    .locator('a[href*="/p/"], a[href*="/reel/"]')
    .first()
    .getAttribute('href')
    .catch(() => null);
  if (!href) {
    return {
      postId: 'shared',
      releaseURL: `https://www.instagram.com/${username}/`,
    };
  }
  const path = href.startsWith('http') ? href : `https://www.instagram.com${href}`;
  const code = path.split('/').filter(Boolean).pop() || 'shared';
  return { postId: code, releaseURL: path.split('?')[0] };
};

const publishInPage = async (
  page: Page,
  files: string[],
  caption: string,
  video: boolean,
  username: string
) => {
  await dismissBanners(page);
  await assertLoggedIn(page);
  const input = await openComposer(page);
  setHeartbeatDetails('instagram-browser: upload media');
  await input.setInputFiles(files);
  const box = await advanceToCaption(page, video);
  if (caption.trim()) {
    setHeartbeatDetails('instagram-browser: caption');
    await box.click({ timeout: 15000 });
    try {
      await box.fill(caption);
    } catch {
      await page.keyboard.insertText(caption);
    }
  }
  const share =
    (await enabledButton(page, /^share$/i, video ? 120_000 : 45_000)) ||
    (await enabledButton(page, /^share\b/i, 5000));
  if (!share) {
    throw composerError(
      'Instagram did not enable Share. Check the account before trying again so you do not publish twice, then reconnect the channel if Instagram is asking you to log in.'
    );
  }
  setHeartbeatDetails('instagram-browser: share');
  const pending = readConfigure(page, video);
  await clickButton(share);
  const response = await pending;
  if (response) {
    const body = await response.json().catch(() => ({}));
    const failure =
      instagramApiFailure(String(body?.message || body?.error_type || '')) ||
      (body?.status === 'fail'
        ? instagramWall(response.url(), JSON.stringify(body).slice(0, 2000))
        : undefined);
    if (failure) {
      throw reconnectError(failure);
    }
    if (body?.status === 'fail' || body?.spam) {
      throw composerError(
        'Instagram blocked this post. Open Instagram and clear any warning on the account before trying again.'
      );
    }
    const release = instagramRelease(body, response.url());
    if (release) {
      return release;
    }
  }
  await assertLoggedIn(page);
  const fromProfile = await releaseFromPage(page, username);
  if (fromProfile) {
    return fromProfile;
  }
  throw composerError(
    'Instagram did not confirm the post. Check the account before posting again so you do not publish it twice. If Instagram asked you to log in or pass a security check, reconnect this channel with a fresh session.'
  );
};

export const publishInstagramBrowserPost = (input: {
  session: InstagramSession;
  caption: string;
  files: string[];
  video: boolean;
  username: string;
}) =>
  withBrowserLock(async () => {
    let browser: Browser | undefined;
    let context: BrowserContext | undefined;
    try {
      setHeartbeatDetails('instagram-browser: launch');
      const { chromium } = await import('playwright');
      browser = await chromium.launch({
        headless: instagramBrowserHeadless(),
        args: [
          '--disable-blink-features=AutomationControlled',
          '--disable-dev-shm-usage',
          '--no-sandbox',
          '--disable-gpu',
        ],
      });
      context = await browser.newContext({
        userAgent: instagramBrowserUserAgent(),
        viewport: { width: 1366, height: 768 },
        locale: 'en-US',
        timezoneId: 'America/New_York',
        deviceScaleFactor: 1,
      });
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', {
          get: () => undefined,
        });
      });
      await context.addCookies(input.session.cookies);
      const page = await context.newPage();
      page.setDefaultTimeout(45_000);
      page.setDefaultNavigationTimeout(60_000);
      setHeartbeatDetails('instagram-browser: open instagram');
      await page.goto('https://www.instagram.com/', {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      });
      await Promise.race([
        page.locator('[aria-label="New post"]').first().waitFor({ timeout: 20000 }),
        page.locator('input[name="username"]').first().waitFor({ timeout: 20000 }),
      ]).catch(() => undefined);
      return await publishInPage(
        page,
        input.files,
        input.caption,
        input.video,
        input.username
      );
    } catch (err) {
      if (err instanceof Disconnect || err instanceof BadBody) {
        throw err;
      }
      const message = err instanceof Error ? err.message : String(err);
      if (
        chromiumMissing(err) ||
        /Cannot find module ['"]playwright['"]/i.test(message)
      ) {
        throw composerError(
          'Chromium is not installed, so Instagram could not be opened. On this machine run: pnpm exec playwright install --with-deps chromium'
        );
      }
      console.log(
        `Instagram browser publish failed: ${message.replace(
          /sessionid=[^;\s]+/gi,
          'sessionid=[redacted]'
        ).slice(0, 500)}`
      );
      throw composerError(
        'Instagram could not be published from the saved browser session. If Instagram asked you to log in, pass a checkpoint, or enter a 2FA code, finish that in your browser and reconnect this channel. Otherwise try again with a JPG, PNG, or MP4.'
      );
    } finally {
      setHeartbeatDetails('instagram-browser: close browser');
      await context?.close().catch(() => undefined);
      await browser?.close().catch(() => undefined);
    }
  });

export const removeTemporaryFiles = (files: string[]) => {
  for (const file of files) {
    rmSync(file, { force: true });
  }
};
