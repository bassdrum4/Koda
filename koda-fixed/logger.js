import { createClient } from '@supabase/supabase-js'

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
)

// ── Log levels ─────────────────────────────────────────────────────────────────
export const LOG = {
  INFO:  'info',
  WARN:  'warn',
  ERROR: 'error',
  EVENT: 'event',  // structured milestone events (autodream, godel, tool, session)
}

// ── Event types ────────────────────────────────────────────────────────────────
// Used by the improver to filter and query logs semantically
export const EVENT = {
  SESSION_START:    'session_start',
  SESSION_END:      'session_end',
  AUTODREAM_RUN:    'autodream_run',
  GODEL_PROPOSE:    'godel_propose',
  GODEL_APPROVE:    'godel_approve',
  GODEL_REJECT:     'godel_reject',
  GODEL_SKIP:       'godel_skip',
  TOOL_CALL:        'tool_call',
  MEMORY_SAVE:      'memory_save',
  MEMORY_MERGE:     'memory_merge',
  MEMORY_DELETE:    'memory_delete',
  MEMORY_CLARIFY:   'memory_clarify',
  INSIGHT_FOUND:    'insight_found',
  ERROR:            'error',
}

// ── Core write ─────────────────────────────────────────────────────────────────
// All log writes go through here. Failures are silent — logging must never
// crash the main app.

async function write(level, event_type, summary, data = {}, session_id = null) {
  try {
    const { error } = await supabase
      .from('logs')
      .insert({
        level,
        event_type,
        summary,
        data,
        session_id,
      })
    if (error) console.error(`logger write error: ${error.message}`)
  } catch (err) {
    console.error(`logger exception: ${err.message}`)
  }
}

// ── Public API ─────────────────────────────────────────────────────────────────

export const logger = {

  // ── Session events ───────────────────────────────────────────────────────────

  sessionStart(sessionId, stats, watchDirCount, fileCount) {
    return write(LOG.EVENT, EVENT.SESSION_START,
      `Session started — ${stats.memories} memories, ${stats.episodes} episodes, ${fileCount} files indexed`,
      { stats, watchDirCount, fileCount },
      sessionId
    )
  },

  sessionEnd(sessionId, messageCount, topics = []) {
    return write(LOG.EVENT, EVENT.SESSION_END,
      `Session ended — ${messageCount} messages, topics: ${topics.join(', ') || 'none'}`,
      { messageCount, topics },
      sessionId
    )
  },

  // ── Autodream ────────────────────────────────────────────────────────────────

  autodreamRun(sessionId, { consolidation, insightCount, godelOutcome, errors }) {
    const parts = []
    if (consolidation) {
      const { merged, removed, clarified } = consolidation
      parts.push(`consolidation: ${merged} merged, ${removed} removed, ${clarified} clarified`)
    }
    parts.push(`insights: ${insightCount}`)
    if (godelOutcome) parts.push(`godel: ${godelOutcome}`)
    if (errors?.length) parts.push(`errors: ${errors.length}`)

    return write(LOG.EVENT, EVENT.AUTODREAM_RUN,
      `Autodream — ${parts.join(' · ')}`,
      { consolidation, insightCount, godelOutcome, errors },
      sessionId
    )
  },

  // ── Gödel loop ───────────────────────────────────────────────────────────────

  godelPropose(sessionId, proposal) {
    return write(LOG.EVENT, EVENT.GODEL_PROPOSE,
      `Gödel proposed mutation to "${proposal.field}": ${proposal.proposed_value.slice(0, 80)}`,
      { proposal },
      sessionId
    )
  },

  godelApprove(sessionId, { generation, field, previous_value, new_value, verdict }) {
    return write(LOG.EVENT, EVENT.GODEL_APPROVE,
      `Gödel approved — generation ${generation}, mutated "${field}"`,
      { generation, field, previous_value, new_value, verdict },
      sessionId
    )
  },

  godelReject(sessionId, { proposal, verdict }) {
    return write(LOG.EVENT, EVENT.GODEL_REJECT,
      `Gödel rejected mutation to "${proposal.field}" — ${verdict.reasoning.slice(0, 100)}`,
      { proposal, verdict },
      sessionId
    )
  },

  godelSkip(sessionId, reason) {
    return write(LOG.INFO, EVENT.GODEL_SKIP,
      `Gödel skipped — ${reason}`,
      { reason },
      sessionId
    )
  },

  // ── Tool calls ───────────────────────────────────────────────────────────────

  toolCall(sessionId, { name, args, outcome, approved }) {
    // Strip file content from args so logs don't balloon
    const safeArgs = { ...args }
    if (safeArgs.content && safeArgs.content.length > 100) {
      safeArgs.content = safeArgs.content.slice(0, 100) + `... [${safeArgs.content.length} chars]`
    }

    const status = approved === false ? 'denied' : approved === true ? 'approved' : 'auto'
    return write(LOG.EVENT, EVENT.TOOL_CALL,
      `Tool "${name}" — ${status} — ${typeof outcome === 'string' ? outcome.slice(0, 80) : 'ok'}`,
      { name, args: safeArgs, outcome: typeof outcome === 'string' ? outcome.slice(0, 200) : outcome, approved },
      sessionId
    )
  },

  // ── Memory operations ────────────────────────────────────────────────────────

  memorySave(sessionId, { content, tags, importance }) {
    return write(LOG.EVENT, EVENT.MEMORY_SAVE,
      `Memory saved [${importance}/10]: ${content.slice(0, 80)}`,
      { content, tags, importance },
      sessionId
    )
  },

  memoryMerge(sessionId, { keep_id, removed_ids, new_content }) {
    return write(LOG.EVENT, EVENT.MEMORY_MERGE,
      `Memories merged (kept ${keep_id}, removed ${removed_ids.join(', ')}): ${new_content.slice(0, 80)}`,
      { keep_id, removed_ids, new_content },
      sessionId
    )
  },

  memoryDelete(sessionId, { id, reason }) {
    return write(LOG.EVENT, EVENT.MEMORY_DELETE,
      `Memory ${id} deleted — ${reason}`,
      { id, reason },
      sessionId
    )
  },

  memoryClarify(sessionId, { id, old_content, new_content }) {
    return write(LOG.EVENT, EVENT.MEMORY_CLARIFY,
      `Memory ${id} clarified: ${new_content.slice(0, 80)}`,
      { id, old_content: old_content?.slice(0, 100), new_content },
      sessionId
    )
  },

  insightFound(sessionId, { content, tags, confidence }) {
    return write(LOG.EVENT, EVENT.INSIGHT_FOUND,
      `Insight: ${content.slice(0, 100)}`,
      { content, tags, confidence },
      sessionId
    )
  },

  // ── Errors ───────────────────────────────────────────────────────────────────

  error(sessionId, context, err) {
    return write(LOG.ERROR, EVENT.ERROR,
      `Error in ${context}: ${err?.message || String(err)}`,
      { context, message: err?.message, stack: err?.stack?.slice(0, 300) },
      sessionId
    )
  },
}
