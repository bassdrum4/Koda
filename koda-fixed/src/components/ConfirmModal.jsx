import styles from './ConfirmModal.module.css'

const TYPE_LABELS = {
  run_command: { verb: 'run command',   color: 'amber' },
  write_file:  { verb: 'write file',    color: 'amber' },
  append_file: { verb: 'append to file', color: 'amber' },
}

export default function ConfirmModal({ request, onConfirm }) {
  const config = TYPE_LABELS[request.type] || { verb: request.type, color: 'amber' }

  return (
    <div className={styles.backdrop}>
      <div className={styles.modal}>
        <div className={styles.header}>
          <span className={`${styles.verb} ${styles[config.color]}`}>
            {config.verb}
          </span>
        </div>

        <div className={styles.detail}>{request.detail}</div>

        {request.reason && (
          <div className={styles.reason}>
            <span className={styles.reasonLabel}>reason</span>
            {request.reason}
          </div>
        )}

        {request.preview && (
          <pre className={styles.preview}>{request.preview}</pre>
        )}

        <div className={styles.actions}>
          <button
            className={`${styles.btn} ${styles.deny}`}
            onClick={() => onConfirm(false)}
            autoFocus
          >
            deny
          </button>
          <button
            className={`${styles.btn} ${styles.allow}`}
            onClick={() => onConfirm(true)}
          >
            allow
          </button>
        </div>
      </div>
    </div>
  )
}
