import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { QualityPreference } from '../api/client'
import { Button } from '../components/Button'
import { Modal } from '../components/Modal'
import { QualityPicker } from '../components/QualityPicker'
import { useAppSettings } from './useAppSettings'

type PendingPrompt = {
  resolve: (value: QualityPreference | false) => void
}

export function useDownloadQualityPrompt() {
  const { t } = useTranslation()
  const settings = useAppSettings()
  const [selected, setSelected] = useState<QualityPreference>('flac')
  const [pending, setPending] = useState<PendingPrompt | null>(null)

  useEffect(() => {
    if (settings?.quality) setSelected(settings.quality)
  }, [settings?.quality])

  const chooseDownloadQuality = async (): Promise<QualityPreference | undefined | false> => {
    if (!settings?.promptForDownloadQuality) return undefined
    setSelected(settings.quality)
    return new Promise((resolve) => {
      setPending({ resolve })
    })
  }

  const close = () => {
    pending?.resolve(false)
    setPending(null)
  }

  const confirm = () => {
    pending?.resolve(selected)
    setPending(null)
  }

  const qualityPrompt = (
    <Modal
      open={pending !== null}
      onClose={close}
      title={t('downloadQualityPrompt.chooseQuality')}
      actions={
        <>
          <Button onClick={close}>{t('downloadQualityPrompt.cancel')}</Button>
          <Button onClick={confirm} autoFocus>
            {t('downloadQualityPrompt.queueDownload')}
          </Button>
        </>
      }
    >
      <QualityPicker value={selected} onChange={setSelected} />
    </Modal>
  )

  return { chooseDownloadQuality, qualityPrompt }
}
