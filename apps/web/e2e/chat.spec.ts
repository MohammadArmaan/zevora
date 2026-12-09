import { expect, test, type Browser, type Page } from '@playwright/test';
import { latestLink } from './mailpit';
import { clearRateLimits } from './rate-limits';

const PASSWORD = 'correct horse battery staple';

/** Full signup → verify → sign in → onboard, in its own isolated browser context. */
async function signUp(browser: Browser, name: string) {
  const stamp = `${Date.now() % 1e7}${Math.floor(Math.random() * 100)}`;
  const email = `chat.${stamp}@example.com`;
  const username = `${name.toLowerCase()}_${stamp}`;
  await clearRateLimits();
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/check-email/);

  await page.goto(await latestLink(email, '/verify-email'));
  await expect(page.getByText('Your email is verified')).toBeVisible();

  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/onboarding/);
  await page.getByLabel('Choose a username').fill(username);
  await expect(page.getByText('Available')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/app$/);
  return { page, username, context };
}

async function startChatWith(page: Page, username: string) {
  await page.getByRole('button', { name: 'New chat' }).click();
  await page.getByPlaceholder('@username').fill(username);
  await page.getByRole('button', { name: 'Message' }).click();
  await expect(page).toHaveURL(/\/app\/c\//);
}

test('two people chat in realtime: delivery, typing, unread and presence', async ({ browser }) => {
  const ada = await signUp(browser, 'Ada');
  const bob = await signUp(browser, 'Bob');

  // Ada starts a DM with Bob by exact username and sends the first message.
  await startChatWith(ada.page, bob.username);
  await ada.page.getByLabel('Message', { exact: true }).fill('Hello Bob');
  await ada.page.getByLabel('Message', { exact: true }).press('Enter');
  await expect(ada.page.getByRole('log').getByText('Hello Bob')).toBeVisible();

  // Bob never opened anything, yet the conversation appears with an unread badge.
  const bobChats = bob.page.getByRole('navigation', { name: 'Conversations' });
  await expect(bobChats.getByText('Hello Bob')).toBeVisible();
  await expect(bobChats.getByText('1', { exact: true })).toBeVisible();

  // Opening it shows the message and clears the badge.
  await bobChats.getByRole('link', { name: /Ada/ }).click();
  await expect(bob.page.getByRole('log').getByText('Hello Bob')).toBeVisible();
  await expect(bobChats.getByText('1', { exact: true })).toBeHidden();

  // Bob types; Ada sees it live.
  await bob.page.getByLabel('Message', { exact: true }).pressSequentially('on it', { delay: 30 });
  await expect(
    ada.page.getByRole('region', { name: /Chat with/ }).getByText('typing'),
  ).toBeVisible();

  // Bob replies; Ada receives it without reloading.
  await bob.page.getByLabel('Message', { exact: true }).press('Enter');
  await expect(ada.page.getByRole('log').getByText('on it')).toBeVisible();

  // Presence: Bob is online from Ada's point of view, then last-seen after he leaves.
  await expect(
    ada.page.getByRole('region', { name: /Chat with/ }).getByText('Online'),
  ).toBeVisible();
  await bob.context.close();
  await expect(
    ada.page.getByRole('region', { name: /Chat with/ }).getByText(/Last seen|Offline|Online/),
  ).toBeVisible();
  await expect(ada.page.getByRole('region', { name: /Chat with/ }).getByText('Online')).toBeHidden({
    timeout: 15_000,
  });

  // History survives a reload (served from the API, not just the socket).
  await ada.page.reload();
  await expect(ada.page.getByRole('log').getByText('Hello Bob')).toBeVisible();
  await expect(ada.page.getByRole('log').getByText('on it')).toBeVisible();
  await ada.context.close();
});

test('unknown usernames are not found', async ({ browser }) => {
  const ada = await signUp(browser, 'Cleo');
  await ada.page.getByRole('button', { name: 'New chat' }).click();
  await ada.page.getByPlaceholder('@username').fill('nobody_at_all_123');
  await expect(ada.page.getByText('No one with that username')).toBeVisible();
  await ada.context.close();
});
