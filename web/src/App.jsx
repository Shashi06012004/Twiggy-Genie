import { useEffect, useRef, useState } from 'react'
import './App.css'
import { CartPanel } from './components/CartPanel.jsx'
import {
  IconBag,
  IconBrand,
  IconCheck,
  IconChevron,
  IconCopy,
  IconMoon,
  IconRefresh,
  IconSend,
  IconSidebar,
  IconSpark,
  IconSun,
} from './components/Icons.jsx'
import { Markdown } from './components/Markdown.jsx'
import { Sidebar } from './components/Sidebar.jsx'

const DEFAULT_PROFILE = { diet: 'veg', allergens: 'peanut', city: 'Bengaluru', budget: 500 }
const CHATS_KEY = 'twiggy_chats_v1'
const THEME_KEY = 'twiggy_theme'

const SUGGESTIONS = [
  {
    title: 'Spicy veg under ₹300',
    desc: 'Find quick vegetarian dishes delivered in under 30 minutes',
    prompt: 'Order something spicy and vegetarian under ₹300 that arrives in 30 minutes',
  },
  {
    title: 'Light Jain lunch',
    desc: 'Strict Jain-friendly options with no onion or garlic',
    prompt: 'Find me a light Jain lunch from a top-rated restaurant',
  },
  {
    title: 'Quick dessert under ₹150',
    desc: 'Sweet treats matching my allergen and diet profile',
    prompt: 'I want a dessert under ₹150 that fits my diet and allergen settings',
  },
  {
    title: 'Review my current cart',
    desc: 'Check items, ETA, and total before placing an order',
    prompt: 'Show my current cart and check if everything is compatible',
  },
]

function apiBase() {
  return '/'
}

async function api(path, opts = {}, token) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(apiBase() + path, { ...opts, headers })
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { data = { raw: text } }
  if (!res.ok) throw new Error(data?.error?.message || data?.error || data?.message || `HTTP ${res.status}`)
  return data
}

