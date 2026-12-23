/** How each currency may be written. Any other currency needs its three-letter code in the email. */
const WRITTEN_AS: Readonly<Record<string, RegExp>> = {
  INR: /₹|\/-|(?<![a-z])(?:rs|inr|rupees?)(?![a-z])/i,
  USD: /\$|(?<![a-z])(?:usd|dollars?)(?![a-z])/i,
  EUR: /€|(?<![a-z])(?:eur|euros?)(?![a-z])/i,
  GBP: /£|(?<![a-z])(?:gbp|pounds?)(?![a-z])/i,
};

/** Turns "rs", "Rs." or "₹" into INR. Returns null when the text does not name one currency. */
export function normaliseCurrency(text: string): string | null {
  const upper = text.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(upper)) return upper;
  const codes = Object.keys(WRITTEN_AS).filter((code) => currencyAppears(text, code));
  return codes.length === 1 ? (codes[0] ?? null) : null;
}

export function currencyAppears(text: string, currency: string): boolean {
  const pattern = WRITTEN_AS[currency] ?? new RegExp(`(?<![a-z])${currency}(?![a-z])`, 'i');
  return pattern.test(text);
}
