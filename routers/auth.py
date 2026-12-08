
from fastapi import APIRouter, HTTPException, status
from fastapi import Depends
from core.dependencies import get_current_user

from schemas.auth import (
    RegisterRequest,
    LoginRequest,
    RefreshRequest,
    LogoutRequest,
    UserResponse,
    TokenResponse,
)

from services.auth_service import (
    register_user,
    authenticate_user,
    issue_tokens,
    rotate_refresh_token,
    revoke_refresh_token,
)
from services.user_data_service import delete_user_data


router = APIRouter(
    prefix="/api/v1/auth",
    tags=["Authentication"],
)


@router.post(
    "/register",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(data: RegisterRequest):

    try:
        user = register_user(
            email=data.email,
            password=data.password,
        )

        return {
            "id": user.id,
            "email": user.email,
        }

    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(error),
        )


@router.post("/login", response_model=TokenResponse)
def login(data: LoginRequest):

    user = authenticate_user(
        email=data.email,
        password=data.password,
    )

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    return issue_tokens(user["id"])


@router.post("/refresh", response_model=TokenResponse)
def refresh(data: RefreshRequest):

    tokens = rotate_refresh_token(data.refresh_token)

    if not tokens:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired refresh token.",
        )

    return tokens


@router.post("/logout")
def logout(data: LogoutRequest):

    revoked = revoke_refresh_token(data.refresh_token)

    if not revoked:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or already revoked refresh token.",
        )

    return {"message": "Logged out successfully."}

@router.get("/me", response_model=UserResponse)
def get_me(current_user: dict = Depends(get_current_user)):
    """Return the currently authenticated user."""

    return current_user


# ----------------------------------------------------------------------
# /users
# ----------------------------------------------------------------------

users_router = APIRouter(
    prefix="/api/v1/users",
    tags=["Users"],
)


@users_router.get("/me", response_model=UserResponse)
def get_current_user_profile(current_user: dict = Depends(get_current_user)):
    """Return the currently authenticated user."""

    return current_user


@users_router.delete("/me/data")
def delete_my_data(current_user: dict = Depends(get_current_user)):
    """Delete resumes (and files), matches, approvals and applications."""

    counts = delete_user_data(current_user["id"])

    return {"message": "Your data has been deleted.", "deleted": counts}
