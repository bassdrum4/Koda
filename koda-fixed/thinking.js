import { createClient } from '@supabase/supabase-js'
import { embed } from './embeddings.js'
import { think } from './llm.js'
import { runGodelLoop } from './godel.js'

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
)

// ── Load all memories ──────────────────────────────────────────────────────────

async function getAllMemories() {
  const { data, error } = await supabase
    .from('memories')
    .select('id, content, tags, importance, created_at')
    .order('created_at', { ascending: true })

  if (error) return []
  return data || []
}

async function deleteMemory(id) {
  await supabase.from('memories').delete().eq('id', id)
}

async function updateMemory(id, content, tags, importance) {
  const embedding = await embed(content)
  await supabase
    .from('memories')
    .update({
      content,
      tags,
      importance,
      embedding: embedding ? JSON.stringify(embedding) : null
    })
    .eq('id', id)
}

async function insertMemory(content, tags, importance) {
  const embedding = await embed(content)
  await supabase
    .from('memories')
    .insert({
      content,
      tags,
      importance,
      embedding: embedding ? JSON.stringify(embedding) : null
    })
}

// ── Load pending insights ──────────────────────────────────────────────────────

export async function loadPendingInsights() {
  const { data, error } = await supabase
    .from('memories')
    .select('id, content, created_at')
    .contains('tags', ['synthesis'])
    .eq('importance', 10)
    .order('created_at', { ascending: false })
    .limit(5)

  if (error || !data?.length) return []

  for (const m of data) {
    const { data: full } = await supabase
      .from('memories')
      .select('tags')
      .eq('id', m.id)
      .single()

    if (full) {
      const newTags = (full.tags || []).filter(t => t !== 'synthesis')
      await supabase
        .from('memories')
        .update({ tags: newTags })
        .eq('id', m.id)
    }
  }

  return data
}

// ── CONSOLIDATION ──────────────────────────────────────────────────────────────

export async function consolidateMemories(userName) {
  const memories = await getAllMemories()
  if (memories.length < 5) return { merged: 0, removed: 0, clarified: 0 }

  // Process in chunks of 40 so the prompt stays within model limits.
  // Each chunk is consolidated independently, then results are combined.
  const CHUNK_SIZE = 40
  const chunks = []
  for (let i = 0; i < memories.length; i += CHUNK_SIZE) {
    chunks.push(memories.slice(i, i + CHUNK_SIZE))
  }

  let totalMerged = 0, totalRemoved = 0, totalClarified = 0
  for (const chunk of chunks) {
    const { merged, removed, clarified } = await consolidateChunk(userName, chunk)
    totalMerged   += merged
    totalRemoved  += removed
    totalClarified += clarified
  }
  return { merged: totalMerged, removed: totalRemoved, clarified: totalClarified }
}

async function consolidateChunk(userName, memories) {
  // Include created_at so the model can reason about temporal supersession
  const memoryList = memories
    .map((m, i) => {
      const date = m.created_at ? new Date(m.created_at).toLocaleDateString() : '?'
      return `[${i}] (id:${m.id}, importance:${m.importance}, date:${date}) ${m.content}`
    })
    .join('\n')

  const result = await think(
    `You are managing the long-term memory of an AI companion named Koda that belongs to ${userName}.
Your job is to aggressively clean up memories — removing duplicates, superseded facts, and low-value clutter.

Rules you MUST follow:

REMOVE a memory when:
- It is a near-duplicate or says essentially the same thing as another (keep the clearest/most recent one)
- It describes a task, bug, or project state that is contradicted or superseded by a later memory
  (e.g. "working on X" should be removed if a later memory says "finished X" or "abandoned X")
- It is a transient session state ("user wants to discuss X before Y") with no lasting value
- It is vague with no recoverable specific meaning ("user mentioned something about a project")
- It captures a one-off event with no recurring significance (a single error message, a passing comment)

MERGE memories when:
- Two or more say the same thing in different words — collapse into the most precise version
- A series of related facts about one topic can be expressed more clearly as one memory

CLARIFY memories when:
- A memory is almost right but uses ambiguous language — rewrite for precision without adding new info

KEEP memories when:
- They capture a durable fact, preference, or pattern about ${userName} that is still true
- They are unique and not redundant with anything else

Be AGGRESSIVE about removing temporal supersession and duplicates. The memory store is growing too fast.
Memories are shown with their creation date — use this to determine which is more recent when deciding what to keep.
Return ONLY valid JSON, no other text.`,

    `Here are all current memories (sorted oldest to newest):\n${memoryList}

Return a JSON object. You MUST emit an action for every memory — either keep, remove, merge, or clarify.
{
  "actions": [
    { "type": "keep", "id": 123 },
    { "type": "remove", "id": 456, "reason": "superseded by id 789 which says the task is done" },
    { "type": "merge", "ids": [123, 456], "keep_id": 123, "new_content": "merged version", "new_tags": ["tag1"], "new_importance": 7 },
    { "type": "clarify", "id": 789, "new_content": "clearer version of the memory", "new_tags": ["tag1"], "new_importance": 6 }
  ]
}`,
    3000
  )

  let actions
  try {
    // Use same robust extraction as godel.js
    let text = (result || '')
      .replace(/<think>[\s\S]*?<\/think>/g, '')
      .replace(/<think>[\s\S]*/g, '')
      .replace(/```json\s*/g, '').replace(/```\s*/g, '')
      .trim()
    const firstBrace = text.indexOf('{')
    const lastBrace  = text.lastIndexOf('}')
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      text = text.slice(firstBrace, lastBrace + 1)
    }
    actions = JSON.parse(text).actions || []
  } catch {
    console.error('[consolidation] JSON parse failed')
    return { merged: 0, removed: 0, clarified: 0, failed: true }
  }

  let merged = 0, removed = 0, clarified = 0
  const removedIds = new Set()

  for (const action of actions) {
    try {
      if (action.type === 'remove' && !removedIds.has(action.id)) {
        await deleteMemory(action.id)
        removedIds.add(action.id)
        removed++
      }

      if (action.type === 'merge') {
        await updateMemory(
          action.keep_id,
          action.new_content,
          action.new_tags || [],
          action.new_importance || 6
        )
        for (const id of action.ids) {
          if (id !== action.keep_id && !removedIds.has(id)) {
            await deleteMemory(id)
            removedIds.add(id)
          }
        }
        merged++
      }

      if (action.type === 'clarify') {
        await updateMemory(
          action.id,
          action.new_content,
          action.new_tags || [],
          action.new_importance || 5
        )
        clarified++
      }
    } catch {
      // Skip failed actions silently
    }
  }

  return { merged, removed, clarified }
}

