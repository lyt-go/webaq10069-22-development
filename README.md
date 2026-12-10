# 资源拆包站

登记模块拆包记录，核对分片前后的加载体积与下载耗时变化。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 模块登记 | `module` | 模块登记 | 模块路径、导出符号、依赖数量 |
| 拆分策略 | `split` | 拆分策略 | 策略名称、分割依据、产出数量 |
| 导入图谱 | `imports` | 导入图谱 | 源模块、目标模块、导入方式 |
| 公共抽离 | `shared` | 公共抽离 | 抽离模块、复用次数、抽离体积 |
| 供应商库 | `vendor` | 供应商库 | 库名、版号、按需状态 |
| 入口清单 | `entry` | 入口清单 | 入口路径、挂载路由、首次加载 |
| 动态导入 | `dynamic` | 动态导入 | 目标模块、导入条件、触发方式 |
| 体积统计 | `size` | 体积统计 | 分片编号、压缩前、压缩后 |
| 死码检测 | `dead` | 死码检测 | 文件路径、函数名、引用链 |
| 循环依赖 | `cycled` | 循环依赖 | 起始模块、循环路径、依赖长度 |
| CSS抽离 | `extract` | CSS抽离 | 样式文件、提取规则、生成路径 |
| 文件名哈希 | `hashes` | 文件名哈希 | 原始路径、哈希算法、指纹字符 |
| 运行时块 | `runtime` | 运行时块 | 块标识、包含清单、更新标记 |
| 异步分块 | `async_chunk` | 异步分块 | 分块名称、触发路由、预加载标记 |
| 源码映射 | `sourcemap` | 源码映射 | 源映射文件、映射类型、覆盖模块 |
| 拆包报告 | `report2` | 拆包报告 | 报告标题、分析版本、改善建议 |
| 版本对比 | `compare2` | 版本对比 | 基准版本、对比版本、体积差异 |
| 压缩实验 | `brotli` | 压缩实验 | 算法名称、原体积、压缩体积 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `chunk-station:entries` 这一项，或调用 `resetModule(模块)`。

## 剖面访问的挂起与交班复查

图册页 `frontend/desk.html` 的「查看沿线剖面」是一次动态导入（`profile.js`），点击即发出
剖面脚本，但真实响应可能延迟数百毫秒才到。这条链路纳入独立的交班台账，解决「等待期间无法
交班」的问题：

- 点击同一刻建立**访问受理**并签发执行令牌（`src/runtime/visit-runtime.ts`），响应到达时按
  分片标识、段数、校验和（FNV-1a，剥离 sourcemap 附注后计算）核验是不是原来那笔，并登记接收。
- 等待中可在**交班复查台**（路由 `/handoff`，`src/views/HandoffConsole.vue`）把原复查**挂起**，
  生成交班记录。挂起时令牌仍有效且页面未关 → 迟到的真实响应到达后原受理继续办成，台账写明
  采用了哪一次接收。
- 挂起时原执行资格已结束（令牌注销 / 原标签关闭）→ 恢复被拒，接班人只能从原受理**另起独立
  复查**，用自己取得的新接收办结；别的标签或原受理的成功不会自动填过来。
- 每次接收都留痕；**取证下载**单独记账（含校验和、大小、关联受理 / 复查），两轮下载都可回查，
  关闭原标签后再试一轮会要求重新取证。
- 台账持久化在 `localStorage` 的 `chunk-station:handoff:*` 分键，通过 `storage` 事件跨标签同步；
  纯状态机在 `src/domain/handoff.ts`，落盘办理在 `src/api/handoff-service.ts`。

## 测试

使用 Playwright 跑真实 Chromium。本机无 root 时，浏览器所需系统库已用
`frontend/test-tools/fetchdeps.py` 下载 deb 并解到 `frontend/.local-libs/`（已 gitignore），
浏览器本体位于 `/tmp/s11-tool-cache/playwright`。

```bash
cd frontend
# 单元测试：交班状态机纯逻辑（不起浏览器）
npm run test:unit
# 端到端：真实浏览器，覆盖 472ms 延迟、双标签、令牌失效、关页重取证四个场景
npm run test:e2e
```

运行 E2E 需要两个环境变量（脚本依赖本地解出的库与浏览器目录）：

```bash
export PLAYWRIGHT_BROWSERS_PATH=/tmp/s11-tool-cache/playwright
export LD_LIBRARY_PATH="$PWD/.local-libs/root/usr/lib/aarch64-linux-gnu:$PWD/.local-libs/root/lib/aarch64-linux-gnu"
```
