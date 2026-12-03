# Design

## Context

动机与范围见 `proposal.md`，行为契约见 `specs/`。

当前状态：仓库只有 Vite 默认的 React + TS 脚手架（`src/App.tsx` 为示例页），`package.json` 脚本仅 `dev/build/lint/preview`，`tsconfig.node.json` 只包含 `vite.config.ts` 且 `noEmit: true`。没有后端、没有模型资产、没有共享类型。

约束：

- 推理必须在本机 CPU 上通过 ONNX Runtime 完成，无外部生图 API。
- 运行环境为 Windows x64 + Node 24（已确认），无独立 GPU 假设。
- 单个浏览器会话、无鉴权需求，属本地/自用工具，多用户与持久化不在范围内。
- ONNX 模型为 GB 级资产，不能进仓库，必须由使用者在本地准备。

## Goals / Non-Goals

**Goals:**

- 一条可观测的六段链路：预处理 → 文本编码 → 噪声初始化 → 去噪 → VAE 解码 → PNG 输出，每段有独立模块与耗时统计。
- 在 512×512、4 步、CPU 条件下达到可接受的端到端等待时间（目标 15 秒量级，可配置降级到 384×384）。
- 生成过程可中断观察（SSE 逐步进度），同种子结果可复现。
- 模型资产、输出产物与仓库分离；模型缺失时给出可执行的自检错误而非推理中途崩溃。

**Non-Goals:**

- 不实现中文专用文本编码器（中文 T5 / 中文 CLIP 变体），默认模型仅支持英文词表。
- 不实现 ControlNet、LoRA、图生图、批量队列调度与任务持久化。
- 不做量化模型的自动转换（仅在文档中给出 int8 导出的可选路径）。
- 不在本次引入超分 / 调色 / 字形校正等后处理。

## Decisions

### 1. 进程边界：Vite 前端 + 独立 Node 服务

- 前端 `vite dev`（5173），后端 `tsx watch server/index.ts`（8787），`vite.config.ts` 增加 `server.proxy['/api']`。`npm run dev` 用 `concurrently` 同时启动。
- 备选方案：用 Vite 的 `configureServer` 中间件把推理挂进 dev server。否决原因：ONNX 会话需长驻、加载耗时且占用 GB 级内存，绑定到开发服务器会导致热更新重载即丢模型，且生产预览（`vite preview`）无法承载推理。
- 备选方案：Next.js / Hono。否决原因：项目已由 Vite 初始化，迁移成本大于收益；Express 5 生态足够且有成熟 SSE 用法。

### 2. 推理运行时：onnxruntime-node，CPU ExecutionProvider

- `intraOpNumThreads` 取 `os.cpus().length - 1`，`executionMode: 'sequential'`，`graphOptimizationLevel: 'all'`；会话在进程内单例复用。
- 备选方案：`@huggingface/transformers`（transformers.js）直接跑 pipeline。否决原因：其 Node 后端仍依赖 onnxruntime-node，但抽象层隐藏了逐步去噪的中间张量与进度，与本项目"逐段可观测、自主实现去噪循环"的目标冲突，且捆绑大量无关模型代码。
- 备选方案：`onnxruntime-web`（WASM）。否决原因：Node 下 WASM 单线程性能显著低于原生 EP。

### 3. 模型选型：SD-Turbo ONNX 作为默认，清单驱动

- 默认模型为 SD-Turbo 系导出（少步数：1~4 步即可出图，CPU 唯一可行路线），文件布局：
  ```
  models/<model-id>/
    manifest.json          # 版本、必需文件、输入输出名与维度、latent scale、默认参数
    text_encoder/model.onnx
    unet/model.onnx
    vae_decoder/model.onnx
    tokenizer/vocab.json
    tokenizer/merges.txt
  ```
- 备选方案：SD 1.5（20~30 步）。否决原因：CPU 单步 3~5 秒，总耗时会到分钟级，交互体验不可接受。
- 备选方案：中文 DiT（如混元 DiT）。否决原因：参数量与显存/内存需求远超本机 CPU 能力，且中文 T5 编码器导出链路复杂。
- `manifest.json` 是唯一事实来源：模型路径、张量名、隐空间通道数与缩放系数、默认步数与引导强度全部从清单读取，代码中不硬编码具体导出格式。这样替换模型只需换目录与清单。
- 模型获取：提供 `npm run model:check`（校验清单与文件）与说明性下载步骤；不提供自动下载脚本，避免把网络地址与许可假设写死进代码。

