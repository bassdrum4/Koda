import styles from './MessageBubble.module.css'

export default function MessageBubble({ message }) {
  const { role, content } = message

  if (role === 'error') {
    return (
      <div className={styles.errorRow}>
        <span className={styles.errorIcon}>✗</span>
        <span className={styles.errorText}>{content}</span>
      </div>
    )
  }

  const isUser = role === 'user'

  return (
    <div className={`${styles.row} ${isUser ? styles.userRow : styles.assistantRow}`}>
      <div className={styles.label}>
        {isUser ? 'you' : 'koda'}
      </div>
      <div className={`${styles.bubble} ${isUser ? styles.userBubble : styles.assistantBubble}`}>
        <MessageContent content={content} />
      </div>
    </div>
  )
}

// Renders content with basic markdown-like formatting for code blocks
function MessageContent({ content }) {
  if (!content) return null

  // Split on code fences
  const parts = content.split(/(```[\s\S]*?```)/g)

  return (
    <div className={styles.content}>
      {parts.map((part, i) => {
        if (part.startsWith('```')) {
          const lines = part.slice(3).split('\n')
          const lang = lines[0].trim()
          const code = lines.slice(1).join('\n').replace(/```$/, '').trimEnd()
          return (
            <pre key={i} className={styles.codeBlock}>
              {lang && <span className={styles.codeLang}>{lang}</span>}
              <code>{code}</code>
            </pre>
          )
        }

        // Inline: bold, code
        return (
          <span key={i}>
            {renderInline(part)}
          </span>
        )
      })}
    </div>
  )
}

function renderInline(text) {
  // Split on `code` and **bold**
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
  return tokens.map((tok, i) => {
    if (tok.startsWith('`') && tok.endsWith('`')) {
      return <code key={i} className={styles.inlineCode}>{tok.slice(1, -1)}</code>
    }
    if (tok.startsWith('**') && tok.endsWith('**')) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>
    }
    // Preserve newlines
    return tok.split('\n').map((line, j, arr) => (
      <span key={`${i}-${j}`}>
        {line}
        {j < arr.length - 1 && <br />}
      </span>
    ))
  })
}
