import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const src = path.join(import.meta.dirname, '../src')
const locales = path.join(src, 'i18n/locales')
const base = (key) => key.replace(/_(zero|one|two|few|many|other)$/, '')

function keys(node, prefix = '') {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'object' ? keys(value, `${prefix}${key}.`) : [base(prefix + key)],
  )
}
const read = (file) => new Set(keys(JSON.parse(fs.readFileSync(path.join(locales, file), 'utf8'))))
const english = read('en.json')

test('every text the pages ask for exists', () => {
  const missing = []
  for (const file of fs.readdirSync(src, { recursive: true }).filter((f) => /\.tsx?$/.test(f))) {
    const code = fs.readFileSync(path.join(src, file), 'utf8')
    for (const [, key] of code.matchAll(/\bt\(\s*['"]([\w.]+)['"]/g)) if (!english.has(key)) missing.push(`${file}: ${key}`)
  }
  assert.deepEqual(missing, [])
})

test('every language has the same texts', () => {
  for (const file of fs.readdirSync(locales)) {
    assert.deepEqual([...read(file)].sort(), [...english].sort(), file)
  }
})
