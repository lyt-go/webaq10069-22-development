#!/usr/bin/env bash
# 在无 root、系统库缺失的环境里跑 Playwright 真实浏览器测试。
# 浏览器本体与本地解出的依赖库通过环境变量注入，不改动系统目录。
set -euo pipefail

cd "$(dirname "$0")"

export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/tmp/s11-tool-cache/playwright}"
_LIB_ROOT="$PWD/.local-libs/root"
export LD_LIBRARY_PATH="${_LIB_ROOT}/usr/lib/aarch64-linux-gnu:${_LIB_ROOT}/lib/aarch64-linux-gnu${LD_LIBRARY_PATH:+:${LD_LIBRARY_PATH}}"

case "${1:-all}" in
  unit) npx playwright test --config=playwright.unit.config.ts ;;
  e2e)  npx playwright test --config=playwright.config.ts ;;
  all)
    npx playwright test --config=playwright.unit.config.ts
    npx playwright test --config=playwright.config.ts
    ;;
  *) echo "用法: $0 [unit|e2e|all]" >&2; exit 2 ;;
esac
