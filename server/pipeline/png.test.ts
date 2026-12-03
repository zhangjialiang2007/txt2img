import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { encodePngRgb } from './png'

describe('encodePngRgb', () => {
  // 2x2：红、绿、蓝、白
  const rgb = new Uint8Array([
    255, 0, 0, 0, 255, 0,
    0, 0, 255, 255, 255, 255,
  ])

  it('编码结果可被解码且尺寸正确', () => {
    const buffer = encodePngRgb(2, 2, rgb)
    const png = PNG.sync.read(buffer)
    expect(png.width).toBe(2)
    expect(png.height).toBe(2)
  })

  it('像素值逐个还原（alpha 恒为 255）', () => {
    const png = PNG.sync.read(encodePngRgb(2, 2, rgb))
    const pixels = Array.from(png.data)
    expect(pixels).toEqual([
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 255,
      255, 255, 255, 255,
    ])
  })

  it('输出为 3 通道（IHDR colorType = 2）', () => {
    const buffer = encodePngRgb(2, 2, rgb)
    // PNG 签名 8 字节 + IHDR 长度/类型 8 字节，colorType 位于第 25 字节
    expect(buffer[25]).toBe(2)
  })

  it('像素数据长度不符时抛 RangeError', () => {
    expect(() => encodePngRgb(2, 2, new Uint8Array(11))).toThrow(RangeError)
  })

  it('非法尺寸抛 RangeError', () => {
    expect(() => encodePngRgb(0, 2, new Uint8Array(0))).toThrow(RangeError)
  })
})
