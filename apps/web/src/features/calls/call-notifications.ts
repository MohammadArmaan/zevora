/** Closes the "incoming call" alert (and any repeat of it) once the call is dealt with here. */
export async function closeCallNotification(callId: string): Promise<void> {
  try {
    if (!('serviceWorker' in navigator)) return;
    const registration = await navigator.serviceWorker.getRegistration();
    const shown = (await registration?.getNotifications({ tag: `call-${callId}` })) ?? [];
    for (const notification of shown) notification.close();
  } catch {
    // Alerts are a convenience; never let them get in the way of a call.
  }
}
