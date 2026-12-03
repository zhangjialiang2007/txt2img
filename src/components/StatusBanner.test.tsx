// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { StatusBanner } from './StatusBanner'
import type { ModelView } from '../shared/types'

const base: ModelView = {
  id: 'sd-turbo',
  displayName: 'SD-Turbo',
  manifestPath: 'models/sd-turbo/manifest.json',
  ready: true,
  missingFiles: [],
  loaded: false,
}

afterEach(cleanup)

describe('StatusBanner', () => {
  it('加载中提示', () => {
    render(<StatusBanner loading />)
    expect(screen.getByText('正在检测模型…')).toBeTruthy()
  })

  it('读取失败时提示启动服务端', () => {
    render(<StatusBanner loading={false} />)
    expect(screen.getByText(/请先启动服务端/)).toBeTruthy()
  })

  it('就绪时展示模型名与加载耗时', () => {
    render(<StatusBanner loading={false} model={{ ...base, loaded: true, loadMs: 1200 }} />)
    expect(screen.getByText(/模型就绪：SD-Turbo（加载 1200 ms）/)).toBeTruthy()
  })

  it('未就绪时列出缺失文件', () => {
    const model: ModelView = {
      ...base,
      ready: false,
      missingFiles: ['unet/model.onnx', 'vae_decoder/model.onnx'],
    }
    render(<StatusBanner loading={false} model={model} />)

    expect(screen.getByText('模型未就绪：SD-Turbo')).toBeTruthy()
    expect(screen.getByText('缺失 2 个文件：')).toBeTruthy()
    expect(screen.getByText('unet/model.onnx')).toBeTruthy()
    expect(screen.getByText('vae_decoder/model.onnx')).toBeTruthy()
    expect(screen.getByText(/npm run model:check/)).toBeTruthy()
  })

  it('加载失败时展示错误原因而不是缺失计数', () => {
    const model: ModelView = {
      ...base,
      ready: false,
      error: { code: 'MODEL_LOAD_FAILED', message: '清单解析失败' },
    }
    render(<StatusBanner loading={false} model={model} />)

    expect(screen.getByText('清单解析失败')).toBeTruthy()
    expect(screen.queryByText(/缺失 0 个文件/)).toBeNull()
  })
})
