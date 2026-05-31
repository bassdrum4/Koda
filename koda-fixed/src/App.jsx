import { useState, useEffect, useCallback, useRef } from 'react'
import TitleBar from './components/TitleBar.jsx'
import Sidebar from './components/Sidebar.jsx'
import ChatWindow from './components/ChatWindow.jsx'
import ConfirmModal from './components/ConfirmModal.jsx'
import styles from './App.module.css'

export default function App() {
  // ── Init state ───────────────────────────────────────────────────────────────
  const [initData, setInitData] = useState(null)
  const [initError, setInitError] = useState(null)
  const [loading, setLoading] = useState(true)

  // ── Messages ─────────────────────────────────────────────────────────────────
  const [messages, setMessages] = useState([])

  // ── System events (warm/cold/files/tool/remembered) ──────────────────────────
  const [systemEvents, setSystemEvents] = useState([])
  const addSystemEvent = useCallback((ev) => {
    setSystemEvents(prev => [...prev, { ...ev, id: Date.now() + Math.random() }])
  }, [])

  // ── Sidebar panel ─────────────────────────────────────────────────────────────
  const [panel, setPanel] = useState(null) // null | 'memory' | 'status' | 'godel'
  const [panelData, setPanelData] = useState(null)
  const [panelLoading, setPanelLoading] = useState(false)

  // ── Tool confirmation ─────────────────────────────────────────────────────────
  const [confirmRequest, setConfirmRequest] = useState(null)

  // ── Sending state ─────────────────────────────────────────────────────────────
  const [sending, setSending] = useState(false)

  // ── Insights from last session ────────────────────────────────────────────────
  const [insights, setInsights] = useState([])

  // ── Init on mount ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const api = window.koda
    if (!api) {
      setInitError('Koda API not available — are you running in Electron?')
      setLoading(false)
      return
    }

    // Listen for system events from main process
    api.on('system', (ev) => addSystemEvent(ev))

    // Tool confirmation requests
    api.on('tool:confirm', (req) => setConfirmRequest(req))

    // App closing — trigger autodream then let main process exit
    api.on('app:closing', async () => {
      addSystemEvent({ type: 'info', text: 'saving session...' })
      await api.exit()
    })

    api.init().then(data => {
      if (!data.ok) {
        setInitError(data.error)
      } else {
        setInitData(data)
        if (data.insights?.length) setInsights(data.insights)

        // Show startup stats as a system message
        const { stats, dna, fileStats } = data
        setMessages([{
          id: 'init',
          role: 'system-init',
          dna,
          stats,
          fileStats,
          insights: data.insights,
        }])
      }
      setLoading(false)
    })
  }, [])

  // ── Send message ──────────────────────────────────────────────────────────────
  const sendMessage = useCallback(async (text) => {
    if (!text.trim() || sending) return

    // Clear system events from previous turn
    setSystemEvents([])

    // Append user message immediately
    const userMsg = { id: Date.now(), role: 'user', content: text }
    setMessages(prev => [...prev, userMsg])
    setSending(true)

    const res = await window.koda.send(text)
    setSending(false)

    if (res.ok) {
      setMessages(prev => [...prev, {
        id: Date.now() + 1,
        role: 'assistant',
        content: res.reply,
      }])
    } else {
      setMessages(prev => [...prev, {
        id: Date.now() + 1,
        role: 'error',
        content: res.error || 'Unknown error',
      }])
    }
  }, [sending])

  // ── Slash commands ─────────────────────────────────────────────────────────────
  const runSlash = useCallback(async (cmd, arg = '') => {
    setPanelLoading(true)
    setPanel(cmd)
    const res = await window.koda.slash(cmd, arg)
    setPanelData(res.ok ? res.data : { error: res.error })
    setPanelLoading(false)
  }, [])

  // ── Tool confirm handler ───────────────────────────────────────────────────────
  const handleConfirm = useCallback((id, approved) => {
    window.koda.confirmResponse(id, approved)
    setConfirmRequest(null)
  }, [])

  // ── Render ────────────────────────────────────────────────────────────────────
  return (
    <div className={styles.app}>
      <TitleBar
        generation={initData?.dna?.generation}
        llmStatus={initData?.llmStatus}
      />

      <div className={styles.body}>
        <Sidebar
          activePanel={panel}
          onPanel={(p) => { if (panel === p) setPanel(null); else runSlash(p) }}
          onModelSwitch={(arg) => runSlash('model', arg)}
        />

        <ChatWindow
          messages={messages}
          systemEvents={systemEvents}
          sending={sending}
          loading={loading}
          initError={initError}
          onSend={sendMessage}
          panelData={panelData}
          panelLoading={panelLoading}
          activePanel={panel}
          onClosePanel={() => setPanel(null)}
          onSlash={runSlash}
        />
      </div>

      {confirmRequest && (
        <ConfirmModal
          request={confirmRequest}
          onConfirm={(approved) => handleConfirm(confirmRequest.id, approved)}
        />
      )}
    </div>
  )
}