### 4. 分词器：自实现 CLIP BPE

- 读取 `vocab.json` + `merges.txt`，实现 GPT-2 风格 byte-level BPE（`bytes_to_unicode`、预分词正则、最长匹配 merge），输出固定 77 长度、以 BOS/EOS 包裹、不足补 pad 的 token id 序列。
- 关键细节：CLIP 原实现会把词尾标记 `</w>` 贴到最后一个字符上再合并（`a` → `a</w>` → id 320），漏掉这一步会得到完全不同的 token id，因此用真实词表的金标准向量锁定该行为。
- 备选方案：`@huggingface/transformers` 的 `AutoTokenizer` 仅做分词。否决原因：为一个分词器引入数十 MB 依赖与其自带 onnxruntime 副本，且默认尝试联网拉取；自实现约 150 行且可用金标准向量（如 `a photo of a cat` 的已知 id 序列）做单测锁定正确性。
- 中文提示词按 UTF-8 字节走 BPE，词表命中率低，这是模型限制而非分词实现问题，结果中如实标记。

### 5. 采样：Euler Ancestral + 可选 CFG

- 自行实现 `EulerAncestralDiscreteScheduler`：scaled-linear beta（0.00085 ~ 0.012），1000 训练步，`timestep_spacing='leading'`，sigma 序列由 `sqrt((1-ᾱ)/ᾱ)` 推导；每步 `x = x + (sigma_next - sigma) * eps + sigma_up * noise`。
- 每步向 UNet 输入 `sample=[1,4,h/8,w/8]`、`timestep=[1]`、`encoder_hidden_states=[1,77,1024]`；CFG>1 时把正负条件拼成 batch=2 一次前向再拆分做引导，比两次前向更省调度开销。
  - 实现调整：SD-Turbo 的常见 ONNX 导出把 batch 固定为 1，拼 batch=2 需要动态轴支持，因此落地为负向、正向各前向一次再 `applyCfg`；CPU 上前向次数翻倍，但换来了对导出格式的兼容。`denoise.test.ts` 按"4 步 CFG=1 → 4 次、CFG=7 → 8 次"锁定该行为。
- 备选方案：DPM-Solver++ / 多阶采样器。否决原因：少步数场景（1~4 步）一阶欧拉已足够，多阶实现与调参成本不划算。
- 备选方案：调用 `diffusers` 的 ONNX pipeline（Python）。否决原因：用户已选择纯 TS 落地。

### 6. 张量处理：手写 Float32Array 工具集

- 只实现本项目需要的操作：randn（Box-Muller，带种子 PRNG，如 mulberry32）、scalar mul/add、NCHW 与 NHWC 互转（若清单声明 NHWC）、latent 缩放、float→uint8 clamp。
- 备选方案：`ndarray` / `tfjs`。否决原因：只需要若干定长数组操作，引入通用张量库会带来额外转换与内存拷贝。

### 7. 任务模型：进程内 FIFO 单并发队列 + EventEmitter 广播

- `POST /api/generations` 入队即返回 202；`Queue` 内部 `concurrency = 1`，队列上限 3（超出返回 429 `QUEUE_FULL`）。
- 任务状态机：`queued → running → succeeded | failed`；每步 `emit('progress')`；SSE 端点在连接时先发一次快照，再订阅增量事件，终态后 `res.end()`。
- 备选方案：BullMQ / Redis。否决原因：单机单用户场景，引入外部服务违背"零基础设施"目标。
- 备选方案：长连接 HTTP 轮询。否决原因：进度粒度是每一步（秒级），SSE 比轮询简单且无需额外协议。

### 8. 输出与存储

- 图片写入 `outputs/`，命名 `<yyyyMMdd-HHmmss>-<seed>.png`，`pngjs` 编码 RGB；`outputs/`、`models/` 均加入 `.gitignore`。
- 只保留最近 N（默认 200）张，超出按修改时间清理，避免无限增长。
- `GET /api/images/:file` 用白名单正则 `^[0-9a-zA-Z._-]+\.png$` 校验并 `path.resolve` 后确认仍在 `outputs/` 内，防目录穿越。

