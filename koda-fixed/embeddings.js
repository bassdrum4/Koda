// Free embeddings via Hugging Face Inference API
// Model: all-MiniLM-L6-v2 — 384 dimensions, fast, great quality for retrieval
// HF free tier is plenty for personal use. Get a token at huggingface.co/settings/tokens

const HF_MODEL = 'sentence-transformers/all-MiniLM-L6-v2'
const HF_URL   = `https://router.huggingface.co/hf-inference/models/${HF_MODEL}/pipeline/feature-extraction`

// In-memory cache so repeated phrases don't burn API calls
const cache = new Map()

export async function embed(text) {
  const key = text.trim().toLowerCase()
  if (cache.has(key)) return cache.get(key)

  const res = await fetch(HF_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.HF_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      inputs: text,
      options: { wait_for_model: true }
    })
  })

  if (!res.ok) {
    // HF occasionally rate-limits or the model is loading
    // Return null — callers handle this gracefully
    console.error(`Embedding failed: ${res.status} ${res.statusText}`)
    return null
  }

  const data = await res.json()

  // HF returns either a flat array or a nested array depending on the model
  // all-MiniLM returns a flat array of 384 floats
  const vector = Array.isArray(data[0]) ? data[0] : data

  cache.set(key, vector)
  return vector
}

// Embed multiple texts in parallel, respecting a concurrency limit
// so we don't hammer the API with 20 simultaneous requests
export async function embedBatch(texts, concurrency = 3) {
  const results = []
  for (let i = 0; i < texts.length; i += concurrency) {
    const batch = texts.slice(i, i + concurrency)
    const vectors = await Promise.all(batch.map(t => embed(t)))
    results.push(...vectors)
  }
  return results
}
