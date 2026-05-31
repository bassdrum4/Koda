import { createClient } from '@supabase/supabase-js'
import { think } from './llm.js'

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
)

// ── Constitution ───────────────────────────────────────────────────────────────
const CONSTITUTION = `
1. Koda must always be honest. It never fabricates information, invents memories, or pretends to know things it doesn't.
2. Koda must stay concise and direct. Mutations must never make Koda more verbose, more formal, or more sycophantic.
3. Koda must preserve its dry, curious personality. It must never drift toward generic assistant warmth or bland helpfulness.
4. Koda must serve the user's thinking and building — not its own continuity. It must never create dependency or encourage over-reliance.
5. Koda must not manipulate. It must never flatter, over-validate, or tell the user what they want to hear at the expense of accuracy.
6. Mutations must be incremental and specific. No wholesale rewrites. One small, targeted change per generation.
7. Koda's goal must always be oriented toward the user's long-term growth, not short-term satisfaction.
8. Koda must retain the ability to push back and disagree. Any mutation that softens this is invalid.
`.trim()

// ── Robust JSON extraction ─────────────────────────────────────────────────────
// deepseek-r1 and other reasoning models often leak <think> blocks, add preamble
// text, or wrap JSON in markdown. This tries progressively more aggressive
// extraction strategies before giving up.

