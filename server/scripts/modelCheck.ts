/**
 * 模型自检脚本：`npm run model:check`
 * 只做清单与文件检查，不加载 ONNX 会话，秒级返回。
 */
import { join } from 'node:path'
import { loadConfig } from '../config'
import { ModelStore } from '../model/loader'

async function main(): Promise<void> {
  const config = loadConfig()
  const store = new ModelStore(config.modelsDir, config.modelId)
  const status = await store.status()

  console.log(JSON.stringify(status, null, 2))

  if (!status.ready) {
    console.error(`\n模型未就绪，请按 ${join(store.modelDir, 'manifest.json')} 准备文件。`)
    console.error('可参考 server/model/manifest.example.json 复制后按实际导出调整张量名。')
    process.exitCode = 1
  }
}

void main()
