// Hides contact details (emails and Philippine mobile numbers) in logs and saved errors.

const EMAIL_IN_TEXT = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[^\s@<>"'(),;:]+/g;
const PH_MOBILE_IN_TEXT = /(?:\+?63|0)9\d{9}/g;

// Masks a Philippine mobile number (e.g. '+639171234567' -> '+63917****567').
export function maskPhone(phone) {
  if (typeof phone !== 'string' || phone.length <= 7) return '***';
  return `${phone.slice(0, 6)}****${phone.slice(-3)}`;
}

// Masks an email address (e.g. 'juan@adnu.edu.ph' -> 'j***@adnu.edu.ph').
export function maskEmail(email) {
  if (typeof email !== 'string' || !email.includes('@')) return '***';
  const [name, domain] = email.split('@');
  if (!domain) return '***';
  return `${name.charAt(0)}***@${domain}`;
}

// Masks either an email or a phone number depending on whether '@' is present.
export function maskRecipient(value) {
  if (typeof value !== 'string') return '***';
  return value.includes('@') ? maskEmail(value) : maskPhone(value);
}

// Replaces every email address and PH mobile number in free text, then caps length to maxLength.
export function maskContacts(text, maxLength = Infinity) {
  if (text == null) return text;
  const masked = String(text)
    .replace(EMAIL_IN_TEXT, (match) => maskEmail(match))
    .replace(PH_MOBILE_IN_TEXT, (match) => maskPhone(match));
  if (Number.isFinite(maxLength) && masked.length > maxLength) {
    if (maxLength <= 0) return '';
    return `${masked.slice(0, maxLength - 1)}…`;
  }
  return masked;
}
