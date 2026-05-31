import { useState, useRef, useEffect, useCallback } from 'react'
import MessageBubble from './MessageBubble.jsx'
import SystemLine from './SystemLine.jsx'
import InitCard from './InitCard.jsx'
import Panel from './Panel.jsx'
import styles from './ChatWindow.module.css'

export default function ChatWindow({
  messages,
  systemEvents,
  sending,
  loading,
  initError,
  onSend,
  panelData,
  panelLoading,
  activePanel,
  onClosePanel,
  onSlash,
}) {
  const [input, setInput] = useState('')
  const bottomRef = useRef(null)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  // Scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, systemEvents])

  // Focus input on mount
  useEffect(() => {
    if (!loading) inputRef.current?.focus()
  }, [loading])

  const handleKeyDown = useCallback((e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (input.trim() && !sending) {
        onSend(input.trim())
        setInput('')
      }
    }
  }, [input, sending, onSend])

  const handleSlashInput = useCallback((text) => {
    if (!text.startsWith('/')) return false
    const [cmd, ...rest] = text.slice(1).trim().split(/\s+/)
    const known = ['memory', 'status', 'dream', 'godel', 'model']
    if (known.includes(cmd.toLowerCase())) {
      onSlash(cmd.toLowerCase(), rest.join(' '))
      return true
    }
    return false
  }, [onSlash])

  const submit = useCallback(() => {
    const text = input.trim()
    if (!text || sending) return
    setInput('')
    if (handleSlashInput(text)) return
    onSend(text)
  }, [input, sending, onSend, handleSlashInput])

  return (
    <div className={styles.window}>
      {/* Main chat area */}
      <div className={styles.messages} ref={listRef}>
        {loading && (
          <div className={styles.loading}>
            <span className={styles.loadingDot} />
            <span className={styles.loadingText}>loading...</span>
          </div>
        )}

        {initError && (
          <div className={styles.error}>
            <span className={styles.errorIcon}>✗</span>
            {initError}
          </div>
        )}

        {messages.map(msg => {
          if (msg.role === 'system-init') {
            return <InitCard key={msg.id} data={msg} />
          }
          return <MessageBubble key={msg.id} message={msg} />
        })}

        {/* Live system events for current turn */}
        {systemEvents.length > 0 && (
          <div className={styles.events}>
            {systemEvents.map(ev => (
              <SystemLine key={ev.id} event={ev} />
            ))}
          </div>
        )}

        {sending && (
          <div className={styles.thinking}>
            <span className={styles.thinkingDots}>
              <span /><span /><span />
            </span>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Panel overlay (memory/status/dream/godel) */}
      {activePanel && (
        <Panel
          panel={activePanel}
          data={panelData}
          loading={panelLoading}
          onClose={onClosePanel}
          onSlash={onSlash}
        />
      )}

      {/* Input */}
      <div className={styles.inputRow}>
        <div className={styles.inputWrap}>
          <textarea
            ref={inputRef}
            className={styles.input}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={sending ? '...' : 'say something'}
            rows={1}
            disabled={loading || !!initError}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
          />
          <button
            className={styles.sendBtn}
            onClick={submit}
            disabled={!input.trim() || sending || loading}
            aria-label="Send"
          >
            ↵
          </button>
        </div>

        <div className={styles.hints}>
          <span>/memory</span>
          <span>/dream</span>
          <span>/godel</span>
          <span>/status</span>
        </div>
      </div>
    </div>
  )
}
