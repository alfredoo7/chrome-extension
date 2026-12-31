"""Unit tests for Workbench Bridge native messaging host."""
from __future__ import annotations

import io
import json
import socket
import tempfile
import threading
import time
import unittest
from pathlib import Path

from chrome_bridge_host import BridgeHost, encode_native_message, read_native_message


class NativeHostTest(unittest.TestCase):
    def test_frame_roundtrip_and_snapshot_write(self):
        with tempfile.TemporaryDirectory(prefix="wb-bridge-") as tmp:
            snap_path = Path(tmp) / "tabs.json"
            sock_path = Path(tmp) / "bridge.sock"
            payload = {
                "type": "SNAPSHOT",
                "snapshot": {
                    "version": 1,
                    "updatedAt": "2026-12-31T02:00:00Z",
                    "tabs": [
                        {
                            "tabId": 10,
                            "windowId": 1,
                            "title": "Bag 工作台",
                            "url": "http://localhost:3000/projects/jira",
                            "groupTitle": "工作",
                            "groupColor": "blue",
                        }
                    ],
                },
            }
            raw_in = io.BytesIO(encode_native_message(payload))
            raw_out = io.BytesIO()
            host = BridgeHost(
                stdin_stream=raw_in,
                stdout_stream=raw_out,
                snapshot_path=snap_path,
                socket_path=sock_path,
            )
            host.run()

            written = json.loads(snap_path.read_text(encoding="utf-8"))
            self.assertEqual(len(written["tabs"]), 1)
            self.assertEqual(written["tabs"][0]["groupTitle"], "工作")

    def test_unix_socket_command_relays_to_chrome_and_returns_result(self):
        with tempfile.TemporaryDirectory(prefix="wb-bridge-sock-") as tmp:
            snap_path = Path(tmp) / "tabs.json"
            sock_path = Path(tmp) / "bridge.sock"

            # Create pipes simulating Chrome <-> Host stdio
            import os

            r_in, w_in = os.pipe()
            r_out, w_out = os.pipe()
            stdin_file = os.fdopen(r_in, "rb")
            stdout_file = os.fdopen(w_out, "wb")
            chrome_writer = os.fdopen(w_in, "wb")
            chrome_reader = os.fdopen(r_out, "rb")

            host = BridgeHost(
                stdin_stream=stdin_file,
                stdout_stream=stdout_file,
                snapshot_path=snap_path,
                socket_path=sock_path,
            )
            host_thread = threading.Thread(target=host.run, daemon=True)
            host_thread.start()

            # Wait for socket to appear
            for _ in range(40):
                if sock_path.exists():
                    break
                time.sleep(0.05)
            self.assertTrue(sock_path.exists())

            # Fake Chrome replying to FOCUS_TAB over native messaging
            def fake_chrome():
                cmd = read_native_message(chrome_reader)
                assert cmd is not None
                chrome_writer.write(
                    encode_native_message(
                        {
                            "type": "COMMAND_RESULT",
                            "requestId": cmd["requestId"],
                            "ok": True,
                            "tabId": cmd["tabId"],
                        }
                    )
                )
                chrome_writer.flush()

            chrome_thread = threading.Thread(target=fake_chrome, daemon=True)
            chrome_thread.start()

            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
                client.connect(str(sock_path))
                client.sendall(b'{"type":"FOCUS_TAB","tabId":42}\n')
                resp_raw = client.recv(4096).decode("utf-8").strip()

            resp = json.loads(resp_raw)
            self.assertTrue(resp["ok"])
            self.assertEqual(resp["tabId"], 42)

            chrome_writer.close()
            chrome_reader.close()
            host_thread.join(timeout=2.0)
            stdin_file.close()
            stdout_file.close()


if __name__ == "__main__":
    unittest.main()
