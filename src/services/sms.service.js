// Sends SMS notifications. Switches between providers (see SMS_PROVIDER in constants.js):
// - CONSOLE (default): logs to the terminal for free local development.
// - TWILIO: sends via Twilio trial/account.
// - ANDROID_GATEWAY: sends via an Android phone gateway HTTP API.
import {
  NOTIFICATION_ERROR_MAX_LENGTH,
  NOTIFICATION_TIMEOUT_MS,
  PH_MOBILE_PATTERN,
  SMS_MAX_LENGTH,
  SMS_PROVIDER,
} from '../config/constants.js';
import { env } from '../config/env.js';
import { maskContacts, maskPhone } from '../utils/mask.js';

export { maskPhone };

function providerFetch(url, options) {
  return fetch(url, {
    ...options,
    signal: AbortSignal.timeout(NOTIFICATION_TIMEOUT_MS),
  });
}

// Sends an SMS. Catch errors internally so failures never crash the app.
export async function sendSms({ to, message }) {
  if (!to) {
    console.warn('[sms] Skipped: recipient phone number is missing.');
    return { success: false, error: 'Recipient phone missing' };
  }

  // Verify Philippine mobile format (+639XXXXXXXXX).
  if (!PH_MOBILE_PATTERN.test(to)) {
    console.warn(`[sms] Skipped: invalid phone format '${maskPhone(to)}'. Expected +639XXXXXXXXX.`);
    return { success: false, error: 'Invalid phone format' };
  }

  const body = String(message ?? '');
  const maskedTo = maskPhone(to);

  if (body.length > SMS_MAX_LENGTH) {
    console.warn(`[sms] Warning: message to ${maskedTo} is ${body.length} chars (limit: ${SMS_MAX_LENGTH}).`);
  }

  try {
    switch (env.sms.provider) {
      case SMS_PROVIDER.CONSOLE:
        // Privacy: only print message body when DEBUG_NOTIFICATIONS=true
        console.log(`[sms:console] To: ${maskedTo} (${body.length}/${SMS_MAX_LENGTH} chars)`);
        if (process.env.DEBUG_NOTIFICATIONS === 'true') {
          console.log(`[sms:console] Message: ${body}`);
        }
        return { success: true, mode: SMS_PROVIDER.CONSOLE };

      case SMS_PROVIDER.TWILIO: {
        if (!env.sms.apiUrl || !env.sms.apiKey) {
          console.warn('[sms:twilio] Missing SMS_API_URL or SMS_API_KEY.');
          return { success: false, error: 'Twilio configuration missing' };
        }
        const res = await providerFetch(env.sms.apiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization: `Basic ${Buffer.from(env.sms.apiKey).toString('base64')}`,
          },
          body: new URLSearchParams({
            To: to,
            From: env.sms.from,
            Body: body,
          }),
        });
        if (!res.ok) {
          const bodyText = await res.text().catch(() => '');
          throw new Error(maskContacts(`Twilio HTTP ${res.status}: ${bodyText}`, NOTIFICATION_ERROR_MAX_LENGTH));
        }
        console.log(`[sms:twilio] Sent SMS to ${maskedTo}`);
        return { success: true, mode: SMS_PROVIDER.TWILIO };
      }

      case SMS_PROVIDER.ANDROID_GATEWAY: {
        if (!env.sms.apiUrl) {
          console.warn('[sms:android-gateway] Missing SMS_API_URL.');
          return { success: false, error: 'Android gateway URL missing' };
        }
        const res = await providerFetch(env.sms.apiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(env.sms.apiKey && {
              Authorization: env.sms.apiKey,
              'x-api-key': env.sms.apiKey,
            }),
          },
          body: JSON.stringify({
            to,
            message: body,
          }),
        });
        if (!res.ok) {
          const bodyText = await res.text().catch(() => '');
          throw new Error(maskContacts(`Android gateway HTTP ${res.status}: ${bodyText}`, NOTIFICATION_ERROR_MAX_LENGTH));
        }
        console.log(`[sms:android-gateway] Dispatched SMS to ${maskedTo}`);
        return { success: true, mode: SMS_PROVIDER.ANDROID_GATEWAY };
      }

      default:
        console.warn(`[sms] Unknown SMS provider '${env.sms.provider}'.`);
        return { success: false, error: `Unknown provider: ${env.sms.provider}` };
    }
  } catch (err) {
    // Failures must never break the user's HTTP request.
    const reason = err?.name === 'TimeoutError'
      ? `SMS provider did not answer within ${NOTIFICATION_TIMEOUT_MS / 1000} seconds`
      : maskContacts(err?.message || 'Unknown SMS error', NOTIFICATION_ERROR_MAX_LENGTH);
    console.error(`[sms] Failed to send SMS to ${maskedTo}:`, reason);
    return { success: false, error: reason };
  }
}
