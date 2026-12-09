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

  await page.goto('/register', { waitUntil: 'networkidle' });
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
    ada.page.getByRole('region', { name: /Chat with/ }).getByText(/last seen|offline/i),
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

// A 1×1 red PNG: small, valid, and re-encodable by the server's image pipeline.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

test('photos, documents and location', async ({ browser }) => {
  const ada = await signUp(browser, 'Ada');
  const bob = await signUp(browser, 'Bob');
  await ada.context.grantPermissions(['geolocation']);
  await ada.context.setGeolocation({ latitude: 12.9716, longitude: 77.5946, accuracy: 20 });

  await startChatWith(ada.page, bob.username);
  const adaLog = ada.page.getByRole('log');

  // Photo with a caption: shows locally right away, then as the server's copy.
  await ada.page.getByLabel('Choose photos or videos').setInputFiles({
    name: 'dot.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  });
  await expect(ada.page.getByRole('img', { name: 'dot.png' })).toBeVisible();
  await ada.page.getByLabel('Message', { exact: true }).fill('look at this');
  await ada.page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(adaLog.getByText('look at this')).toBeVisible();
  await expect(adaLog.getByRole('button', { name: 'Open photo' })).toBeVisible();

  // A text document becomes a download card.
  await ada.page.getByRole('button', { name: 'Attach' }).click();
  await ada.page.getByLabel('Choose documents').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('remember the milk'),
  });
  await ada.page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(adaLog.getByText('notes.txt')).toBeVisible();

  // Location is previewed in the tray first, then sent as a card with coordinates.
  await ada.page.getByRole('button', { name: 'Attach' }).click();
  await ada.page.getByRole('button', { name: 'Location' }).click();
  await ada.page.getByRole('button', { name: 'Send my current location' }).click();
  await expect(ada.page.getByText('Current location')).toBeVisible();
  await ada.page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(adaLog.getByText('12.97160, 77.59460')).toBeVisible();

  // Bob sees all three, and the list preview reads like WhatsApp's.
  await bob.page
    .getByRole('navigation', { name: 'Conversations' })
    .getByRole('link', { name: /Ada/ })
    .click();
  const bobLog = bob.page.getByRole('log');
  await expect(bobLog.getByRole('button', { name: 'Open photo' })).toBeVisible();
  await expect(bobLog.getByText('look at this')).toBeVisible();
  await expect(bobLog.getByText('notes.txt')).toBeVisible();
  await expect(bobLog.getByText('12.97160, 77.59460')).toBeVisible();

  // The photo opens in a viewer.
  await bobLog.getByRole('button', { name: 'Open photo' }).click();
  await expect(bob.page.getByRole('dialog', { name: 'Media viewer' })).toBeVisible();
  await bob.page.keyboard.press('Escape');

  await ada.context.close();
  await bob.context.close();
});