### 9. 前端结构

- 单页 + 一个 `useGeneration` hook 管理提交、SSE 订阅、状态机与历史列表；不做全局状态库。
- 参数控件与后端共用 `src/shared/types.ts` 中的 `GenerateParams` 与校验常量（宽高步长为 64、范围 256~1024、步数 1~50、CFG 0~20），避免前后端阈值漂移。
- 失败态、模型不可用态均为显式分支，不吞错。
- 视图拆成 `GenerationForm` / `StatusBanner` / `ProgressPanel` / `ResultPanel` / `HistoryList` 五个无状态组件，`App` 只做组合与数据传递，便于用 Testing Library 单独断言。

### 10. 工程配置

- 新增 `tsconfig.server.json`（`module: esnext` + `moduleResolution: bundler`、`noEmit: true`、包含 `server/**` 与 `src/shared/**`），`tsconfig.json` 的 references 加入它，使 `tsc -b` 同时覆盖前后端类型检查。运行侧由 `tsx` / `vitest` 转译，因此不采用 `nodenext`（避免源码里被迫写 `.js` 后缀）。
- 后端用 `tsx` 运行（Node 24 原生 TS 也可，但 `tsx watch` 的体验更稳），生产构建仅保证前端静态产物 + `tsx server/index.ts` 启动。
- 测试环境：`vitest.config.ts` 默认 `node`，组件测试在文件首行用 `// @vitest-environment jsdom` 切到 jsdom（不引入 `environmentMatchGlobs`，该选项在新版 Vitest 中已移除），并加载 `@vitejs/plugin-react` 以支持 JSX 自动运行时；覆盖率统计同时包含 `server/**` 与 `src/**`，但 `src/api.ts` 在集成测试中被整体 mock，覆盖率按 0 计。

## Risks / Trade-offs

- [CPU 性能可能不达预期，或内存不足（fp32 UNet 常驻约 3 GB）] → 默认 512×512、4 步、CFG=1；提供 384×384 快捷档；单并发 + 队列上限防止内存叠加；`/api/health` 暴露进程内存占用。
- [SD-Turbo 的 ONNX 导出在 Hugging Face 上的具体仓库与张量名存在版本差异，`manifest.json` 需按实际导出核对] → 清单驱动 + `model:check` 自检在加载阶段就暴露不匹配，而不是运行到第三步才报错；实现任务中包含一次真实模型的端到端冒烟。
- [自实现 BPE 分词与参考实现存在细微差异（尤其符号与中文）] → 以固定金标准 token 序列写单测；中文命中率低属模型限制，界面明示。
- [1~4 步的欧拉祖先采样对 CFG 与步数极敏感，参数不当出图质量差] → 前端提供"快速 / 标准"预设并按模型清单的默认值初始化控件。
- [SSE 在 Windows 下被代理或浏览器缓冲] → 响应头设置 `Cache-Control: no-cache, no-transform`、`X-Accel-Buffering: no`，服务端每事件显式 `flush`；Vite 代理开启 `ws:false` 且不压缩流式响应。
- [长时间请求被浏览器或代理超时切断] → 提交与进度分离（202 + SSE），生成不占用单个长 HTTP 请求。

## Migration Plan

- 纯新增能力，无数据迁移。上线步骤：安装依赖 → 准备模型目录并跑 `npm run model:check` → `npm run dev` 并行起前后端 → 冒烟一次 512×512/4 步生成。
- 回滚：删除 `server/`、`src/shared/`、`openspec` 变更目录外的改动无影响；前端恢复 `src/App.tsx` 原示例页即可回到纯脚手架状态。模型与输出目录一直不入库，无需回滚资产。

## Open Questions

- 具体使用的 SD-Turbo ONNX 导出来源（仓库、opset、是否已合并 VAE 解码与文本编码器的 fp32 版本）需在实现阶段核实后再固化到文档与清单示例中。
- 是否在后续变更中引入 int8 量化模型以把内存降到 1 GB 以内，取决于首次实测的内存与耗时数据。
