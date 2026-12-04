const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const DERIVED_BITS = 256;

export const MIN_PIN_LENGTH = 4;
export const MAX_PIN_LENGTH = 64;

/**
 * Validates that a PIN or password meets length requirements.
 *
 * @param {string} pin
 * @returns {{ ok: boolean, error?: string }}
 */
export function validatePinFormat(pin) {
  if (typeof pin !== "string") {
    return { ok: false, error: "El PIN debe ser una cadena de texto." };
  }
  const value = pin.trim();
  if (value.length < MIN_PIN_LENGTH) {
    return {
      ok: false,
      error: `El PIN o contraseña debe tener al menos ${MIN_PIN_LENGTH} caracteres.`
    };
  }
  if (value.length > MAX_PIN_LENGTH) {
    return {
      ok: false,
      error: `El PIN o contraseña no puede superar los ${MAX_PIN_LENGTH} caracteres.`
    };
  }
  return { ok: true };
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    throw new Error("Invalid hex string");
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Derives a salted PBKDF2-SHA256 hash for a PIN/password using Web Crypto API.
 *
 * @param {string} pin
 * @param {string | null} [existingSaltHex]
 * @returns {Promise<{ hashHex: string, saltHex: string }>}
 */
export async function hashPin(pin, existingSaltHex = null) {
  const normalized = String(pin).trim();
  const saltBytes = existingSaltHex
    ? hexToBytes(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(SALT_BYTES));

  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(normalized),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );

  const derivedBuffer = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256"
    },
    keyMaterial,
    DERIVED_BITS
  );

  return {
    hashHex: bytesToHex(new Uint8Array(derivedBuffer)),
    saltHex: bytesToHex(saltBytes)
  };
}

/**
 * Verifies a candidate PIN against a stored hash and salt.
 *
 * @param {string} candidatePin
 * @param {string} expectedHashHex
 * @param {string} saltHex
 * @returns {Promise<boolean>}
 */
export async function verifyPin(candidatePin, expectedHashHex, saltHex) {
  if (!candidatePin || !expectedHashHex || !saltHex) return false;
  try {
    const { hashHex } = await hashPin(candidatePin, saltHex);
    return constantTimeEqual(hexToBytes(hashHex), hexToBytes(expectedHashHex));
  } catch {
    return false;
  }
}
