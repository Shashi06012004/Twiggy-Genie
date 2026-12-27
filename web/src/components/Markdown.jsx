import { useState } from 'react'
import { IconCheck, IconCopy } from './Icons.jsx'

function CodeBlock({ lang, code }) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch { /* ignore */ }
  }

  return (
    <div className="md-code-block">
      <div className="md-code-head">
        <span>{lang || 'text'}</span>
        <button type="button" className="icon-btn" onClick={handleCopy} aria-label="Copy code">
          {copied ? <IconCheck /> : <IconCopy />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  )
}

function renderInline(text) {
  const tokens = []
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g
  let last = 0
  let match
  let key = 0

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) {
      tokens.push(text.slice(last, match.index))
    }
    const raw = match[0]
    if (raw.startsWith('`')) {
      tokens.push(<code key={key++} className="md-inline-code">{raw.slice(1, -1)}</code>)
    } else if (raw.startsWith('**')) {
      tokens.push(<strong key={key++}>{raw.slice(2, -2)}</strong>)
    } else if (raw.startsWith('*')) {
      tokens.push(<em key={key++}>{raw.slice(1, -1)}</em>)
    }
    last = match.index + raw.length
  }

  if (last < text.length) {
    tokens.push(text.slice(last))
  }
  return tokens
}

function parseTable(lines, startIndex) {
  const rows = []
  let i = startIndex
  while (i < lines.length && lines[i].trim().includes('|')) {
    rows.push(lines[i].trim())
    i++
  }
  if (rows.length < 2) return null
  const sep = rows[1].replace(/\|/g, '').trim()
  if (!/^[-:\s]+$/.test(sep)) return null

  const splitRow = (row) =>
    row.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())

  const header = splitRow(rows[0])
  const body = rows.slice(2).map(splitRow)
  return { header, body, nextIndex: i }
}

export function Markdown({ content }) {
  if (!content) return null

  const blocks = []
  const codeRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g
  let lastIdx = 0
  let m

  while ((m = codeRegex.exec(content)) !== null) {
    if (m.index > lastIdx) {
      blocks.push({ type: 'text', value: content.slice(lastIdx, m.index) })
    }
    blocks.push({ type: 'code', lang: m[1], value: m[2].replace(/\n$/, '') })
    lastIdx = m.index + m[0].length
  }
  if (lastIdx < content.length) {
    blocks.push({ type: 'text', value: content.slice(lastIdx) })
  }

  return (
    <div className="md-root">
      {blocks.map((block, bIdx) => {
        if (block.type === 'code') {
          return <CodeBlock key={bIdx} lang={block.lang} code={block.value} />
        }

        const lines = block.value.split('\n')
        const elements = []
        let i = 0

        while (i < lines.length) {
          const line = lines[i]
          const trimmed = line.trim()

          if (!trimmed) {
            i++
            continue
          }

          // Table
          if (trimmed.includes('|') && i + 1 < lines.length && lines[i + 1].includes('|')) {
            const tbl = parseTable(lines, i)
            if (tbl) {
              elements.push(
                <div key={i} className="md-table-wrap">
                  <table className="md-table">
                    <thead>
                      <tr>{tbl.header.map((h, hi) => <th key={hi}>{renderInline(h)}</th>)}</tr>
                    </thead>
                    <tbody>
                      {tbl.body.map((row, ri) => (
                        <tr key={ri}>{row.map((cell, ci) => <td key={ci}>{renderInline(cell)}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
              i = tbl.nextIndex
              continue
            }
          }

          // Heading
          const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/)
          if (headingMatch) {
            const level = headingMatch[1].length
            const Tag = level === 1 ? 'h3' : level === 2 ? 'h4' : 'h5'
            elements.push(<Tag key={i} className={`md-h md-h${level}`}>{renderInline(headingMatch[2])}</Tag>)
            i++
            continue
          }

          // Blockquote
          if (trimmed.startsWith('> ')) {
            const quoteLines = []
            while (i < lines.length && lines[i].trim().startsWith('> ')) {
              quoteLines.push(lines[i].trim().slice(2))
              i++
            }
            elements.push(<blockquote key={i} className="md-quote">{renderInline(quoteLines.join(' '))}</blockquote>)
            continue
          }

          // Unordered list
          if (/^[-*]\s+/.test(trimmed)) {
            const items = []
            while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^[-*]\s+/, ''))
              i++
            }
            elements.push(
              <ul key={i} className="md-list">
                {items.map((it, idx) => <li key={idx}>{renderInline(it)}</li>)}
              </ul>
            )
            continue
          }

          // Ordered list
          if (/^\d+\.\s+/.test(trimmed)) {
            const items = []
            while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^\d+\.\s+/, ''))
              i++
            }
            elements.push(
              <ol key={i} className="md-list">
                {items.map((it, idx) => <li key={idx}>{renderInline(it)}</li>)}
              </ol>
            )
            continue
          }

          // Paragraph
          const paraLines = []
          while (
            i < lines.length &&
            lines[i].trim() &&
            !/^(#{1,3}\s+|[-*]\s+|\d+\.\s+|>\s+)/.test(lines[i].trim())
          ) {
            paraLines.push(lines[i].trim())
            i++
          }
          elements.push(<p key={i} className="md-p">{renderInline(paraLines.join(' '))}</p>)
        }

        return <div key={bIdx}>{elements}</div>
      })}
    </div>
  )
}
