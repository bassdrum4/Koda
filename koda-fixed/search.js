import { parse } from 'node-html-parser'

// ── DuckDuckGo search ──────────────────────────────────────────────────────────
// Uses DDG's HTML endpoint — no API key needed, free, no daily cap.
// Rate-limits aggressively with a cooldown to avoid bans.

let lastSearchAt = 0
const COOLDOWN_MS = 1500  // min gap between searches

export async function webSearch(query, { maxResults = 5 } = {}) {
  // Enforce cooldown
  const now = Date.now()
  const wait = COOLDOWN_MS - (now - lastSearchAt)
  if (wait > 0) await new Promise(r => setTimeout(r, wait))
  lastSearchAt = Date.now()

  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`

  let res
  try {
    res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    })
  } catch (err) {
    throw new Error(`Search network error: ${err.message}`)
  }

  if (!res.ok) throw new Error(`DDG returned HTTP ${res.status}`)

  const html = await res.text()
  const root = parse(html)

  const results = root.querySelectorAll('.result__body').slice(0, maxResults).map(el => ({
    title:   el.querySelector('.result__title')?.text?.trim()   ?? '',
    url:     el.querySelector('.result__url')?.text?.trim()     ?? '',
    snippet: el.querySelector('.result__snippet')?.text?.trim() ?? '',
  })).filter(r => r.title || r.snippet)

  return results
}

// Format results as a context block for the LLM
export function formatSearchResults(query, results) {
  if (!results.length) return `No results found for: "${query}"`
  const lines = [`Web search results for: "${query}"\n`]
  for (const [i, r] of results.entries()) {
    lines.push(`[${i + 1}] ${r.title}`)
    if (r.url)     lines.push(`    ${r.url}`)
    if (r.snippet) lines.push(`    ${r.snippet}`)
    lines.push('')
  }
  return lines.join('\n').trim()
}
