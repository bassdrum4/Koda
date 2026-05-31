import { exec } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import path from 'path'
import { webSearch, formatSearchResults } from './search.js'

const execAsync = promisify(exec)

// ── Whitelist of commands that run without confirmation ────────────────────────
// These are read-only / safe operations
const AUTO_COMMANDS = new Set([
  'node', 'npm', 'git', 'dir', 'ls', 'type', 'cat',
  'echo', 'ping', 'curl', 'where', 'which', 'whoami',
  'hostname', 'ipconfig', 'pwd', 'cd', 'python', 'py',
])

// Commands that are always blocked regardless of anything
const BLOCKED_COMMANDS = new Set([
  'format', 'rd', 'rmdir', 'del', 'rm', 'shutdown',
  'taskkill', 'reg', 'regedit', 'diskpart',
])

// ── Tool definitions passed to Groq API ───────────────────────────────────────
// These tell the model what tools exist and what arguments they take

export const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read the full contents of a file. Use this to understand code, check configs, or read any text file.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Absolute or relative path to the file'
          }
        },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_directory',
      description: 'List files and folders in a directory.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Path to the directory to list'
          }
        },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Run a terminal command. Safe read-only commands run automatically. Write/destructive commands ask for confirmation first.',
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'The command to run'
          },
          reason: {
            type: 'string',
            description: 'Brief explanation of why you want to run this'
          }
        },
        required: ['command', 'reason']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Write content to a file. Will ask for confirmation before writing. Use for creating new files or updating existing ones.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Path to write the file to'
          },
          content: {
            type: 'string',
            description: 'Content to write to the file'
          },
          reason: {
            type: 'string',
            description: 'Brief explanation of what this file does / why you are writing it'
          }
        },
        required: ['path', 'content', 'reason']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the web for current information, news, docs, or anything you don\'t know. Use when the user asks about recent events, wants to look something up, or needs info beyond your training data.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'The search query — be specific for better results'
          }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'append_file',
      description: 'Append content to the end of an existing file. Will ask for confirmation.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
          reason: { type: 'string' }
        },
        required: ['path', 'content', 'reason']
      }
    }
  }
]

// ── Confirmation prompt ────────────────────────────────────────────────────────
// Terminal mode: pauses readline and reads stdin.
// Electron mode: colors.confirmFn(payload) => Promise<bool> (IPC modal).

async function confirm(question, rl, confirmFn, payload) {
  if (confirmFn) return confirmFn(payload)
  if (rl) rl.pause()
  process.stdout.write(question)
  return new Promise(resolve => {
    process.stdin.resume()
    process.stdin.setEncoding('utf8')
    process.stdin.once('data', data => {
      const answer = data.trim().toLowerCase()
      if (rl) rl.resume()
      resolve(answer === 'y')
    })
  })
}

// ── Tool implementations ───────────────────────────────────────────────────────

async function toolReadFile({ path: filePath }) {
  try {
    const resolved = path.resolve(filePath)
    const content  = fs.readFileSync(resolved, 'utf8')
    const lines    = content.split('\n').length
    // Truncate very large files
    if (content.length > 8000) {
      return `[File truncated to 8000 chars — ${lines} lines total]\n${content.slice(0, 8000)}`
    }
    return content
  } catch (err) {
    return `Error reading file: ${err.message}`
  }
}

async function toolListDirectory({ path: dirPath }) {
  try {
    const resolved = path.resolve(dirPath)
    const entries  = fs.readdirSync(resolved, { withFileTypes: true })
    const lines    = entries.map(e => {
      const type = e.isDirectory() ? '[dir] ' : '      '
      return `${type}${e.name}`
    })
    return `Contents of ${resolved}:\n${lines.join('\n')}`
  } catch (err) {
    return `Error listing directory: ${err.message}`
  }
}