test('polls, events, contacts and saving a photo', async ({ browser }) => {
  const ada = await signUp(browser, 'Ada');
  const bob = await signUp(browser, 'Bob');
  const cleo = await signUp(browser, 'Cleo');

  // Ada chats with Cleo first so Cleo is in her contacts, then with Bob.
  await startChatWith(ada.page, cleo.username);
  await ada.page.getByLabel('Message', { exact: true }).fill('hi cleo');
  await ada.page.getByLabel('Message', { exact: true }).press('Enter');
  await expect(ada.page.getByRole('log').getByText('hi cleo')).toBeVisible();
  await ada.page.goto('/app');
  await startChatWith(ada.page, bob.username);
  const adaLog = ada.page.getByRole('log');

  // Poll
  await ada.page.getByRole('button', { name: 'Attach' }).click();
  await ada.page.getByRole('button', { name: 'Poll' }).click();
  await ada.page.getByLabel('Question').fill('Lunch?');
  await ada.page.getByLabel('Option 1').fill('Pizza');
  await ada.page.getByLabel('Option 2').fill('Sushi');
  await ada.page.getByRole('button', { name: 'Send poll' }).click();
  await expect(adaLog.getByText('Lunch?')).toBeVisible();

  // Event
  await ada.page.getByRole('button', { name: 'Attach' }).click();
  await ada.page.getByRole('button', { name: 'Event' }).click();
  await ada.page.getByLabel('Event name').fill('Launch party');
  await ada.page.getByLabel('Date and time').fill('2030-05-01T18:30');
  await ada.page.getByRole('button', { name: 'Send event' }).click();
  await expect(adaLog.getByText('Launch party')).toBeVisible();

  // Contact
  await ada.page.getByRole('button', { name: 'Attach' }).click();
  await ada.page.getByRole('button', { name: 'Contact' }).click();
  await ada.page
    .getByRole('list', { name: 'Contacts' })
    .getByRole('button', { name: /Cleo/ })
    .click();
  await expect(adaLog.getByText(`@${cleo.username}`)).toBeVisible();

  // A photo Bob can save.
  await ada.page.getByLabel('Choose photos or videos').setInputFiles({
    name: 'dot.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await ada.page.getByRole('button', { name: 'Send', exact: true }).click();

  // Bob votes, RSVPs, and sees the shared contact.
  await bob.page
    .getByRole('navigation', { name: 'Conversations' })
    .getByRole('link', { name: /Ada/ })
    .click();
  const bobLog = bob.page.getByRole('log');
  await bobLog.getByRole('button', { name: /Sushi/ }).click();
  await expect(bobLog.getByRole('button', { name: /Sushi/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await bobLog.getByRole('button', { name: /Going/ }).click();
  await expect(bobLog.getByRole('button', { name: /Going/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(bobLog.getByText(`@${cleo.username}`)).toBeVisible();

  // Ada sees Bob's vote live.
  await expect(adaLog.getByText('1 vote')).toBeVisible();

  // Saving the photo downloads a real file with a proper name.
  await bobLog.getByRole('button', { name: 'Open photo' }).click();
  const downloading = bob.page.waitForEvent('download');
  await bob.page.getByRole('dialog').getByRole('button', { name: 'Download' }).click();
  expect((await downloading).suggestedFilename()).toBe('dot.webp');

  await ada.context.close();
  await bob.context.close();
  await cleo.context.close();
});

test('avatars, motto, app accent and a private chat background', async ({ browser }) => {
  const ada = await signUp(browser, 'Ada');
  const bob = await signUp(browser, 'Bob');

  // Ada picks a built-in avatar and writes a motto.
  await ada.page.goto('/app/settings');
  await ada.page.getByRole('button', { name: 'Choose an avatar' }).click();
  await ada.page.getByRole('button', { name: 'Avatar 7', exact: true }).click();
  await expect(ada.page.getByText('Avatar updated')).toBeVisible();
  await ada.page.getByLabel('Motto').fill('Stay curious');
  await ada.page.getByRole('button', { name: 'Save changes' }).click();
  await expect(ada.page.getByText('Profile saved')).toBeVisible();

  // The accent colour changes the whole app straight away and survives a reload.
  await ada.page.goto('/app/settings/appearance');
  await ada.page.getByRole('radio', { name: 'Teal' }).click();
  await expect(ada.page.locator('html')).toHaveAttribute('data-accent', 'teal');
  await ada.page.reload();
  await expect(ada.page.locator('html')).toHaveAttribute('data-accent', 'teal');

  // Ada starts a chat with Bob, who then sees her motto in contact info.
  await ada.page.goto('/app');
  await startChatWith(ada.page, bob.username);
  await ada.page.getByLabel('Message', { exact: true }).fill('hello');
  await ada.page.getByLabel('Message', { exact: true }).press('Enter');
  await expect(ada.page.getByRole('log').getByText('hello')).toBeVisible();
  await bob.page
    .getByRole('navigation', { name: 'Conversations' })
    .getByRole('link', { name: /Ada/ })
    .click();
  await bob.page.getByRole('button', { name: 'Chat options' }).click();
  await bob.page.getByRole('menuitem', { name: 'Contact info' }).click();
  await expect(bob.page.getByText('“Stay curious”')).toBeVisible();
  await bob.page.keyboard.press('Escape');

  // Ada gives this chat its own look; Bob's chat is unaffected.
  await ada.page.getByRole('button', { name: 'Chat options' }).click();
  await ada.page.getByRole('menuitem', { name: 'Chat appearance' }).click();
  await ada.page.getByRole('radio', { name: 'Rose' }).click();
  await ada.page.getByRole('button', { name: 'Colour #1e3a8a' }).click();
  await ada.page.keyboard.press('Escape');
  const adaChat = ada.page.getByRole('region', { name: /Chat with/ });
  await expect(adaChat).toHaveAttribute('data-accent', 'rose');
  await expect(adaChat.locator('div.relative.min-h-0.flex-1')).toHaveCSS(
    'background-color',
    'rgb(30, 58, 138)',
  );
  await expect(bob.page.getByRole('region', { name: /Chat with/ })).not.toHaveAttribute(
    'data-accent',
    /.+/,
  );

  await ada.context.close();
  await bob.context.close();
});

test('a video call: ring, answer, mute, camera, screen share, hang up', async ({ browser }) => {
  const ada = await signUp(browser, 'Ada');
  const bob = await signUp(browser, 'Bob');
  await startChatWith(ada.page, bob.username);

  // Ada rings Bob, who is somewhere else in the app.
  await ada.page.getByRole('button', { name: 'Start video call' }).click();
  await expect(ada.page.getByRole('dialog', { name: 'Call' })).toContainText('Calling');
  const incoming = bob.page.getByRole('alertdialog', { name: 'Incoming call' });
  await expect(incoming).toContainText('Incoming video call', { timeout: 20_000 });
  await incoming.getByRole('button', { name: 'Accept call' }).click();

  const adaCall = ada.page.getByRole('dialog', { name: 'Call' });
  const bobCall = bob.page.getByRole('dialog', { name: 'Call' });
  // Real media is flowing in both directions: the remote video has decoded frames.
  for (const call of [adaCall, bobCall]) {
    await expect(call.getByTestId('remote-video')).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(
        () =>
          call
            .getByTestId('remote-video')
            .evaluate((el: HTMLVideoElement) => el.videoWidth > 0 && !el.paused),
        { timeout: 20_000 },
      )
      .toBe(true);
  }

  // Mute shows up for the other person.
  await adaCall.getByRole('button', { name: 'Mute microphone' }).click();
  await expect(adaCall.getByRole('button', { name: 'Unmute microphone' })).toBeVisible();
  await expect(bobCall).toContainText('muted');

  // Camera off then on again.
  await bobCall.getByRole('button', { name: 'Turn camera off' }).click();
  await expect(bobCall.getByRole('button', { name: 'Turn camera on' })).toBeVisible();
  await expect(adaCall.getByTestId('remote-video')).toBeHidden();
  await bobCall.getByRole('button', { name: 'Turn camera on' }).click();
  await expect(adaCall.getByTestId('remote-video')).toBeVisible();

  // Screen share is announced to the other side.
  await adaCall.getByRole('button', { name: 'Share screen' }).click();
  await expect(bobCall).toContainText('sharing their screen');
  await adaCall.getByRole('button', { name: 'Stop sharing screen' }).click();
  await expect(bobCall).not.toContainText('sharing their screen');

  // Hanging up ends it for both and leaves a line in the chat.
  await bobCall.getByRole('button', { name: 'End call' }).click();
  await expect(adaCall).toBeHidden();
  await expect(bobCall).toBeHidden();
  await expect(ada.page.getByRole('log').getByText(/Video call · \d+:\d\d/)).toBeVisible();
});

test('a declined call is recorded as missed for the caller', async ({ browser }) => {
  const ada = await signUp(browser, 'Ada');
  const bob = await signUp(browser, 'Bob');
  await startChatWith(ada.page, bob.username);

  await ada.page.getByRole('button', { name: 'Start voice call' }).click();
  await bob.page
    .getByRole('alertdialog', { name: 'Incoming call' })
    .getByRole('button', { name: 'Decline call' })
    .click();
  await expect(ada.page.getByRole('dialog', { name: 'Call' })).toBeHidden();
  await expect(ada.page.getByRole('log').getByText('Call declined · voice')).toBeVisible();
});

test('a group video call through the media server, with screen share', async ({ browser }) => {
  const ada = await signUp(browser, 'Ada');
  const bob = await signUp(browser, 'Bob');
  const cleo = await signUp(browser, 'Cleo');

  await ada.page.getByRole('button', { name: 'New chat' }).click();
  await ada.page.getByRole('tab', { name: 'New group' }).click();
  await ada.page.getByLabel('Group name').fill('Crew');
  for (const member of [bob, cleo]) {
    await ada.page.getByPlaceholder('@username').fill(member.username);
    await ada.page.getByRole('button', { name: 'Add' }).click();
  }
  await ada.page.getByRole('button', { name: /Create group/ }).click();
  await expect(ada.page).toHaveURL(/\/app\/c\//, { timeout: 20_000 });

  // Ada starts a video call; the others are offered it wherever they are.
  await ada.page.getByRole('button', { name: 'Start video call' }).click();
  const adaCall = ada.page.getByRole('dialog', { name: 'Group call' });
  await expect(adaCall).toContainText('1 in the call', { timeout: 20_000 });
  for (const other of [bob, cleo]) {
    const card = other.page.getByRole('alertdialog', { name: 'Incoming group call' });
    await expect(card).toContainText('group video call', { timeout: 20_000 });
  }
  await bob.page
    .getByRole('alertdialog', { name: 'Incoming group call' })
    .getByRole('button', { name: 'Join' })
    .click();
  await cleo.page
    .getByRole('alertdialog', { name: 'Incoming group call' })
    .getByRole('button', { name: 'Join' })
    .click();

  const bobCall = bob.page.getByRole('dialog', { name: 'Group call' });
  const cleoCall = cleo.page.getByRole('dialog', { name: 'Group call' });
  for (const call of [adaCall, bobCall, cleoCall]) {
    await expect(call).toContainText('3 in the call', { timeout: 20_000 });
    // Two other people's cameras are actually decoding frames.
    await expect
      .poll(
        () =>
          call
            .getByTestId('camera-remote')
            .evaluateAll(
              (els) =>
                (els as HTMLVideoElement[]).filter((el) => el.videoWidth > 0 && !el.paused).length,
            ),
        { timeout: 30_000 },
      )
      .toBe(2);
  }

  // Bob shares his screen; the others get it as a big tile.
  await bobCall.getByRole('button', { name: 'Share screen' }).click();
  for (const call of [adaCall, cleoCall]) {
    await expect(call.getByTestId('screen_share-remote')).toBeVisible({ timeout: 20_000 });
  }
  await bobCall.getByRole('button', { name: 'Stop sharing screen' }).click();
  await expect(adaCall.getByTestId('screen_share-remote')).toBeHidden({ timeout: 20_000 });

  // Everyone leaves; the history records it.
  await cleoCall.getByRole('button', { name: 'Leave call' }).click();
  await expect(adaCall).toContainText('2 in the call', { timeout: 20_000 });
  await bobCall.getByRole('button', { name: 'Leave call' }).click();
  await adaCall.getByRole('button', { name: 'Leave call' }).click();
  await expect(ada.page.getByRole('log').getByText(/Group video call · \d+:\d\d/)).toBeVisible({
    timeout: 20_000,
  });
});
