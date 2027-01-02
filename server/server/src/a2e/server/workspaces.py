"""Route authenticated data requests to the owner's SQLite workspace."""

import asyncio
from contextlib import AsyncExitStack
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from sqlalchemy import URL, select
from starlette._utils import get_route_path
from starlette.authentication import AuthCredentials, AuthenticationBackend, BaseUser
from starlette.requests import HTTPConnection
from starlette.responses import PlainTextResponse
from starlette.types import Receive, Scope, Send

from a2e.auth import ClaimSetStatus
from a2e.db.engines import create_engine
from a2e.db.models import LocalUser, User, UserRole
from a2e.server.app import _db, create_app
from a2e.server.bearer_auth import A2ESystemUser, A2EUser, BearerTokenAuthBackend
from a2e.server.types import DbSessionFactory


class WorkspaceIdentity(AuthenticationBackend):
    async def authenticate(self, conn: HTTPConnection) -> tuple[AuthCredentials, BaseUser]:
        return AuthCredentials(), conn.scope["state"]["workspace_user"]


class PersonalWorkspaces:
    def __init__(self, app: FastAPI, root: Path, legacy_owner_id: int | None) -> None:
        self._app = app
        self._root = root
        self._legacy_owner_id = legacy_owner_id
        self._auth = BearerTokenAuthBackend(app.state.get_token_store())
        self._workspaces: dict[int, asyncio.Future[tuple[FastAPI, dict[str, Any]]]] = {}
        self._lifecycle_tasks: set[asyncio.Task[None]] = set()
        self._stop = asyncio.Event()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "lifespan":
            try:
                await self._app(scope, receive, send)
            finally:
                self._stop.set()
                await asyncio.gather(*self._lifecycle_tasks)
            return

        path = get_route_path(scope).rstrip("/")
        if path == "/graphql" or path.startswith("/graphql/"):
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            else:
                await PlainTextResponse("Not found", 404)(scope, receive, send)
            return
        if (
            not path.startswith("/v1/")
            or path in {"/v1/user", "/v1/users"}
            or path.startswith("/v1/users/")
        ):
            await self._app(scope, receive, send)
            return

        authenticated = await self._auth.authenticate(HTTPConnection(scope))
        user = authenticated[1] if authenticated else None
        if (
            not isinstance(user, A2EUser)
            or isinstance(user, A2ESystemUser)
            or user.claims.status is not ClaimSetStatus.VALID
        ):
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            else:
                await PlainTextResponse("Invalid token", 401)(scope, receive, send)
            return

        user_id = int(user.identity)
        state = {**scope.get("state", {}), "workspace_user": user, "personal_workspace": True}
        app = self._app
        if user_id != self._legacy_owner_id:
            app, lifespan_state = await self._workspace(user_id)
            state.update(lifespan_state)
        await app({**scope, "state": state}, receive, send)

    async def _workspace(self, user_id: int) -> tuple[FastAPI, dict[str, Any]]:
        if user_id not in self._workspaces:
            ready: asyncio.Future[tuple[FastAPI, dict[str, Any]]] = (
                asyncio.get_running_loop().create_future()
            )
            task = asyncio.create_task(self._serve_workspace(user_id, ready))
            self._lifecycle_tasks.add(task)
            task.add_done_callback(self._lifecycle_tasks.discard)
            self._workspaces[user_id] = ready
        return await asyncio.shield(self._workspaces[user_id])

    async def _serve_workspace(
        self, user_id: int, ready: asyncio.Future[tuple[FastAPI, dict[str, Any]]]
    ) -> None:
        try:
            async with AsyncExitStack() as stack:
                folder = self._root / str(user_id)
                folder.mkdir(mode=0o700, parents=True, exist_ok=True)
                database = URL.create("sqlite", database=(folder / "a2e.db").as_posix())
                engine = await asyncio.to_thread(create_engine, str(database), log_migrations=False)
                stack.push_async_callback(engine.dispose)
                db = DbSessionFactory(_db(engine), engine.dialect.name)
                app = create_app(
                    db=db,
                    authentication_enabled=True,
                    workspace_identity=WorkspaceIdentity(),
                    grpc_port=0,
                    serve_ui=False,
                    secret=self._app.state.get_secret(),
                )
                state = await stack.enter_async_context(app.router.lifespan_context(app))
                await self._copy_owner(user_id, db)
                assert state is not None
                ready.set_result((app, dict(state)))
                await self._stop.wait()
        except Exception as error:
            if ready.done():
                raise
            ready.set_exception(error)
        finally:
            self._workspaces.pop(user_id, None)

    async def _copy_owner(self, user_id: int, db: DbSessionFactory) -> None:
        async with self._app.state.db() as session:
            owner = await session.get_one(User, user_id)
        async with db() as session:
            if await session.get(User, user_id) is not None:
                return
            role_id = await session.scalar(select(UserRole.id).where(UserRole.name == "MEMBER"))
            assert role_id is not None and owner.email is not None
            # Workspace credentials are always verified by the account app.
            record = LocalUser(
                email=owner.email,
                username=owner.username,
                password_hash=b"unused",
                password_salt=b"unused",
                user_role_id=role_id,
                reset_password=False,
            )
            record.id = user_id
            session.add(record)