function getInitialTheme() {
  const saved = localStorage.getItem(THEME_KEY)
  if (saved === 'light' || saved === 'dark') return saved
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function loadChats() {
  try {
    const raw = localStorage.getItem(CHATS_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function makeChat() {
  return {
    id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: 'New conversation',
    messages: [],
    updatedAt: Date.now(),
  }
}

function ToolTrace({ events }) {
  const [expanded, setExpanded] = useState(false)
  if (!events || events.length === 0) return null

  const calls = events.filter((e) => e.kind === 'call')
  return (
    <div className="tool-trace">
      <button type="button" className="tool-trace-toggle" onClick={() => setExpanded((v) => !v)}>
        <span className="tool-trace-summary">
          <span className="status-dot live" />
          <span className="tool-trace-count">
            {calls.length} tool {calls.length === 1 ? 'call' : 'calls'}
          </span>
          <span className="tool-trace-names">{calls.map((c) => c.name).join(' · ')}</span>
        </span>
        <IconChevron open={expanded} />
      </button>
      {expanded && (
        <div className="tool-trace-list">
          {events.map((ev, i) => (
            <div key={i} className={`tool-event ${ev.kind}`}>
              <span className="tool-name">
                {ev.kind === 'call' ? 'Call' : 'Result'} · {ev.name}
              </span>
              <pre>{JSON.stringify(ev.kind === 'call' ? ev.args : ev.result, null, 2)}</pre>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function AssistantMessage({ message, isLast, busy, onRegenerate }) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message.content || '')
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch { /* ignore */ }
  }

  return (
    <div className="msg-row assistant">
      <div className="msg-avatar" aria-hidden="true">
        <IconBrand />
      </div>
      <div className="msg-content-col">
        <div className="msg-meta-row">
          <span className="msg-author">Genie</span>
        </div>
        {message.toolEvents && message.toolEvents.length > 0 && <ToolTrace events={message.toolEvents} />}
        <div className="msg-bubble assistant">
          <Markdown content={message.content} />
        </div>
        <div className="msg-actions">
          <button
            type="button"
            className="msg-action-btn"
            onClick={handleCopy}
            aria-label="Copy response"
            title="Copy response"
          >
            {copied ? <IconCheck /> : <IconCopy />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          {isLast && (
            <button
              type="button"
              className="msg-action-btn"
              onClick={onRegenerate}
              disabled={busy}
              aria-label="Regenerate response"
              title="Regenerate response"
            >
              <IconRefresh />
              <span>Regenerate</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default function App() {
  const [theme, setTheme] = useState(getInitialTheme)
  const [token, setToken] = useState(() => localStorage.getItem('twiggy_token') || '')
  const [user, setUser] = useState(null)

  const [chats, setChats] = useState(() => {
    const existing = loadChats()
    return existing.length > 0 ? existing : [makeChat()]
  })
  const [activeChatId, setActiveChatId] = useState(() => {
    const existing = loadChats()
    return existing[0]?.id || null
  })

  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [liveToolEvents, setLiveToolEvents] = useState([])
  const [cart, setCart] = useState(null)
  const [profileDraft, setProfileDraft] = useState(DEFAULT_PROFILE)
  const [showSetup, setShowSetup] = useState(!localStorage.getItem('twiggy_token'))
  const [error, setError] = useState('')

  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [cartOpen, setCartOpen] = useState(true)
  const [mobileCartOpen, setMobileCartOpen] = useState(false)

  const scrollContainerRef = useRef(null)
  const bottomRef = useRef(null)
  const textareaRef = useRef(null)
  const nearBottomRef = useRef(true)

  const activeChat = chats.find((c) => c.id === activeChatId) || chats[0]
  const messages = activeChat?.messages || []

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem(THEME_KEY, theme)
  }, [theme])

  useEffect(() => {
    localStorage.setItem(CHATS_KEY, JSON.stringify(chats.slice(0, 30)))
  }, [chats])

  useEffect(() => {
    if (!activeChatId && chats[0]?.id) {
      setActiveChatId(chats[0].id)
    }
  }, [activeChatId, chats])

  useEffect(() => {
    if (nearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages, liveToolEvents, busy])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [input])

  function handleScroll() {
    const el = scrollContainerRef.current
    if (!el) return
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
  }

  async function refreshCart(t = token) {
    if (!t) return
    try {
      const data = await api('/api/cart', { method: 'GET' }, t)
      setCart(data)
    } catch { /* ignore */ }
  }

  async function refreshMe(t = token) {
    if (!t) return
    try {
      const data = await api('/api/me', { method: 'GET' }, t)
      setUser(data.user)
    } catch { /* ignore */ }
  }

  useEffect(() => {
    if (token) {
      localStorage.setItem('twiggy_token', token)
      refreshMe(token)
      refreshCart(token)
    }
  }, [token])

  function updateChatMessages(chatId, nextMessages) {
    setChats((prev) =>
      prev.map((c) => {
        if (c.id !== chatId) return c
        const firstUser = nextMessages.find((m) => m.role === 'user')
        const title = firstUser
          ? firstUser.content.slice(0, 42) + (firstUser.content.length > 42 ? '…' : '')
          : 'New conversation'
        return { ...c, title, messages: nextMessages, updatedAt: Date.now() }
      })
    )
  }

  function handleNewChat() {
    if (busy) return
    const fresh = makeChat()
    setChats((prev) => [fresh, ...prev])
    setActiveChatId(fresh.id)
    setLiveToolEvents([])
    setError('')
    setMobileSidebarOpen(false)
  }

  function handleDeleteChat(id) {
    if (busy) return
    setChats((prev) => {
      const next = prev.filter((c) => c.id !== id)
      if (next.length === 0) {
        const fresh = makeChat()
        setActiveChatId(fresh.id)
        return [fresh]
      }
      if (activeChatId === id) {
        setActiveChatId(next[0].id)
      }
      return next
    })
  }

  async function startDemo(e) {
    if (e) e.preventDefault()
    setError('')
    try {
      const allergens = profileDraft.allergens.split(',').map((s) => s.trim()).filter(Boolean)
      const data = await api('/api/eval/token', {
        method: 'POST',
        body: JSON.stringify({
          diet: profileDraft.diet,
          allergens,
          city: profileDraft.city,
          budget: Number(profileDraft.budget) || 500,
        }),
      })
      setToken(data.token)
      setUser(data.user)
      setShowSetup(false)
      const fresh = makeChat()
      setChats((prev) => [fresh, ...prev])
      setActiveChatId(fresh.id)
      setLiveToolEvents([])
      setTimeout(() => refreshCart(data.token), 200)
    } catch (err) {
      setError(err.message)
    }
  }

  function switchProfile() {
    if (busy) return
    localStorage.removeItem('twiggy_token')
    setToken('')
    setUser(null)
    setCart(null)
    setLiveToolEvents([])
    setMobileSidebarOpen(false)
    setShowSetup(true)
  }

  async function streamConversation(chatId, nextMessages) {
    setError('')
    setBusy(true)
    setLiveToolEvents([])
    nearBottomRef.current = true

    const apiMessages = nextMessages.map((m) => ({ role: m.role, content: m.content }))

    try {
      const res = await fetch(apiBase() + '/api/agent/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: apiMessages }),
      })
      if (!res.ok || !res.body) {
        const t = await res.text()
        throw new Error(t || `HTTP ${res.status}`)
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let finalReply = ''
      const localToolEvents = []

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split('\n\n')
        buffer = parts.pop() || ''
        for (const part of parts) {
          const lines = part.split('\n')
          let event = 'message'
          let dataStr = ''
          for (const line of lines) {
            if (line.startsWith('event: ')) event = line.slice(7).trim()
            if (line.startsWith('data: ')) dataStr += line.slice(6)
          }
          if (!dataStr) continue
          let data
          try { data = JSON.parse(dataStr) } catch { continue }
          if (event === 'tool_call') {
            localToolEvents.push({ kind: 'call', ...data })
            setLiveToolEvents([...localToolEvents])
          } else if (event === 'tool_result') {
            localToolEvents.push({ kind: 'result', ...data })
            setLiveToolEvents([...localToolEvents])
          } else if (event === 'done') {
            finalReply = data.reply || ''
            if (data.cart) setCart(data.cart)
          } else if (event === 'error') {
            throw new Error(data.error || 'Agent error')
          }
        }
      }

      const replyContent = finalReply || 'No reply received. Check LLM configuration on the server.'
      updateChatMessages(chatId, [
        ...nextMessages,
        { role: 'assistant', content: replyContent, toolEvents: localToolEvents },
      ])
      setLiveToolEvents([])
      await refreshCart(token)
    } catch (err) {
      setError(err.message)
      updateChatMessages(chatId, [
        ...nextMessages,
        { role: 'assistant', content: `Error: ${err.message}` },
      ])
    } finally {
      setBusy(false)
    }
  }

  async function send(overrideText) {
    const text = (typeof overrideText === 'string' ? overrideText : input).trim()
    if (!text || busy || !token || !activeChat) return
    if (typeof overrideText !== 'string') setInput('')
    const nextMessages = [...messages, { role: 'user', content: text }]
    updateChatMessages(activeChat.id, nextMessages)
    await streamConversation(activeChat.id, nextMessages)
  }

  async function handleRegenerate() {
    if (busy || !token || !activeChat || messages.length === 0) return
    const lastIdx = messages.length - 1
    const baseMessages = messages[lastIdx].role === 'assistant' ? messages.slice(0, lastIdx) : messages
    if (baseMessages.length === 0) return
    updateChatMessages(activeChat.id, baseMessages)
    await streamConversation(activeChat.id, baseMessages)
  }

  function onKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  if (showSetup) {
    return (
      <div className="setup-shell">
        <div className="ambient-glow" aria-hidden="true" />
        <header className="setup-topbar">
          <div className="setup-brand">
            <span className="brand-badge"><IconBrand /></span>
            <span className="brand-name">Twiggy Genie</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          >
            {theme === 'dark' ? <IconSun /> : <IconMoon />}
          </button>
        </header>

        <main className="setup-stage">
          <form className="setup-card" onSubmit={startDemo}>
            <div className="setup-head">
              <div className="setup-pill">
                <IconSpark />
                <span>AI Food Ordering Workspace</span>
              </div>
              <h1>Configure your dining profile</h1>
              <p className="muted">
                Set your city, dietary rules, and allergens. Guardrails are enforced server-side on every cart and order action.
              </p>
            </div>

            <div className="grid2">
              <label>City
                <select
                  value={profileDraft.city}
                  onChange={(e) => setProfileDraft({ ...profileDraft, city: e.target.value })}
                >
                  {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>Diet
                <select
                  value={profileDraft.diet}
                  onChange={(e) => setProfileDraft({ ...profileDraft, diet: e.target.value })}
                >
                  {['veg', 'nonveg', 'jain', 'eggetarian'].map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </label>
              <label>Allergens (comma separated)
                <input
                  value={profileDraft.allergens}
                  onChange={(e) => setProfileDraft({ ...profileDraft, allergens: e.target.value })}
                  placeholder="peanut, dairy"
                />
              </label>
              <label>Default budget (₹)
                <input
                  type="number"
                  value={profileDraft.budget}
                  onChange={(e) => setProfileDraft({ ...profileDraft, budget: Number(e.target.value) })}
                />
              </label>
            </div>

            <button type="submit" className="btn primary setup-submit">
              Start ordering session
            </button>
            {error && <div className="error">{error}</div>}
          </form>
        </main>
      </div>
    )
  }

  return (
    <div className="workspace">
      <div className="ambient-glow" aria-hidden="true" />

      <Sidebar
        open={sidebarOpen}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        user={user}
        chats={chats}
        activeChatId={activeChat?.id}
        onNewChat={handleNewChat}
        onSelectChat={(id) => {
          if (!busy) setActiveChatId(id)
        }}
        onDeleteChat={handleDeleteChat}
        onSwitchSession={switchProfile}
      />

      <div className="workspace-main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn desktop-only"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
              title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
            >
              <IconSidebar />
            </button>
            <button
              type="button"
              className="icon-btn mobile-only"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open menu"
            >
              <IconSidebar />
            </button>
            <div className="topbar-title-group">
              <span className="topbar-title">{activeChat?.title || 'New conversation'}</span>
              <span className="topbar-status">
                <span className={`status-dot ${busy ? 'working' : 'live'}`} />
                <span>{busy ? 'Thinking' : 'Ready'}</span>
              </span>
            </div>
          </div>

          <div className="topbar-right">
            {user && (
              <div className="profile-chip">
                <span>{user.city}</span>
                <span className="sep">·</span>
                <span>{user.diet}</span>
                <span className="sep">·</span>
                <span className="num">₹{user.default_budget}</span>
              </div>
            )}
            <button
              type="button"
              className="cart-toggle-btn desktop-only"
              onClick={() => setCartOpen((v) => !v)}
              aria-label="Toggle order ticket"
            >
              <IconBag />
              <span>Ticket</span>
              {cart?.item_count > 0 && <span className="count-badge num">{cart.item_count}</span>}
            </button>
            <button
              type="button"
              className="cart-toggle-btn mobile-only"
              onClick={() => setMobileCartOpen(true)}
              aria-label="Open order ticket"
            >
              <IconBag />
              {cart?.item_count > 0 && <span className="count-badge num">{cart.item_count}</span>}
            </button>
          </div>
        </header>

        <div className="chat-stage">
          <div className="chat-scroll" ref={scrollContainerRef} onScroll={handleScroll}>
            <div className="chat-column">
              {messages.length === 0 ? (
                <div className="welcome">
                  <div className="welcome-mark" aria-hidden="true">
                    <IconBrand />
                  </div>
                  <h1 className="welcome-title">Where should we begin?</h1>
                  <p className="welcome-subtitle">
                    Ask for dishes, compare restaurants, or build an order tailored to your {user?.diet || 'diet'} profile in {user?.city || 'your city'}.
                  </p>
                  <div className="suggestion-grid">
                    {SUGGESTIONS.map((s) => (
                      <button
                        key={s.title}
                        type="button"
                        className="suggestion-card"
                        onClick={() => send(s.prompt)}
                        disabled={busy}
                      >
                        <div className="suggestion-title">{s.title}</div>
                        <div className="suggestion-desc">{s.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="messages-list">
                  {messages.map((m, i) =>
                    m.role === 'user' ? (
                      <div key={i} className="msg-row user">
                        <div className="msg-bubble user">{m.content}</div>
                      </div>
                    ) : (
                      <AssistantMessage
                        key={i}
                        message={m}
                        isLast={i === messages.length - 1}
                        busy={busy}
                        onRegenerate={handleRegenerate}
                      />
                    )
                  )}

                  {busy && (
                    <div className="msg-row assistant">
                      <div className="msg-avatar working" aria-hidden="true">
                        <IconBrand />
                      </div>
                      <div className="msg-content-col">
                        <div className="msg-meta-row">
                          <span className="msg-author">Genie</span>
                        </div>
                        {liveToolEvents.length > 0 && <ToolTrace events={liveToolEvents} />}
                        <div className="typing-indicator" aria-label="Genie is responding">
                          <span />
                          <span />
                          <span />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          </div>

          <div className="composer-dock">
            <div className="composer-shell">
              <div className="composer-box">
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={onKeyDown}
                  placeholder="Ask for a dish, cuisine, budget, or delivery time..."
                  disabled={!token || busy}
                  rows={1}
                  aria-label="Message Genie"
                />
                <div className="composer-bar">
                  <span className="composer-hint">Enter to send · Shift + Enter for new line</span>
                  <button
                    type="button"
                    className={`send-circle-btn ${busy ? 'loading' : ''}`}
                    onClick={() => send()}
                    disabled={!token || busy || !input.trim()}
                    aria-label="Send message"
                  >
                    {busy ? <span className="spinner" aria-hidden="true" /> : <IconSend />}
                  </button>
                </div>
              </div>
              {error && <div className="error composer-error">{error}</div>}
            </div>
          </div>
        </div>
      </div>

      <CartPanel
        cart={cart}
        user={user}
        token={token}
        open={cartOpen}
        mobileOpen={mobileCartOpen}
        onCloseMobile={() => setMobileCartOpen(false)}
        onRefresh={() => refreshCart()}
      />
    </div>
  )
}
