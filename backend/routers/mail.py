from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from core.dependencies import get_current_user
from core.secret_box import SecretUnavailable
from services.mail_service import (
    MailError,
    connect_gmail,
    delete_mail_settings,
    get_mail_settings,
    gmail_options,
    gmail_start_url,
    save_mail_settings,
    test_mail_settings,
)


router = APIRouter(prefix="/api/v1/mail", tags=["Mail"])


class MailSettingsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: Literal["gmail", "outlook", "zoho", "custom"]
    username: str = Field(min_length=3, max_length=255)
    # Omit to keep the saved password.
    password: str | None = Field(default=None, min_length=1, max_length=255)
    from_email: str | None = Field(default=None, max_length=255)
    from_name: str | None = Field(default=None, max_length=120)
    smtp_host: str | None = Field(default=None, max_length=255)
    smtp_port: int | None = Field(default=None, ge=1, le=65535)
    security: Literal["starttls", "ssl"] | None = None

    @model_validator(mode="after")
    def _custom_needs_server(self):
        if self.provider == "custom" and not (self.smtp_host and self.smtp_port and self.security):
            raise ValueError("A custom mail server needs a host, port and security setting.")
        if self.password is not None:
            # App passwords are often shown in groups ("abcd efgh ijkl mnop").
            self.password = self.password.replace(" ", "") if self.provider == "gmail" else self.password
        return self


class GmailStartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    from_name: str | None = Field(default=None, max_length=120)


class GmailConnectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=2048)
    state: str = Field(min_length=1, max_length=4096)


def _fail(error: Exception):
    raise HTTPException(status_code=400, detail=str(error))


@router.get("/options")
def mail_options(current_user=Depends(get_current_user)):
    """Which ways of sending this server offers (Connect Gmail needs an OAuth client)."""

    return gmail_options()


@router.post("/google/start")
def start_gmail(data: GmailStartRequest, current_user=Depends(get_current_user)):
    """Google's consent page for Connect Gmail (the browser goes there)."""

    try:
        return {"url": gmail_start_url(current_user["id"], data.from_name)}
    except MailError as error:
        _fail(error)


@router.post("/google/connect")
def finish_gmail(data: GmailConnectRequest, current_user=Depends(get_current_user)):
    """Called by the frontend's /api/mail/google/callback with Google's code."""

    try:
        return {"settings": connect_gmail(current_user["id"], data.code, data.state)}
    except (MailError, SecretUnavailable) as error:
        _fail(error)


@router.get("/settings")
def read_settings(current_user=Depends(get_current_user)):
    """The outgoing mail account (never the password)."""

    return {"settings": get_mail_settings(current_user["id"])}


@router.put("/settings")
def write_settings(data: MailSettingsRequest, current_user=Depends(get_current_user)):
    try:
        return {"settings": save_mail_settings(current_user["id"], data.model_dump())}
    except MailError as error:
        _fail(error)


@router.delete("/settings")
def remove_settings(current_user=Depends(get_current_user)):
    return {"deleted": delete_mail_settings(current_user["id"])}


@router.post("/settings/test")
def test_settings(current_user=Depends(get_current_user)):
    """Log in to the mail server to check the settings. Sends nothing."""

    try:
        return {"ok": True, "settings": test_mail_settings(current_user["id"])}
    except (MailError, SecretUnavailable) as error:
        _fail(error)
