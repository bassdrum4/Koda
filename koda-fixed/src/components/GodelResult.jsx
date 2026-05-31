import styles from './GodelResult.module.css'

export default function GodelResult({ g, compact = false }) {
  if (!g) return null

  if (g.skipped) {
    return (
      <div className={styles.skipped}>
        skipped — {g.reason}
      </div>
    )
  }

  return (
    <div className={styles.result}>
      {g.proposal && (
        <div className={styles.proposal}>
          {!compact && (
            <div className={styles.proposalHeader}>
              proposal
              <span className={styles.badge}>{g.proposal.field}</span>
              <span className={`${styles.badge} ${styles[g.proposal.confidence]}`}>
                {g.proposal.confidence}
              </span>
            </div>
          )}

          <div className={styles.diffBlock}>
            <div className={styles.diffRow}>
              <span className={styles.diffLabel}>was</span>
              <span className={styles.diffOld}>{g.proposal.current_value}</span>
            </div>
            <div className={styles.diffRow}>
              <span className={styles.diffLabel}>now</span>
              <span className={`${styles.diffNew} ${g.approved ? styles.approved : styles.rejected}`}>
                {g.proposal.proposed_value}
              </span>
            </div>
          </div>

          {!compact && g.proposal.reasoning && (
            <div className={styles.reasoning}>{g.proposal.reasoning}</div>
          )}
        </div>
      )}

      {g.verdict && (
        <div className={`${styles.verdict} ${g.approved ? styles.verdictApproved : styles.verdictRejected}`}>
          <span className={styles.verdictLabel}>
            {g.approved ? '✓ approved' : '✗ rejected'}
          </span>
          {!compact && (
            <span className={styles.verdictReason}>{g.verdict.reasoning}</span>
          )}
          {g.verdict.constitution_violations?.length > 0 && (
            <div className={styles.violations}>
              {g.verdict.constitution_violations.map((v, i) => (
                <div key={i} className={styles.violation}>— {v}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {g.approved && (
        <div className={styles.applied}>
          generation {g.generation} · {g.field} mutated
        </div>
      )}
    </div>
  )
}
