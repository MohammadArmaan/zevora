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
  // The first visit compiles the thread route in dev, which can take a few seconds.
  await expect(page).toHaveURL(/\/app\/c\//, { timeout: 20_000 });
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

test('reactions, replies, edits, deletes and read ticks', async ({ browser }) => {
  const ada = await signUp(browser, 'Ada');
  const bob = await signUp(browser, 'Bob');
  const message = (page: Page, text: string) =>
    page.locator('[data-message-id]').filter({ hasText: text });
  const type = async (page: Page, text: string) => {
    await page.getByLabel('Message', { exact: true }).fill(text);
    await page.getByLabel('Message', { exact: true }).press('Enter');
  };

  await startChatWith(ada.page, bob.username);
  await type(ada.page, 'Hello Bob');
  const bobChats = bob.page.getByRole('navigation', { name: 'Conversations' });
  await bobChats.getByRole('link', { name: /Ada/ }).click();
  await expect(message(bob.page, 'Hello Bob')).toBeVisible();

  // Bob opened the chat, so Ada's message turns "read".
  await expect(message(ada.page, 'Hello Bob').getByLabel('read')).toBeVisible();

  // Reaction shows up live on the other side.
  await message(bob.page, 'Hello Bob').hover();
  await message(bob.page, 'Hello Bob').getByRole('button', { name: 'React', exact: true }).click();
  await bob.page.getByRole('button', { name: 'React 👍' }).click();
  await expect(message(ada.page, 'Hello Bob').getByRole('button', { name: /^👍 1/ })).toBeVisible();

  // Reply quotes the original.
  await message(bob.page, 'Hello Bob').hover();
  await message(bob.page, 'Hello Bob').getByRole('button', { name: 'Message options' }).click();
  await bob.page.getByRole('menuitem', { name: 'Reply' }).click();
  await expect(bob.page.getByText('Replying to Ada')).toBeVisible();
  await type(bob.page, 'Hi back');
  await expect(
    message(ada.page, 'Hi back').getByRole('button', { name: /Hello Bob/ }),
  ).toBeVisible();

  // Editing your own message updates it for everyone and marks it edited.
  await message(ada.page, 'Hello Bob').first().hover();
  await message(ada.page, 'Hello Bob')
    .first()
    .getByRole('button', { name: 'Message options' })
    .click();
  await ada.page.getByRole('menuitem', { name: 'Edit' }).click();
  await ada.page.getByLabel('Message', { exact: true }).fill('Hello Robert');
  await ada.page.getByLabel('Message', { exact: true }).press('Enter');
  await expect(message(bob.page, 'Hello Robert').getByText('edited')).toBeVisible();

  // Delete for everyone leaves a tombstone on both sides.
  await message(bob.page, 'Hi back').hover();
  await message(bob.page, 'Hi back').getByRole('button', { name: 'Message options' }).click();
  await bob.page.getByRole('menuitem', { name: 'Delete for everyone' }).click();
  await bob.page.getByRole('button', { name: 'Delete for everyone' }).click();
  await expect(ada.page.getByRole('log').getByText('This message was deleted')).toBeVisible();
  await expect(bob.page.getByRole('log').getByText('This message was deleted')).toBeVisible();

  await ada.context.close();
  await bob.context.close();
});

test('emoji picker and @mentions in a group', async ({ browser }) => {
  const ada = await signUp(browser, 'Ada');
  const bob = await signUp(browser, 'Bob');

  // Create a group with Bob.
  await ada.page.getByRole('button', { name: 'New chat' }).click();
  await ada.page.getByRole('tab', { name: 'New group' }).click();
  await ada.page.getByLabel('Group name').fill('Crew');
  await ada.page.getByPlaceholder('@username').fill(bob.username);
  await ada.page.getByRole('button', { name: 'Add' }).click();
  await ada.page.getByRole('button', { name: /Create group/ }).click();
  await expect(ada.page).toHaveURL(/\/app\/c\//, { timeout: 20_000 });

  // Emoji picker inserts into the message.
  const box = ada.page.getByLabel('Message', { exact: true });
  await box.fill('party ');
  await ada.page.getByRole('button', { name: 'Emoji' }).click();
  await ada.page.getByRole('textbox', { name: 'Type to search for an emoji' }).fill('grinning');
  await ada.page.locator('button.epr-emoji').first().click();
  expect((await box.inputValue()).length).toBeGreaterThan('party '.length);
  await box.fill('');

  // Typing "@" offers members; Enter picks the highlighted one.
  await box.pressSequentially('hey @bo');
  const options = ada.page.getByRole('listbox', { name: 'Mention someone' });
  await expect(options.getByText(`@${bob.username}`)).toBeVisible();
  await box.press('Enter');
  await expect(box).toHaveValue(new RegExp(`hey @${bob.username} $`));
  await box.pressSequentially('look');
  await box.press('Enter');

  // Bob sees the mention highlighted.
  const bobChats = bob.page.getByRole('navigation', { name: 'Conversations' });
  await bobChats.getByRole('link', { name: /Crew/ }).click();
  await expect(bob.page.getByRole('log').getByText(`@${bob.username}`)).toHaveClass(
    /font-semibold/,
  );

  await ada.context.close();
  await bob.context.close();
});
