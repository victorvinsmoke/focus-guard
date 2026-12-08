package com.focusguard.app.core

import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

object PinCrypto {
    private const val ALGORITHM = "PBKDF2WithHmacSHA256"
    private const val ITERATIONS = 120_000
    private const val KEY_LENGTH_BITS = 256
    private const val SALT_BYTES = 16
    const val MIN_PIN_LENGTH = 4
    const val MAX_PIN_LENGTH = 64

    data class PinDigest(val hashHex: String, val saltHex: String)

    fun validatePinFormat(pin: String): String? {
        val trimmed = pin.trim()
        return when {
            trimmed.length < MIN_PIN_LENGTH ->
                "El PIN o contraseña debe tener al menos $MIN_PIN_LENGTH caracteres."
            trimmed.length > MAX_PIN_LENGTH ->
                "El PIN o contraseña no puede superar los $MAX_PIN_LENGTH caracteres."
            else -> null
        }
    }

    fun hashPin(pin: String, existingSaltHex: String? = null): PinDigest {
        val salt = if (existingSaltHex != null) {
            hexToBytes(existingSaltHex)
        } else {
            ByteArray(SALT_BYTES).also { SecureRandom().nextBytes(it) }
        }

        val chars = pin.trim().toCharArray()
        val spec = PBEKeySpec(chars, salt, ITERATIONS, KEY_LENGTH_BITS)
        return try {
            val factory = SecretKeyFactory.getInstance(ALGORITHM)
            val derived = factory.generateSecret(spec).encoded
            PinDigest(
                hashHex = bytesToHex(derived),
                saltHex = bytesToHex(salt)
            )
        } finally {
            spec.clearPassword()
            chars.fill('\u0000')
        }
    }

    fun verifyPin(candidatePin: String, expectedHashHex: String?, saltHex: String?): Boolean {
        if (candidatePin.isBlank() || expectedHashHex.isNullOrEmpty() || saltHex.isNullOrEmpty()) {
            return false
        }
        return runCatching {
            val derived = hashPin(candidatePin, saltHex)
            MessageDigest.isEqual(hexToBytes(derived.hashHex), hexToBytes(expectedHashHex))
        }.getOrDefault(false)
    }

    private fun bytesToHex(bytes: ByteArray): String =
        bytes.joinToString(separator = "") { "%02x".format(it) }

    private fun hexToBytes(hex: String): ByteArray {
        require(hex.length % 2 == 0) { "Invalid hex length" }
        return ByteArray(hex.length / 2) { index ->
            hex.substring(index * 2, index * 2 + 2).toInt(16).toByte()
        }
    }
}
