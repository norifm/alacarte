import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execSync, spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

process.env.AMDL_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'alacarte-tagcfg-'))

const hasFfmpeg =
    spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' }).status === 0

const { writeAudioIdentityTags, readAudioMetaTags } = await import(
    '../lib/audioTags.mjs'
)
const { readAudioIdentityTagsSync } = await import('../lib/audioTags.mjs')
const { __test__ } = await import('../lib/queue.mjs')

function makeRealFlac(dir, name, { title } = {}) {
    fs.mkdirSync(dir, { recursive: true })
    const abs = path.join(dir, name)
    const args = [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=0.05',
        '-c:a',
        'flac',
    ]
    if (title) args.push('-metadata', `TITLE=${title}`)
    args.push(abs)
    const res = spawnSync('ffmpeg', args, { encoding: 'utf8' })
    if (res.status !== 0) throw new Error('ffmpeg could not create test flac')
    return abs
}

test('writeAudioIdentityTags stamps isrc and barcode without losing metadata', async (t) => {
    if (!hasFfmpeg) {
        t.skip('ffmpeg not available on this host')
        return
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alacarte-tagwrite-'))
    const file = makeRealFlac(dir, '01. Song.flac', { title: 'Song' })

    const ok = await writeAudioIdentityTags(file, {
        isrc: 'us-um7-25-00427',
        upc: '00888072804555',
    })
    assert.equal(ok, true)

    const identity = readAudioIdentityTagsSync(file)
    assert.equal(identity.isrc, 'USUM72500427')
    assert.equal(identity.upc, '00888072804555')

    const meta = await readAudioMetaTags(file)
    assert.equal(meta.title, 'Song')
    assert.equal(meta.isrc, 'USUM72500427')
})

test('concurrent identity writes to the same file both land', async (t) => {
    if (!hasFfmpeg) {
        t.skip('ffmpeg not available on this host')
        return
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alacarte-tagrace-'))
    for (let round = 0; round < 5; round++) {
        const file = makeRealFlac(dir, `race-${round}.flac`, { title: 'Race' })
        const results = await Promise.all([
            writeAudioIdentityTags(file, { isrc: 'USUM72500427' }),
            writeAudioIdentityTags(file, { upc: '00888072804555' }),
        ])
        assert.deepEqual(results, [true, true])
        const identity = readAudioIdentityTagsSync(file)
        assert.equal(identity.isrc, 'USUM72500427', `round ${round} lost the isrc`)
        assert.equal(identity.upc, '00888072804555', `round ${round} lost the upc`)
    }
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('stamp-tmp')), [])
})

test('writeAudioIdentityTags rejects non-flac and empty input', async (t) => {
    if (!hasFfmpeg) {
        t.skip('ffmpeg not available on this host')
        return
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alacarte-tagwrite-'))
    const m4a = path.join(dir, 'song.m4a')
    fs.writeFileSync(m4a, 'x')
    assert.equal(await writeAudioIdentityTags(m4a, { isrc: 'USUM72500427' }), false)

    const flac = makeRealFlac(dir, 'song.flac')
    assert.equal(await writeAudioIdentityTags(flac, {}), false)
    assert.equal(fs.existsSync(flac), true)
})

test('matchTrackForFile matches by track number then title', () => {
    const tracks = [
        { name: 'GONE FISHING', trackNumber: 1, isrc: 'AAA111111111' },
        { name: 'EVIL GRIN', trackNumber: 2, isrc: 'BBB222222222' },
        { name: 'Some Song (feat. X)', trackNumber: 3, isrc: 'CCC333333333' },
    ]
    const { matchTrackForFile } = __test__
    assert.equal(matchTrackForFile('01. GONE FISHING.flac', tracks).isrc, 'AAA111111111')
    assert.equal(matchTrackForFile('2. EVIL GRIN.flac', tracks).isrc, 'BBB222222222')
    assert.equal(
        matchTrackForFile('03. Some Song [E].flac', tracks).isrc,
        'CCC333333333',
    )
    // number prefix wins even if the title drifted
    assert.equal(
        matchTrackForFile('01. Wrong Name Here.flac', tracks).isrc,
        'AAA111111111',
    )
    assert.equal(matchTrackForFile('99. Unknown.flac', tracks), null)
    assert.equal(matchTrackForFile('anything.flac', null), null)
})

test('writeAudioIdentityTags patches FLAC padding in place without rewriting inode or audio', async (t) => {
    if (!hasFfmpeg) {
        t.skip('ffmpeg not available on this host')
        return
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alacarte-inplace-'))
    const file = makeRealFlac(dir, '01. InPlace.flac', { title: 'InPlace' })
    const before = fs.statSync(file)

    assert.equal(
        await writeAudioIdentityTags(file, {
            isrc: 'USUM72500427',
            upc: '00888072804555',
            extra: { ORIGINAL_TITLE: 'Original' },
        }),
        true,
    )
    const after = fs.statSync(file)
    // ffmpeg writes an 8 KB padding block by default, so small tag writes patch
    // in place without replacing the file or changing its size.
    assert.equal(after.ino, before.ino)
    assert.equal(after.size, before.size)

    // Verify ffmpeg decodes the patched FLAC cleanly with zero errors.
    const check = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], {
        encoding: 'utf8',
    })
    assert.equal(check.status, 0, check.stderr)

    // A write larger than existing padding falls back to rewrite with fresh padding,
    // and a follow-up write patches in place again.
    assert.equal(
        await writeAudioIdentityTags(file, {
            extra: { BIG_TAG: 'x'.repeat(16384) },
        }),
        true,
    )
    const afterGrow = fs.statSync(file)
    assert.equal(
        await writeAudioIdentityTags(file, { isrc: 'GBAAA2500001' }),
        true,
    )
    const afterFollowUp = fs.statSync(file)
    assert.equal(afterFollowUp.ino, afterGrow.ino)
    assert.equal(readAudioIdentityTagsSync(file).isrc, 'GBAAA2500001')
})

test('tags patched in place reach the library index, and hard links are left alone', async (t) => {
    if (!hasFfmpeg) {
        t.skip('ffmpeg not available on this host')
        return
    }
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alacarte-inplace-scan-'))
    const prevRoot = process.env.AMDL_MUSIC_PATH
    process.env.AMDL_MUSIC_PATH = root
    try {
        const { scanLibrary } = await import('../lib/libraryIndex.mjs')
        const dir = path.join(root, 'Artist', 'Album')
        const file = makeRealFlac(dir, '01. Song.flac', { title: 'Song' })
        assert.equal((await scanLibrary()).isrcs.size, 0)
        await new Promise((r) => setTimeout(r, 20))
        await writeAudioIdentityTags(file, { isrc: 'USUM72500427' })
        assert.deepEqual([...(await scanLibrary()).isrcs], ['USUM72500427'])
        assert.deepEqual(fs.readdirSync(dir), ['01. Song.flac'])

        const link = path.join(root, 'backup.flac')
        fs.linkSync(file, link)
        await writeAudioIdentityTags(file, { isrc: 'GBAAA2500001' })
        assert.equal(readAudioIdentityTagsSync(file).isrc, 'GBAAA2500001')
        assert.equal(readAudioIdentityTagsSync(link).isrc, 'USUM72500427')
    } finally {
        if (prevRoot === undefined) delete process.env.AMDL_MUSIC_PATH
        else process.env.AMDL_MUSIC_PATH = prevRoot
        fs.rmSync(root, { recursive: true, force: true })
    }
})
