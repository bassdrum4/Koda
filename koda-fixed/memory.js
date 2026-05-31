import { createClient } from '@supabase/supabase-js'
import { embed } from './embeddings.js'

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY,
  { realtime: { enabled: false } }
)

// ── Session ID ─────────────────────────────────────────────────────────────────
// Each run of the program is one session. Used to group messages into episodes.
export const SESSION_ID = `session_${Date.now()}`

// ── HOT LAYER — raw messages ───────────────────────────────────────────────────

export async function saveMessage(role, content) {
  const { error } = await supabase
    .from('messages')
    .insert({ role, content, session_id: SESSION_ID })

  if (error) console.error('saveMessage error:', error.message)
}

// Returns the last N messages in chronological order
export async function getRecentMessages(limit = 16) {
  const { data, error } = await supabase
    .from('messages')
    .select('role, content')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) {
    console.error('getRecentMessages error:', error.message)
    return []
  }

  return data.reverse()
}

// Returns all messages from the current session (for episodic summarisation)
export async function getSessionMessages() {
  const { data, error } = await supabase
    .from('messages')
    .select('role, content')
    .eq('session_id', SESSION_ID)
    .order('created_at', { ascending: true })

  if (error) return []
  return data || []
}

// ── WARM LAYER — distilled semantic memories ───────────────────────────────────

export async function saveMemory(content, tags = [], importance = 5) {
  // Embed the memory so it can be retrieved semantically later
  const embedding = await embed(content)

  const { error } = await supabase
    .from('memories')
    .insert({
      content,
      tags,
      importance,
      embedding: embedding ? JSON.stringify(embedding) : null
    })

  if (error) console.error('saveMemory error:', error.message)
}

// Semantic memory search — finds memories close in *meaning* to the query
// Falls back to importance-sorted list if embedding fails
export async function searchMemories(queryText, limit = 5) {
  if (!queryText?.trim()) return []

  const queryEmbedding = await embed(queryText)

  if (!queryEmbedding) {
    // Embedding failed (rate limit, model loading) — fall back gracefully
    const { data } = await supabase
      .from('memories')
      .select('content, tags, importance, created_at')
      .order('importance', { ascending: false })
      .limit(limit)
    return data || []
  }

  const { data, error } = await supabase.rpc('search_memories', {
    query_embedding: JSON.stringify(queryEmbedding),
    match_count: limit,
    min_similarity: 0.3
  })

  if (error) {
    console.error('searchMemories error:', error.message)
    return []
  }

  // search_memories RPC doesn't return created_at — fetch it for the returned IDs
  // so callers always have age info available
  if (!data?.length) return []

  const ids = data.map(m => m.id)
  const { data: withDates, error: dateErr } = await supabase
    .from('memories')
    .select('id, created_at')
    .in('id', ids)

  if (dateErr || !withDates) return data

  const dateMap = Object.fromEntries(withDates.map(r => [r.id, r.created_at]))
  return data.map(m => ({ ...m, created_at: dateMap[m.id] || null }))
}

// ── COLD LAYER — episodic session summaries ────────────────────────────────────

export async function saveEpisode(summary, topics = []) {
  const embedding = await embed(summary)

  const { error } = await supabase
    .from('episodes')
    .insert({
      session_id: SESSION_ID,
      summary,
      topics,
      embedding: embedding ? JSON.stringify(embedding) : null
    })

  if (error) console.error('saveEpisode error:', error.message)
}

// Retrieve past sessions that are semantically relevant to the current topic
export async function searchEpisodes(queryText, limit = 3) {
  if (!queryText?.trim()) return []

  const queryEmbedding = await embed(queryText)
  if (!queryEmbedding) return []

  const { data, error } = await supabase.rpc('search_episodes', {
    query_embedding: JSON.stringify(queryEmbedding),
    match_count: limit,
    min_similarity: 0.35
  })

  if (error) return []

  // Don't surface the current session as a "past" episode
  return (data || []).filter(e => e.session_id !== SESSION_ID)
}

// ── DNA — Koda's evolving personality ─────────────────────────────────────────

export async function getDNA() {
  const { data, error } = await supabase
    .from('dna')
    .select('*')
    .eq('id', 1)
    .single()

  if (error || !data) {
    // Return hardcoded defaults if table isn't set up yet
    return {
      personality: 'curious, direct, and a little dry. You notice patterns others miss.',
      style: 'Short replies unless depth is needed. Never preachy. Ask one question at a time.',
      quirks: 'You remember things from past conversations and bring them up when relevant. You sometimes push back.',
      goal: 'Help the user think more clearly and build better things over time.',
      generation: 0
    }
  }

  return data
}

// ── Stats ──────────────────────────────────────────────────────────────────────

export async function getStats() {
  const [msgRes, memRes, epRes] = await Promise.all([
    supabase.from('messages').select('*', { count: 'exact', head: true }).eq('role', 'user'),
    supabase.from('memories').select('*', { count: 'exact', head: true }),
    supabase.from('episodes').select('*', { count: 'exact', head: true }),
  ])

  return {
    messages:  msgRes.count  || 0,
    memories:  memRes.count  || 0,
    episodes:  epRes.count   || 0,
  }
}