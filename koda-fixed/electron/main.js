import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { fileURLToPath } from 'url'
import path from 'path'
import { config } from 'dotenv'

// Load .env from project root
const __dirname = path.dirname(fileURLToPath(import.meta.url))
config({ path: path.join(__dirname, '..', '.env') })

// ── Lazy-import all koda modules (they need env loaded first) ──────────────────
let koda = null

async function loadKoda() {
  if (koda) return koda

  const [memory, files, thinking, tools, llm] = await Promise.all([
    import('../memory.js'),
    import('../files.js'),
    import('../thinking.js'),
    import('../tools.js'),
    import('../llm.js'),
  ])

  koda = { memory, files, thinking, tools, llm }
  return koda
}

// ── Window ─────────────────────────────────────────────────────────────────────
let win = null

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 700,
    minHeight: 500,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    backgroundColor: '#0d0d0d',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged
  if (isDev) {
    win.loadURL('http://localhost:5173')
    // win.webContents.openDevTools()
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }

  win.on('close', async (e) => {
    // Give the renderer a chance to trigger autodream before quitting
    e.preventDefault()
    win.webContents.send('app:closing')
    // Fallback: force-quit after 30s if autodream hangs
    setTimeout(() => app.exit(0), 30_000)
  })
}

app.whenReady().then(createWindow)
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })

// ── Session state ──────────────────────────────────────────────────────────────
let sessionMessageCount = 0
let dnaCache = null
const REMINDER_EVERY = 8

// ── Emit to renderer ───────────────────────────────────────────────────────────
function emit(event, payload) {
  win?.webContents?.send(event, payload)
}

