/** Format measured currency amounts. Callers convert minor units before display. */
export function currencyFormatter(locale, { currency, ...options }) {
  if (currency !== "TRY") return new Intl.NumberFormat(locale, { ...options, style:"currency", currency });
  const number = new Intl.NumberFormat(locale, {
    ...options, minimumFractionDigits:2, maximumFractionDigits:2,
  });
  return { format: value => number.format(value) + " ₺" };
}

const lira = currencyFormatter("tr-TR", { currency:"TRY" });
const signedLira = currencyFormatter("tr-TR", { currency:"TRY", signDisplay:"exceptZero" });

export function formatTry(value, signed = false) {
  return value == null ? "—" : (signed ? signedLira : lira).format(value);
}
