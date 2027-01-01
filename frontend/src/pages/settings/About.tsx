import { NavArrowRight as ChevronRight } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { Group, Words } from './rows'

export function AboutPage() {
  const { t } = useTranslation()
  return (
    <Group title="alacarte">
      <a className="group-row" href="https://github.com/sosjalapeno" target="_blank" rel="noopener noreferrer">
        <Words label={t('settings.builtBy')} />
        <span className="value">sosjalapeno</span>
        <ChevronRight className="chevron" aria-hidden />
      </a>
      <a className="group-row" href="https://github.com/sosjalapeno/alacarte" target="_blank" rel="noopener noreferrer">
        <Words label={t('settings.sourceCode')} />
        <span className="value">GitHub</span>
        <ChevronRight className="chevron" aria-hidden />
      </a>
    </Group>
  )
}
