
from fastapi import APIRouter, HTTPException, status
from fastapi import Depends
from core.dependencies import get_current_user

from schemas.auth import (
    RegisterRequest,
    LoginRequest,
    RefreshRequest,
    LogoutRequest,
    DeleteAccountRequest,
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
from services import login_throttle
from services.agent_run_repository import get_active_run
from services.user_data_service import delete_user_account, delete_user_data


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

    wait = login_throttle.retry_after_seconds(data.email)

    if wait:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed sign-in attempts. Try again later.",
            headers={"Retry-After": str(wait)},
        )

    user = authenticate_user(
        email=data.email,
        password=data.password,
    )

    if not user:
        login_throttle.record_failure(data.email)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    login_throttle.record_success(data.email)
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


def _ensure_no_active_run(user_id: int):
    if get_active_run(user_id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A job search is still running. Try again when it finishes.",
        )


@users_router.delete("/me/data")
def delete_my_data(current_user: dict = Depends(get_current_user)):
    """Delete resumes (and files), preferences, matches, approvals,
    applications and workflow checkpoints. The account stays."""

    _ensure_no_active_run(current_user["id"])
    counts = delete_user_data(current_user["id"])

    return {"message": "Your data has been deleted.", "deleted": counts}


@users_router.delete("/me")
def delete_my_account(
    data: DeleteAccountRequest,
    current_user: dict = Depends(get_current_user),
):
    """Delete the account and everything in it. Requires the password."""

    email = current_user["email"]
    wait = login_throttle.retry_after_seconds(email)

    if wait:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many wrong passwords. Try again later.",
            headers={"Retry-After": str(wait)},
        )

    if not authenticate_user(email=email, password=data.password):
        login_throttle.record_failure(email)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Password is incorrect.",
        )

    _ensure_no_active_run(current_user["id"])
    counts = delete_user_account(current_user["id"])

    return {"message": "Your account has been deleted.", "deleted": counts}
