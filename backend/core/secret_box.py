"""Encrypt small secrets (mail passwords) before they're stored."""

import base64

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from core.config import settings


class SecretUnavailable(Exception):
    """The stored secret can't be decrypted (the key changed)."""


def _fernet() -> Fernet:
    if settings.SECRETS_ENCRYPTION_KEY:
        return Fernet(settings.SECRETS_ENCRYPTION_KEY.encode())

    key = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=b"relay-secret-box-v1",
        info=b"stored-secrets",
    ).derive(settings.JWT_SECRET_KEY.encode())
    return Fernet(base64.urlsafe_b64encode(key))


def encrypt(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except (InvalidToken, ValueError) as error:
        raise SecretUnavailable(
            "The saved mail password can't be read anymore. Enter it again in Settings."
        ) from error
