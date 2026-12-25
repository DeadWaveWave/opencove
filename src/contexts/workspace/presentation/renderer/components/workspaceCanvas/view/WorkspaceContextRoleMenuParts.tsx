import React from 'react'
import { ViewportMenuSurface } from '@app/renderer/components/ViewportMenuSurface'
import { menuHoverHandler } from '@app/renderer/components/menuHoverHandler'
import { Button } from '@app/renderer/components/ui/Button'
import { MenuItem } from '@app/renderer/components/ui/Menu'
import { PixelGlyph } from '@app/renderer/components/ui/PixelGlyph'
import {
  EditIcon,
  MoreIcon,
  PlusIcon,
  RobotIcon,
  TrashIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import type { ProjectRoleDefinition } from '@contexts/settings/domain/agentSettings'
import { useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { ROLE_TEMPLATE_IDS, type RoleTemplateId } from '../roleTemplates'

export function WorkspaceContextRoleMenuItems({
  roleButtonRef,
  openProjectRolesSubmenu,
  isProjectRolesSubmenuOpen,
}: {
  roleButtonRef: React.RefObject<HTMLButtonElement | null>
  openProjectRolesSubmenu: () => void
  isProjectRolesSubmenuOpen: boolean
}): React.JSX.Element {
  const { t } = useTranslation()

  return (
    <MenuItem
      ref={roleButtonRef}
      icon={<PixelGlyph name="role" />}
      data-testid="workspace-context-run-role"
      submenu={{ open: isProjectRolesSubmenuOpen }}
      onMouseEnter={menuHoverHandler(openProjectRolesSubmenu)}
      onClick={openProjectRolesSubmenu}
    >
      {t('workspaceContextMenu.runRole')}
    </MenuItem>
  )
}

export function WorkspaceContextProjectRolesSubmenu({
  projectRoles,
  submenuRef,
  style,
  keepSubmenuOpen,
  scheduleSubmenuClose,
  runProjectRoleFromContextMenu,
  openRoleCreator,
  openRoleEditor,
  deleteProjectRole,
  createRoleFromTemplate,
  onBack,
  onDismiss,
}: {
  projectRoles: ProjectRoleDefinition[]
  submenuRef: React.RefObject<HTMLDivElement | null>
  style: React.CSSProperties
  keepSubmenuOpen: () => void
  scheduleSubmenuClose: () => void
  runProjectRoleFromContextMenu: (roleId: string) => void
  openRoleCreator: () => void
  openRoleEditor: (roleId: string) => void
  deleteProjectRole: (roleId: string) => void
  createRoleFromTemplate: (templateId: RoleTemplateId) => void
  onBack: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [activeActionsRoleId, setActiveActionsRoleId] = React.useState<string | null>(null)
  const [pendingDeleteRoleId, setPendingDeleteRoleId] = React.useState<string | null>(null)
  const readDocument = useReadCanvasDocument()

  return (
    <ViewportMenuSurface
      open={true}
      mobileTitle={t('workspaceContextMenu.runRole')}
      isSubmenu
      onBack={onBack}
      onDismiss={onDismiss}
      ref={submenuRef}
      className="workspace-context-menu workspace-canvas-context-menu workspace-canvas-context-menu--submenu"
      data-testid="workspace-context-run-role-menu"
      placement={{
        type: 'absolute',
        top: style.top as number,
        left: style.left as number,
      }}
      style={{
        maxHeight: style.maxHeight,
      }}
      onMouseEnter={menuHoverHandler(keepSubmenuOpen)}
      onMouseLeave={scheduleSubmenuClose}
    >
      {projectRoles.length > 0 ? (
        projectRoles.map(role => (
          <React.Fragment key={role.id}>
            <div className="workspace-context-menu__split workspace-context-menu__role-row">
              <button
                type="button"
                className="workspace-context-menu__split-main"
                data-testid={`workspace-context-run-role-${role.id}`}
                onClick={() => {
                  runProjectRoleFromContextMenu(role.id)
                }}
              >
                <RobotIcon className="workspace-context-menu__icon" />
                <span className="workspace-context-menu__label">{role.name}</span>
              </button>
              <button
                type="button"
                className="workspace-context-menu__split-toggle"
                data-testid={`workspace-context-run-role-more-${role.id}`}
                aria-label={t('roleActions.more')}
                aria-expanded={activeActionsRoleId === role.id}
                onClick={event => {
                  event.stopPropagation()
                  setPendingDeleteRoleId(null)
                  setActiveActionsRoleId(current => (current === role.id ? null : role.id))
                }}
              >
                <MoreIcon className="workspace-context-menu__icon workspace-context-menu__more" />
              </button>
            </div>
            {activeActionsRoleId === role.id && pendingDeleteRoleId === role.id ? (
              <RoleDeleteConfirm
                role={role}
                windowCount={
                  readDocument().nodes.filter(node => node.data.role?.roleId === role.id).length
                }
                onCancel={() => setPendingDeleteRoleId(null)}
                onConfirm={() => deleteProjectRole(role.id)}
              />
            ) : activeActionsRoleId === role.id ? (
              <div className="workspace-context-menu__role-actions">
                <button
                  type="button"
                  data-testid={`workspace-context-edit-role-${role.id}`}
                  onClick={event => {
                    event.stopPropagation()
                    openRoleEditor(role.id)
                  }}
                >
                  <EditIcon className="workspace-context-menu__icon" />
                  <span className="workspace-context-menu__label">{t('common.edit')}</span>
                </button>
                <button
                  type="button"
                  data-testid={`workspace-context-delete-role-${role.id}`}
                  className="workspace-context-menu__item--danger"
                  onClick={event => {
                    event.stopPropagation()
                    setPendingDeleteRoleId(role.id)
                  }}
                >
                  <TrashIcon className="workspace-context-menu__icon" />
                  <span className="workspace-context-menu__label">{t('common.delete')}</span>
                </button>
              </div>
            ) : null}
          </React.Fragment>
        ))
      ) : (
        // No roles yet: say what a role is and start from a template in one click.
        <div
          className="workspace-context-menu__role-empty"
          data-testid="workspace-context-run-role-empty"
        >
          <p className="workspace-context-menu__role-empty-intro">{t('roleTemplates.intro')}</p>
          {ROLE_TEMPLATE_IDS.map(templateId => (
            <button
              key={templateId}
              type="button"
              className="workspace-context-menu__role-template"
              data-testid={`workspace-context-role-template-${templateId}`}
              onClick={() => {
                createRoleFromTemplate(templateId)
              }}
            >
              <RobotIcon className="workspace-context-menu__icon" />
              <span className="workspace-context-menu__role-template-copy">
                <span className="workspace-context-menu__label">
                  {t(`roleTemplates.${templateId}.name`)}
                </span>
                <span className="workspace-context-menu__role-template-description">
                  {t(`roleTemplates.${templateId}.description`)}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="workspace-context-menu__separator" />
      <button
        type="button"
        data-testid="workspace-context-new-role"
        onClick={() => {
          openRoleCreator()
        }}
      >
        <PlusIcon className="workspace-context-menu__icon" />
        <span className="workspace-context-menu__label">
          {projectRoles.length > 0 ? t('workspaceContextMenu.newRole') : t('roleTemplates.blank')}
        </span>
      </button>
    </ViewportMenuSurface>
  )
}

/**
 * Deleting a role says what it deletes and what happens to the windows that use it, in the menu
 * itself; Cancel comes first and the delete button stands apart, so a double click cannot delete.
 */
function RoleDeleteConfirm({
  role,
  windowCount,
  onCancel,
  onConfirm,
}: {
  role: ProjectRoleDefinition
  windowCount: number
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const { t } = useTranslation()

  return (
    <div
      className="workspace-context-menu__role-confirm"
      role="alertdialog"
      aria-label={t('roleActions.deleteConfirmTitle', { name: role.name })}
      data-testid={`workspace-context-delete-role-confirm-${role.id}`}
      onClick={event => event.stopPropagation()}
    >
      <strong className="workspace-context-menu__role-confirm-title">
        {t('roleActions.deleteConfirmTitle', { name: role.name })}
      </strong>
      <p className="workspace-context-menu__role-confirm-text">
        {windowCount > 0
          ? t('roleActions.deleteConfirmUsage', { count: windowCount })
          : t('roleActions.deleteConfirmUnused')}
      </p>
      <div className="workspace-context-menu__role-confirm-actions">
        <Button variant="secondary" size="sm" autoFocus onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="danger"
          size="sm"
          data-testid={`workspace-context-delete-role-${role.id}`}
          onClick={onConfirm}
        >
          {t('roleActions.confirmDelete')}
        </Button>
      </div>
    </div>
  )
}
