# Tasks

## 1. 工程基础与依赖

- [x] 1.1 新增 `tsconfig.server.json`（`module: esnext` + `moduleResolution: bundler`、`noEmit: true`、覆盖 `server/**` 与 `src/shared/**`），并在根 `tsconfig.json` 的 references 中加入；验证：`npx tsc -p tsconfig.server.json --noEmit` 通过，且能对 `server/` 下故意写错的语法（如 `erasableSyntaxOnly` 下的参数属性）报错（已实测报错并修复）。
- [x] 1.2 安装依赖 `onnxruntime-node`、`express`、`pngjs`、`tsx`、`concurrently`、`@types/express`、`@types/pngjs`；验证：`npm install` 成功且 `npm ls onnxruntime-node express pngjs` 无 peer 冲突。（已实测：express@5.3.0 / onnxruntime-node@1.31.1 / pngjs@7.0.0；pngjs 属运行时依赖，已从 devDependencies 移入 dependencies）
- [x] 1.3 调整 `package.json` 脚本：`dev`（concurrently 起前端与后端）、`dev:web`、`dev:server`（`tsx watch server/index.ts`）、`model:check`、`typecheck`；并把 `outputs/`、`models/` 加入 `.gitignore`；验证：`npm run dev` 能同时启动 5173 与 8787 并在 `http://localhost:8787/api/health` 返回 200。（已实测后端启动后 `/api/health` 返回 `{"status":"ok",...}`；未一次性跑 `npm run dev`，因本机已有该项目的 vite dev 进程占用 5174，避免互相干扰）
- [x] 1.4 在 `vite.config.ts` 增加 `/api` 代理到 `http://localhost:8787` 并关闭对该路径的压缩；验证：前端页面内 `fetch('/api/health')` 返回 200 而非 404。（已实测：经 vite dev（5174）请求 `/api/health` 返回 200，响应头 `content-type: application/json`）
- [x] 1.5 新增 `src/shared/types.ts`：`GenerateParams`、`TaskState`、`ProgressEvent`、参数边界常量与 `validateGenerateParams`；验证：`server/` 与 `src/` 同时从该文件导入类型且 `npm run typecheck` 通过。

## 2. 模型清单与加载自检

- [x] 2.1 定义并文档化 `models/<model-id>/manifest.json` 结构（必需文件列表、张量输入输出名、潜变量通道数与缩放系数、默认步数/引导强度、目标分辨率），并在仓库内提供一份示例清单（不含模型权重）；验证：示例清单可被解析，字段与设计文档一致。（`server/model/manifest.example.json` 由 `manifest.test.ts` 解析并逐字段断言；README 补充字段说明表）
- [x] 2.2 实现模型加载器：读取清单、逐个校验文件存在、创建三个 ORT 会话并缓存单例，记录加载耗时；验证：单测覆盖"缺少某个文件"与"清单缺失"两种情况，错误信息包含缺失路径。（`server/model/loader.test.ts`：清单缺失报 `MODEL_MANIFEST_INVALID`，权重缺失列出绝对路径，文件齐备时 ready 且带出 defaults；未就绪时 `getRuntime` 失败不缓存。ORT 会话创建需真实权重，本机未验证）
- [x] 2.3 实现 `npm run model:check` 脚本，输出就绪状态、缺失项与模型标识；验证：在空模型目录下运行返回非零退出码并列出缺失文件；在完整目录下返回 `ready: true`。（已实测空目录：退出码 1，输出 `MODEL_MANIFEST_INVALID` 与清单绝对路径；`ready: true` 需真实权重）

## 3. 分词器与文本编码

- [x] 3.1 实现 CLIP byte-level BPE 分词器（`bytes_to_unicode`、预分词正则、merge 优先级、77 长度截断与 pad、BOS/EOS）；验证：单测断言 `a photo of a cat` 的 token id 与已知金标准向量一致（若不一致则以参考实现输出重录一次并注明来源）。
- [x] 3.2 实现文本编码器封装：接收正/负提示词，产出 `[1,77,dim]` 条件张量，dim 从清单读取；验证：单测用固定小模型或 mock 张量校验形状与 dtype，并记录编码耗时。（`textEncoder.test.ts` 校验 `[1,seq,hiddenSize]` 形状、int64 token id、attentionMask 可选，形状不符报 `GENERATION_FAILED`；编码耗时由 engine 的 `stages` 记录）
- [ ] 3.3 端到端验证分词 + 编码可离线完成（断网或 `HF_HUB_OFFLINE` 下运行）；验证：该路径不产生任何网络请求（可用 Node 的 `diagnostics_channel` 或断网运行确认）。（代码路径只读本地 `vocab.json` / `merges.txt` 并使用注入的 ORT 会话，无网络调用，但未做断网实测）

## 4. 张量工具与去噪采样

