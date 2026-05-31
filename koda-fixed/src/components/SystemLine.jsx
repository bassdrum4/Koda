import styles from './SystemLine.module.css'

const TYPE_CONFIG = {
  warm:       { prefix: 'warm',      color: 'green'  },
  cold:       { prefix: 'cold',      color: 'purple' },
  files:      { prefix: 'files',     color: 'blue'   },
  tool:       { prefix: 'tool',      color: 'blue'   },
  remembered: { prefix: 'mem',       color: 'green'  },
  info:       { prefix: '∙',        color: 'dim'    },
  error:      { prefix: 'error',     color: 'red'    },
}

export default function SystemLine({ event }) {
  const config = TYPE_CONFIG[event.type] || TYPE_CONFIG.info

  return (
    <div className={`${styles.line} ${styles[config.color]}`}>
      <span className={styles.prefix}>{config.prefix}</span>
      <span className={styles.text}>{event.text}</span>
    </div>
  )
}
