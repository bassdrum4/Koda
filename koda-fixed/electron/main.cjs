'use strict'
/**
 * main.cjs — CJS entry point for Electron on Windows.
 * 
 * package.json has "type":"module" (needed for Vite/React), but Electron's
 * main process on Windows cannot load ESM entry points directly.
 * This CJS file loads dotenv, then dynamically imports the ESM main.js.
 */

const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '..', '.env') })

// Expose __appDir so main.js can use it if needed (ESM has no __dirname)
global.__appDir = path.join(__dirname, '..')

import('./main.js').catch(err => {
  console.error('[koda] Failed to load main.js:', err)
  process.exit(1)
})
