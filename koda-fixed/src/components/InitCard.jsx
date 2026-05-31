import styles from './InitCard.module.css'

export default function InitCard({ data }) {
  const { dna, stats, fileStats, insights } = data

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <span className={styles.logo}>koda</span>
        <span className={styles.version}>companion</span>
        <span className={styles.gen}>gen {dna?.generation ?? 0}</span>
      </div>

      <div className={styles.stats}>
        <StatItem label="messages" value={stats?.messages ?? 0} />
        <StatItem label="memories" value={stats?.memories ?? 0} />
        <StatItem label="episodes" value={stats?.episodes ?? 0} />
        {fileStats?.total > 0 && (
          <StatItem label="files" value={fileStats.total} />
        )}
      </div>

      {insights?.length > 0 && (
        <div className={styles.insights}>
          <div className={styles.insightsHeader}>✦ while you were away</div>
          {insights.map((insight, i) => (
            <div key={i} className={styles.insight}>
              ↳ {insight.content}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function StatItem({ label, value }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statValue}>{value}</span>
      <span className={styles.statLabel}>{label}</span>
    </div>
  )
}
