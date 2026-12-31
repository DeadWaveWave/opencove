const { app, BrowserWindow, View, WebContentsView, desktopCapturer, screen } = require('electron')
const { execFileSync } = require('node:child_process')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const OUT = process.env.OUT
const sleep = ms => new Promise(r => setTimeout(r, ms))
const results = []
const say = (name, value) => {
  results.push({ name, value })
  process.stdout.write(`${name} ${JSON.stringify(value)}\n`)
}

async function photo(win, name) {
  const c = win.getContentBounds()
  const d = screen.getDisplayMatching(c)
  const [s] = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: d.bounds.width * d.scaleFactor,
      height: d.bounds.height * d.scaleFactor,
    },
  })
  const k = s.thumbnail.getSize().width / d.bounds.width
  const img = s.thumbnail.crop({
    x: Math.round((c.x - d.bounds.x) * k),
    y: Math.round((c.y - d.bounds.y) * k),
    width: Math.round(c.width * k),
    height: Math.round(c.height * k),
  })
  if (name) {
    writeFileSync(join(OUT, `${name}.png`), img.toPNG())
  }
  const { width, height } = img.getSize()
  const b = img.toBitmap()
  let left = 1e9,
    right = -1,
    top = 1e9,
    bottom = -1,
    count = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (b[i] > 200 && b[i + 1] < 90 && b[i + 2] > 200) {
        count++
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
    }
  }
  return count
    ? { left: left / k, right: (right + 1) / k, top: top / k, bottom: (bottom + 1) / k }
    : null
}
const SIDEBAR = 300
const LOG = `window.log=[];for(const t of ['mousedown','mouseup','mousemove','wheel','click'])addEventListener(t,e=>log.push(t+'@'+Math.round(e.clientX)+','+Math.round(e.clientY)),{passive:true})`
const html = (colour, extra = '') =>
  'data:text/html,' +
  encodeURIComponent(
    `<!doctype html><html style="background:${colour};height:3000px"><body style="margin:0">${extra}<script>${LOG}</script>`,
  )

