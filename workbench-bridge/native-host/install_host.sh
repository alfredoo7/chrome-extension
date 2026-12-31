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

# Auto-discover the unpacked extension ID from Chrome profile Preferences if not passed explicitly
if [[ -z "$EXT_ID" ]]; then
  EXT_ID="$(python3 - "$EXT_DIR" <<'PY'
import json, sys
from pathlib import Path

target = str(Path(sys.argv[1]).resolve())
chrome_base = Path.home() / "Library/Application Support/Google/Chrome"
if not chrome_base.is_dir():
    sys.exit(0)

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
                print(ext_id)
                sys.exit(0)
        except Exception:
            continue
PY
)"
fi

if [[ -z "$EXT_ID" ]]; then
  cat <<EOF
未自动识别到 Chrome 扩展 ID。请先完成以下两步：
1. 在 Chrome 打开 chrome://extensions，开启「开发者模式」，点击「加载未打包的扩展程序」，选择：
   ${EXT_DIR}
2. 复制扩展卡片上的 ID（32 位小写字母），重新执行：
   ${SCRIPT_DIR}/install_host.sh <EXTENSION_ID>
EOF
  exit 1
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
echo "    扩展 ID ：${EXT_ID}"
echo ""
echo "请回到 chrome://extensions 点一下「Workbench Bridge」卡片上的刷新图标，即可激活实时快照与 Alfred ct 定位。"
