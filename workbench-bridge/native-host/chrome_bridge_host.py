#!/usr/bin/env python3
"""Chrome Native Messaging host for Workbench Bridge.

Responsibilities:
1. Receives live Chrome tabs & tabGroups snapshots from background.js over stdin
   and writes them atomically to ~/.cache/workbench-bridge/tabs.json.
2. Listens on ~/.cache/workbench-bridge/bridge.sock (Unix domain socket, 0600)
   to relay FOCUS_TAB / CLOSE_TAB / REFRESH commands from local tools (e.g. Alfred `ct`)
   back to Chrome over stdout and return the execution result.
"""

from __future__ import annotations

import json
import os
import socket
import struct
import sys
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Any


CACHE_DIR = Path(
    os.environ.get("WORKBENCH_BRIDGE_DIR") or (Path.home() / ".cache" / "workbench-bridge")
).expanduser()
SNAPSHOT_PATH = CACHE_DIR / "tabs.json"
SOCKET_PATH = CACHE_DIR / "bridge.sock"


def encode_native_message(payload: dict[str, Any]) -> bytes:
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return struct.pack("<I", len(raw)) + raw


def read_native_message(stream) -> dict[str, Any] | None:
    header = stream.read(4)
    if not header or len(header) < 4:
        return None
    length = struct.unpack("<I", header)[0]
    if length <= 0 or length > 16 * 1024 * 1024:
        return None
    data = stream.read(length)
    if not data or len(data) < length:
        return None
    return json.loads(data.decode("utf-8"))


def atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(raw)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, path)
    finally:
        tmp_path.unlink(missing_ok=True)


class BridgeHost:
    def __init__(
        self,
        *,
        stdin_stream=None,
        stdout_stream=None,
        snapshot_path: Path = SNAPSHOT_PATH,
        socket_path: Path = SOCKET_PATH,
    ) -> None:
        self.stdin = stdin_stream or sys.stdin.buffer
        self.stdout = stdout_stream or sys.stdout.buffer
        self.snapshot_path = snapshot_path
        self.socket_path = socket_path
        self._stdout_lock = threading.Lock()
        self._pending_lock = threading.Lock()
        self._pending: dict[str, tuple[threading.Event, dict[str, Any]]] = {}
        self._stop = threading.Event()
        self._server_sock: socket.socket | None = None

    def send_to_chrome(self, payload: dict[str, Any]) -> None:
        frame = encode_native_message(payload)
        with self._stdout_lock:
            self.stdout.write(frame)
            self.stdout.flush()

    def dispatch_command(
        self, command: dict[str, Any], timeout: float = 3.0
    ) -> dict[str, Any]:
        req_id = str(command.get("requestId") or uuid.uuid4().hex)
        event = threading.Event()
        slot: dict[str, Any] = {}
        with self._pending_lock:
            self._pending[req_id] = (event, slot)

        try:
            self.send_to_chrome({**command, "requestId": req_id})
            if not event.wait(timeout):
                return {"ok": False, "error": "Chrome 扩展响应超时"}
            return slot.get("result", {"ok": False, "error": "空响应"})
        except OSError as exc:
            return {"ok": False, "error": f"发送到 Chrome 失败：{exc}"}
        finally:
            with self._pending_lock:
                self._pending.pop(req_id, None)

    def handle_incoming_chrome_message(self, msg: dict[str, Any]) -> None:
        msg_type = msg.get("type")
        if msg_type == "SNAPSHOT":
            snapshot = msg.get("snapshot")
            if isinstance(snapshot, dict):
                atomic_write_json(self.snapshot_path, snapshot)
            return

        if msg_type == "COMMAND_RESULT":
            req_id = str(msg.get("requestId") or "")
            with self._pending_lock:
                pending = self._pending.get(req_id)
            if pending:
                event, slot = pending
                slot["result"] = {
                    k: v
                    for k, v in msg.items()
                    if k not in ("type", "requestId")
                }
                event.set()

    def _handle_client(self, conn: socket.socket) -> None:
        try:
            conn.settimeout(4.0)
            chunks = []
            while True:
                part = conn.recv(4096)
                if not part:
                    break
                chunks.append(part)
                if b"\n" in part:
                    break
            raw = b"".join(chunks).decode("utf-8", errors="replace").strip()
            if not raw:
                return
            cmd = json.loads(raw.splitlines()[0])
            if cmd.get("type") == "PING":
                resp = {"ok": True, "alive": True}
            else:
                resp = self.dispatch_command(cmd)
            conn.sendall((json.dumps(resp, ensure_ascii=False) + "\n").encode("utf-8"))
        except Exception as exc:
            try:
                err = json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False) + "\n"
                conn.sendall(err.encode("utf-8"))
            except OSError:
                pass
        finally:
            try:
                conn.close()
            except OSError:
                pass

    def _serve_socket(self) -> None:
        self.socket_path.parent.mkdir(parents=True, exist_ok=True)
        os.chmod(self.socket_path.parent, 0o700)
        self.socket_path.unlink(missing_ok=True)

        server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        server.bind(str(self.socket_path))
        os.chmod(self.socket_path, 0o600)
        server.listen(16)
        server.settimeout(0.5)
        self._server_sock = server

        try:
            while not self._stop.is_set():
                try:
                    conn, _ = server.accept()
                except socket.timeout:
                    continue
                except OSError:
                    break
                threading.Thread(
                    target=self._handle_client, args=(conn,), daemon=True
                ).start()
        finally:
            try:
                server.close()
            except OSError:
                pass
            self.socket_path.unlink(missing_ok=True)

    def run(self) -> None:
        sock_thread = threading.Thread(target=self._serve_socket, daemon=True)
        sock_thread.start()
        try:
            while not self._stop.is_set():
                msg = read_native_message(self.stdin)
                if msg is None:
                    break
                self.handle_incoming_chrome_message(msg)
        finally:
            self._stop.set()
            if self._server_sock is not None:
                try:
                    self._server_sock.close()
                except OSError:
                    pass
            sock_thread.join(timeout=1.5)


def main() -> int:
    host = BridgeHost()
    host.run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