void app.whenReady().then(async () => {
  try {
    const area = screen.getPrimaryDisplay().workArea
    const win = new BrowserWindow({
      x: area.x,
      y: area.y,
      width: 1000,
      height: 640,
      frame: false,
      webPreferences: { sandbox: true },
    })
    await win.loadURL(
      html(
        'rgb(20,30,40)',
        `<div style="position:fixed;left:0;top:0;width:${SIDEBAR}px;height:100vh;background:rgb(60,60,60)">Sidebar</div>`,
      ),
    )
    win.moveTop()
    app.focus({ steal: true })
    win.focus()
    say('versions', {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      os: process.getSystemVersion(),
      display: screen.getPrimaryDisplay().bounds,
      k: screen.getPrimaryDisplay().scaleFactor,
    })
    const o = win.getContentBounds()

    const make = async prepare => {
      const host = new View()
      host.setBackgroundColor('#00000000')
      const page = new WebContentsView({ webPreferences: { sandbox: true } })
      host.addChildView(page)
      win.contentView.addChildView(host)
      prepare?.(host)
      page.setBorderRadius(14)
      await page.webContents.loadURL(html('rgb(255,0,255)'))
      const place = (visible, whole, hostRect = visible) => {
        host.setBounds(hostRect)
        page.setBounds({
          x: whole.x - hostRect.x,
          y: whole.y - hostRect.y,
          width: whole.width,
          height: whole.height,
        })
      }
      return {
        host,
        page,
        place,
        end: () => {
          win.contentView.removeChildView(host)
          page.webContents.close()
        },
      }
    }
    const R = (x, y, width, height) => ({ x, y, width, height })
    const variants = {
      today: h => h.setBorderRadius(1),
      'blur-then-radius1': h => {
        h.setBackgroundBlur(0)
        h.setBorderRadius(1)
      },
      'radius1-then-blur': h => {
        h.setBorderRadius(1)
        h.setBackgroundBlur(0)
      },
      'blur-only': h => h.setBackgroundBlur(0),
    }
    for (const [name, prepare] of Object.entries(variants)) {
      const v = await make(prepare)
      v.place(R(SIDEBAR, 100, 300, 300), R(100, 100, 500, 300))
      await sleep(700)
      say(`${name}: page 100-600, may show 300-600`, await photo(win, `${name}-left`))
      v.place(R(SIDEBAR, 60, 500, 200), R(150, 10, 650, 250))
      await sleep(500)
      say(
        `${name}: also cut at the top, may show 300-800 x 60-260`,
        await photo(win, `${name}-corner`),
      )
      v.place(R(SIDEBAR, 100, 20, 300), R(-180, 100, 500, 300))
      await sleep(500)
      say(`${name}: strip of 20, may show 300-320`, await photo(win, `${name}-strip`))
      v.place(R(SIDEBAR, 100, 20, 300), R(-180, 100, 500, 300), R(SIDEBAR, 100, 32, 300))
      await sleep(500)
      say(
        `${name}: strip of 20, host 32 wide, may show 300-320`,
        await photo(win, `${name}-strip32`),
      )
      v.place(R(500, 100, 24, 20), R(500, 100, 24, 20), R(500, 100, 32, 32))
      await sleep(500)
      say(
        `${name}: whole small page 500-524 x 100-120, host 32x32`,
        await photo(win, `${name}-small`),
      )
      v.place(R(400, 100, 400, 300), R(400, 100, 400, 300))
      await sleep(500)
      say(`${name}: whole page 400-800 x 100-400`, await photo(win, `${name}-whole`))
      for (let i = 0; i < 60; i++) {
        const dx = (i * 37) % 300
        v.place(R(SIDEBAR, 100, 500 - dx, 300), R(SIDEBAR - dx, 100, 500, 300))
        await sleep(8)
      }
      v.place(R(SIDEBAR, 100, 250, 300), R(50, 100, 500, 300))
      await sleep(300)
      say(`${name}: after 60 quick moves, may show 300-550`, await photo(win, `${name}-moves`))
      v.end()
    }

    // Who gets the mouse in the covered strip?
    const v = await make(variants['blur-then-radius1'])
    v.place(R(SIDEBAR, 100, 300, 300), R(100, 100, 500, 300))
    await sleep(700)
    const seen = []
    v.page.webContents.on('before-mouse-event', (_e, m) => seen.push(`${m.type}@${m.x},${m.y}`))
    const take = async () => {
      const read = c => c.executeJavaScript('window.log.splice(0)')
      const r = {
        app: await read(win.webContents),
        page: await read(v.page.webContents),
        before: seen.splice(0),
        focused: win.webContents.isFocused()
          ? 'app'
          : v.page.webContents.isFocused()
            ? 'page'
            : 'none',
      }
      return r
    }
    const mouse = (...args) => {
      execFileSync(process.env.MOUSE, args.map(String))
    }
    await take()
    mouse('click', o.x + 30, o.y + 300)
    await sleep(300)
    say('click on the free sidebar (30,300)', await take())
    mouse('click', o.x + 450, o.y + 300)
    await sleep(300)
    say('click on the page (450,300)', await take())
    mouse('click', o.x + 200, o.y + 300)
    await sleep(300)
    say('click on the covered sidebar (200,300)', await take())
    mouse('wheel', o.x + 200, o.y + 300)
    await sleep(300)
    say('wheel on the covered sidebar', await take())
    mouse('drag', o.x + 30, o.y + 300, o.x + 200, o.y + 300)
    await sleep(300)
    say('drag from free to covered sidebar', await take())

    // A second view above the page, cut from the sidebar's area: does it let the mouse through to the app?
    const cover = new View()
    cover.setBackgroundColor('#00000000')
    cover.setBounds(R(0, 0, SIDEBAR, 640))
    win.contentView.addChildView(cover)
    await sleep(300)
    mouse('click', o.x + 200, o.y + 300)
    await sleep(300)
    say('with an empty View above: click on the covered sidebar', await take())
    win.contentView.removeChildView(cover)

    // The app takes the event back: refuse it for the page, send it to the app.
    v.page.webContents.on('before-mouse-event', (e, m) => {
      const x = m.x + 100,
        y = m.y + 100
      if (x >= SIDEBAR) {
        return
      }
      e.preventDefault()
      if (m.type === 'mouseDown') {
        win.webContents.focus()
      }
      win.webContents.sendInputEvent({ ...m, x, y })
    })
    mouse('click', o.x + 200, o.y + 300)
    await sleep(300)
    say('handed back: click on the covered sidebar', await take())
    mouse('wheel', o.x + 200, o.y + 300)
    await sleep(300)
    say('handed back: wheel', await take())
    mouse('drag', o.x + 200, o.y + 300, o.x + 450, o.y + 300)
    await sleep(300)
    say('handed back: drag from covered sidebar to the page', await take())
    mouse('click', o.x + 450, o.y + 300)
    await sleep(300)
    say('handed back: click on the page', await take())
  } catch (error) {
    say('error', String(error?.stack ?? error))
  }
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1))
  app.exit(0)
})
