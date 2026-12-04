import countryToCurrency from "country-to-currency";
import { HttpError } from "../../utils/http-error.js";

const countryDisplayNames = new Intl.DisplayNames(["en"], { type: "region" });
const countryCodeByName = new Map(
  Object.keys(countryToCurrency)
    .map((code) => [countryDisplayNames.of(code)?.toLowerCase(), code])
    .filter(([name]) => name),
);

export function getStudentCurrency(countryOfResidence) {
  const country = String(countryOfResidence || "").trim();
  const normalized = country.toUpperCase();
  const countryCode = /^[A-Z]{2}$/.test(normalized)
    ? normalized
    : countryCodeByName.get(country.toLowerCase());
  const currency = countryCode ? countryToCurrency[countryCode] : undefined;
  if (!currency) {
    throw new HttpError(
      422,
      "A recognized country of residence is required to determine the invoice currency.",
    );
  }
  return { countryCode, currency };
}

export function currencyFractionDigits(currency) {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
  } catch {
    throw new HttpError(422, "The currency code is not supported.");
  }
}

export function moneyToMinorUnits(value, currency, label = "Amount") {
  const digits = currencyFractionDigits(currency);
  const amount = typeof value === "string" ? value.trim() : String(value);
  const pattern = digits === 0
    ? /^\d+$/
    : new RegExp(`^\\d+(?:\\.\\d{1,${digits}})?$`);
  if (!pattern.test(amount)) {
    throw new HttpError(400, `${label} must use no more than ${digits} decimal places.`);
  }

  const [whole, fraction = ""] = amount.split(".");
  const scale = 10n ** BigInt(digits);
  const minorUnits = BigInt(whole) * scale
    + BigInt((fraction + "0".repeat(digits)).slice(0, digits) || "0");
  if (minorUnits <= 0n || minorUnits > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new HttpError(400, `${label} must be greater than zero and within the supported limit.`);
  }
  return Number(minorUnits);
}

export function formatMoney(minorUnits, currency, locale = undefined) {
  const digits = currencyFractionDigits(currency);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(minorUnits / (10 ** digits));
}

export function formatPdfMoney(minorUnits, currency) {
  const digits = currencyFractionDigits(currency);
  const amount = new Intl.NumberFormat("en", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(minorUnits / (10 ** digits));
  return `${currency} ${amount}`;
}
