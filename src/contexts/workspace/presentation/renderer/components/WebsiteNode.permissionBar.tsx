import { useState } from 'react'
import type { JSX } from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { Checkbox } from '@app/renderer/components/ui/Checkbox'
import { useTranslation, type TranslateFn } from '@app/renderer/i18n'
import type {
  BrowserPermissionDecision,
  RespondBrowserPermissionInput,
  WebsiteWindowPermissionPrompt,
} from '@shared/contracts/dto'

function describePermission(name: string, t: TranslateFn): string {
  const key = `websiteNode.permissions.${name}`
  const words = t(key)
  return words === key ? t('websiteNode.otherPermission', { name }) : words
}

/** The oldest question of the page. It stays mounted between questions, and so does the choice. */
export function WebsiteNodePermissionBar({
  prompt,
  onAnswer,
}: {
  prompt: WebsiteWindowPermissionPrompt | null
  onAnswer: (answer: RespondBrowserPermissionInput) => void
}): JSX.Element | null {
  const { t } = useTranslation()
  const [remember, setRemember] = useState(true)
  if (!prompt) {
    return null
  }

  const { promptId, origin, permissions, canRemember } = prompt
  const answer = (decision: BrowserPermissionDecision) =>
    onAnswer({ promptId, decision, remember: canRemember && remember })

  return (
    <div
      key={promptId}
      className="website-node__permission nodrag"
      role="dialog"
      aria-modal="false"
    >
      <div className="website-node__permission-title">{t('websiteNode.permissionRequest')}</div>
      <div className="website-node__permission-detail">
        {origin ?? t('websiteNode.contentWithoutAddress')} ·{' '}
        {permissions.map(name => describePermission(name, t)).join(' + ')}
      </div>
      {canRemember ? (
        <Checkbox
          className="website-node__permission-remember"
          checked={remember}
          onCheckedChange={setRemember}
        >
          {t('websiteNode.rememberPermission')}
        </Checkbox>
      ) : null}
      <div className="website-node__permission-actions">
        <Button size="sm" onClick={() => answer('deny')}>
          {t('websiteNode.denyPermission')}
        </Button>
        <Button size="sm" variant="primary" onClick={() => answer('allow')}>
          {t('websiteNode.allowPermission')}
        </Button>
      </div>
    </div>
  )
}