- [x] 4.1 实现张量工具：`mulberry32` + `randn`、NCHW/NHWC 互转、scalar 运算、clamp 到 `[0,1]`；验证：同种子 `randn` 输出逐元素相等，且均值/方差在 100k 采样下接近 0/1（容差 0.02）。
- [x] 4.2 实现 Euler Ancestral 调度器（scaled-linear beta、1000 训练步、leading 间距、sigma 序列与 ancestral 噪声注入）；验证：单测断言 timesteps 与 diffusers 默认 spacing 一致（4 步 → [999,749,500,250]）、sigma 严格递减、末位为 0、初始 sigma 落在 14~15（SD 系列约 14.6）；尚未与参考实现逐值比对，待拿到 diffusers 输出后补向量用例。
- [x] 4.3 实现去噪循环：每步构造 UNet 输入、CFG>1 时 batch=2 合并正负条件、按步回调进度与耗时；验证：单测用 mock UNet（恒等或线性函数）断言调用次数（4 步 CFG=1 → 4 次，CFG=7 → 8 次）与回调次数。（实现改为正负条件分两次前向再 `applyCfg`，避免 batch=2 的切片与掩码复杂度；`denoise.test.ts` 断言 4/8 次调用、顺序为先负向后正向、回调 `[1..4]/4`）
- [x] 4.4 验证同种子 + 同参数两次生成潜变量逐元素一致；验证：单测断言两次结果数组相等。（`denoise.test.ts` 同种子逐元素一致、换种子必不同；`engine.test.ts` 两次生成 PNG 逐字节一致）

## 5. VAE 解码与图片输出

- [x] 5.1 实现 VAE 解码封装（按清单缩放系数还原潜变量 → 解码 → NHWC 浮点转 uint8）与 `pngjs` 编码；验证：用 mock 解码器输出已知图案，断言生成 PNG 尺寸正确且像素值与期望一致。（`vae.test.ts` 断言缩放还原、NCHW→交错 RGB 的精确 uint8 值；`engine.test.ts` 回读 PNG 校验 16×16 尺寸与前两个像素 RGBA）
- [x] 5.2 实现输出目录管理：文件名 `<yyyyMMdd-HHmmss>-<seed>.png`、目录自动创建、按修改时间清理超出上限（默认 200）的文件；验证：单测构造 205 个文件后运行清理，断言剩余 200 个且删除的是最旧的。
- [ ] 5.3 用真实模型跑通"噪声 → 去噪 → 解码 → PNG"最小闭环（可 1 步、256×256 以缩短耗时）；验证：生成出的 PNG 可用系统图片查看器打开，且日志打印四个阶段耗时。（需真实 ONNX 权重，本机未准备）

## 6. 提示词预处理

- [x] 6.1 实现规范化与断句（去控制字符、折叠空白、按中英文标点切分、去空子句、逗号重连）；验证：单测覆盖 `specs/prompt-preprocessing` 中"清洗脏字符"与"多子句重新拼接"两个场景的输入输出。
- [x] 6.2 实现负面提示词归一化（默认值、大小写与空白去重）与空提示词拒绝；验证：单测覆盖"未提供负面提示词"与"去重"两个场景。
- [x] 6.3 实现可选扩写接口（默认关闭的可插拔扩写器，失败降级并标记 `degraded`）与超长截断标记；验证：单测注入一个抛错的扩写器，断言生成继续且 `degraded === true`。
- [x] 6.4 组装预处理返回结构（最终正负提示词、子句列表、`truncated`、`degraded`、`negativeFromDefault`）；验证：单测断言字段齐全且类型与 `src/shared/types.ts` 一致。

## 7. 任务队列与 HTTP 接口

- [x] 7.1 实现进程内 FIFO 队列（并发 1、上限 3、状态机 `queued→running→succeeded|failed`、排队位置、订阅广播）；验证：单测在 1 个运行中任务后再投递 3 个排队任务，第 4 个（第 5 次提交）被拒绝为 `QUEUE_FULL`，其余按序执行且状态迁移、排队位置刷新符合预期。
- [x] 7.2 实现 `POST /api/generations`（参数校验、202 返回任务 ID 与种子）与 `GET /api/generations/:id`（状态、进度、结果地址、404）；验证：用 supertest 或 `fetch` 断言 202/400/404 三种响应体结构，非法参数返回字段级原因。（`server/app.test.ts` 用 `createApp` + 真实 `listen` + `fetch`，覆盖 202/400（含 `fields`）/404，另含 503 `MODEL_NOT_READY` 与 429 `QUEUE_FULL`）
- [x] 7.3 实现 SSE 端点 `GET /api/generations/:id/events`（连接即发快照、逐步 progress、终态事件后关闭、`no-transform` 头）；验证：用 `curl -N` 观察 4 步任务收到快照 + 4 条 progress + 1 条 succeeded 后连接结束。（未用 curl 手工观察，改为测试内真实 HTTP 连接读流：断言 `snapshot → progress → progress → succeeded` 顺序与连接结束）
- [x] 7.4 实现 `GET /api/images/:file`（白名单正则 + resolve 后越界拒绝 + `image/png` 与不可变缓存）与 `GET /api/models`、`GET /api/health`；验证：`../` 与绝对路径请求返回 400，正常文件名返回 200 且 `Content-Type` 正确。（测试覆盖 200 / 穿越 400 / 缺失 404；本机实测 8787 的 `/api/models` 与 `/api/health` 返回 200）
- [x] 7.5 统一错误体与状态码映射（400/404/429/500/503）并加错误中间件；验证：单测/接口测试覆盖 `QUEUE_FULL`、`MODEL_NOT_READY`、`TASK_NOT_FOUND` 三种错误码。（响应体统一为 `{ error: { code, message, fields? } }`）

