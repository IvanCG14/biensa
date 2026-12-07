"""Cifrado de PII a nivel de columna: AES-256-GCM con AAD ligada a (persona, campo) + índice ciego HMAC-SHA256.
Formato del blob:  0x01 (versión de clave) || nonce(12) || ciphertext||tag(16).
La clave NO vive en la base de datos: llega por entorno/secret manager. Rotación: nueva versión de clave + re-cifrado en lote."""
from __future__ import annotations
import base64, hashlib, hmac, os, re
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


class PiiCipher:
    def __init__(self, enc_key: bytes, index_key: bytes, version: int = 1):
        if len(enc_key) != 32 or len(index_key) != 32:
            raise ValueError("las claves deben ser de 32 bytes (base64 de 32 B)")
        self._aead, self._idx, self.version = AESGCM(enc_key), index_key, version

    @classmethod
    def from_b64(cls, enc_b64: str, idx_b64: str, version: int = 1) -> "PiiCipher":
        return cls(base64.b64decode(enc_b64), base64.b64decode(idx_b64), version)

    @staticmethod
    def _aad(person_id: str, field: str) -> bytes:
        return f"identity.person:{person_id}:{field}".encode()

    def encrypt(self, plaintext: str, person_id: str, field: str) -> bytes:
        nonce = os.urandom(12)
        return bytes([self.version]) + nonce + self._aead.encrypt(nonce, plaintext.encode(), self._aad(person_id, field))

    def decrypt(self, blob: bytes, person_id: str, field: str) -> str:
        blob = bytes(blob)
        if blob[0] != self.version:
            raise ValueError(f"versión de clave {blob[0]} no disponible")
        return self._aead.decrypt(blob[1:13], blob[13:], self._aad(person_id, field)).decode()

    def blind_index(self, national_id: str) -> bytes:
        norm = re.sub(r"[\s\-]", "", national_id).upper()
        return hmac.new(self._idx, norm.encode(), hashlib.sha256).digest()


def validate_cedula(c: str) -> bool:
    """Cédula ecuatoriana: 10 dígitos, provincia 01-24 o 30, 3.er dígito < 6, verificador módulo 10."""
    if not re.fullmatch(r"[0-9]{10}", c):
        return False
    prov = int(c[:2])
    if not (1 <= prov <= 24 or prov == 30) or int(c[2]) >= 6:
        return False
    total = 0
    for i in range(9):
        d = int(c[i]) * (2 if i % 2 == 0 else 1)
        total += d - 9 if d > 9 else d
    return (10 - total % 10) % 10 == int(c[9])
