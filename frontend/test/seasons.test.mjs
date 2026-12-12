import assert from 'node:assert/strict'
import test from 'node:test'
import { SEASONS, coverEdge, themeColors } from '../src/lib/seasons.ts'

function luminance(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
    const c = parseInt(pair, 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a, b) {
  const [x, y] = [a, b].map(luminance)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

test('covers keep the chosen appearance and text contrast', () => {
  for (const season of SEASONS) {
    for (const appearance of ['day', 'night', 'midnight']) {
      const look = { season, appearance }
      const plain = themeColors(look, null)
      for (const cover of ['000000', 'ffffff', '001a33', 'ff0088', 'ffee00', '00ffaa']) {
        const pixel = new Uint8ClampedArray([...cover.match(/../g).map(pair => parseInt(pair, 16)), 255])
        const colors = themeColors(look, coverEdge(pixel, 1))
        const page = colors['--page']
        const label = [season, appearance, cover, page].join(' ')
        assert.equal(luminance(page) > 0.5, appearance === 'day', label)
        assert.ok(contrast(page, colors['--ink']) >= 9, label)
        assert.ok(contrast(page, colors['--ink2']) >= 4.5, label)
        assert.ok(contrast(colors['--surface'], colors['--ink2']) >= 4.5, label)
        assert.ok(contrast(page, colors['--accent']) >= 4.5, label)
        if (appearance === 'midnight') assert.deepEqual(colors, plain)
        else if (cover === 'ff0088') assert.notEqual(page, plain['--page'])
      }
    }
  }
})
