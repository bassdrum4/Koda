import styles from './Sidebar.module.css'

const ITEMS = [
  { id: 'memory',  label: 'memory',  icon: '◈' },
  { id: 'status',  label: 'status',  icon: '◉' },
  { id: 'dream',   label: 'dream',   icon: '✦' },
  { id: 'godel',   label: 'gödel',   icon: '∞' },
]

export default function Sidebar({ activePanel, onPanel }) {
  return (
    <nav className={styles.sidebar}>
      <ul className={styles.list}>
        {ITEMS.map(item => (
          <li key={item.id}>
            <button
              className={`${styles.item} ${activePanel === item.id ? styles.active : ''}`}
              onClick={() => onPanel(item.id)}
              title={`/${item.id}`}
            >
              <span className={styles.icon}>{item.icon}</span>
              <span className={styles.label}>{item.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