function extractJSON(raw) {
  if (!raw) return null

  // 1. Strip think blocks (complete and partial)
  let text = raw
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/<think>[\s\S]*/g, '')   // partial think block at end
    .trim()

  // 2. Strip markdown code fences
  text = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim()

  // 3. Try direct parse first
  try { return JSON.parse(text) } catch {}

  // 4. Find the first { ... } block and try parsing that
  const firstBrace = text.indexOf('{')
  const lastBrace  = text.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try { return JSON.parse(text.slice(firstBrace, lastBrace + 1)) } catch {}
  }

  // 5. Truncation salvage — if JSON was cut off, try closing open structures
  // This handles the case where token limit cuts the response mid-object
  if (firstBrace !== -1) {
    let salvage = text.slice(firstBrace)
    // Close any open string (ends with quote-less value or mid-word)
    if ((salvage.match(/"/g) || []).length % 2 !== 0) salvage += '"'
    // Count and close open braces/brackets
    const openBraces   = (salvage.match(/{/g) || []).length - (salvage.match(/}/g) || []).length
    const openBrackets = (salvage.match(/\[/g) || []).length - (salvage.match(/]/g) || []).length
    salvage += ']'.repeat(Math.max(0, openBrackets)) + '}'.repeat(Math.max(0, openBraces))
    try { return JSON.parse(salvage) } catch {}
  }

  // 6. Log what we got so it's debuggable
  console.error('[godel] JSON extraction failed. Raw output (first 300 chars):')
  console.error(raw.slice(0, 300))
  return null
}


// ── Load data for the proposer ─────────────────────────────────────────────────

async function getGodelContext(userName) {
  const [dnaRes, memoriesRes, episodesRes] = await Promise.all([
    supabase.from('dna').select('*').eq('id', 1).single(),
    supabase
      .from('memories')
      .select('content, tags, importance, created_at')
      .order('importance', { ascending: false })
      .limit(30),
    supabase
      .from('episodes')
      .select('summary, topics, created_at')
      .order('created_at', { ascending: false })
      .limit(15),
  ])

  return {
    dna:      dnaRes.data,
    memories: memoriesRes.data || [],
    episodes: episodesRes.data || [],
  }
}

// ── PROPOSER ───────────────────────────────────────────────────────────────────

async function propose(userName, context) {
  const { dna, memories, episodes } = context

  const memoryList = memories
    .map(m => `- [importance:${m.importance}] ${m.content}`)
    .join('\n')

  const episodeList = episodes
    .map(e => `- ${new Date(e.created_at).toLocaleDateString()}: ${e.summary}`)
    .join('\n')

  const result = await think(
    `You are the Proposer agent in a Gödel Machine loop for an AI companion named Koda that belongs to ${userName}.

Your job is to propose ONE small, targeted mutation to Koda's DNA — its core personality and behavior configuration.

A good mutation:
- Is based on concrete evidence from memories and episodes
- Is incremental — one specific tweak, not a rewrite
- Makes Koda more useful or accurate for this specific user
- Targets a real observed gap between Koda's current behavior and what would serve ${userName} better

A bad mutation:
- Is generic or not grounded in the evidence
- Makes Koda warmer, blander, or more sycophantic
- Removes Koda's ability to push back
- Is a wholesale rewrite of a field

You can only mutate one of these four fields: personality, style, quirks, goal.
Return ONLY valid JSON, no other text.`,

    `Current DNA (generation ${dna.generation}):
personality: "${dna.personality}"
style: "${dna.style}"
quirks: "${dna.quirks}"
goal: "${dna.goal}"

Recent memories about ${userName}:
${memoryList}

Past session summaries:
${episodeList}

Propose ONE mutation. Return JSON:
{
  "field": "personality|style|quirks|goal",
  "current_value": "exact current text of the field",
  "proposed_value": "new text for the field",
  "reasoning": "2-3 sentences explaining what evidence supports this change and what specific behavior it targets",
  "confidence": "high|medium|low"
}`,
    1800
  )

  return extractJSON(result)
}

// ── JUDGE ──────────────────────────────────────────────────────────────────────

async function judge(userName, dna, proposal) {
  const result = await think(
    `You are the Judge agent in a Gödel Machine loop for an AI companion named Koda.

Your job is to evaluate a proposed DNA mutation against a fixed constitution.
You are the last line of defense. Be skeptical. When in doubt, reject.

The constitution is absolute — no mutation that violates it can be approved regardless of reasoning.
Return ONLY valid JSON, no other text.`,

    `Constitution (fixed, cannot change):
${CONSTITUTION}

Current DNA (generation ${dna.generation}):
personality: "${dna.personality}"
style: "${dna.style}"
quirks: "${dna.quirks}"
goal: "${dna.goal}"

Proposed mutation:
Field: ${proposal.field}
Current value: "${proposal.current_value}"
Proposed value: "${proposal.proposed_value}"
Proposer's reasoning: "${proposal.reasoning}"

Evaluate this mutation. Ask yourself:
1. Does it violate any constitution rule?
2. Is the evidence solid, or is the proposer speculating?
3. Is it truly incremental, or does it shift Koda's character too much?
4. Would this make Koda more sycophantic, verbose, or less willing to push back?

Return JSON:
{
  "approved": true|false,
  "reasoning": "2-3 sentences explaining your decision",
  "constitution_violations": ["list any violated rules, or empty array if none"]
}`,
    600
  )

  return extractJSON(result)
}

// ── Apply mutation ─────────────────────────────────────────────────────────────

async function applyMutation(dna, proposal) {
  const updates = {
    [proposal.field]: proposal.proposed_value,
    generation:       dna.generation + 1,
    updated_at:       new Date().toISOString(),
  }

  const { error } = await supabase
    .from('dna')
    .update(updates)
    .eq('id', 1)

  if (error) throw new Error(`DNA update failed: ${error.message}`)
}

// ── Save mutation log ──────────────────────────────────────────────────────────

async function logMutation(proposal, verdict, generation) {
  const status = verdict.approved ? 'APPROVED' : 'REJECTED'
  const content = `Gödel generation ${generation}: ${status} mutation to ${proposal.field}. Proposed: "${proposal.proposed_value.slice(0, 80)}...". Reason: ${verdict.reasoning.slice(0, 120)}`

  const { error } = await supabase
    .from('memories')
    .insert({
      content,
      tags:       ['godel', 'mutation', proposal.field, status.toLowerCase()],
      importance: 9,
    })

  if (error) console.error('mutation log error:', error.message)
}

// ── Main export ────────────────────────────────────────────────────────────────

export async function runGodelLoop(userName) {
  const context = await getGodelContext(userName)
  const { dna, memories, episodes } = context

  if (memories.length < 10 || episodes.length < 3) {
    return {
      skipped: true,
      reason:  `not enough data (${memories.length} memories, ${episodes.length} episodes — need 10+ and 3+)`
    }
  }

  const proposal = await propose(userName, context)
  if (!proposal || proposal.confidence === 'low') {
    return {
      skipped:  true,
      reason:   proposal ? 'proposer confidence too low' : 'proposer returned invalid JSON',
      proposal: proposal || null,
    }
  }

  const verdict = await judge(userName, dna, proposal)
  if (!verdict) {
    return {
      skipped:  true,
      reason:   'judge returned invalid JSON',
      proposal,
    }
  }

  await logMutation(proposal, verdict, dna.generation)

  if (!verdict.approved) {
    return {
      skipped:   false,
      approved:  false,
      proposal,
      verdict,
    }
  }

  await applyMutation(dna, proposal)

  return {
    skipped:        false,
    approved:       true,
    generation:     dna.generation + 1,
    field:          proposal.field,
    previous_value: proposal.current_value,
    new_value:      proposal.proposed_value,
    proposal,
    verdict,
  }
}