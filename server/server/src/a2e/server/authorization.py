"""
Authorization dependencies for FastAPI routes.

Usage:
    Use the provided dependencies (e.g., require_admin) with FastAPI's Depends to restrict access to
    certain routes.

    These dependencies will raise HTTP 403 if the user is not authorized.

    Example:

        from fastapi import APIRouter, Depends
        from a2e.server.authorization import require_admin

        router = APIRouter()

        @router.post("/dangerous-thing", dependencies=[Depends(require_admin)])
        async def dangerous_thing(...):
            ...

    The require_admin dependency allows only admin or system users to access the route.
    It expects authentication to be enabled and the request.user to be set by the authentication.
"""

from urllib.parse import urlsplit

from fastapi import HTTPException, Request

from a2e.config import get_env_support_email, get_env_workspace_remote_hosts
from a2e.server.bearer_auth import A2EUser


def is_admin(request: Request) -> bool:
    if not request.app.state.authentication_enabled:
        return True
    user = getattr(request, "user", None)
    return isinstance(user, A2EUser) and user.is_admin


def require_admin(request: Request) -> None:
    """
    FastAPI dependency to restrict access to admin or system users only.

    Usage:
        Add as a dependency to any route that should only be accessible by admin or system users:

            @router.post("/dangerous-thing", dependencies=[Depends(require_admin)])
            async def dangerous_thing(...):
                ...

    Behavior:
        - Allows access if the authenticated user is an admin or a system user.
        - Raises HTTP 403 Forbidden if the user is not authorized.
        - Allows access if authentication is not enabled.
    """
    if not is_admin(request):
        raise HTTPException(
            status_code=403,
            detail="Only admin or system users can perform this action.",
        )


def can_manage_workspace(request: Request) -> bool:
    if getattr(request.state, "personal_workspace", False):
        return isinstance(request.user, A2EUser) and not request.user.is_viewer
    return is_admin(request)


def require_workspace_remote_url(request: Request, value: str) -> None:
    if not getattr(request.state, "personal_workspace", False):
        return
    try:
        url = urlsplit(value)
        allowed = (
            url.scheme == "https"
            and url.username is None
            and url.port in (None, 443)
            and url.hostname in get_env_workspace_remote_hosts()
        )
    except ValueError:
        allowed = False
    if not allowed:
        raise HTTPException(422, "请选择本站已启用的 HTTPS 服务地址。")


def is_not_locked(request: Request) -> None:
    """
    FastAPI dependency to ensure database operations are not locked due to insufficient storage.

    This dependency checks if data insertion and update operations are disabled due to
    storage capacity limits. When storage thresholds are exceeded, it raises an HTTP 507
    error with actionable guidance for users.

    Usage:
        Add as a dependency to any route that modifies data:

            @router.post("/create-data", dependencies=[Depends(is_not_locked)])
            async def create_data(...):
                ...

    Raises:
        HTTPException: HTTP 507 Insufficient Storage when database operations are locked.
            The error includes guidance on resolving storage issues and support contact
            information if configured.
    """
    if request.app.state.db.should_not_insert_or_update:
        detail = (
            "Database operations are disabled due to insufficient storage. "
            "Please delete old data or increase storage."
        )
        if support_email := get_env_support_email():
            detail += f" Need help? Contact us at {support_email}"
        raise HTTPException(
            status_code=507,
            detail=detail,
        )