async function toolRunCommand({ command, reason }, colors) {
  const c = colors
  const baseCmd = command.trim().split(/\s+/)[0].toLowerCase()

  // Hard block
  if (BLOCKED_COMMANDS.has(baseCmd)) {
    return `Blocked: '${baseCmd}' is not allowed for safety reasons.`
  }

  const isAutoApproved = AUTO_COMMANDS.has(baseCmd)

  if (!isAutoApproved) {
    // Needs confirmation
    process.stdout.write(`\n${c.amber}  Koda wants to run:${c.reset} ${command}\n`)
    process.stdout.write(`${c.gray}  Reason: ${reason}${c.reset}\n`)
    const approved = await confirm(`${c.amber}  Allow? (y/n): ${c.reset}`, c.rl, c.confirmFn, { type: 'run_command', detail: command, reason })
    if (!approved) return 'User declined to run this command.'
  }

  try {
    const { stdout, stderr } = await execAsync(command, {
      timeout: 15000, // 15 second timeout
      maxBuffer: 1024 * 1024 // 1MB output cap
    })
    const out = [stdout, stderr].filter(Boolean).join('\n').trim()
    return out || '(command ran successfully, no output)'
  } catch (err) {
    return `Command failed: ${err.message}`
  }
}

async function toolWriteFile({ path: filePath, content, reason }, colors) {
  const c = colors
  const resolved = path.resolve(filePath)
  const exists   = fs.existsSync(resolved)
  const action   = exists ? 'overwrite' : 'create'

  process.stdout.write(`\n${c.amber}  Koda wants to ${action}:${c.reset} ${resolved}\n`)
  process.stdout.write(`${c.gray}  Reason: ${reason}${c.reset}\n`)
  if (content.length > 200) {
    process.stdout.write(`${c.gray}  Content preview: ${content.slice(0, 200)}...${c.reset}\n`)
  } else {
    process.stdout.write(`${c.gray}  Content: ${content}${c.reset}\n`)
  }

  const approved = await confirm(`${c.amber}  Allow? (y/n): ${c.reset}`, c.rl, c.confirmFn, { type: 'write_file', detail: resolved, reason, preview: (content || '').slice(0, 300) })
  if (!approved) return 'User declined to write this file.'

  try {
    fs.mkdirSync(path.dirname(resolved), { recursive: true })
    fs.writeFileSync(resolved, content, 'utf8')
    return `File written successfully: ${resolved}`
  } catch (err) {
    return `Error writing file: ${err.message}`
  }
}

async function toolAppendFile({ path: filePath, content, reason }, colors) {
  const c = colors
  const resolved = path.resolve(filePath)

  process.stdout.write(`\n${c.amber}  Koda wants to append to:${c.reset} ${resolved}\n`)
  process.stdout.write(`${c.gray}  Reason: ${reason}${c.reset}\n`)
  process.stdout.write(`${c.gray}  Content: ${content.slice(0, 200)}${c.reset}\n`)

  const approved = await confirm(`${c.amber}  Allow? (y/n): ${c.reset}`, c.rl, c.confirmFn, { type: 'append_file', detail: resolved, reason })
  if (!approved) return 'User declined.'

  try {
    fs.appendFileSync(resolved, content, 'utf8')
    return `Appended successfully to: ${resolved}`
  } catch (err) {
    return `Error appending to file: ${err.message}`
  }
}

async function toolWebSearch({ query }) {
  try {
    const results = await webSearch(query, { maxResults: 5 })
    return formatSearchResults(query, results)
  } catch (err) {
    return `Search failed: ${err.message}`
  }
}

// ── Main dispatcher ────────────────────────────────────────────────────────────
// Called from index.js when the model returns a tool_calls response

export async function executeTool(toolName, args, colors) {
  switch (toolName) {
    case 'web_search':     return toolWebSearch(args)
    case 'read_file':      return toolReadFile(args)
    case 'list_directory': return toolListDirectory(args)
    case 'run_command':    return toolRunCommand(args, colors)
    case 'write_file':     return toolWriteFile(args, colors)
    case 'append_file':    return toolAppendFile(args, colors)
    default:               return `Unknown tool: ${toolName}`
  }
}