
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from core.dependencies import get_current_user
from schemas.preferences import PreferenceData, StandardAnswersUpdate
from services.answer_profile_service import get_standard_answers, update_standard_answers
from services.learned_answer_service import (
    delete_learned,
    learning_enabled,
    list_learned,
    personal_enabled,
    set_learning_enabled,
    set_personal_enabled,
    update_learned,
)

from services.preferences_repository import (
    get_user_preferences,
    preferences_to_dict,
    save_user_preferences,
)


router = APIRouter(
    prefix="/api/v1/preferences",
    tags=["Preferences"]
)


@router.get("")
def get_preferences(
    current_user=Depends(get_current_user)
):
    preferences = get_user_preferences(current_user["id"])

    if preferences is None:
        raise HTTPException(
            status_code=404,
            detail="Preferences not found."
        )

    return preferences_to_dict(preferences)


@router.put("")
def update_preferences(
    data: PreferenceData,
    current_user=Depends(get_current_user)
):
    preferences = save_user_preferences(
        user_id=current_user["id"],
        preferences=data.model_dump()
    )

    return {
        "message": "Preferences saved successfully.",
        "preferences": preferences_to_dict(preferences),
    }


@router.get("/answers")
def get_answers(current_user=Depends(get_current_user)):
    """Saved answers to questions most employers ask."""

    return {"answers": get_standard_answers(current_user["id"])}


@router.patch("/answers")
def patch_answers(
    data: StandardAnswersUpdate,
    current_user=Depends(get_current_user),
):
    changes = data.model_dump(exclude_unset=True)
    return {"answers": update_standard_answers(current_user["id"], changes)}


class LearnedAnswerUpdate(BaseModel):
    answer: str = Field(min_length=1, max_length=3000)


class LearningSetting(BaseModel):
    enabled: bool | None = None
    # Also keep answers to personal questions (encrypted, never sent to the AI).
    personal: bool | None = None


@router.get("/learned")
def get_learned(current_user=Depends(get_current_user)):
    """Answers saved from the user's own application forms."""

    return {
        "learning_enabled": learning_enabled(current_user["id"]),
        "personal_enabled": personal_enabled(current_user["id"]),
        "items": list_learned(current_user["id"]),
    }


@router.put("/learned/settings")
def put_learning_setting(data: LearningSetting, current_user=Depends(get_current_user)):
    user_id = current_user["id"]
    deleted = 0
    if data.enabled is not None:
        set_learning_enabled(user_id, data.enabled)
    if data.personal is not None:
        deleted = set_personal_enabled(user_id, data.personal)
    return {
        "learning_enabled": learning_enabled(user_id),
        "personal_enabled": personal_enabled(user_id),
        "deleted": deleted,
    }


@router.patch("/learned/{learned_id}")
def patch_learned(learned_id: int, data: LearnedAnswerUpdate, current_user=Depends(get_current_user)):
    try:
        return {"item": update_learned(current_user["id"], learned_id, data.answer)}
    except LookupError as error:
        raise HTTPException(status_code=404, detail=str(error))
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.delete("/learned/{learned_id}")
def remove_learned(learned_id: int, current_user=Depends(get_current_user)):
    if not delete_learned(current_user["id"], learned_id):
        raise HTTPException(status_code=404, detail="Saved answer not found.")
    return {"deleted": 1}


@router.delete("/learned")
def remove_all_learned(current_user=Depends(get_current_user)):
    return {"deleted": delete_learned(current_user["id"])}
