import { useEffect, useMemo, useState } from 'react'
import { Check, MusicNote } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { api, type Album } from '../api/client'
import { useDownloadQualityPrompt } from '../hooks/useDownloadQualityPrompt'
import { cx } from '../lib/cx'
import { stripYear } from '../lib/format'
import { shelves } from '../lib/sort'
import { Button } from './Button'
import { ChoiceRow } from './ChoiceRow'
import { RowArt } from './ListRow'
import { Modal } from './Modal'

type Props = {
  open: boolean
  onClose: () => void
  artistName: string
  albums: Album[]
  inLibraryMap?: Record<string, boolean>
  onQueued?: (queued: number) => void
}

const NONE: Record<string, boolean> = {}

/** Picks which of `albums` to download: one by one, or a kind at a time. */
export function SelectDownloadsModal({ open, onClose, artistName, albums, inLibraryMap = NONE, onQueued }: Props) {
  const { t } = useTranslation()
  const { chooseDownloadQuality, qualityPrompt } = useDownloadQualityPrompt()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const missing = useMemo(() => albums.filter((a) => !inLibraryMap[a.id]), [albums, inLibraryMap])
  const kinds = useMemo(() => shelves(missing), [missing])

  // Opens with everything that is not there yet.
  useEffect(() => {
    if (!open) return
    setSelected(new Set(missing.map((a) => a.id)))
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const has = (list: Album[]) => list.length > 0 && list.every((a) => selected.has(a.id))
  const pick = (list: Album[], on: boolean) =>
    setSelected((before) => {
      const next = new Set(before)
      for (const { id } of list) on ? next.add(id) : next.delete(id)
      return next
    })
  const chosen = missing.filter((a) => selected.has(a.id))

  const submit = async () => {
    const quality = await chooseDownloadQuality()
    if (quality === false) return
    setSubmitting(true)
    setError(null)
    try {
      const { queued } = await api.enqueueBulk(chosen, quality)
      onQueued?.(queued)
      onClose()
    } catch (err: any) {
      setError(err?.message || t('selectDownloadsModal.failedToQueueDownloads'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={t('selectDownloadsModal.queueAlbumsFrom', { artistName })}
        className="with-list"
        actions={
          <>
            <Button onClick={onClose} disabled={submitting}>
              {t('selectDownloadsModal.cancel')}
            </Button>
            <Button onClick={submit} disabled={submitting || chosen.length === 0}>
              {submitting
                ? t('selectDownloadsModal.queuingButton')
                : t('selectDownloadsModal.queueButton', { count: chosen.length })}
            </Button>
          </>
        }
      >
        {missing.length > 1 && (
          <div className="flex flex-wrap items-center">
            {kinds.length > 1 && (
              <ChoiceRow className="-ml-2 flex flex-wrap" role="group" aria-label={t('selectDownloadsModal.filterAlbumTypes')}>
                {kinds.map(({ shelf, releases }) => (
                  <button
                    key={shelf}
                    type="button"
                    aria-pressed={has(releases)}
                    onClick={() => pick(releases, !has(releases))}
                    className={cx('chip select-none [--chip-inset:8px]', has(releases) && 'on')}
                  >
                    <span>{t(`artist.${shelf}`)}</span>
                  </button>
                ))}
              </ChoiceRow>
            )}
            <button
              type="button"
              onClick={() => pick(missing, !has(missing))}
              className={cx('chip list-action select-none', kinds.length > 1 ? '-mr-2 ml-auto' : '-ml-2')}
            >
              {has(missing) ? t('selectDownloadsModal.deselectAll') : t('selectDownloadsModal.selectAll')}
            </button>
          </div>
        )}
        {albums.length === 0 ? (
          <p>{t('selectDownloadsModal.noAlbumsToQueue')}</p>
        ) : (
          <div className="grouped">
            {albums.map((album) => (
              <AlbumRow
                key={album.id}
                album={album}
                checked={selected.has(album.id)}
                have={Boolean(inLibraryMap[album.id])}
                onToggle={() => pick([album], !selected.has(album.id))}
              />
            ))}
          </div>
        )}
        {error && (
          <p role="alert" className="!text-rose-500">
            {error}
          </p>
        )}
      </Modal>
      {qualityPrompt}
    </>
  )
}

function AlbumRow({ album, checked, have, onToggle }: { album: Album; checked: boolean; have: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const line = [album.year, album.trackCount && t('selectDownloadsModal.trackCount', { count: album.trackCount })]
  return (
    <label className={cx('group-row', !have && 'cursor-pointer hover:bg-[var(--hover)]')}>
      <RowArt artwork={album.artworkTemplate} fallback={<MusicNote />} />
      <span className="words">
        <span className="truncate">{stripYear(album.name)}</span>
        <span className="sub">{line.filter(Boolean).join(' · ')}</span>
      </span>
      {have ? (
        <Check className="mr-px h-[18px] w-[18px] shrink-0 text-quiet" role="img" aria-label={t('selectDownloadsModal.inLibrary')} />
      ) : (
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          aria-label={t('selectDownloadsModal.selectAlbum', { name: album.name })}
        />
      )}
    </label>
  )
}
