
import logging
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool

from agents.resume_agent import extract_text, parse_profile
from core.config import settings
from core.dependencies import get_current_user
from schemas.resume import ResumeData, ResumeUpdate
from services.llm import LLMError
from services.resume_repository import (
    delete_resume,
    get_latest_active_resume,
    get_user_resume,
    list_user_resumes,
    save_resume,
    update_resume,
    update_resume_profile,
)


router = APIRouter(
    prefix="/api/v1/resumes",
    tags=["Resumes"]
)

logger = logging.getLogger(__name__)

# 4 MB: requests through Vercel can't be larger than 4.5 MB.
MAX_FILE_SIZE = 4 * 1024 * 1024

ALLOWED_TYPES = {
    ".pdf": {"application/pdf", "application/octet-stream"},
    ".docx": {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/octet-stream",
        "application/zip",
    },
}


def _serialize(resume, include_profile=True):
    data = {
        "resume_id": resume.id,
        "is_active": resume.is_active,
        "file_name": Path(resume.file_path).name if resume.file_path else None,
        "created_at": resume.created_at,
    }

    if include_profile:
        data["parsed_data"] = resume.parsed_json

    return data


@router.post("", status_code=status.HTTP_201_CREATED)
async def upload_resume(
    file: UploadFile = File(...),
    current_user=Depends(get_current_user)
):
    """Upload a PDF or DOCX (max 4 MB) and parse it into a profile.

    The new resume becomes the active one. Review the parsed profile and
    correct it with PATCH /resumes/{id} before starting a job search.
    """

    extension = Path(file.filename or "").suffix.lower()

    if extension not in ALLOWED_TYPES:
        raise HTTPException(
            status_code=400,
            detail="Only PDF and DOCX files are supported."
        )

    if file.content_type and file.content_type not in ALLOWED_TYPES[extension]:
        raise HTTPException(
            status_code=400,
            detail=f"Unexpected file type {file.content_type}."
        )

    file_content = await file.read(MAX_FILE_SIZE + 1)

    if len(file_content) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="Resume file must not exceed 4 MB."
        )

    # Magic bytes.
    if extension == ".pdf" and not file_content.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="Invalid PDF file.")

    if extension == ".docx" and not file_content.startswith(b"PK"):
        raise HTTPException(status_code=400, detail="Invalid DOCX file.")

    user_dir = Path(settings.UPLOAD_DIR) / str(current_user["id"])
    user_dir.mkdir(parents=True, exist_ok=True)

    saved_path = user_dir / f"{uuid4().hex}{extension}"
    await run_in_threadpool(saved_path.write_bytes, file_content)

    try:
        # PDF parsing and the LLM call are blocking: keep them off the
        # event loop so other requests (and SSE streams) keep flowing.
        resume_text = await run_in_threadpool(extract_text, str(saved_path))
        profile = await run_in_threadpool(parse_profile, resume_text)

    except ValueError as error:
        saved_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(error))

    except LLMError:
        saved_path.unlink(missing_ok=True)
        logger.exception("Resume parsing failed (LLM)")
        raise HTTPException(
            status_code=502,
            detail="The AI model could not parse the resume. Please try again."
        )

    except Exception:
        saved_path.unlink(missing_ok=True)
        logger.exception("Resume processing failed")
        raise HTTPException(
            status_code=500,
            detail="Resume processing failed. Please try again."
        )

    resume_id = await run_in_threadpool(
        save_resume,
        user_id=current_user["id"],
        file_path=str(saved_path),
        raw_text=resume_text,
        parsed_data=profile,
    )

    return {
        "message": "Resume uploaded and processed successfully.",
        "resume_id": resume_id,
        "parsed_data": profile,
    }


# Backwards-compatible path used by the earlier version of the API.
router.add_api_route(
    "/upload",
    upload_resume,
    methods=["POST"],
    status_code=status.HTTP_201_CREATED,
    include_in_schema=False,
)


@router.get("")
def list_resumes(current_user=Depends(get_current_user)):
    resumes = list_user_resumes(current_user["id"])

    return {
        "total": len(resumes),
        "resumes": [_serialize(resume, include_profile=False) for resume in resumes],
    }


@router.get("/me")
def get_my_resume(current_user=Depends(get_current_user)):
    resume = get_latest_active_resume(current_user["id"])

    if resume is None:
        raise HTTPException(status_code=404, detail="No active resume found.")

    return _serialize(resume)


@router.put("/me")
def update_my_resume(
    profile: ResumeData,
    current_user=Depends(get_current_user)
):
    parsed_data = profile.model_dump()

    resume_id = update_resume_profile(
        user_id=current_user["id"],
        parsed_data=parsed_data
    )

    if resume_id is None:
        raise HTTPException(status_code=404, detail="No active resume found.")

    return {
        "message": "Resume profile updated successfully.",
        "resume_id": resume_id,
        "parsed_data": parsed_data
    }


@router.get("/{resume_id}")
def get_resume(resume_id: int, current_user=Depends(get_current_user)):
    resume = get_user_resume(current_user["id"], resume_id)

    if resume is None:
        raise HTTPException(status_code=404, detail="Resume not found.")

    return _serialize(resume)


@router.patch("/{resume_id}")
def patch_resume(
    resume_id: int,
    data: ResumeUpdate,
    current_user=Depends(get_current_user),
):
    """Correct the parsed profile (RES-3) and/or make this resume active."""

    if data.parsed_data is None and data.is_active is None:
        raise HTTPException(status_code=400, detail="Nothing to update.")

    updated = update_resume(
        user_id=current_user["id"],
        resume_id=resume_id,
        parsed_data=data.parsed_data.model_dump() if data.parsed_data else None,
        is_active=data.is_active,
    )

    if updated is None:
        raise HTTPException(status_code=404, detail="Resume not found.")

    return _serialize(get_user_resume(current_user["id"], resume_id))


@router.delete("/{resume_id}")
def remove_resume(resume_id: int, current_user=Depends(get_current_user)):
    """Delete the file and its personal data."""

    outcome = delete_resume(current_user["id"], resume_id)

    if outcome is None:
        raise HTTPException(status_code=404, detail="Resume not found.")

    return {"message": "Resume deleted.", "resume_id": resume_id, "result": outcome}
