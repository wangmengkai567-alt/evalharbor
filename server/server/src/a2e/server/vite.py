import asyncio
import os
import sys
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import AsyncIterator, Callable, TypeVar, cast

import h11
from starlette.responses import PlainTextResponse
from starlette.types import Receive, Scope, Send
from starlette.websockets import WebSocket, WebSocketDisconnect
from websockets.asyncio.client import ClientConnection
from websockets.client import ClientProtocol
from websockets.exceptions import ConnectionClosed, InvalidHandshake
from websockets.typing import Origin, Subprotocol
from websockets.uri import parse_uri

from a2e.config import SERVER_DIR

VITE_PATH = "/_vite"
UI_DIR = SERVER_DIR.parents[4] / "ui"
_Protocol = TypeVar("_Protocol", bound=asyncio.Protocol)
_REQUEST_HEADERS = {b"host", b"origin", b"accept", b"if-none-match", b"if-modified-since"}
_HOP_HEADERS = {b"connection", b"keep-alive", b"transfer-encoding"}


def _target(scope: Scope) -> bytes:
    path: bytes = scope["raw_path"]
    query: bytes = scope["query_string"]
    return path + b"?" + query if query else path


async def _read_http_event(reader: asyncio.StreamReader, protocol: h11.Connection) -> h11.Event:
    while (event := protocol.next_event()) is h11.NEED_DATA:
        protocol.receive_data(await reader.read(65536))
    return cast(h11.Event, event)


class ViteDevelopment:
    def __init__(self, root_path: str, port: int) -> None:
        self.base = f"{root_path}{VITE_PATH}/"
        self._port = port
        self._address: str

    @asynccontextmanager
    async def run(self) -> AsyncIterator[None]:
        with TemporaryDirectory(prefix="a2e-vite-") as directory:
            self._address = (
                rf"\\.\pipe\a2e-vite-{os.getpid()}"
                if sys.platform == "win32"
                else str(Path(directory) / "vite.sock")
            )
            process = await asyncio.create_subprocess_exec(
                "node",
                str(UI_DIR / "dev-server.mjs"),
                self._address,
                self.base,
                str(self._port),
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
            )
            assert process.stdin is not None and process.stdout is not None
            try:
                if await asyncio.wait_for(process.stdout.readline(), 30) != b"ready\n":
                    raise RuntimeError(
                        "Vite could not start. Install its dependencies with pnpm --dir ui install."
                    )
                yield
            finally:
                process.stdin.close()
                try:
                    await asyncio.wait_for(process.wait(), 5)
                except asyncio.TimeoutError:
                    process.kill()
                    await process.wait()

    async def _connect(
        self, protocol_factory: Callable[[], _Protocol]
    ) -> tuple[asyncio.Transport, _Protocol]:
        loop = asyncio.get_running_loop()
        if sys.platform == "win32":
            pipe = await loop.create_pipe_connection(protocol_factory, self._address)  # type: ignore[attr-defined]
            # The Windows loop schedules connection_made after returning the pipe.
            await asyncio.sleep(0)
            return cast(tuple[asyncio.Transport, _Protocol], pipe)
        return await loop.create_unix_connection(protocol_factory, self._address)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "websocket":
            await self._websocket(WebSocket(scope, receive, send))
        else:
            await self._http(scope, receive, send)

    async def _http(self, scope: Scope, receive: Receive, send: Send) -> None:
        method = scope["method"]
        if method not in ("GET", "HEAD"):
            await PlainTextResponse("Method not allowed", status_code=405)(scope, receive, send)
            return
        reader = asyncio.StreamReader()
        stream = asyncio.StreamReaderProtocol(reader)
        writer = None
        started = False
        try:
            transport, _ = await self._connect(lambda: stream)
            writer = asyncio.StreamWriter(transport, stream, reader, asyncio.get_running_loop())
            protocol = h11.Connection(h11.CLIENT)
            headers = [
                (name, value) for name, value in scope["headers"] if name in _REQUEST_HEADERS
            ]
            headers.append((b"connection", b"close"))
            for event in (
                h11.Request(method=method, target=_target(scope), headers=headers),
                h11.EndOfMessage(),
            ):
                writer.write(protocol.send(event) or b"")
            await writer.drain()
            response = await asyncio.wait_for(_read_http_event(reader, protocol), 30)
            if not isinstance(response, h11.Response):
                raise h11.RemoteProtocolError("Vite did not send an HTTP response")
            await send(
                {
                    "type": "http.response.start",
                    "status": response.status_code,
                    "headers": [
                        (name, value)
                        for name, value in response.headers
                        if name not in _HOP_HEADERS
                    ],
                }
            )
            started = True
            while isinstance(event := await _read_http_event(reader, protocol), h11.Data):
                await send(
                    {"type": "http.response.body", "body": bytes(event.data), "more_body": True}
                )
            if not isinstance(event, h11.EndOfMessage):
                raise h11.RemoteProtocolError("Vite did not complete its HTTP response")
            await send({"type": "http.response.body", "body": b""})
        except (OSError, h11.ProtocolError, asyncio.TimeoutError):
            if started:
                raise
            await PlainTextResponse("Vite is unavailable", status_code=502)(scope, receive, send)
        finally:
            if writer is not None:
                writer.close()
                with suppress(ConnectionError):
                    await writer.wait_closed()

    async def _websocket(self, browser: WebSocket) -> None:
        subprotocol = next(
            (item for item in browser.scope["subprotocols"] if item in ("vite-hmr", "vite-ping")),
            None,
        )
        if subprotocol is None:
            await browser.close()
            return

        host = browser.headers["host"]
        origin = browser.headers.get("origin")
        protocol = ClientProtocol(
            parse_uri(f"ws://{host}{_target(browser.scope).decode('ascii')}"),
            origin=Origin(origin) if origin else None,
            subprotocols=[Subprotocol(subprotocol)],
        )
        upstream = ClientConnection(protocol, close_timeout=2)
        try:
            transport, _ = await self._connect(lambda: upstream)
        except OSError:
            await browser.close()
            return
        try:
            try:
                await asyncio.wait_for(upstream.handshake(), 5)
            except (InvalidHandshake, OSError, asyncio.TimeoutError):
                await browser.close()
                return
            await browser.accept(subprotocol=upstream.subprotocol)

            async def to_vite() -> None:
                async for message in browser.iter_text():
                    await upstream.send(message)

            async def to_browser() -> None:
                while True:
                    await browser.send_text(await upstream.recv(decode=True))

            tasks = [asyncio.create_task(relay()) for relay in (to_vite, to_browser)]
            try:
                done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in done:
                    task.result()
            except ConnectionClosed:
                with suppress(WebSocketDisconnect):
                    await browser.close()
            except WebSocketDisconnect:
                pass
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
        finally:
            try:
                if upstream.subprotocol is not None:
                    await upstream.close()
            finally:
                transport.close()
