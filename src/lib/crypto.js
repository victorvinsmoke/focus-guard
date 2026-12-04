const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const DERIVED_BITS = 256;

export const MIN_PIN_LENGTH = 4;
export const MAX_PIN_LENGTH = 64;

export function validatePinFormat(pin) {
  if (typeof pin !== "string") {
    return { ok: false, error: "El PIN debe ser una cadena de texto." };
  }
  const trimmedPin = pin.trim();
  if (trimmedPin.length < MIN_PIN_LENGTH) {
    return {
      ok: false,
      error: `El PIN o contraseña debe tener al menos ${MIN_PIN_LENGTH} caracteres.`
    };
  }
  if (trimmedPin.length > MAX_PIN_LENGTH) {
    return {
      ok: false,
      error: `El PIN o contraseña no puede superar los ${MAX_PIN_LENGTH} caracteres.`
    };
  }
  return { ok: true };
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    throw new Error("Invalid hex encoding");
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export async function hashPin(pin, existingSaltHex = null) {
  const trimmedPin = String(pin).trim();
  const saltBytes = existingSaltHex
    ? hexToBytes(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(SALT_BYTES));

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(trimmedPin),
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

export async function verifyPin(candidatePin, expectedHashHex, saltHex) {
  if (!candidatePin || !expectedHashHex || !saltHex) return false;
  try {
    const { hashHex } = await hashPin(candidatePin, saltHex);
    const derivedBytes = hexToBytes(hashHex);
    const expectedBytes = hexToBytes(expectedHashHex);
    if (derivedBytes.length !== expectedBytes.length) return false;

    // Accumulate XOR differences across all bytes to avoid early-exit timing leaks.
    let diffMask = 0;
    for (let i = 0; i < derivedBytes.length; i++) {
      diffMask |= derivedBytes[i] ^ expectedBytes[i];
    }
    return diffMask === 0;
  } catch {
    return false;
  }
}
