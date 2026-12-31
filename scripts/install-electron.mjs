#!/usr/bin/env node

// The last step of `pnpm install` (package.json postinstall): downloads the Electron binary.
import { createRequire } from 'node:module'
import { installElectron } from './lib/install-electron.mjs'

const script = createRequire(import.meta.url).resolve('electron/install.js')
process.exitCode = await installElectron({ script })
