import styles from './TitleBar.module.css'

export default function TitleBar({ generation, llmStatus }) {
  return (
    <div className={styles.bar}>
      <div className={styles.drag} />
      <div className={styles.left}>
        <span className={styles.logo}>koda</span>
        {generation != null && (
          <span className={styles.gen}>gen {generation}</span>
        )}
      </div>
      <div className={styles.right}>
        {llmStatus && (
          <span className={styles.status}>{llmStatus}</span>
        )}
      </div>
    </div>
  )
}
