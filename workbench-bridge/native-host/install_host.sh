#!/usr/bin/env bash
set -euo pipefail

HOST_NAME="com.alfredoo7.workbench_bridge"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BRIDGE_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
EXT_DIR="${BRIDGE_ROOT}/extension"
HOST_SCRIPT="${SCRIPT_DIR}/chrome_bridge_host.py"
MANIFEST_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
MANIFEST_PATH="${MANIFEST_DIR}/${HOST_NAME}.json"

chmod +x "$HOST_SCRIPT"

EXT_ID="${1:-}"
ID_SOURCE="argument"

# 1. Try reading Chrome Preferences if readable; otherwise compute Chrome's deterministic
#    unpacked extension ID from SHA256(realpath) (components/crx_file/id_util.cc).
if [[ -z "$EXT_ID" ]]; then
  read -r EXT_ID ID_SOURCE < <(python3 - "$EXT_DIR" <<'PY'
import hashlib, json, sys
from pathlib import Path

target = str(Path(sys.argv[1]).resolve())
chrome_base = Path.home() / "Library/Application Support/Google/Chrome"

if chrome_base.is_dir():
    try:
        candidates = []
        for pref_name in ("Secure Preferences", "Preferences"):
            candidates.extend(chrome_base.glob(f"*/{pref_name}"))
        for pref_file in candidates:
            try:
                data = json.loads(pref_file.read_text(encoding="utf-8"))
            except Exception:
                continue
            settings = data.get("extensions", {}).get("settings", {})
            if not isinstance(settings, dict):
                continue
            for ext_id, meta in settings.items():
                if not isinstance(meta, dict):
                    continue
                ext_path = meta.get("path")
                if not isinstance(ext_path, str):
                    continue
                try:
                    if str(Path(ext_path).resolve()) == target:
                        print(f"{ext_id} preferences")
                        sys.exit(0)
                except Exception:
                    continue
    except OSError:
        pass

digest = hashlib.sha256(target.encode("utf-8")).hexdigest()[:32]
computed_id = "".join(chr(ord("a") + int(c, 16)) for c in digest)
print(f"{computed_id} path-sha256")
PY
)
fi

if [[ ! "$EXT_ID" =~ ^[a-p]{32}$ ]]; then
  echo "错误：扩展 ID 格式不正确（应为 32 位 a-p 小写字母）：${EXT_ID}" >&2
  exit 1
fi

mkdir -p "$MANIFEST_DIR"
cat >"$MANIFEST_PATH" <<EOF
{
  "name": "${HOST_NAME}",
  "description": "Workbench Bridge Native Messaging Host (Chrome Tabs & Tab Groups)",
  "path": "${HOST_SCRIPT}",
  "type": "stdio",
  "allowed_origins": [
    "chrome-extension://${EXT_ID}/"
  ]
}
EOF

echo "==> 已注册 Chrome Native Messaging Host："
echo "    清单路径：${MANIFEST_PATH}"
echo "    桥接脚本：${HOST_SCRIPT}"
echo "    扩展 ID ：${EXT_ID} (来源: ${ID_SOURCE})"
echo ""
echo "请确认 chrome://extensions 里「Workbench Bridge」卡片上的 ID 与上方一致（如不同请传入该 ID 重跑），"
echo "然后点一下卡片右下角的刷新图标即可激活实时快照与 Alfred ct 定位。"
