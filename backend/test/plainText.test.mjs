import test from 'node:test'
import assert from 'node:assert/strict'

import { plainText } from '../lib/plainText.mjs'
import { normalizePlaylist } from '../lib/appleApi.mjs'
import { normalizeLibraryPlaylist } from '../lib/appleLibraryApi.mjs'
import { mapPlaylist } from '../lib/integrationCatalog.mjs'

test('html in a description becomes plain words', () => {
  assert.equal(plainText('by <b>ADÉLA</b>, off <i>PRIMA</i>.'), 'by ADÉLA, off PRIMA.')
  assert.equal(plainText('one<br>two<br/>three</p><p class="x">four'), 'one two three four')
  assert.equal(plainText('Drum &amp; Bass &lt;3'), 'Drum & Bass <3')
  assert.equal(plainText('made with <3, 5 < 6 > 4'), 'made with <3, 5 < 6 > 4')
  assert.equal(plainText(undefined), '')
})

test('playlists are described without html everywhere', () => {
  const raw = { id: 'pl.1', attributes: { name: 'Hits', description: { standard: 'with <b>ADÉLA</b>' } } }
  assert.equal(normalizePlaylist(raw).description, 'with ADÉLA')
  assert.equal(normalizeLibraryPlaylist(raw).description, 'with ADÉLA')
  assert.equal(mapPlaylist(raw).description, 'with ADÉLA')
  assert.equal(mapPlaylist({ id: 'pl.2', attributes: {} }).description, null)
})
