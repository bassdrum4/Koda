// ── LLM Router ────────────────────────────────────────────────────────────────
// Chat priority:  Cerebras -> Groq -> Groq(bg) -> Google -> OpenRouter
// Think priority: Google -> Groq -> Groq(bg) -> Cerebras -> OpenRouter
//
// Free tiers (May 2026):
//   Cerebras         -- 30 req/min, Qwen3 235B -- no daily cap, use for chat
//   Google AI Studio -- 1500 req/day Flash, 20/day 2.5 Flash -- save for think
//   Groq             -- ~30 req/min per key, two keys available
//   OpenRouter       -- 200 req/day free, last resort
//
// Intra-provider model fallback:
//   models.chat and models.think are arrays in preference order.
//   If the first model 429s, the router tries the next model on the SAME
//   provider before giving up and moving to the next provider entirely.
//   This prevents one overloaded model (gpt-oss-120b) from burning the whole
//   provider slot when llama on the same endpoint is free.

const PROVIDERS = {
  google: {
    name:    'Google AI Studio',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    envKey:  'GOOGLE_AI_KEY',
    models: {
      chat:  ['gemini-2.0-flash'],
      think: ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-pro'],
    },
  },
  cerebras: {
    name:    'Cerebras',
    baseURL: 'https://api.cerebras.ai/v1',
    envKey:  'CEREBRAS_API_KEY',
    models: {
      chat:  ['zai-glm-4.7', 'gpt-oss-120b'],
      think: ['llama-3.1-405b-instruct'],
    },
  },
  groq: {
    name:    'Groq',
    baseURL: 'https://api.groq.com/openai/v1',
    envKey:  'GROQ_API_KEY',
    models: {
      chat:  ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
      think: ['llama-3.3-70b-versatile', 'mixtral-8x7b-32768', 'llama-3.1-8b-instant'],
    },
  },
  groq_bg: {
    name:    'Groq (bg)',
    baseURL: 'https://api.groq.com/openai/v1',
    envKey:  'GROQ_API_KEY_BACKGROUND',
    models: {
      chat:  ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
      think: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    },
  },
  openrouter: {
    name:    'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    envKey:  'OPENROUTER_API_KEY',
    models: {
      chat:  ['openrouter/free'],
      think: ['meta-llama/llama-3.3-70b-instruct:free', 'openrouter/free'],
    },
  },
}

// Chat: Cerebras first (no daily cap), Groq both keys, Google last (20 RPD!)
// Think: Google first (best reasoning), Groq both keys, Cerebras, OpenRouter
const CHAT_PRIORITY  = ['cerebras', 'groq', 'groq_bg', 'google', 'openrouter']
const THINK_PRIORITY = ['google', 'groq', 'groq_bg', 'cerebras', 'openrouter']

// ── State ──────────────────────────────────────────────────────────────────────

let manualOverride  = null
const degraded      = new Set()   // whole providers skipped this session
const modelDegraded = new Map()   // pk -> Set of model strings that 429d

// ── HTTP client ────────────────────────────────────────────────────────────────

