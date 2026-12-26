# 微境 Microcosm · next runtime

**English** | [中文](#中文)

An open-source, deterministic ecosystem simulation engine and observation game for the Hulunbuir grassland. Watch hares, foxes, wolves, and lynx forage, hunt, form territories, raise young, and interact — or pause, follow, and inspect any animal.

> **This repository contains the `next` runtime (engine + framework code) only. Art assets are not included.**
> All sprite sheets, atlas PNGs, icons, and baked map textures under `next/public/assets/` have been removed. Atlas metadata (`.json`), world data (`.json`), source code, tests, and build configuration are included. You must supply your own art to render the game.

## Stack

- **Rendering:** PixiJS 8 on WebGL, Vite, TypeScript
- **Simulation:** fixed 60 Hz step, decoupled from rendering; Miniplex 2 ECS
- **Decision-making:** Utility AI, Mistreevous behaviour trees, A* pathfinding
- **Determinism:** Mulberry32 RNG, FNV-1a snapshot hash, deterministic save/restore
- **World:** procedural Hulunbuir terrain (320×200 tiles), rendering baked to textures; seasons, weather, fire, seeds, day/night lighting and shadows
- **UI:** observation-focused, keyboard + mouse + PWA, 3 save slots + autosave + import/export

## What is in the code

- `next/src/game/` — simulation model, species rules, growth, seasons, utility AI, behaviour trees, bench, save/load, legacy migration, deterministic snapshots
- `next/src/world/` — procedural terrain and ground texture generation (fbm / domain warp / splatting / hillshading)
- `next/src/render/` — PixiJS stage, camera, lighting, water feedback, atlas frame selection
- `next/src/main.ts` — app shell, HUD, input, modals, debug API
- `next/tests/` — Vitest unit and rule tests (see “Tests”)
- `js/eco.js` — legacy rule engine, included only as the reference for the rule-parity tests
- `next/public/assets/**/*.json` — atlas frame metadata and world data (**PNGs are not included**)
- `next/src/game/atlas-contract.ts` — frozen atlas dimensions, anchors, action lists, timing and stage policy; use this to make compatible assets
- `next/tools/` — rule golden generator and world export tools

## Features in the simulation

- **Hares:** foraging, drinking, resting, fleeing, alarm propagation, births, young following the mother, play, mother guarding and nursing, discovery chain
- **Red foxes:** pair bonding, den territory, fox–fox and fox–wolf carcass defence, duels, stealing
- **Grey wolves:** pack hunting (Mistreevous), ranks / alpha-first feeding, wolf–fox contests, core territory, territory duels, howling, wolf cubs
- **Eurasian lynx:** adult and independent cub atlases, stalk/pounce/eat/rest/doze rules, growth stages
- **World:** real-shape 320×200 Hulunbuir map, A* paths, 8-direction interaction, seasonal tint and particles, rain, fire, seeds, day/night lighting and cast shadows
- **Systems:** deterministic snapshot/restore, 3 save slots, autosave, export/import, legacy-save import, discoveries, PWA manifest + offline service worker

## Run locally

Requires **Node.js 24+** and **pnpm 12** (pinned via `packageManager` in `package.json`).

```bash
cd next
pnpm install
pnpm test      # Vitest tests
pnpm build     # tsc + vite build
pnpm dev       # http://127.0.0.1:5187
```

The app builds and starts without art, but you will see missing-texture errors and empty animals until you add images.

### Supplying your own art

Put the PNGs at the paths the code expects, using the included JSON metadata and `src/game/atlas-contract.ts` for dimensions, row order, anchors, and timing:

```text
next/public/assets/
├── lynx/adult.png          # 16 cols × 18 rows, 160×96 cells, anchor (80, 94), 0.5× display
├── lynx/cub.png            # 16 rows, 160×96 cells
├── wolf/adult.png          # 19 rows, 160×96 cells
├── wolf/cub.png            # 17 rows, 160×96 cells
├── legacy/*.png            # legacy 1× adult atlases (hare, fox, wolf), 84/62/46px cells
├── world/meadow.png        # 60×36 trial map background
├── world/hulunbuir.png     # optional large-map texture (if used by your build)
└── icons/icon-192.png, icon-512.png
```

The JSON metadata (`lynx/adult.json`, `lynx/cub.json`, `wolf/adult.json`, `wolf/cub.json`, `legacy/sprites.json`) is included and should match the code. The JSON defines action rows, frame counts, fps/distance/one-shot timing, and the expected atlas layout. The `atlas-contract.ts` file is the authoritative contract for anchors and stage policy.

> Art is the only thing missing. All simulation logic, test fixtures, and build configuration are present. If you replace the art with your own, keep the atlas dimensions, frame layout, and anchors intact or update `atlas-contract.ts` consistently.

## Tests

Verified in this code-only export: **`pnpm test` — 41 files, 138 tests passed**; **`pnpm build` — passed**. The original asset-contract tests (`atlas-contract.test.ts`, `cub-atlas.test.ts`, `wolf-atlas.test.ts`), browser e2e (`e2e.mjs`), and online smoke (`online-smoke.mjs`) were removed because they require the excluded PNGs or a deployed site.

## License

Code is **MIT** — see [LICENSE](LICENSE). The MIT license does not cover any third-party data, names, or images; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for runtime dependencies and data references.

Art assets are not part of this repository and are not licensed here.

---

# 中文

开源、确定性的草原生态模拟引擎与观察游戏「微境 Microcosm」· **next 运行时**。

> **本仓库只包含 next 运行时的代码与框架；不含美术资源。**
> `next/public/assets/` 下的所有精灵图集 PNG、图标、烘焙地图纹理都已移除；保留了图集元数据 JSON、世界数据 JSON、源码、测试和构建配置。要运行画面，需要你自己提供美术素材。

## 技术栈

- **渲染**：PixiJS 8（WebGL）+ Vite + TypeScript
- **模拟**：固定 60Hz 步进，渲染与模拟解耦；Miniplex 2 ECS
- **决策**：Utility AI + Mistreevous 行为树 + A* 寻路
- **确定性**：Mulberry32 随机数、FNV-1a 快照哈希、确定性存档/恢复
- **世界**：程序生成的呼伦贝尔地形（320×200 格）、烘焙地面；季节、雨、火、种子、昼夜光照与投影
- **界面**：观察向 UI，键盘/鼠标/PWA，3 个存档槽 + 自动存档 + 导入导出

## 代码内容

- `next/src/game/`：模拟、物种规则、成长、季节、Utility AI、行为树、动作测试台、存读档、旧档迁移、确定性快照
- `next/src/world/`：地形与地面纹理生成（fbm / 域扭曲 / splatting / hillshade）
- `next/src/render/`：PixiJS 舞台、相机、光照、水面反馈、图集选帧
- `next/src/main.ts`：主界面、HUD、输入、弹窗、调试 API
- `next/tests/`：Vitest 单元/规则测试
- `js/eco.js`：旧版规则引擎，仅作为规则一致性（rule parity）测试的参照保留
- `next/public/assets/**/*.json`：图集帧元数据与世界数据（**不含 PNG**）
- `next/src/game/atlas-contract.ts`：冻结的图集尺寸、锚点、动作表、时序与阶段策略
- `next/tools/`：规则 golden 生成、世界导出工具

## 运行

需要 **Node.js 24+** 和 **pnpm 12**（`package.json` 里已固定 `packageManager`）。

```bash
cd next
pnpm install
pnpm test      # Vitest
pnpm build     # tsc + vite build
pnpm dev       # http://127.0.0.1:5187
```

没有美术时项目仍可构建、启动，但会缺纹理、动物显示为空。

### 自行提供美术

按代码期望的路径放入 PNG，尺寸、行序、锚点和时序看随仓库附带的 JSON 元数据与 `src/game/atlas-contract.ts`：

```text
next/public/assets/
├── lynx/adult.png          # 16 列 × 18 行，160×96 格，锚点 (80, 94)，0.5× 显示
├── lynx/cub.png            # 16 行，160×96 格
├── wolf/adult.png          # 19 行，160×96 格
├── wolf/cub.png            # 17 行，160×96 格
├── legacy/*.png            # 旧版 1× 成年图集（草兔/赤狐/灰狼）
├── world/meadow.png        # 60×36 试验场背景
├── world/hulunbuir.png     # 大地图纹理（视你的构建）
└── icons/icon-192.png, icon-512.png
```

`lynx/adult.json`、`lynx/cub.json`、`wolf/adult.json`、`wolf/cub.json`、`legacy/sprites.json` 已包含，应与代码一致：定义了动作行、帧数、fps/距离/一次性时长与图集布局。改图时保持尺寸、行序和锚点一致，或同步修改 `atlas-contract.ts`。

## 测试

这份纯代码导出实测：**`pnpm test` 41 个文件、138 项通过**；**`pnpm build` 通过**。原始的图集契约测试（`atlas-contract.test.ts`、`cub-atlas.test.ts`、`wolf-atlas.test.ts`）、浏览器 e2e（`e2e.mjs`）和线上 smoke（`online-smoke.mjs`）因为需要被排除的 PNG 或线上站点，已移除。

## 许可

代码采用 **MIT**，见 [LICENSE](LICENSE)。MIT 不覆盖第三方数据、名称或图片；运行时依赖与数据来源见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

美术资源不在本仓库中，也不在本仓库的许可范围内。
