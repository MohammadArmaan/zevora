import { expect, test, type Page } from '@playwright/test';
import { latestLink } from './mailpit';
import { clearRateLimits } from './rate-limits';

const PASSWORD = 'correct horse battery staple';
const unique = () => `e2e.${Date.now()}.${Math.floor(Math.random() * 1e4)}@example.com`;

async function register(page: Page, email: string, name = 'Ada Lovelace') {
  await clearRateLimits();
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/check-email/);
}

async function verify(page: Page, email: string) {
  await page.goto(await latestLink(email, '/verify-email'));
  await expect(page.getByText('Your email is verified')).toBeVisible();
}

async function login(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function onboard(page: Page, username: string) {
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByLabel('Choose a username').fill(username);
  await expect(page.getByText('Available')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/app$/);
}

test('sign up → verify → sign in → onboarding → session survives reload → sign out', async ({
  page,
}) => {
  const email = unique();
  await register(page, email);

  // Signing in before verifying is blocked with a resend option.
  await login(page, email);
  await expect(page.getByText('Verify your email first')).toBeVisible();

  await verify(page, email);
  await login(page, email);
  await onboard(page, `ada_${Date.now() % 1e6}`);
  await expect(page.getByRole('heading', { name: /Hey Ada/ })).toBeVisible();

  // The access token lives in memory only; a reload restores it from the httpOnly
  // refresh cookie through the Next.js proxy.
  await page.reload();
  await expect(page.getByRole('heading', { name: /Hey Ada/ })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage) + document.cookie)).not.toMatch(
    /eyJ/,
  );

  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login\?next=%2Fapp/);
});

test('wrong password shows a generic error', async ({ page }) => {
  await login(page, 'nobody@example.com', 'definitely wrong');
  await expect(page.getByText('Incorrect email or password')).toBeVisible();
});

test('profile edit and avatar upload', async ({ page }) => {
  const email = unique();
  await register(page, email, 'Grace Hopper');
  await verify(page, email);
  await login(page, email);
  await onboard(page, `grace_${Date.now() % 1e6}`);

  await page.goto('/app/settings');
  await page.getByLabel('Display name').fill('Rear Admiral Grace');
  await page.getByLabel('About').fill('Compilers & COBOL');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Profile saved')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Display name')).toHaveValue('Rear Admiral Grace');

  // 1×1 PNG
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByText('Profile photo updated')).toBeVisible();
  const avatar = page.locator('main img').first();
  await expect(avatar).toBeVisible();
  // The image is served by object storage via a short-lived signed URL.
  expect(await avatar.getAttribute('src')).toMatch(/X-Amz-Signature=/);
});

test('signing out another device ends that session', async ({ browser }) => {
  const email = unique();
  const laptop = await browser.newPage();
  await register(laptop, email, 'Alan Turing');
  await verify(laptop, email);
  await login(laptop, email);
  await onboard(laptop, `alan_${Date.now() % 1e6}`);

  const phoneContext = await browser.newContext();
  const phone = await phoneContext.newPage();
  await login(phone, email);
  await expect(phone).toHaveURL(/\/app$/);

  await laptop.goto('/app/settings/security');
  await expect(laptop.getByText('This device')).toBeVisible();
  const others = laptop.getByRole('button', { name: 'Sign out', exact: true });
  await expect(others).toHaveCount(1);
  await others.click();
  await expect(laptop.getByText('Signed out that device')).toBeVisible();

  await phone.reload();
  await expect(phone).toHaveURL(/\/login/);
  await phoneContext.close();
});

test('forgot password → reset link → sign in with the new password', async ({ page }) => {
  const email = unique();
  await register(page, email, 'Katherine Johnson');
  await verify(page, email);

  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText('a reset link is on its way')).toBeVisible();

  await page.goto(await latestLink(email, '/reset-password'));
  await page.getByLabel('New password').fill('orbital mechanics rock');
  await page.getByLabel('Confirm password').fill('orbital mechanics rock');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page).toHaveURL(/\/login/);

  await login(page, email, 'orbital mechanics rock');
  await expect(page).toHaveURL(/\/onboarding/);
});