// ── SYNTHESIS ──────────────────────────────────────────────────────────────────

export async function synthesizeInsights(userName, sessionTranscript) {
  const memories = await getAllMemories()
  if (memories.length < 8) return []

  const { data: episodes } = await supabase
    .from('episodes')
    .select('summary, topics, created_at')
    .order('created_at', { ascending: false })
    .limit(20)

  const memoryList = memories
    .map(m => `- ${m.content}`)
    .join('\n')

  const episodeList = episodes?.length
    ? episodes.map(e => `- [${new Date(e.created_at).toLocaleDateString()}] ${e.summary}`).join('\n')
    : '(no past sessions yet)'

  const result = await think(
    `You are doing deep reflective thinking about ${userName} based on their AI companion Koda's memories and past sessions.
Your goal is to find non-obvious patterns, connections, and insights that Koda should be aware of.

These insights should be genuinely useful — things ${userName} might not have noticed about themselves, recurring themes, contradictions, growth patterns, or connections between different areas of their life and work.

Be specific. "User likes coding" is not an insight. "User tends to start ambitious projects but loses momentum when infrastructure work begins" is an insight.

Return ONLY valid JSON, no other text.`,

    `Memories about ${userName}:\n${memoryList}

Past session summaries:\n${episodeList}

Most recent conversation:\n${sessionTranscript || '(none)'}

Generate 1-3 high-value insights. Only generate an insight if it's genuinely non-obvious and supported by multiple memories or sessions.
Return JSON:
{
  "insights": [
    {
      "content": "one clear sentence describing the insight",
      "tags": ["pattern", "relevant-topic"],
      "confidence": "high|medium",
      "supporting_memories": ["brief reference 1", "brief reference 2"]
    }
  ]
}`,
    2000
  )

  let insights
  try {
    const cleaned = result.replace(/```json|```/g, '').trim()
    insights = JSON.parse(cleaned).insights || []
  } catch {
    return []
  }

  const stored = []
  for (const insight of insights) {
    if (!insight.content || insight.confidence === 'low') continue
    await insertMemory(
      insight.content,
      ['synthesis', 'insight', ...(insight.tags || [])],
      10
    )
    stored.push(insight)
  }

  return stored
}

// ── Main exit routine ─────────────────────────────────────────────────────────

export async function runExitRoutine(userName, sessionTranscript, messageCount) {
  if (messageCount < 4) return null

  const results = {
    consolidation: null,
    insights:      [],
    godel:         null,
    errors:        []
  }

  try {
    results.consolidation = await consolidateMemories(userName)
  } catch (err) {
    results.errors.push(`consolidation: ${err.message}`)
  }

  try {
    results.insights = await synthesizeInsights(userName, sessionTranscript)
  } catch (err) {
    results.errors.push(`synthesis: ${err.message}`)
  }

  try {
    results.godel = await runGodelLoop(userName)
  } catch (err) {
    results.errors.push(`godel: ${err.message}`)
  }

  return results
}