function makeClient(provider) {
  return async function callAPI(params) {
    const apiKey = process.env[provider.envKey]
    const url    = `${provider.baseURL}/chat/completions`

    const headers = {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type':  'application/json',
    }
    if (provider.baseURL.includes('openrouter')) {
      headers['HTTP-Referer'] = 'https://github.com/koda-ai'
      headers['X-Title']      = 'Koda'
    }

    const res = await fetch(url, {
      method:  'POST',
      headers,
      body:    JSON.stringify(params),
    })

    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status} from ${provider.name}: ${body.slice(0, 300)}`)
    }

    const data = await res.json()
    if (data.error) {
      throw new Error(`API error from ${provider.name}: ${JSON.stringify(data.error).slice(0, 200)}`)
    }
    return data
  }
}

const clientCache = {}
function getClient(pk) {
  if (!clientCache[pk]) clientCache[pk] = makeClient(PROVIDERS[pk])
  return clientCache[pk]
}

// ── Single model call ──────────────────────────────────────────────────────────

async function callProviderModel(pk, model, params) {
  const provider = PROVIDERS[pk]
  const call     = getClient(pk)

  let finalParams = { ...params, model }

  // Google OpenAI-compat needs tool_choice as object, not plain string
  if (finalParams.tool_choice === 'auto' && pk === 'google') {
    finalParams.tool_choice = { type: 'auto' }
  }
  // Cerebras needs string form
  if (finalParams.tool_choice && typeof finalParams.tool_choice === 'object' && pk === 'cerebras') {
    finalParams.tool_choice = 'auto'
  }

  const data  = await call(finalParams)
  const isR1  = model.includes('r1') || model.includes('deepseek')

  let content = data.choices?.[0]?.message?.content || ''
  if (isR1 && content) {
    content = content.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  }

  return { content, raw: data, provider: pk, providerName: provider.name, model }
}

// ── Provider call with intra-provider model fallback ──────────────────────────
// Tries models in order. On 429 for a specific model, marks it degraded and
// tries the next model on the same provider. Auth errors bail immediately.

async function callProvider(pk, tier, params) {
  const provider  = PROVIDERS[pk]
  const modelList = Array.isArray(provider.models[tier])
    ? provider.models[tier]
    : [provider.models[tier]]

  // If a specific model is manually requested, use only that
  if (params.model) {
    return callProviderModel(pk, params.model, params)
  }

  const degradedModels = modelDegraded.get(pk) || new Set()
  const candidates     = modelList.filter(m => !degradedModels.has(m))

  if (candidates.length === 0) {
    throw new Error(`All models rate-limited for ${provider.name}`)
  }

  const modelErrors = []
  for (const model of candidates) {
    try {
      return await callProviderModel(pk, model, params)
    } catch (err) {
      if (isRateLimit(err.message)) {
        process.stderr.write(`  [llm] ${provider.name}/${model} 429, trying next model\n`)
        if (!modelDegraded.has(pk)) modelDegraded.set(pk, new Set())
        modelDegraded.get(pk).add(model)
        modelErrors.push(`${model}: 429`)
        continue
      }
      // Hard error (auth, malformed) -- bail on this whole provider
      throw err
    }
  }

  throw new Error(`All models failed for ${provider.name}: ${modelErrors.join(', ')}`)
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function isRateLimit(msg) { return msg.includes('429') || msg.toLowerCase().includes('rate limit') }
function isAuth(msg)      { return msg.includes('401') || msg.includes('403') }

// ── Chat ───────────────────────────────────────────────────────────────────────

export async function chat(params, { tier = 'chat', verbose = false } = {}) {
  if (manualOverride) {
    const { provider: pk, model } = manualOverride
    return callProvider(pk, tier, { ...params, ...(model ? { model } : {}) })
  }

  const priority = tier === 'think' ? THINK_PRIORITY : CHAT_PRIORITY
  const errors   = []

  for (const pk of priority) {
    if (degraded.has(pk))                    continue
    if (!process.env[PROVIDERS[pk].envKey])  continue

    try {
      const result = await callProvider(pk, tier, params)
      if (verbose) process.stderr.write(`  [llm] ${PROVIDERS[pk].name} / ${result.model}\n`)
      return result
    } catch (err) {
      errors.push(`${PROVIDERS[pk].name}: ${err.message.slice(0, 120)}`)
      process.stderr.write(`  [llm] ${PROVIDERS[pk].name} failed: ${err.message.slice(0, 120)}\n`)
      if (isAuth(err.message)) degraded.add(pk)
      // Rate limit on all models within a provider also degrades the whole provider
      if (err.message.includes('All models')) degraded.add(pk)
    }
  }

  throw new Error(`All LLM providers failed:\n${errors.map(e => '  - ' + e).join('\n')}`)
}

// ── Think ──────────────────────────────────────────────────────────────────────

export async function think(systemPrompt, userPrompt, maxTokens = 1000) {
  const result = await chat({
    messages:    [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
    temperature: 0.2,
    max_tokens:  maxTokens,
  }, { tier: 'think' })
  return result.content
}

// ── Tool-calling chat ──────────────────────────────────────────────────────────

export async function chatWithTools(params, { verbose = false } = {}) {
  if (manualOverride) {
    const { provider: pk, model } = manualOverride
    return callProvider(pk, 'chat', { ...params, ...(model ? { model } : {}) })
  }

  const errors = []

  for (const pk of CHAT_PRIORITY) {
    if (degraded.has(pk))                    continue
    if (!process.env[PROVIDERS[pk].envKey])  continue

    try {
      const result = await callProvider(pk, 'chat', params)
      if (verbose) process.stderr.write(`  [llm] tools: ${PROVIDERS[pk].name} / ${result.model}\n`)
      return result
    } catch (err) {
      errors.push(`${PROVIDERS[pk].name}: ${err.message.slice(0, 120)}`)
      process.stderr.write(`  [llm] ${PROVIDERS[pk].name} tool-call failed: ${err.message.slice(0, 120)}\n`)
      if (isAuth(err.message)) degraded.add(pk)
      if (err.message.includes('All models')) degraded.add(pk)
    }
  }

  // Strip tools and try plain chat as last resort
  process.stderr.write(`  [llm] all tool providers failed, falling back to plain chat\n`)
  try {
    const { tools, tool_choice, ...plainParams } = params
    return await chat(plainParams)
  } catch (err) {
    throw new Error(`All LLM providers failed (tools + fallback):\n${errors.map(e => '  - ' + e).join('\n')}`)
  }
}

// ── Manual switching ───────────────────────────────────────────────────────────

export function getCurrentModel() {
  if (manualOverride) {
    const p = PROVIDERS[manualOverride.provider]
    return { mode: 'manual', provider: manualOverride.provider, name: p.name, model: manualOverride.model || p.models.chat[0] }
  }
  for (const pk of CHAT_PRIORITY) {
    if (!degraded.has(pk) && process.env[PROVIDERS[pk].envKey]) {
      const p = PROVIDERS[pk]
      return { mode: 'auto', provider: pk, name: p.name, model: p.models.chat[0] }
    }
  }
  return { mode: 'auto', provider: null, name: 'none available', model: null }
}

export function listModels() {
  const lines = []
  for (const [pk, p] of Object.entries(PROVIDERS)) {
    const hasKey       = !!process.env[p.envKey]
    const isDeg        = degraded.has(pk)
    const degradedMods = modelDegraded.get(pk) || new Set()
    const status       = !hasKey ? 'x no key ' : isDeg ? '! degraded' : 'v ready   '
    const cur          = manualOverride?.provider === pk ? ' <- pinned' : ''
    const chatModels   = p.models.chat.map(m  => degradedMods.has(m) ? `${m}[429]` : m).join(' / ')
    const thinkModels  = p.models.think.map(m => degradedMods.has(m) ? `${m}[429]` : m).join(' / ')
    lines.push(`  [${status}]  ${p.name.padEnd(18)} chat:  ${chatModels}${cur}`)
    lines.push(`              ${''.padEnd(18)} think: ${thinkModels}`)
  }
  return lines.join('\n')
}

export function setModel(arg) {
  if (!arg || arg === 'auto') {
    manualOverride = null
    degraded.clear()
    modelDegraded.clear()
    return 'Switched to auto-fallback. All degraded state cleared.'
  }

  const parts = arg.trim().split(/\s+/)
  const pk    = parts[0].toLowerCase()
  const model = parts.slice(1).join(' ') || null

  if (!PROVIDERS[pk]) {
    return `Unknown provider "${pk}". Options: ${Object.keys(PROVIDERS).join(', ')}, auto`
  }
  if (!process.env[PROVIDERS[pk].envKey]) {
    return `No API key for ${PROVIDERS[pk].name}. Set ${PROVIDERS[pk].envKey} in .env`
  }

  const defaultModel = PROVIDERS[pk].models.chat[0]
  manualOverride = { provider: pk, model: model || defaultModel }
  return `Pinned to ${PROVIDERS[pk].name} / ${manualOverride.model}`
}

export function llmStatus() {
  const available = Object.entries(PROVIDERS)
    .filter(([, p]) => process.env[p.envKey])
    .map(([, p]) => p.name)
  return `providers: ${available.join(', ') || 'none configured'}`
}