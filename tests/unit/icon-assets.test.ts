import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const iconPath = (relative: string): string => join(root, relative)

function pngSize(path: string): { width: number; height: number } {
  const data = readFileSync(path)
  expect(data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
}

describe('application icon assets', () => {
  it('ships a 512px color icon for the window, tray and Linux package', () => {
    for (const path of ['build/icon.png', 'resources/icon.png']) {
      expect(pngSize(iconPath(path))).toEqual({ width: 512, height: 512 })
    }
  })

  it('ships 18px and 36px monochrome macOS menu-bar templates', () => {
    expect(pngSize(iconPath('resources/trayTemplate.png'))).toEqual({ width: 18, height: 18 })
    expect(pngSize(iconPath('resources/trayTemplate@2x.png'))).toEqual({ width: 36, height: 36 })
  })

  it('ships Windows ICO and macOS ICNS containers', () => {
    const ico = readFileSync(iconPath('build/icon.ico'))
    expect(ico.readUInt16LE(0)).toBe(0)
    expect(ico.readUInt16LE(2)).toBe(1)
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(7)

    const icns = readFileSync(iconPath('build/icon.icns'))
    expect(icns.subarray(0, 4).toString('ascii')).toBe('icns')
    expect(statSync(iconPath('build/icon.icns')).size).toBeGreaterThan(100_000)
  })
})
