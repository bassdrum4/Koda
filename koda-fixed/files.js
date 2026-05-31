import fs from 'fs'
import path from 'path'
import { embed } from './embeddings.js'

// ── Config ─────────────────────────────────────────────────────────────────────
const TEXT_EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.html', '.htm', '.css', '.scss', '.sass',
  '.json', '.jsonc',
  '.md', '.mdx', '.txt', '.text',
  '.py', '.rb', '.php', '.java', '.c', '.cpp', '.h',
  '.sh', '.bat', '.ps1',
  '.sql',
  '.yaml', '.yml', '.toml', '.ini', '.env', '.config',
  '.csv',
  '.xml', '.svg',
  '.vue', '.svelte',
])

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', 'dist', 'build',
  '__pycache__', '.next', '.nuxt', 'venv', '.venv',
  'vendor', 'coverage', '.cache', 'tmp', 'temp',
])

const MAX_FILE_BYTES = 100_000  // 100kb
const SNIPPET_LENGTH = 500
const CACHE_PATH     = './koda-file-cache.json'

// ── In-memory index ────────────────────────────────────────────────────────────
let fileIndex = []
let indexedAt = null

// ── Cache: load and save ───────────────────────────────────────────────────────
function loadCache() {
  try {
    if (!fs.existsSync(CACHE_PATH)) return {}
    const raw = fs.readFileSync(CACHE_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    // Returns a map of filePath -> { snippet, embedding, modified }
    return parsed
  } catch {
    return {}
  }
}

function saveCache() {
  try {
    // Only persist what's needed to avoid re-embedding — not full content
    const slim = {}
    for (const entry of fileIndex) {
      slim[entry.path] = {
        snippet:   entry.snippet,
        embedding: entry.embedding,
        modified:  entry.modified,
      }
    }
    fs.writeFileSync(CACHE_PATH, JSON.stringify(slim), 'utf8')
  } catch (err) {
    console.error('Cache save failed:', err.message)
  }
}

// ── Walk directory ─────────────────────────────────────────────────────────────
function walk(dir, results = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return results
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)

    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
        walk(fullPath, results)
      }
      continue
    }

    if (!entry.isFile()) continue

    const ext = path.extname(entry.name).toLowerCase()
    if (!TEXT_EXTENSIONS.has(ext)) continue

    let stat
    try { stat = fs.statSync(fullPath) } catch { continue }
    if (stat.size > MAX_FILE_BYTES) continue

    results.push({ fullPath, name: entry.name, ext, modified: stat.mtime.toISOString() })
  }

  return results
}

function readFile(filePath) {
  try { return fs.readFileSync(filePath, 'utf8') } catch { return null }
}

// ── Build index with cache ─────────────────────────────────────────────────────
export async function buildIndex(watchDirs) {
  if (!watchDirs || watchDirs.length === 0) return 0

  const cache = loadCache()
  fileIndex   = []
  const allFiles = []

  for (const dir of watchDirs) {
    const expanded = dir.trim().replace(/^["']|["']$/g, '')
    if (!fs.existsSync(expanded)) {
      console.error(`  Watch dir not found: ${expanded}`)
      continue
    }
    walk(expanded, allFiles)
  }

  let hits = 0   // loaded from cache
  let misses = 0 // need fresh embed

  for (const file of allFiles) {
    const content = readFile(file.fullPath)
    if (!content?.trim()) continue

    const snippet  = content.slice(0, SNIPPET_LENGTH).trim()
    const cached   = cache[file.fullPath]
    const modified = file.modified

    // Cache hit: file hasn't changed and we have an embedding
    if (cached && cached.modified === modified && cached.embedding) {
      fileIndex.push({
        path:      file.fullPath,
        name:      file.name,
        ext:       file.ext,
        modified,
        snippet:   cached.snippet,
        content,
        embedding: cached.embedding,
        fromCache: true,
      })
      hits++
    } else {
      // Cache miss: new file or modified — needs fresh embed
      fileIndex.push({
        path:      file.fullPath,
        name:      file.name,
        ext:       file.ext,
        modified,
        snippet,
        content,
        embedding: null,
        fromCache: false,
      })
      misses++
    }
  }

  indexedAt = new Date()
  return { total: fileIndex.length, hits, misses }
}

// ── Embed only files that need it ─────────────────────────────────────────────
export async function embedFiles() {
  const needsEmbed = fileIndex.filter(f => !f.embedding)
  let embedded = 0

  for (const entry of needsEmbed) {
    const text   = `${entry.name}\n${entry.snippet}`
    const vector = await embed(text)
    if (vector) {
      entry.embedding = vector
      embedded++
    }
  }

  // Persist updated cache to disk
  if (embedded > 0) saveCache()

  return { embedded, skipped: fileIndex.filter(f => f.fromCache).length }
}

// ── Cosine similarity ──────────────────────────────────────────────────────────
function cosineSim(a, b) {
  if (!a || !b || a.length !== b.length) return 0
  let dot = 0, normA = 0, normB = 0
  for (let i = 0; i < a.length; i++) {
    dot   += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

// ── Search ─────────────────────────────────────────────────────────────────────
export async function searchFiles(queryText, limit = 4, minSimilarity = 0.25) {
  if (fileIndex.length === 0) return []

  const queryEmbedding = await embed(queryText)
  if (!queryEmbedding) {
    return fileIndex
      .sort((a, b) => new Date(b.modified) - new Date(a.modified))
      .slice(0, limit)
      .map(f => ({ ...f, similarity: 0 }))
  }

  return fileIndex
    .filter(f => f.embedding)
    .map(f => ({ ...f, similarity: cosineSim(queryEmbedding, f.embedding) }))
    .filter(f => f.similarity >= minSimilarity)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit)
}

// ── Read file content ──────────────────────────────────────────────────────────
export function readFileContent(filePath, maxChars = 3000) {
  const entry = fileIndex.find(f => f.path === filePath)
  if (entry) return entry.content.slice(0, maxChars)
  return readFile(filePath)?.slice(0, maxChars) || null
}

// ── Stats ──────────────────────────────────────────────────────────────────────
export function getFileStats() {
  return {
    total:    fileIndex.length,
    embedded: fileIndex.filter(f => f.embedding).length,
    cached:   fileIndex.filter(f => f.fromCache).length,
    indexedAt,
  }
}

// ── Format for context ────────────────────────────────────────────────────────
export function formatFilesForContext(files, includeFullContent = false) {
  if (!files || files.length === 0) return ''
  return files.map(f => {
    const content = includeFullContent ? f.content.slice(0, 2000) : f.snippet
    return `### ${f.name} (${f.path})\n\`\`\`${f.ext.slice(1)}\n${content}\n\`\`\``
  }).join('\n\n')
}
