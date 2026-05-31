import { useState } from 'react'
import styles from './Panel.module.css'
import GodelResult from './GodelResult.jsx'

export default function Panel({ panel, data, loading, onClose, onSlash }) {
  return (
    <div className={styles.overlay}>
      <div className={styles.panel}>
        <div className={styles.header}>
          <span className={styles.title}>/{panel}</span>
          <button className={styles.close} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className={styles.body}>
          {loading && (
            <div className={styles.loading}>
              <span className={styles.dot} /><span className={styles.dot} /><span className={styles.dot} />
            </div>
          )}

          {!loading && data?.error && (
            <div className={styles.error}>{data.error}</div>
          )}

          {!loading && data && !data.error && (
            <PanelContent panel={panel} data={data} onSlash={onSlash} />
          )}
        </div>
      </div>
    </div>
  )
}

function PanelContent({ panel, data, onSlash }) {
  if (panel === 'memory') return <MemoryPanel data={data} onSlash={onSlash} />
  if (panel === 'status') return <StatusPanel data={data} />
  if (panel === 'dream')  return <DreamPanel  data={data} />
  if (panel === 'godel')  return <GodelPanel  data={data} />
  return null
}

// ── Memory panel ───────────────────────────────────────────────────────────────
function MemoryPanel({ data, onSlash }) {
  const { memories, query } = data

  function memoryAge(createdAt) {
    if (!createdAt) return null
    const days = Math.floor((Date.now() - new Date(createdAt)) / 86400000)
    if (days === 0) return 'today'
    if (days === 1) return 'yesterday'
    if (days < 7) return `${days}d ago`
    if (days < 30) return `${Math.floor(days / 7)}w ago`
    return `${Math.floor(days / 30)}mo ago`
  }

  return (
    <div className={styles.memoryPanel}>
      <SearchBar
        placeholder="search memories..."
        onSearch={(q) => onSlash('memory', q)}
      />
      {query && <div className={styles.searchQuery}>results for: "{query}"</div>}

      {!memories?.length && (
        <div className={styles.empty}>no memories yet</div>
      )}

      {memories?.map((m, i) => {
        const age = memoryAge(m.created_at)
        return (
          <div key={i} className={styles.memoryItem}>
            <div className={styles.memoryMeta}>
              <span className={styles.memoryImp}>{m.importance}/10</span>
              {age && <span className={styles.memoryAge}>{age}</span>}
              {m.tags?.length > 0 && (
                <span className={styles.memoryTags}>{m.tags.join(', ')}</span>
              )}
            </div>
            <div className={styles.memoryContent}>{m.content}</div>
          </div>
        )
      })}
    </div>
  )
}

// ── Status panel ───────────────────────────────────────────────────────────────
function StatusPanel({ data }) {
  const { cur, stats } = data
  return (
    <div className={styles.statusPanel}>
      <Row label="provider"  value={cur?.name} />
      <Row label="model"     value={cur?.model} />
      <Row label="mode"      value={cur?.mode} />
      <div className={styles.divider} />
      <Row label="messages"  value={stats?.messages} />
      <Row label="memories"  value={stats?.memories} />
      <Row label="episodes"  value={stats?.episodes} />
    </div>
  )
}

function Row({ label, value }) {
  return (
    <div className={styles.statusRow}>
      <span className={styles.statusLabel}>{label}</span>
      <span className={styles.statusValue}>{value ?? '—'}</span>
    </div>
  )
}

// ── Dream panel ────────────────────────────────────────────────────────────────
function DreamPanel({ data }) {
  if (data.skipped) {
    return <div className={styles.dimNote}>skipped — {data.reason}</div>
  }

  const { result, episodeData, statsBefore, statsAfter } = data
  const net = (statsAfter?.memories ?? 0) - (statsBefore?.memories ?? 0)

  return (
    <div className={styles.dreamPanel}>
      {episodeData && (
        <div className={styles.episode}>
          <div className={styles.episodeLabel}>episode</div>
          <div className={styles.episodeSummary}>{episodeData.summary}</div>
          {episodeData.topics?.length > 0 && (
            <div className={styles.episodeTopics}>
              {episodeData.topics.map((t, i) => (
                <span key={i} className={styles.tag}>{t}</span>
              ))}
            </div>
          )}
        </div>
      )}

      {result?.consolidation && (
        <div className={styles.section}>
          <div className={styles.sectionLabel}>memories</div>
          <div className={styles.memDelta}>
            {statsBefore?.memories} → {statsAfter?.memories}
            <span className={net >= 0 ? styles.netPos : styles.netNeg}>
              ({net >= 0 ? '+' : ''}{net})
            </span>
          </div>
          <div className={styles.dimNote}>
            {['merged', 'removed', 'clarified']
              .filter(k => result.consolidation[k] > 0)
              .map(k => `${result.consolidation[k]} ${k}`)
              .join(', ') || 'already clean'}
          </div>
        </div>
      )}

      {result?.insights?.length > 0 && (
        <div className={styles.section}>
          <div className={styles.sectionLabel}>insights</div>
          {result.insights.map((ins, i) => (
            <div key={i} className={styles.insight}>↳ {ins.content}</div>
          ))}
        </div>
      )}

      {result?.godel && (
        <div className={styles.section}>
          <div className={styles.sectionLabel}>gödel</div>
          <GodelResult g={result.godel} compact />
        </div>
      )}

      {result?.errors?.length > 0 && (
        <div className={styles.section}>
          {result.errors.map((e, i) => (
            <div key={i} className={styles.errorNote}>{e}</div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Gödel panel ────────────────────────────────────────────────────────────────
function GodelPanel({ data }) {
  return <GodelResult g={data} compact={false} />
}

// ── Search bar helper ──────────────────────────────────────────────────────────
function SearchBar({ placeholder, onSearch }) {
  const [val, setVal] = useState('')

  return (
    <div className={styles.searchBar}>
      <input
        className={styles.searchInput}
        value={val}
        onChange={e => setVal(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { onSearch(val); setVal('') } }}
        placeholder={placeholder}
        spellCheck={false}
      />
    </div>
  )
}

