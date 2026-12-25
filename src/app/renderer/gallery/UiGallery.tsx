import React, { useEffect, useRef, useState } from 'react'
import {
  FileTextIcon,
  FolderIcon,
  GridIcon,
  ImageIcon,
  MagnetIcon,
  PlayIcon,
  PlusIcon,
  RobotIcon,
  SettingsIcon,
  TaskIcon,
  TerminalIcon,
  TrashIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { Button, type ButtonSize, type ButtonVariant } from '../components/ui/Button'
import { Checkbox } from '../components/ui/Checkbox'
import { Chip } from '../components/ui/Chip'
import { Dialog } from '../components/ui/Dialog'
import {
  IconButton,
  type IconButtonSize,
  type IconButtonVariant,
} from '../components/ui/IconButton'
import { KindTile, type KindTileFamily } from '../components/ui/KindTile'
import { MenuCheckboxItem, MenuItem, MenuSeparator } from '../components/ui/Menu'
import { Popover } from '../components/ui/Popover'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { SettingRow } from '../components/ui/SettingRow'
import { StatusPill } from '../components/ui/StatusPill'
import { Surface, type SurfaceMaterial } from '../components/ui/Surface'
import { TextAreaField, TextField } from '../components/ui/TextField'
import { Toggle } from '../components/ui/Toggle'
import { Tooltip } from '../components/ui/Tooltip'
import { ViewportMenuSurface } from '../components/ViewportMenuSurface'
import { useApplyUiTheme } from '../shell/hooks/useApplyUiTheme'
import { useApplyWindowAppearance } from '../shell/hooks/useApplyWindowAppearance'
import { DEFAULT_UI_THEME, type UiTheme } from '@contexts/settings/domain/uiSettings'
import './ui-gallery.css'

declare global {
  interface Window {
    __opencoveUiGalleryTestApi?: { setTheme: (theme: UiTheme) => void }
  }
}

const BUTTON_VARIANTS: ButtonVariant[] = ['primary', 'secondary', 'ghost', 'danger']
const BUTTON_SIZES: ButtonSize[] = ['sm', 'md']
const ICON_VARIANTS: IconButtonVariant[] = ['ghost', 'secondary', 'danger']
const ICON_SIZES: IconButtonSize[] = ['xs', 'sm', 'md']
const KINDS: Array<[KindTileFamily, React.ComponentType<{ 'aria-hidden'?: boolean }>]> = [
  ['ai', RobotIcon],
  ['shell', TerminalIcon],
  ['plan', TaskIcon],
  ['knowledge', FileTextIcon],
  ['media', ImageIcon],
  ['neutral', FolderIcon],
]

function Section({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="ui-gallery__section" aria-labelledby={`ui-gallery-${id}`}>
      <h2 id={`ui-gallery-${id}`} className="ui-gallery__heading">
        {title}
      </h2>
      {children}
    </section>
  )
}

/**
 * Test-only catalogue of every shared component state. E2E probes text contrast and target size
 * here in each built-in theme, so a component that regresses fails before any screen uses it.
 */
// The gallery follows the system transparency preference, as the app does by default.
const GALLERY_WINDOW_APPEARANCE = {
  windowKindColorsEnabled: true,
  windowMaterial: 'glass',
} as const

export default function UiGallery(): React.JSX.Element {
  const [theme, setTheme] = useState<UiTheme>(DEFAULT_UI_THEME)
  const [toggles, setToggles] = useState({ first: false, second: true })
  const [dialogOpen, setDialogOpen] = useState(false)
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null)
  const [snapping, setSnapping] = useState(true)
  const [options, setOptions] = useState({ worktree: true, branch: false })
  const [tags, setTags] = useState<string[]>(['bug'])
  const [reportKind, setReportKind] = useState<'bug' | 'feature' | 'other'>('bug')
  const [viewMode, setViewMode] = useState<'icons' | 'list'>('icons')
  const [connection, setConnection] = useState<'ssh' | 'manual'>('ssh')
  const [fields, setFields] = useState({ name: 'Checkout flow', port: 'abc', notes: '' })
  const dialogTrigger = useRef<HTMLButtonElement | null>(null)
  const popoverTrigger = useRef<HTMLButtonElement | null>(null)
  const menuTrigger = useRef<HTMLButtonElement | null>(null)
  useApplyUiTheme(theme)
  useApplyWindowAppearance(GALLERY_WINDOW_APPEARANCE)

  useEffect(() => {
    window.__opencoveUiGalleryTestApi = { setTheme }
    return () => {
      delete window.__opencoveUiGalleryTestApi
    }
  }, [])

  return (
    <main className="ui-gallery" data-testid="ui-gallery">
      <Section id="button" title="Button">
        {BUTTON_SIZES.map(size => (
          <div className="ui-gallery__row" key={size}>
            {BUTTON_VARIANTS.map(variant => (
              <Button key={variant} variant={variant} size={size}>
                {variant === 'danger' ? 'Delete' : variant === 'primary' ? 'Save' : 'Cancel'}
              </Button>
            ))}
            <Button size={size} disabled>
              Unavailable
            </Button>
            <Button size={size} variant="primary" loading>
              Saving
            </Button>
          </div>
        ))}
      </Section>

      <Section id="icon-button" title="IconButton">
        {ICON_SIZES.map(size => (
          <div className="ui-gallery__row" key={size}>
            {ICON_VARIANTS.map(variant => (
              <IconButton key={variant} variant={variant} size={size} label={`${variant} ${size}`}>
                {variant === 'danger' ? <TrashIcon /> : <PlusIcon />}
              </IconButton>
            ))}
            <IconButton size={size} label={`disabled ${size}`} disabled>
              <SettingsIcon />
            </IconButton>
          </div>
        ))}
      </Section>

      <Section id="toggle" title="Toggle and SettingRow">
        <div className="ui-gallery__rows">
          <SettingRow
            label="Show the minimap"
            description="Keeps an overview of the canvas in the corner."
            control={
              <Toggle
                label="Show the minimap"
                checked={toggles.first}
                onCheckedChange={first => setToggles(current => ({ ...current, first }))}
              />
            }
          />
          <SettingRow
            label="Agent working effect"
            control={
              <Toggle
                label="Agent working effect"
                checked={toggles.second}
                onCheckedChange={second => setToggles(current => ({ ...current, second }))}
              />
            }
          />
          <SettingRow
            label="Managed by your organization"
            description="This preference cannot be changed here."
            control={
              <Toggle label="Managed preference" checked disabled onCheckedChange={() => {}} />
            }
          />
        </div>
      </Section>

      <Section id="checkbox" title="Checkbox and Chip">
        <div className="ui-gallery__rows">
          <Checkbox
            checked={options.worktree}
            description="Removes the folder; the branch stays unless you delete it too."
            onCheckedChange={worktree => setOptions(current => ({ ...current, worktree }))}
          >
            Delete the worktree
          </Checkbox>
          <Checkbox
            checked={options.branch}
            onCheckedChange={branch => setOptions(current => ({ ...current, branch }))}
          >
            Delete the branch
          </Checkbox>
          <Checkbox checked disabled onCheckedChange={() => {}}>
            Managed by your organization
          </Checkbox>
        </div>
        <div className="ui-gallery__row" role="group" aria-label="Tags">
          {['bug', 'feature', 'docs'].map(tag => (
            <Chip
              key={tag}
              selected={tags.includes(tag)}
              onSelectedChange={selected =>
                setTags(current =>
                  selected ? [...current, tag] : current.filter(item => item !== tag),
                )
              }
            >
              {tag}
            </Chip>
          ))}
          <Chip disabled selected={false}>
            archived
          </Chip>
          <Chip icon={<FolderIcon />}>src</Chip>
        </div>
      </Section>

      <Section id="segmented" title="SegmentedControl">
        <div className="ui-gallery__row">
          <SegmentedControl
            label="Report type"
            value={reportKind}
            options={[
              { value: 'bug', label: 'Bug report' },
              { value: 'feature', label: 'Feature request' },
              { value: 'other', label: 'Other' },
            ]}
            onValueChange={setReportKind}
          />
          <SegmentedControl
            label="View"
            value={viewMode}
            options={[
              { value: 'icons', label: 'Icons', icon: <GridIcon />, iconOnly: true },
              { value: 'list', label: 'List', icon: <TaskIcon />, iconOnly: true },
            ]}
            onValueChange={setViewMode}
          />
        </div>
        <div className="ui-gallery__row">
          <SegmentedControl
            size="md"
            label="Connection method"
            value={connection}
            options={[
              { value: 'ssh', label: 'Over SSH', icon: <TerminalIcon /> },
              { value: 'manual', label: 'Manual', icon: <SettingsIcon /> },
            ]}
            onValueChange={setConnection}
          />
          <SegmentedControl
            label="Location"
            value="local"
            disabled
            options={[
              { value: 'local', label: 'Local' },
              { value: 'remote', label: 'Remote' },
            ]}
            onValueChange={() => {}}
          />
        </div>
      </Section>

      <Section id="text-field" title="TextField">
        <div className="ui-gallery__rows">
          <TextField
            label="Task name"
            value={fields.name}
            placeholder="Enter a task name"
            onChange={event => setFields(current => ({ ...current, name: event.target.value }))}
          />
          <TextField
            label="SSH port"
            inputMode="numeric"
            value={fields.port}
            description="The port the SSH server listens on."
            error={/^\d+$/.test(fields.port) ? undefined : 'Enter a number between 1 and 65535.'}
            onChange={event => setFields(current => ({ ...current, port: event.target.value }))}
          />
          <TextAreaField
            label="Details"
            value={fields.notes}
            placeholder="What did you try, and what happened?"
            onChange={event => setFields(current => ({ ...current, notes: event.target.value }))}
          />
          <TextField label="Workspace path" value="~/Development/opencove" disabled readOnly />
        </div>
      </Section>

      <Section id="surface" title="Surface">
        <div className="ui-gallery__row">
          {(
            [
              ['solid', 'Dialogs and long reading'],
              ['glass', 'Windows over the canvas'],
              ['acrylic', 'Menus and popovers'],
            ] as Array<[SurfaceMaterial, string]>
          ).map(([material, use]) => (
            <Surface key={material} material={material} className="ui-gallery__surface">
              <strong className="ui-gallery__heading">{material}</strong>
              <p className="ui-gallery__text">{use}</p>
            </Surface>
          ))}
        </div>
      </Section>

      <Section id="tooltip" title="Tooltip">
        <div className="ui-gallery__row">
          <Tooltip content="Arrange windows by kind, then by last activity">
            <Button data-testid="ui-gallery-tooltip-trigger">Arrange</Button>
          </Tooltip>
          <IconButton label="Open settings" title="Open settings (⌘,)">
            <SettingsIcon />
          </IconButton>
        </div>
      </Section>

      <Section id="status-pill" title="StatusPill and KindTile">
        <div className="ui-gallery__row">
          <StatusPill tone="working">Working</StatusPill>
          <StatusPill tone="waiting">Needs you</StatusPill>
          <StatusPill tone="finished">Finished</StatusPill>
          <StatusPill tone="neutral">Standby</StatusPill>
          <StatusPill tone="failed">Failed</StatusPill>
        </div>
        {(['md', 'sm'] as const).map(size => (
          <div className="ui-gallery__row" key={size}>
            {KINDS.map(([kind, Icon]) => (
              <KindTile key={kind} kind={kind} size={size}>
                <Icon aria-hidden />
              </KindTile>
            ))}
          </div>
        ))}
      </Section>

      <Section id="layers" title="Dialog, Popover and Menu">
        <div className="ui-gallery__row">
          <Button
            ref={dialogTrigger}
            data-testid="ui-gallery-open-dialog"
            onClick={() => setDialogOpen(true)}
          >
            Open dialog
          </Button>
          <Button
            ref={popoverTrigger}
            data-testid="ui-gallery-open-popover"
            onClick={() => setPopoverOpen(open => !open)}
          >
            Open popover
          </Button>
          <Button
            ref={menuTrigger}
            data-testid="ui-gallery-open-menu"
            onClick={() => {
              const rect = menuTrigger.current?.getBoundingClientRect()
              setMenuPoint(rect ? { x: rect.left, y: rect.bottom + 4 } : null)
            }}
          >
            Open menu
          </Button>
        </div>
      </Section>

      <Dialog
        open={dialogOpen}
        onDismiss={() => setDialogOpen(false)}
        returnFocus={dialogTrigger}
        aria-labelledby="ui-gallery-dialog-title"
        className="cove-window ui-gallery__dialog"
        backdropClassName="cove-window-backdrop"
        data-testid="ui-gallery-dialog"
      >
        <h2 id="ui-gallery-dialog-title" className="ui-gallery__heading">
          Delete this Space?
        </h2>
        <p className="ui-gallery__text">Its windows move to the canvas. Terminals keep running.</p>
        <div className="ui-gallery__row ui-gallery__row--end">
          <Button onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button variant="danger" onClick={() => setDialogOpen(false)}>
            Delete Space
          </Button>
        </div>
      </Dialog>

      <Popover
        open={popoverOpen}
        anchorRef={popoverTrigger}
        onDismiss={() => setPopoverOpen(false)}
        className="ui-gallery__popover"
        data-testid="ui-gallery-popover"
      >
        <p className="ui-gallery__text">Popover content follows the theme.</p>
        <Button size="sm" onClick={() => setPopoverOpen(false)}>
          Done
        </Button>
      </Popover>

      <ViewportMenuSurface
        open={menuPoint !== null}
        role="menu"
        aria-label="Canvas"
        className="workspace-context-menu"
        mobileTitle="Canvas"
        data-testid="ui-gallery-menu"
        placement={{ type: 'point', point: menuPoint ?? { x: 0, y: 0 } }}
        dismissOnEscape
        dismissOnPointerDownOutside
        onDismiss={() => setMenuPoint(null)}
      >
        <MenuItem icon={<TerminalIcon />} shortcut={{ label: '⌘T', ariaKeyShortcuts: 'Meta+T' }}>
          New Terminal
        </MenuItem>
        <MenuItem icon={<FileTextIcon />} shortcut={{ label: '⌘N', ariaKeyShortcuts: 'Meta+N' }}>
          New Note
        </MenuItem>
        <MenuItem icon={<RobotIcon />} submenu={{ open: false }}>
          Run Role
        </MenuItem>
        <div className="cove-menu-split">
          <MenuItem icon={<PlayIcon />} shortcut={{ label: '⌘A', ariaKeyShortcuts: 'Meta+A' }}>
            New Agent
          </MenuItem>
          <MenuItem aria-label="Choose Agent" submenu={{ open: false }} />
        </div>
        <MenuSeparator />
        <MenuItem icon={<GridIcon />} disabled>
          Arrange
        </MenuItem>
        <MenuCheckboxItem icon={<MagnetIcon />} checked={snapping} onCheckedChange={setSnapping}>
          Magnetic snapping
        </MenuCheckboxItem>
        <MenuSeparator />
        <MenuItem icon={<TrashIcon />} tone="danger">
          Close
        </MenuItem>
      </ViewportMenuSurface>
    </main>
  )
}