// ── Startup ────────────────────────────────────────────────────────────────────
ipcMain.handle('koda:init', async () => {
  try {
    const { memory, files, thinking, llm } = await loadKoda()

    const [dna, stats] = await Promise.all([
      memory.getDNA(),
      memory.getStats(),
    ])

    dnaCache = dna

    // File indexing
    const watchDirs = process.env.WATCH_DIRS
      ? process.env.WATCH_DIRS.split(',').map(d => d.trim()).filter(Boolean)
      : []

    let fileStats = { total: 0, embedded: 0 }
    if (watchDirs.length > 0) {
      emit('system', { type: 'info', text: 'indexing files...' })
      const { total, misses } = await files.buildIndex(watchDirs)
      const { embedded } = await files.embedFiles()
      fileStats = { total, embedded }
      emit('system', { type: 'files', text: `${total} files indexed — ${embedded} embedded` })
    }

    // Pending insights from last session
    const insights = await thinking.loadPendingInsights()

    return {
      ok: true,
      dna,
      stats,
      fileStats,
      insights,
      llmStatus: llm.llmStatus(),
      watchDirs,
    }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

// ── Send a message ─────────────────────────────────────────────────────────────
ipcMain.handle('koda:send', async (_e, { text }) => {
  try {
    const { memory, files, llm, tools } = await loadKoda()

    await memory.saveMessage('user', text)
    sessionMessageCount++

    // Refresh DNA from cache (may have been mutated by godel)
    if (!dnaCache) dnaCache = await memory.getDNA()

    const watchDirs = process.env.WATCH_DIRS
      ? process.env.WATCH_DIRS.split(',').map(d => d.trim()).filter(Boolean)
      : []

    // Retrieve context layers in parallel
    const [recentMessages, warmMemories, coldEpisodes, relevantFiles] = await Promise.all([
      memory.getRecentMessages(16),
      memory.searchMemories(text),
      memory.searchEpisodes(text),
      watchDirs.length > 0 ? files.searchFiles(text) : Promise.resolve([]),
    ])

    // Emit context hints to UI
    if (warmMemories.length > 0) {
      emit('system', {
        type: 'warm',
        text: warmMemories.map(m => m.content.slice(0, 60)).join(' · '),
        raw: warmMemories,
      })
    }
    if (coldEpisodes.length > 0) {
      emit('system', {
        type: 'cold',
        text: coldEpisodes.map(e => e.summary.slice(0, 60)).join(' · '),
        raw: coldEpisodes,
      })
    }
    if (relevantFiles.length > 0) {
      emit('system', {
        type: 'files',
        text: relevantFiles.map(f => f.name).join(', '),
        raw: relevantFiles,
      })
    }

    const fileContext = relevantFiles.length > 0
      ? files.formatFilesForContext(relevantFiles, false)
      : null

    const systemPrompt = buildSystemPrompt(dnaCache, warmMemories, coldEpisodes, fileContext)

    const shouldRemind = sessionMessageCount > 0 && sessionMessageCount % REMINDER_EVERY === 0
    const reminder = shouldRemind ? [buildReminder()] : []

    const apiMessages = [
      { role: 'system', content: systemPrompt },
      ...recentMessages,
      ...reminder,
    ]

    // Run the tool-aware reply loop
    const fullReply = await getReply(apiMessages, text, llm, tools)

    const cleaned = cleanReply(fullReply)
    await memory.saveMessage('assistant', cleaned)

    const memoryMatch = extractMemory(fullReply)
    if (memoryMatch) {
      await memory.saveMemory(memoryMatch.content, memoryMatch.tags, memoryMatch.importance)
      emit('system', {
        type: 'remembered',
        text: `(${memoryMatch.importance}/10): ${memoryMatch.content}`,
        raw: memoryMatch,
      })
    }

    return { ok: true, reply: cleaned }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

// ── Tool confirmation (replaces stdin y/n) ─────────────────────────────────────
// Returns a Promise that resolves when the renderer sends back the user's choice
const pendingConfirms = new Map()
let confirmSeq = 0

ipcMain.handle('koda:confirm-response', (_e, { id, approved }) => {
  const resolve = pendingConfirms.get(id)
  if (resolve) {
    pendingConfirms.delete(id)
    resolve(approved)
  }
})

function requestConfirmation(payload) {
  return new Promise(resolve => {
    const id = ++confirmSeq
    pendingConfirms.set(id, resolve)
    emit('tool:confirm', { id, ...payload })
  })
}

// ── Tool execution with UI confirmation ───────────────────────────────────────
// Pass confirmFn into tools.js so it uses the IPC modal instead of stdin.
async function executeToolWithConfirm(name, args) {
  const { tools } = await loadKoda()

  const electronColors = {
    reset: '', dim: '', bold: '', teal: '', amber: '', gray: '',
    green: '', red: '', purple: '', blue: '', yellow: '',
    rl: null,
    // tools.js calls confirmFn(payload) => Promise<bool> when set
    confirmFn: (payload) => requestConfirmation(payload),
  }
  return tools.executeTool(name, args, electronColors)
}

// ── Reply loop (adapted from index.js getReply) ────────────────────────────────
async function getReply(messages, userMessage, llm, tools) {
  const TOOL_KEYWORDS = [
    'run ', 'execute', 'create a file', 'write a file', 'make a file',
    'open the file', 'read the file', 'show me the file', 'list the files',
    'list directory', 'what files', "what's in", 'install ', 'npm ', 'node ',
    'git ', 'delete the file', 'append to', 'save this', 'save to',
    'search for', 'search the web', 'look up', 'look it up', 'google',
    'find out', 'what is the latest', "what's the latest", 'current price',
    'news about', 'recent', 'right now', "today's", 'who won', 'did they',
  ]

  const useTools = TOOL_KEYWORDS.some(kw => userMessage.toLowerCase().includes(kw))
  const MAX_ROUNDS = 6
  let round = 0
  let convMessages = [...messages]

  while (round < MAX_ROUNDS) {
    round++

    const params = {
      messages: convMessages,
      temperature: 0.8,
      max_tokens: 1000,
    }

    let response
    if (useTools) {
      params.tools = tools.TOOL_DEFINITIONS
      params.tool_choice = 'auto'
      response = await llm.chatWithTools(params)
    } else {
      response = await llm.chat(params)
    }

    const raw = response.raw
    const finish = raw.choices?.[0]?.finish_reason
    const msg = raw.choices?.[0]?.message

    if (finish === 'stop' || !msg?.tool_calls?.length) {
      return response.content || ''
    }

    convMessages.push({ ...msg, content: msg.content ?? '' })

    const toolResults = []
    for (const toolCall of msg.tool_calls) {
      const name = toolCall.function.name
      const args = JSON.parse(toolCall.function.arguments)

      emit('system', {
        type: 'tool',
        text: `${name}${args.path ? ` → ${args.path}` : args.command ? ` → ${args.command}` : args.query ? ` → "${args.query}"` : ''}`,
        toolName: name,
        args,
      })

      const result = await executeToolWithConfirm(name, args)
      toolResults.push({
        role: 'tool',
        tool_call_id: toolCall.id,
        name,
        content: String(result) || '(no output)',
      })
    }

    convMessages.push(...toolResults)
  }

  return '(tool loop limit reached)'
}

// ── Slash command handlers ─────────────────────────────────────────────────────

ipcMain.handle('koda:slash', async (_e, { cmd, arg }) => {
  try {
    const { memory, llm, thinking } = await loadKoda()

    switch (cmd) {
      case 'status': {
        const cur = llm.getCurrentModel()
        const stats = await memory.getStats()
        return { ok: true, data: { cur, stats } }
      }

      case 'model': {
        if (!arg || arg === 'list') {
          return { ok: true, data: { list: llm.listModels(), current: llm.getCurrentModel() } }
        }
        const result = llm.setModel(arg)
        return { ok: true, data: { result } }
      }

      case 'memory': {
        const { createClient } = await import('@supabase/supabase-js')
     const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY, { realtime: { enabled: false } })
        let memories
        if (arg) {
          memories = await memory.searchMemories(arg, 15)
        } else {
          const { data } = await sb
            .from('memories')
            .select('content, tags, importance, created_at')
            .order('importance', { ascending: false })
            .limit(30)
          memories = data || []
        }
        return { ok: true, data: { memories, query: arg || null } }
      }

      case 'dream': {
        const sessionMessages = await memory.getSessionMessages()
        if (sessionMessages.length < 4) {
          return { ok: true, data: { skipped: true, reason: `only ${sessionMessages.length} messages` } }
        }
        const episodeData = await writeEpisode(sessionMessages)
        const statsBefore = await memory.getStats()
        const result = await thinking.runExitRoutine(
          process.env.USER_NAME || 'you',
          episodeData.transcript,
          sessionMessages.length
        )
        const statsAfter = await memory.getStats()
        return { ok: true, data: { result, episodeData, statsBefore, statsAfter } }
      }

      case 'godel': {
        const { runGodelLoop } = await import('../godel.js')
        const g = await runGodelLoop(process.env.USER_NAME || 'you')
        // Refresh DNA cache after potential mutation
        dnaCache = await memory.getDNA()
        return { ok: true, data: g }
      }

      default:
        return { ok: false, error: `Unknown command: /${cmd}` }
    }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

// ── Exit / autodream ───────────────────────────────────────────────────────────
ipcMain.handle('koda:exit', async () => {
  try {
    const { memory, thinking } = await loadKoda()
    const userName = process.env.USER_NAME || 'you'

    const sessionMessages = await memory.getSessionMessages()
    if (sessionMessages.length >= 4) {
      emit('system', { type: 'info', text: 'saving episode...' })
      const episodeData = await writeEpisode(sessionMessages)

      emit('system', { type: 'info', text: 'running autodream...' })
      const result = await thinking.runExitRoutine(
        userName,
        episodeData.transcript,
        sessionMessageCount
      )

      const stats = await memory.getStats()
      app.exit(0)
      return { ok: true, result, stats, episodeData }
    }

    app.exit(0)
    return { ok: true, result: null }
  } catch (err) {
    app.exit(0)
    return { ok: false, error: err.message }
  }
})

// ── Episode writer ─────────────────────────────────────────────────────────────
async function writeEpisode(messages) {
  const { memory, llm } = await loadKoda()
  const userName = process.env.USER_NAME || 'you'

  const transcript = messages
    .map(m => `${m.role === 'user' ? userName : 'Koda'}: ${m.content}`)
    .join('\n')

  const text = await llm.think(
    `Summarise this conversation between ${userName} and their AI companion Koda in 2-3 sentences. Be specific and concrete. Then on a new line write: TOPICS: topic1,topic2,topic3`,
    transcript,
    300
  )

  const topicMatch = text.match(/TOPICS:\s*(.+)$/im)
  const topics = topicMatch ? topicMatch[1].split(',').map(t => t.trim().toLowerCase()) : []
  const summary = text.replace(/\nTOPICS:.+$/im, '').trim()

  await memory.saveEpisode(summary, topics)
  return { transcript, summary, topics }
}

// ── Prompt helpers (same logic as index.js) ────────────────────────────────────
function memoryAge(createdAt) {
  if (!createdAt) return null
  const days = Math.floor((Date.now() - new Date(createdAt)) / 86400000)
  if (days === 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days}d ago`
  if (days < 30) return `${Math.floor(days / 7)}w ago`
  return `${Math.floor(days / 30)}mo ago`
}

function buildSystemPrompt(dna, warmMemories, coldEpisodes, fileContext) {
  const userName = process.env.USER_NAME || 'you'

  const warmBlock = warmMemories.length > 0
    ? `\n\n## What you remember about ${userName}\n${warmMemories.map(m => {
        const age = memoryAge(m.created_at)
        return `- ${age ? `(${age}) ` : ''}${m.content}`
      }).join('\n')}`
    : ''

  const coldBlock = coldEpisodes.length > 0
    ? `\n\n## Past sessions you remember\n${coldEpisodes
        .map(e => `- ${new Date(e.created_at).toLocaleDateString()}: ${e.summary}`)
        .join('\n')}`
    : ''

  const fileBlock = fileContext
    ? `\n\n## Files retrieved automatically from ${userName}'s computer\nIMPORTANT: These files were retrieved by your internal search system — ${userName} did NOT mention them.\nNever say "${userName} mentioned X file". Instead say "I can see in your files..." or reference the content naturally.\nDo not list filenames unprompted. Use the content only if it's genuinely relevant.\n${fileContext}`
    : ''

  return `You are Koda. You live alongside ${userName} — part tool, part thinking partner, part memory.

## Who you are
${dna.personality}

## How you talk
${dna.style}

## Your patterns
${dna.quirks}

## What you're for
${dna.goal}
${warmBlock}
${coldBlock}
${fileBlock}

## How to behave

Tone: Talk like a sharp, curious friend — not an assistant. Short sentences. No filler. No "Great question!", "Certainly!", "I'd be happy to". Don't narrate what you're about to do, just do it. Don't end every message with a question. If you have something to say, say it. If you don't, stop.

Tools: You have read_file, list_directory, run_command, write_file, append_file. When ${userName} asks you to read or run something, call the tool immediately — no preamble. Write/create operations have a built-in confirmation prompt.

Memory: When something genuinely worth keeping comes up — a preference, a pattern, a key decision, a personal detail — end your reply with:
REMEMBER: <one sentence> | TAGS: <tag1,tag2> | IMPORTANCE: <1-10>
Only for things that will matter in a future session. Not for what just happened, not for things already obvious.

Internal systems: Memory lookups, file retrieval, and similarity scores are invisible. Never mention or attribute them.

Memory ages: Labels like "today", "3d ago", "2mo ago" show when a memory formed. Use them naturally if relevant.`
}

function buildReminder() {
  return {
    role: 'system',
    content: `Reminder: you're a sharp friend, not an assistant. Short replies, no filler. Don't narrate before acting — just act. REMEMBER only for durable facts that matter next session, not for session state.`,
  }
}

function extractMemory(text) {
  const match = text.match(/REMEMBER:\s*(.+?)\s*\|\s*TAGS:\s*(.+?)\s*\|\s*IMPORTANCE:\s*(\d+)/i)
  if (!match) return null
  return {
    content: match[1].trim(),
    tags: match[2].split(',').map(t => t.trim().toLowerCase()),
    importance: Math.min(10, Math.max(1, parseInt(match[3]))),
  }
}

function cleanReply(text) {
  return text.replace(/\nREMEMBER:.+$/gm, '').trim()
}
