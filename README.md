# txt2img（本地 ONNX 文生图）

纯本地运行的文生图工具：前端 React 单页 + 后端 Node/Express，推理走 `onnxruntime-node` 的 CPU ExecutionProvider，不调用任何外部生图 API。

链路是显式的六段：提示词预处理 → CLIP 文本编码 → 噪声初始化 → Euler Ancestral 去噪（可选 CFG）→ VAE 解码 → PNG 落盘，每段都有耗时统计并通过 SSE 逐步上报进度。

## 环境要求

- Node.js 24+（Windows x64 / macOS / Linux 均可，无需 GPU）
- 可用内存 4 GB 以上（fp32 SD-Turbo UNet 常驻约 2~3 GB）

## 快速开始

```bash
npm install
# 1. 按下一节准备 models/<model-id>/ 目录
npm run model:check     # 2. 自检清单与文件，未就绪会以非零退出码结束
npm run dev             # 3. 同时启动前端 http://localhost:5173 与后端 http://127.0.0.1:8787
```

打开 <http://localhost:5173> 即可使用。前端通过 `/api` 代理访问后端，无需配置跨域。

其他脚本：

| 脚本 | 说明 |
| --- | --- |
| `npm run dev:web` | 只启动 Vite 前端 |
| `npm run dev:server` | 只启动后端（`tsx watch`，改代码自动重启） |
| `npm start` | 以非 watch 模式启动后端 |
| `npm run model:check` | 打印模型就绪状态 JSON，未就绪时退出码为 1 |
| `npm run typecheck` | `tsc -b --noEmit`，前后端一起检查 |
| `npm run lint` | oxlint |
| `npm test` / `npm run test:cov` | Vitest（含 jsdom 组件测试）/ 覆盖统计 |
| `npm run build` | 前端类型检查 + 生产构建（产物在 `dist/`） |

## 模型准备

模型不进仓库（`models/` 已加入 `.gitignore`），需要自行导出或下载 ONNX 版本后按下面布局放置：

```
models/<model-id>/
  manifest.json
  text_encoder/model.onnx
  unet/model.onnx
  vae_decoder/model.onnx
  tokenizer/vocab.json
  tokenizer/merges.txt
```

复制 `server/model/manifest.example.json` 为 `models/<model-id>/manifest.json`，再按实际导出调整张量名与维度（字段含义见注释）：

| 字段 | 说明 |
| --- | --- |
| `id` / `displayName` | 模型标识与界面展示名 |
| `files.*` | 相对模型目录的必需文件路径，缺失时自检直接列出 |
| `textEncoder.inputIds` / `attentionMask` / `output` | 文本编码器输入输出张量名；`attentionMask` 可选，缺省则不喂 |
| `textEncoder.hiddenSize` / `maxLength` | 条件向量维度与分词长度（CLIP 通常 768/1024、77） |
| `unet.sample` / `timestep` / `encoderHiddenStates` / `output` | UNet 输入输出张量名 |
| `vae.latent` / `output` | VAE 解码器输入输出张量名 |
| `latent.channels` / `scale` / `downsample` | 隐空间通道数、缩放系数（SD 系列 0.18215）、宽高降采样倍数（通常 8） |
| `defaults.width` / `height` / `steps` / `guidance` | 前端控件默认值 |

模型目录可通过环境变量覆盖：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MODEL_ID` | `sd-turbo` | 使用 `models/` 下的哪个子目录 |
| `MODELS_DIR` | `models` | 模型根目录 |
| `OUTPUTS_DIR` | `outputs` | 生成图片目录 |
| `OUTPUT_LIMIT` | `200` | 保留图片数量上限，超出按修改时间清理最旧文件 |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | 后端监听地址 |

## 接口

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/generations` | 提交任务，返回 `202 {id, status, seed}`；参数非法 400（字段级原因）、模型未就绪 503、队列已满 429 |
| `GET /api/generations/:id` | 查询状态、进度、结果 |
| `GET /api/generations/:id/events` | SSE：连接即发 `snapshot`，随后 `progress`，终态 `succeeded` / `failed` 后关闭 |
| `GET /api/images/:file` | 读取生成图片（文件名白名单 + 目录穿越拦截） |
| `GET /api/models` | 模型就绪状态、缺失文件、默认参数 |
| `GET /api/health` | 进程内存与模型状态 |

参数约束（前后端共用 `src/shared/types.ts`）：宽高 256~1024 且为 64 的倍数、步数 1~50、CFG 0~20、种子为非负整数（留空则随机）。

任务队列为进程内 FIFO、并发 1、上限 3；任务状态不持久化，重启进程即丢失。

## 项目结构

```
server/            后端：配置、错误契约、模型清单/加载、六段管线、队列与 HTTP 接口
src/shared/        前后端共享类型与参数校验
src/api.ts         前端请求与 SSE 订阅
src/hooks/         useGeneration（提交、订阅、会话内历史）
src/components/    表单、状态横幅、进度、结果、历史列表
openspec/          变更提案、设计、规格与任务清单
```

## 已知限制

- 仅支持英文词表：中文提示词按 UTF-8 字节走 BPE，命中率低，效果取决于模型本身。
- CPU 推理耗时与模型、步数强相关；默认 512×512 / 4 步 / CFG=1 面向 SD-Turbo 这类少步模型。
- 单用户、无鉴权、无持久化；同一时间只跑一个任务。
- VAE 输出按 RGB 24 位 PNG 写出，不做超分、调色或水印等后处理。
- 真实模型链路与性能数据（耗时/峰值内存）尚未实测，见 `openspec/changes/add-local-txt2img-pipeline/tasks.md` 中 5.3 / 9.1 的未完成项。
