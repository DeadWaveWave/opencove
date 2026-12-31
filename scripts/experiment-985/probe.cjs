// The second round: what the app gets when main hands the mouse back to it.
const { app, BrowserWindow, View, WebContentsView, screen } = require('electron')
const { execFileSync } = require('node:child_process')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const SIDEBAR = 300
const HEADER = 40
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const results = []
const say = (name, value) => {
  results.push({ name, value })
  process.stdout.write(`${name} ${JSON.stringify(value)}\n`)
}
const LOG = `window.log=[];for(const t of ['mousedown','mouseup','mousemove','wheel','click','dblclick','contextmenu','mouseover','mouseout'])addEventListener(t,e=>{if(t==='contextmenu')e.preventDefault();log.push(t+'@'+Math.round(e.clientX)+','+Math.round(e.clientY)+(e.button?' b'+e.button:'')+(e.buttons?' held'+e.buttons:'')+(t==='wheel'?' d'+Math.round(e.deltaY):''))},{passive:false});document.addEventListener('mouseleave',()=>log.push('left the document'))`
const html = (colour, extra = '') =>
  `data:text/html,${encodeURIComponent(`<!doctype html><html style="background:${colour}"><body style="margin:0"><div style="height:3000px">${extra}</div><script>${LOG}</script>`)}`

async function main() {
  const area = screen.getPrimaryDisplay().workArea
  const win = new BrowserWindow({ x: area.x, y: area.y, width: 1000, height: 640, frame: false })
  await win.loadURL(
    html(
      'rgb(20,30,40)',
      `<div style="position:fixed;left:0;top:0;width:100vw;height:${HEADER}px;background:#555;-webkit-app-region:drag"></div><div style="position:fixed;left:0;top:${HEADER}px;width:${SIDEBAR}px;height:100vh;overflow:auto;background:rgb(60,60,60)"><div style="height:2000px">Sidebar</div></div>`,
    ),
  )
  win.moveTop()
  app.focus({ steal: true })
  win.focus()
  const host = new View()
  host.setBackgroundColor('#00000000')
  const page = new WebContentsView()
  host.addChildView(page)
  win.contentView.addChildView(host)
  host.setBackgroundBlur(0)
  host.setBorderRadius(1)
  const contents = page.webContents
  await contents.loadURL(html('rgb(255,0,255)'))
  const visible = { x: SIDEBAR, y: HEADER, width: 300, height: 400 }
  const whole = { x: 100, y: 10, width: 500, height: 430 }
  const seen = []
  const order = win.webContents
  let owner = null
  let inApp = false
  const input = []
  contents.on('input-event', (_event, detail) => {
    if (detail.type === 'mouseWheel' || detail.type.startsWith('gesture')) {
      input.push(detail)
    }
  })
  contents.on('before-mouse-event', (event, mouse) => {
    const at = { x: mouse.x + whole.x, y: mouse.y + whole.y }
    seen.push({ ...mouse })
    if (mouse.type === 'mouseLeave') {
      return
    }
    const covered =
      at.x < visible.x ||
      at.y < visible.y ||
      at.x >= visible.x + visible.width ||
      at.y >= visible.y + visible.height
    if (mouse.type === 'mouseDown' && !owner) {
      owner = covered ? 'app' : 'page'
    }
    const toApp = owner ? owner === 'app' : covered
    if (mouse.type === 'mouseUp') {
      owner = null
    }
    if (toApp !== inApp) {
      inApp = toApp
      const left = toApp ? { to: contents, x: mouse.x, y: mouse.y } : { to: order, ...at }
      left.to.sendInputEvent({ type: 'mouseLeave', x: left.x, y: left.y })
    }
    if (!toApp) {
      return
    }
    event.preventDefault()
    if (mouse.type === 'mouseDown') {
      order.focus()
    }
    order.sendInputEvent({ ...mouse, ...at })
  })
  const take = async () => {
    const read = each => each.executeJavaScript('window.log.splice(0)')
    return {
      app: await read(win.webContents),
      page: await read(contents),
      before: seen
        .splice(0)
        .map(
          m =>
            `${m.type}@${m.x},${m.y} ${m.button ?? ''} n${m.clickCount ?? '?'} ${(m.modifiers ?? []).join('+')}`,
        ),
      input: input.splice(0).slice(0, 4),
      focused: win.webContents.isFocused() ? 'app' : contents.isFocused() ? 'page' : 'none',
    }
  }
  const act = async (name, tool, ...points) => {
    const place = win.getContentBounds()
    execFileSync(process.env.MOUSE, [
      tool,
      ...points.map((p, i) => String(p + (i % 2 ? place.y : place.x))),
    ])
    await sleep(350)
    say(name, await take())
  }
  for (const zoom of [1, 0.694]) {
    host.setBounds(visible)
    page.setBounds({
      x: whole.x - visible.x,
      y: whole.y - visible.y,
      width: whole.width,
      height: whole.height,
    })
    contents.setZoomFactor(zoom)
    if (!contents.debugger.isAttached()) {
      contents.debugger.attach('1.3')
    }
    await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
      mobile: false,
      width: whole.width,
      height: whole.height,
      deviceScaleFactor: 1 / zoom,
      scale: 1,
    })
    await sleep(500)
    await take()
    await act(`zoom ${zoom}: double click on the covered strip`, 'double', 200, 200)
    await act(`zoom ${zoom}: right click on the covered strip`, 'right', 200, 200)
    await act(`zoom ${zoom}: wheel on the covered strip`, 'wheel', 200, 200)
    say('scrolled', {
      app: await win.webContents.executeJavaScript('document.querySelectorAll("div")[2].scrollTop'),
      page: await contents.executeJavaScript('scrollY'),
    })
    await act(
      `zoom ${zoom}: pointer from the page over the strip to the free sidebar`,
      'path',
      450,
      200,
      30,
      200,
    )
    await act(
      `zoom ${zoom}: pointer from the free sidebar over the strip to the page`,
      'path',
      30,
      200,
      450,
      200,
    )
    await act(`zoom ${zoom}: drag from the strip to the page`, 'drag', 200, 200, 450, 200)
    await act(`zoom ${zoom}: drag from the page to the strip`, 'drag', 450, 200, 200, 200)
    await act(
      `zoom ${zoom}: drag from the free sidebar over the strip to the page`,
      'drag',
      30,
      200,
      450,
      200,
    )
    await act(`zoom ${zoom}: click on the page`, 'click', 450, 200)
  }
  const before = win.getBounds()
  await act('drag the covered header', 'drag', 200, 25, 220, 45)
  say('the window moved by', { x: win.getBounds().x - before.x, y: win.getBounds().y - before.y })
}

void app.whenReady().then(async () => {
  try {
    await main()
  } catch (error) {
    say('error', String(error?.stack ?? error))
  }
  writeFileSync(join(process.env.OUT, 'results.json'), JSON.stringify(results, null, 1))
  app.exit(0)
})
