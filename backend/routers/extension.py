"""
Browser extension endpoints.

/api/v1/extension/*         signed-in user (JWT): pairing codes, connections
/api/v1/extension/client/*  the extension (extension token): pair, read the
                            armed application, download its resume, report
                            the submission
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from core.dependencies import get_current_user
from services import extension_service as ext
from services.application_repository import ApplicationStateError
from services.form_answer_service import FormField


router = APIRouter(prefix="/api/v1/extension", tags=["Browser extension"])
client_router = APIRouter(prefix="/api/v1/extension/client", tags=["Browser extension"])


# ----------------------------------------------------------------------
# Signed-in user
# ----------------------------------------------------------------------

@router.post("/pairing-codes", status_code=status.HTTP_201_CREATED)
def create_pairing_code(current_user=Depends(get_current_user)):
    """A one-time code to type into the extension (valid 10 minutes)."""

    return ext.create_pairing_code(current_user["id"])


@router.get("/connections")
def list_connections(current_user=Depends(get_current_user)):
    return {"connections": ext.list_connections(current_user["id"])}


@router.delete("/connections/{connection_id}")
def revoke_connection(connection_id: int, current_user=Depends(get_current_user)):
    if not ext.revoke_connection(current_user["id"], connection_id):
        raise HTTPException(status_code=404, detail="Connection not found.")

    return {"message": "Extension disconnected."}


# ----------------------------------------------------------------------
# Extension
# ----------------------------------------------------------------------

def get_extension_user(authorization: Annotated[str | None, Header()] = None) -> dict:
    token = ""

    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()

    user = ext.authenticate_extension_token(token)

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This browser isn't connected. Pair the extension again from Settings.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return user


class PairRequest(BaseModel):
    code: str = Field(min_length=8, max_length=20)
    label: str | None = Field(default=None, max_length=100)


class AnswerFieldsRequest(BaseModel):
    fields: list[FormField] = Field(min_length=1, max_length=80)


class FoundEmail(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    context: str | None = Field(default=None, max_length=1000)


class ApplyEmailRequest(BaseModel):
    emails: list[FoundEmail] = Field(min_length=1, max_length=5)
    subject: str | None = Field(default=None, max_length=300)
    page_host: str | None = Field(default=None, max_length=255)


class LearnedItem(BaseModel):
    label: str = Field(min_length=1, max_length=400)
    description: str | None = Field(default=None, max_length=600)
    type: str = Field(default="text", max_length=20)
    value: str | None = Field(default=None, max_length=5000)
    choices: list[str] = Field(default_factory=list, max_length=20)


class LearnRequest(BaseModel):
    items: list[LearnedItem] = Field(min_length=1, max_length=80)
    page_host: str | None = Field(default=None, max_length=255)


class SubmittedRequest(BaseModel):
    page_host: str | None = Field(default=None, max_length=255)


@client_router.post("/pair")
def pair(data: PairRequest):
    result = ext.pair_extension(data.code, data.label)

    if result is None:
        raise HTTPException(
            status_code=400,
            detail="That code is wrong, used or expired. Create a new one in Settings.",
        )

    return result


@client_router.get("/me")
def me(user=Depends(get_extension_user)):
    return {"email": user["email"]}


@client_router.post("/disconnect")
def disconnect(user=Depends(get_extension_user)):
    ext.revoke_connection(user["id"], user["token_id"])
    return {"message": "Disconnected."}


@client_router.get("/session")
def active_session(user=Depends(get_extension_user)):
    """The application armed with "Apply with extension", if any."""

    return {"session": ext.get_active_session(user["id"])}


def _raise_session_error(error: Exception):
    if isinstance(error, LookupError):
        raise HTTPException(status_code=404, detail=str(error))

    raise HTTPException(status_code=409, detail=str(error))


@client_router.get("/sessions/{session_id}/kit")
def kit(session_id: str, user=Depends(get_extension_user)):
    try:
        return ext.build_kit(user, session_id)
    except (LookupError, ext.ApplySessionError) as error:
        _raise_session_error(error)


@client_router.get("/sessions/{session_id}/resume")
def resume(session_id: str, user=Depends(get_extension_user)):
    try:
        path, filename = ext.resume_file(user, session_id)
    except (LookupError, ext.ApplySessionError) as error:
        _raise_session_error(error)

    media = "application/pdf" if path.suffix.lower() == ".pdf" else (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )

    return FileResponse(
        path,
        media_type=media,
        filename=filename,
        headers={"Cache-Control": "no-store"},
    )


@client_router.post("/sessions/{session_id}/answers")
def answers(session_id: str, data: AnswerFieldsRequest, user=Depends(get_extension_user)):
    """Answers for the form questions on the page, each sure/check/unknown."""

    try:
        return ext.answer_form(user, session_id, data.fields)
    except (LookupError, ext.ApplySessionError) as error:
        _raise_session_error(error)


@client_router.post("/sessions/{session_id}/apply-email")
def apply_email(session_id: str, data: ApplyEmailRequest, user=Depends(get_extension_user)):
    """The posting page has no form but says where to email the application."""

    from services.email_apply_service import record_page_emails

    try:
        return record_page_emails(
            user,
            session_id,
            [e.model_dump() for e in data.emails],
            data.subject,
            data.page_host,
        )
    except (LookupError, ext.ApplySessionError) as error:
        _raise_session_error(error)


@client_router.post("/sessions/{session_id}/learn")
def learn(session_id: str, data: LearnRequest, user=Depends(get_extension_user)):
    """Answers the user typed on the form (sent when they submit it)."""

    try:
        return ext.learn_from_form(user, session_id, [i.model_dump() for i in data.items], data.page_host)
    except LookupError as error:
        # 410, not 404: the extension drops these answers instead of retrying.
        raise HTTPException(status_code=410, detail=str(error))


@client_router.post("/sessions/{session_id}/submitted")
def submitted(session_id: str, data: SubmittedRequest, user=Depends(get_extension_user)):
    try:
        return ext.mark_submitted_from_extension(user, session_id, data.page_host)
    except (LookupError, ext.ApplySessionError, ApplicationStateError) as error:
        _raise_session_error(error)


@client_router.post("/sessions/{session_id}/cancel")
def cancel(session_id: str, user=Depends(get_extension_user)):
    ext.end_session(user["id"], session_id, "cancelled")
    return {"message": "Stopped."}
