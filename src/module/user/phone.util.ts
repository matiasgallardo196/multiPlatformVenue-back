const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Lleva un teléfono a formato E.164. Los números locales australianos
 * (0412 345 678) se completan con +61; los de otros países necesitan prefijo.
 * Devuelve null si no es un teléfono válido.
 */
export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^[+\d\s().-]+$/.test(trimmed)) return null;

  const digits = trimmed.replace(/\D/g, '');
  let phone: string;
  if (trimmed.startsWith('+')) {
    phone = `+${digits}`;
  } else if (digits.startsWith('00')) {
    phone = `+${digits.slice(2)}`;
  } else if (/^0\d{9}$/.test(digits)) {
    phone = `+61${digits.slice(1)}`;
  } else if (/^61\d{9}$/.test(digits)) {
    phone = `+${digits}`;
  } else {
    return null;
  }

  // "+61 (0)412..." -> "+61412..."
  phone = phone.replace(/^\+610/, '+61');
  return E164.test(phone) ? phone : null;
}

/** Telegram manda siempre el número internacional, con o sin el "+". */
export function normalizeTelegramPhone(raw: string): string | null {
  return normalizePhone(`+${raw.trim().replace(/^\+/, '')}`);
}
