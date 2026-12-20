import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import fs from 'fs'
import path from 'path'
import { customSoundfontPlugin } from './scripts/custom-soundfont.mjs'

const JJAZZLAB_SF2 = 'C:/Program Files/JJazzLab/jjazzlab/modules/soundfont/JJazzLab-SoundFont.sf2'
const JJAZZLAB_STYLES_DIR = 'C:/Users/DELL/JJazzLab/Rhythms'
const JJAZZLAB_APPDATA_DIR = 'C:/Users/DELL/AppData/Roaming/jjazzlab/5.1/.jjazz/Default'

function styleServPlugin() {
  return {
    name: 'serve-jjazzlab-styles',
    configureServer(server) {
      // Serve .sty files: /styles/<path> → from JJAZZLAB_STYLES_DIR/<path>
      server.middlewares.use('/styles/', (req, res, next) => {
        const filePath = JJAZZLAB_STYLES_DIR + decodeURIComponent(req.url)
        try {
          const stat = fs.statSync(filePath)
          res.setHeader('Content-Type', 'application/octet-stream')
          res.setHeader('Content-Length', stat.size)
          res.setHeader('Access-Control-Allow-Origin', '*')
          fs.createReadStream(filePath).pipe(res)
        } catch {
          next()
        }
      })
      // Also serve from JJazzLab AppData: /styles-appdata/<path>
      server.middlewares.use('/styles-appdata/', (req, res, next) => {
        const filePath = JJAZZLAB_APPDATA_DIR + decodeURIComponent(req.url)
        try {
          const stat = fs.statSync(filePath)
          res.setHeader('Content-Type', 'application/octet-stream')
          res.setHeader('Content-Length', stat.size)
          res.setHeader('Access-Control-Allow-Origin', '*')
          fs.createReadStream(filePath).pipe(res)
        } catch {
          next()
        }
      })
    }
  }
}

// Strip the Yamaha .sty source files from the production build. Vite copies
// everything under `public/` into `dist/` during build; we keep `public/styles/`
// locally for the dev test pages (uploaded via `StyleParserTest`) but the .sty
// files are Yamaha IP and must NOT ship in the production bundle / APK.
// Native JSON (`public/styles-native/`) is what production reads.
function stripStyDistPlugin() {
  return {
    name: 'strip-sty-dist',
    apply: 'build',
    closeBundle() {
      const dirs = ['dist/styles', 'dist/styles-appdata']
      for (const rel of dirs) {
        const dir = path.resolve(rel)
        try {
          if (fs.existsSync(dir)) {
            fs.rmSync(dir, { recursive: true, force: true })
            console.log(`  ✓ stripped ${rel}/ (Yamaha .sty files excluded from build)`)
          }
        } catch (err) {
          console.warn(`  ⚠ could not strip ${rel}/:`, err.message)
        }
      }
    },
  }
}

function soundfontServPlugin() {
  return {
    name: 'serve-jjazzlab-soundfont',
    configureServer(server) {
      server.middlewares.use('/soundfonts/JJazzLab-SoundFont.sf2', (req, res, next) => {
        try {
          const stat = fs.statSync(JJAZZLAB_SF2)
          const size = stat.size
          const range = req.headers['range']
          res.setHeader('Content-Type', 'application/octet-stream')
          res.setHeader('Accept-Ranges', 'bytes')
          res.setHeader('Access-Control-Allow-Origin', '*')
          if (range) {
            const [, s, e] = /bytes=(\d+)-(\d*)/.exec(range) || []
            const start = parseInt(s, 10)
            const end = e ? parseInt(e, 10) : size - 1
            res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
            res.setHeader('Content-Length', end - start + 1)
            res.statusCode = 206
            fs.createReadStream(JJAZZLAB_SF2, { start, end }).pipe(res)
          } else {
            res.setHeader('Content-Length', size)
            fs.createReadStream(JJAZZLAB_SF2).pipe(res)
          }
        } catch (err) {
          next(err)
        }
      })
    }
  }
}

export default defineConfig({
  server: {
    port: process.env.PORT ? parseInt(process.env.PORT) : undefined,
    host: true,
  },
  plugins: [
    react(),
    customSoundfontPlugin(),
    soundfontServPlugin(),
    styleServPlugin(),
    stripStyDistPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['*.png', '*.jpg', '*.svg'],
      manifest: {
        name: 'אלתור בהישג יד — האפליקציה',
        short_name: 'אלתור בהישג יד',
        description: 'אימון אוזן וכלי תרגול למוזיקאים · Ear training and practice tools',
        theme_color: '#dfe8f0',
        background_color: '#dfe8f0',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ],
        screenshots: [
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            form_factor: 'narrow'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,svg,woff,woff2}'],
        // FluidSynth WASM (2.4MB) is only needed by Backing Tracks / reactive
        // exercises — don't precache it for every visitor (HTTP-cached instead).
        globIgnores: ['**/textures/**', '**/libfluidsynth-*.js'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/tonejs\.github\.io\/audio\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'audio-samples-tonejs',
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/gleitz\.github\.io\/midi-js-soundfonts\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'audio-samples-gleitz',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/storage\.googleapis\.com\/magentadata\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'magenta-soundfonts',
              expiration: {
                maxEntries: 200,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'jsdelivr-scripts',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    })
  ],
})
