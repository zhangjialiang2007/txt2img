/**
 * PNG 编码：把 VAE 解码后得到的 8 位 RGB 像素编码为 PNG 缓冲区。
 * pngjs 内部按 RGBA 组织数据，写出时转换为 3 通道。
 */
import { PNG } from 'pngjs'

/**
 * 编码 RGB 图片。
 * @param width 像素宽
 * @param height 像素高
 * @param rgb 长度为 width*height*3 的像素数据
 */
export function encodePngRgb(width: number, height: number, rgb: Uint8Array): Buffer {
  const expected = width * height * 3
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`非法图片尺寸: ${width}x${height}`)
  }
  if (rgb.length !== expected) {
    throw new RangeError(`像素数据长度应为 ${expected}，实际 ${rgb.length}`)
  }

  const png = new PNG({ width, height })
  const rgba = Buffer.alloc(width * height * 4)
  for (let src = 0, dst = 0; src < expected; src += 3, dst += 4) {
    rgba[dst] = rgb[src]
    rgba[dst + 1] = rgb[src + 1]
    rgba[dst + 2] = rgb[src + 2]
    rgba[dst + 3] = 255
  }
  png.data = rgba

  return PNG.sync.write(png, { colorType: 2, inputColorType: 6 })
}
