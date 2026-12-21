"""AES-256-GCM string encryption wire-compatible with src/lib/crypto/secret.ts."""

from __future__ import annotations

import base64
import hashlib
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.config import get_config


def encryption_key(material: str) -> bytes:
    if not material or len(material) < 16:
        raise ValueError("TOKEN_ENCRYPTION_KEY must be at least 16 characters.")
    return hashlib.sha256(material.encode("utf-8")).digest()


def encrypt_string(plain: str, material: str) -> str:
    key = encryption_key(material)
    iv = os.urandom(12)
    aesgcm = AESGCM(key)
    # cryptography returns ciphertext || 16-byte tag; Node layout is iv || tag || ciphertext.
    ct_and_tag = aesgcm.encrypt(iv, plain.encode("utf-8"), None)
    ciphertext, tag = ct_and_tag[:-16], ct_and_tag[-16:]
    return base64.b64encode(iv + tag + ciphertext).decode("ascii")


def decrypt_string(payload: str, material: str) -> str:
    key = encryption_key(material)
    raw = base64.b64decode(payload)
    if len(raw) < 28:
        raise ValueError("Encrypted payload is truncated.")
    iv, tag, ciphertext = raw[:12], raw[12:28], raw[28:]
    aesgcm = AESGCM(key)
    return aesgcm.decrypt(iv, ciphertext + tag, None).decode("utf-8")


def require_encryption_key() -> str:
    key = get_config().token_encryption_key
    if len(key) < 16:
        raise ValueError("Set TOKEN_ENCRYPTION_KEY before connecting Google or encrypting secrets.")
    return key

