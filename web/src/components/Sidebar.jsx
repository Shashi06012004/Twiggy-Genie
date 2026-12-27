import { useState } from 'react'
import {
  IconBrand,
  IconClose,
  IconMoon,
  IconPlus,
  IconSearch,
  IconSun,
  IconTrash,
} from './Icons.jsx'

export function Sidebar({
  open,
  mobileOpen,
  onCloseMobile,
  theme,
  onToggleTheme,
  user,
  chats,
  activeChatId,
  onNewChat,
  onSelectChat,
  onDeleteChat,
  onSwitchSession,
}) {
  const [search, setSearch] = useState('')

  const filtered = chats.filter((c) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      (c.title || '').toLowerCase().includes(q) ||
      (c.messages || []).some((m) => (m.content || '').toLowerCase().includes(q))
    )
  })

  return (
    <>
      {mobileOpen && <div className="drawer-backdrop" onClick={onCloseMobile} aria-hidden="true" />}
      <aside
        className={`sidebar ${open ? 'open' : 'collapsed'} ${mobileOpen ? 'mobile-open' : ''}`}
        aria-label="Workspace navigation"
      >
        <div className="sidebar-top">
          <div className="sidebar-brand">
            <span className="brand-badge"><IconBrand /></span>
            <div className="brand-text">
              <span className="brand-name">Twiggy Genie</span>
              <span className="brand-tag">AI Food Workspace</span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn mobile-only"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
          >
            <IconClose />
          </button>
        </div>

        <div className="sidebar-actions">
          <button type="button" className="new-chat-btn" onClick={onNewChat}>
            <IconPlus />
            <span>New chat</span>
          </button>
          <div className="sidebar-search">
            <IconSearch />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search chats"
              aria-label="Search conversations"
            />
          </div>
        </div>

        <div className="sidebar-section">
          <div className="sidebar-section-label">Recent chats</div>
          {filtered.length === 0 ? (
            <div className="sidebar-empty">
              {search.trim() ? 'No matching conversations' : 'Your conversations will appear here'}
            </div>
          ) : (
            <ul className="chat-history-list">
              {filtered.map((c) => (
                <li key={c.id} className={`chat-history-item ${c.id === activeChatId ? 'active' : ''}`}>
                  <button
                    type="button"
                    className="chat-history-link"
                    onClick={() => {
                      onSelectChat(c.id)
                      onCloseMobile()
                    }}
                  >
                    <span className="chat-history-title">{c.title || 'New conversation'}</span>
                    <span className="chat-history-meta num">
                      {c.messages?.length || 0} msg{(c.messages?.length || 0) === 1 ? '' : 's'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn chat-delete-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      onDeleteChat(c.id)
                    }}
                    aria-label="Delete conversation"
                    title="Delete conversation"
                  >
                    <IconTrash />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="sidebar-footer">
          {user && (
            <div className="profile-card">
              <div className="profile-card-head">
                <span className="profile-city">{user.city}</span>
                <span className="profile-diet">{user.diet}</span>
              </div>
              <div className="profile-card-meta">
                <span>Allergens: {(user.allergens || []).join(', ') || 'none'}</span>
                <span className="num">Budget: ₹{user.default_budget}</span>
              </div>
              <button type="button" className="profile-switch-btn" onClick={onSwitchSession}>
                Switch profile
              </button>
            </div>
          )}

          <button
            type="button"
            className="theme-toggle-btn"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          >
            {theme === 'dark' ? <IconSun /> : <IconMoon />}
            <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
          </button>
        </div>
      </aside>
    </>
  )
}
