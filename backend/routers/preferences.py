
from fastapi import APIRouter, Depends, HTTPException

from core.dependencies import get_current_user
from schemas.preferences import PreferenceData, StandardAnswersUpdate
from services.answer_profile_service import get_standard_answers, update_standard_answers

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
