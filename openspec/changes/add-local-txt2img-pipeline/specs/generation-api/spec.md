# Spec Delta

## Purpose

为前端提供稳定的文生图 HTTP 契约：任务提交、状态查询、逐步进度推送、结果图片读取与模型健康检查，使长时间推理与浏览器交互解耦。

## ADDED Requirements

### Requirement: 提交生成任务

系统 SHALL 提供 `POST /api/generations` 接收提示词与采样参数，校验通过后创建任务并返回任务 ID、初始状态 `queued` 与实际使用的种子。参数校验 MUST 至少覆盖：提示词非空；宽高为 64 的整数倍且处于 256~1024 区间；步数 1~50；引导强度 0~20；种子为整数。

#### Scenario: 校验通过

- **WHEN** 提交 `{prompt:"水墨风格的桃花", width:512, height:512, steps:4, guidance:1}`
- **THEN** 系统返回 202 与任务 ID、状态 `queued`、实际种子

#### Scenario: 参数非法

- **WHEN** 提交 `{prompt:"", width:500}`
- **THEN** 系统返回 400，错误体包含 `prompt` 与 `width` 两个字段各自的原因，且不创建任务

### Requirement: 查询任务状态

系统 SHALL 提供 `GET /api/generations/{id}` 返回任务当前状态（`queued` / `running` / `succeeded` / `failed`）、进度、排队位置（排队时）、结果图片地址（成功时）或结构化错误（失败时）。未知 ID MUST 返回 404。

#### Scenario: 查询进行中任务

- **WHEN** 查询一个正在去噪的任务
- **THEN** 返回状态 `running` 与 `{step, total}` 形式的进度

#### Scenario: 查询不存在的任务

- **WHEN** 查询一个从未创建过的任务 ID
- **THEN** 系统返回 404 与统一错误体

### Requirement: 推送生成进度

系统 SHALL 提供 `GET /api/generations/{id}/events` 以 `text/event-stream` 推送事件，至少包含 `progress`（步数、总步数、阶段）与终态事件 `succeeded` 或 `failed`。连接建立后 MUST 立即推送一次当前快照；任务到达终态后 MUST 主动结束该连接。

#### Scenario: 订阅后收到逐步进度

- **WHEN** 客户端在任务执行中订阅事件流
- **THEN** 客户端先收到当前快照，随后每完成一步收到一次 `progress` 事件

#### Scenario: 终态后连接关闭

- **WHEN** 任务完成并推送 `succeeded` 事件
- **THEN** 服务端关闭该事件流连接

### Requirement: 读取结果图片

系统 SHALL 提供 `GET /api/images/{file}` 返回 PNG 图片，响应头包含图片类型与不可变缓存标记。系统 MUST 拒绝包含路径分隔符或越出输出目录的文件名请求。

#### Scenario: 正常读取

- **WHEN** 请求一个已生成图片的文件名
- **THEN** 系统返回 200、`image/png` 与图片内容

#### Scenario: 目录穿越被拒绝

- **WHEN** 请求文件名包含 `../` 或绝对路径
- **THEN** 系统返回 400 且不读取输出目录之外的文件

### Requirement: 模型与健康检查

系统 SHALL 提供 `GET /api/models` 返回模型是否就绪、模型标识、缺失项列表；并提供 `GET /api/health` 返回服务存活状态。

#### Scenario: 模型缺失时前端可获得原因

- **WHEN** 模型文件不完整
- **THEN** `/api/models` 返回 `ready: false` 与缺失文件列表，供界面提示

### Requirement: 统一错误契约

系统 SHALL 使用统一的 JSON 错误体 `{ "error": { "code": string, "message": string } }`，覆盖参数错误、任务不存在、队列已满、模型不可用、推理失败等场景；错误响应 MUST 使用与之匹配的 HTTP 状态码。

#### Scenario: 队列已满

- **WHEN** 排队任务数达到配置上限后提交新请求
- **THEN** 系统返回 429 与错误码 `QUEUE_FULL`
