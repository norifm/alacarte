import { useEffect, useRef, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { WarningTriangle, Xmark } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

import { Button } from './Button'
import { Empty } from './Empty'

type Message = {
  key: string
  text: ReactNode
  onDismiss: () => void
  /** Something went wrong: it stays until it is dismissed. */
  bad?: boolean
}

/** What just happened, in pills that float over the page and go by themselves. */
export function Messages({ of }: { of: Array<Message | '' | false | null | undefined> }) {
  return (
    <div className="messages">
      <AnimatePresence>{of.map((message) => message && <Pill {...message} key={message.key} />)}</AnimatePresence>
    </div>
  )
}

function Pill({ text, onDismiss, bad = false }: Omit<Message, 'key'>) {
  const { t } = useTranslation()
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  useEffect(() => {
    if (bad) return
    const timer = setTimeout(() => dismiss.current(), 6000)
    return () => clearTimeout(timer)
  }, [bad])
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="message"
      role={bad ? 'alert' : 'status'}
    >
      <div className="min-w-0 [overflow-wrap:anywhere]">{text}</div>
      <button type="button" onClick={onDismiss} aria-label={t('artist.dismiss')} className="glyph h-9 w-9">
        <Xmark className="h-3.5 w-3.5" />
      </button>
    </motion.div>
  )
}

/** In the place of a page that could not be read. */
export function LoadFailed({ why, onRetry }: { why: string; onRetry: () => void }) {
  const { t } = useTranslation()
  const title = t('artist.loadError')
  return (
    <Empty icon={WarningTriangle} title={title} body={why === title ? undefined : why}>
      <Button variant="primary" onClick={onRetry}>
        {t('app.retry')}
      </Button>
    </Empty>
  )
}
