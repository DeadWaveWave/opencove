import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin, Rolldown } from 'vite'
import { runtimeBuildIdentityPlugin } from './scripts/lib/runtime-build-plugin'
import {
  MAIN_ENTRIES,
  PRELOAD_ENTRIES,
  RENDERER_HTML_ENTRIES,
  RENDERER_ROOT,
} from './scripts/lib/build-entries.mjs'

const resolveEntries = (entries: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(entries).map(([name, path]) => [name, resolve(__dirname, path)]),
  )

const normalizeModuleId = (id: string): string => id.replaceAll('\\', '/')

/**
 * Keep installation ahead of shared Desktop/Web UI evaluation without installing in Web.
 *
 * Rolldown groups capture a module's dependencies recursively unless told otherwise
 * (https://rolldown.rs/in-depth/manual-code-splitting). The installer module must stay alone in its
 * chunk, otherwise shared modules that the Web graph also imports would drag the installation
 * side effect into Web. The bridge group keeps recursion on, so the shared contracts it needs
 * live in `desktopBridge` and the Web entry loads that chunk without running the installer.
 */
export const desktopStartupCodeSplitting: Rolldown.CodeSplittingOptions = {
  groups: [
    {
      // Vite prepends this import ahead of source imports; it must not pull in the app graph.
      name: 'modulePreload',
      test: id => id === '\0vite/preload-helper.js',
      includeDependenciesRecursively: false,
      priority: 3,
    },
    {
      name: 'desktopApiInstallation',
      test: id =>
        normalizeModuleId(id).endsWith('/src/app/renderer/bootstrap/desktopApiInstallation.ts'),
      includeDependenciesRecursively: false,
      priority: 2,
    },
    {
      name: 'desktopBridge',
      test: id =>
        normalizeModuleId(id).endsWith('/src/app/renderer/bootstrap/installDesktopOpenCoveApi.ts'),
      priority: 1,
    },
  ],
}

export function buildOpenCoveContentSecurityPolicy(isDev: boolean): string {
  const scriptSources = isDev ? ["'self'", "'unsafe-eval'"] : ["'self'"]
  const connectSources = isDev ? ["'self'", 'ws:', 'http:', 'https:'] : ["'self'"]
  const styleSources = isDev ? ["'self'", "'unsafe-inline'"] : ["'self'"]
  const styleAttributeSources = isDev ? null : ["'unsafe-inline'"]
  const styleElementSources = isDev ? null : ["'self'", "'unsafe-inline'"]

  return [
    `default-src 'self'`,
    `base-uri 'none'`,
    `form-action 'none'`,
    `frame-ancestors 'none'`,
    `object-src 'none'`,
    `frame-src 'self' http: https:`,
    `script-src ${scriptSources.join(' ')}`,
    `style-src ${styleSources.join(' ')}`,
    ...(styleAttributeSources ? [`style-src-attr ${styleAttributeSources.join(' ')}`] : []),
    ...(styleElementSources ? [`style-src-elem ${styleElementSources.join(' ')}`] : []),
    `img-src 'self' data: blob: https:`,
    `media-src 'self' blob:`,
    `font-src 'self' data:`,
    `connect-src ${connectSources.join(' ')}`,
    `worker-src 'self' blob:`,
  ].join('; ')
}

function opencoveCspPlugin(): Plugin {
  return {
    name: 'opencove:csp',
    transformIndexHtml(html, ctx) {
      const isDev = Boolean(ctx.server)
      const content = buildOpenCoveContentSecurityPolicy(isDev)

      return {
        html,
        tags: [
          {
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content,
            },
            injectTo: 'head',
          },
        ],
      }
    },
  }
}

export default defineConfig(({ command }) => {
  const development = command === 'serve' || process.env.OPENCOVE_BUILD_CHANNEL === 'dev'
  const runtimeIdentityPlugin = (publish = false): Plugin =>
    runtimeBuildIdentityPlugin({
      root: __dirname,
      development,
      serve: command === 'serve',
      publish,
    })
  return {
    main: {
      plugins: [externalizeDepsPlugin(), runtimeIdentityPlugin(true)],
      resolve: {
        alias: {
          '@app': resolve(__dirname, 'src/app'),
          '@contexts': resolve(__dirname, 'src/contexts'),
          '@platform': resolve(__dirname, 'src/platform'),
          '@shared': resolve(__dirname, 'src/shared'),
        },
      },
      build: {
        outDir: 'out/main',
        rolldownOptions: {
          input: resolveEntries(MAIN_ENTRIES),
          // Rolldown defaults to 'auto', which drops the directive the base build emitted.
          output: { strict: true },
        },
      },
    },
    preload: {
      plugins: [externalizeDepsPlugin(), runtimeIdentityPlugin()],
      resolve: {
        alias: {
          '@app': resolve(__dirname, 'src/app'),
          '@contexts': resolve(__dirname, 'src/contexts'),
          '@platform': resolve(__dirname, 'src/platform'),
          '@shared': resolve(__dirname, 'src/shared'),
        },
      },
      build: {
        outDir: 'out/preload',
        rolldownOptions: {
          input: resolveEntries(PRELOAD_ENTRIES),
          output: { strict: true },
        },
      },
    },
    renderer: {
      root: RENDERER_ROOT,
      build: {
        outDir: 'out/renderer',
        rolldownOptions: {
          input: resolveEntries(RENDERER_HTML_ENTRIES),
          output: {
            codeSplitting: desktopStartupCodeSplitting,
          },
        },
      },
      plugins: [runtimeIdentityPlugin(), opencoveCspPlugin(), react()],
      resolve: {
        alias: {
          '@app': resolve(__dirname, 'src/app'),
          '@contexts': resolve(__dirname, 'src/contexts'),
          '@platform': resolve(__dirname, 'src/platform'),
          '@shared': resolve(__dirname, 'src/shared'),
        },
      },
    },
  }
})