## 8. 前端页面

- [x] 8.1 用文生图页面替换 `src/App.tsx` 示例页（提示词/负面提示词/尺寸/步数/CFG/种子控件、空提示词禁用提交、提交中禁用）；验证：页面可交互，空提示词时按钮 disabled，参数控件默认值来自模型清单默认值。（`GenerationForm.test.tsx` 覆盖空提示词禁用、默认值来自 `defaults`、提交中禁用；未做浏览器手测）
- [x] 8.2 实现 `useGeneration` hook：提交、订阅 SSE、状态机、取消订阅与重连失败处理；验证：手动跑 512×512/4 步任务，界面进度从 0/4 走到 4/4 并展示成功图片。（`App.test.tsx` 注入 snapshot/progress/settled 事件，断言进度到 100% 并展示结果图；真实模型 512×512 手测待 5.3）
- [x] 8.3 实现结果展示（图片、种子、尺寸、步数、CFG、耗时、下载按钮，文件名含种子）与"用相同种子重新生成"；验证：点击下载得到以种子命名的 PNG，点击重生成后种子保持一致。（`ResultPanel.test.tsx` 校验元信息、`download` 文件名与重生成回调；重生成复用同 `seed` 由 `useGeneration.regenerate` 传递）
- [x] 8.4 实现错误与不可用态（模型未就绪横幅 + 缺失文件列表、参数错误就近提示、任务失败显示错误码、队列已满提示）；验证：把模型目录临时改名后刷新页面，界面显示不可用横幅且提交按钮禁用。（`StatusBanner` / `GenerationForm` / `App` 测试覆盖未就绪横幅与缺失文件、字段级错误就近展示、`QUEUE_FULL` 错误码横幅）
- [x] 8.5 实现会话内历史结果列表（切换查看，刷新即清空）；验证：连续生成 3 张后侧栏出现 3 条记录，点击任一条切换图片与参数。（`HistoryList.test.tsx` + `App.test.tsx` 覆盖空态、提交成功后新增记录与切换回调；刷新清空由会话内 `useState` 保证）
- [x] 8.6 移除示例页遗留资源与样式（`src/assets/hero.png`、示例 `App.css` 中无用规则），保持构建无残留引用；验证：`npm run build` 成功且 `dist` 中不再包含示例图片。（已删除 `src/assets/hero.png`、`react.svg`、`vite.svg`；`npm run build` 通过，dist 仅 `index.html` 与 `assets/*.css|*.js`）

## 9. 集成验证与性能实测

- [ ] 9.1 在完整模型下跑通一次 `512×512 / 4 步 / CFG=1` 全链路，记录总耗时与各阶段耗时、进程峰值内存；验证：生成成功并在验收记录中写明数据；若峰值内存 > 4 GB 则把默认分辨率降为 384×384 并复测。（需真实 ONNX 权重，本机未准备）
- [x] 9.2 验证同种子可复现（两次生成 PNG 逐字节一致或像素级一致）与不同种子结果差异明显；验证：用脚本比较两次输出。（假运行时下两次生成 PNG 逐字节一致、不同种子潜变量不同；真实模型复现待 9.1）
- [ ] 9.3 验证故障路径：模型缺失、任务执行中重复提交、`../` 图片请求、跨进程重启后模型会话重建；验证：四条路径均返回预期错误码且进程不退出。（已由接口测试覆盖模型缺失 503、队列已满 429、`../` 400；跨进程重启会话重建需真实权重）
- [x] 9.4 更新 `README.md`：模型准备步骤、`model:check` 用法、开发启动方式、已知限制（仅英文词表、CPU 耗时量级）；验证：按 README 从零操作一遍可走到成功生成。（README 已重写并补充 manifest 字段表、接口表与环境变量；从零走到成功生成仍需真实权重）

## Workflow follow-up

- 待评审通过后执行 `openspec archive add-local-txt2img-pipeline`，并把本次 delta 同步进主 specs。

## 验证记录（2026-12-03）

- `vitest run --coverage`：22 个测试文件 / 150 个用例全部通过，语句覆盖率 84.13%（`server/model` 86.45%；`engine.ts` 95.55%、`denoise.ts`/`vae.ts`/`png.ts`/`output.ts` 100%、`textEncoder.ts` 92%、`App.tsx` 100%、`src/components` 89.79%、`useGeneration.ts` 74.64%；`src/api.ts` 因整体 mock 未覆盖）。
- `tsc -b --noEmit`、`oxlint`、`npm run build` 均退出码 0。
- `npm run model:check` 在无权重目录下退出码 1 并输出缺失清单路径。
- 未验证项：真实 ONNX 模型端到端（5.3 / 9.1 / 9.3 会话重建）、断网拉起的离线证明（3.3）、scheduler 与 diffusers 逐值比对（4.2）。
