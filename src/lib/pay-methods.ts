/** H24.1: forces the card option on every buy-credits screen. Cashfree shows it by itself when its keys are set, so this stays off. */
export const CARD_PAYMENTS = false;

/** A 10-digit Indian mobile number from what was typed (spaces, +91 or a leading 0 allowed), or "" when it is not one. */
export function indianMobile(value: string): string {
  const digits = value.replace(/[\s-]/g, "").replace(/^(\+91|91(?=\d{10}$)|0)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? digits : "";
}
