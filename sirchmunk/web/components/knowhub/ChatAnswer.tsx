'use client'

import type { Element, Root, Text } from 'hast'
import { FileText } from 'lucide-react'
import type { Citation } from '@/lib/knowhub'
import { citationLocation } from './SourceDrawer'
import { Markdown } from './UI'

const citationAnchor = '#kh-source-reference-'

function citationName(citation: Citation) {
  const name = citation.name || citation.source_name || '原文'
  return citation.web ? name.replace(/\.txt$/i, '') : name
}

function escapeEvidenceBrackets(value: string) {
  return value.replaceAll('[', '［').replaceAll(']', '］')
}

function omitRepeatedEvidence(text: string, citations: Map<number, Citation>) {
  // Grounded answers may serialize the same evidence in Markdown and in their
  // structured citations. Omit only a quote verified against the same citation.
  return text.replace(/\n\n {2}([^\n]+)：\n\n(> [^\n]*(?:\n> [^\n]*)*) \[(\d+)\](?=\n|$)/g,
    (original, name: string, quote: string, number: string) => {
      const citation = citations.get(Number(number))
      const quotedText = quote.split('\n').map(line => line.slice(2)).join('\n')
      if (!citation?.excerpt || !quotedText.trim()) return original
      const savedName = citation.name || citation.source_name || '原文'
      return name === escapeEvidenceBrackets(savedName) && escapeEvidenceBrackets(citation.excerpt).includes(quotedText)
        ? ''
        : original
    })
}

function linkCitationNumbers(citations: Map<number, Citation>) {
  return () => (root: Root) => {
    function linkText(children: Root['children'] | Element['children']) {
      for (let index = children.length - 1; index >= 0; index--) {
        const child = children[index]
        if (child.type === 'element') {
          if (!['a', 'code', 'pre'].includes(child.tagName)) linkText(child.children)
          continue
        }
        if (child.type !== 'text') continue
        const parts: (Text | Element)[] = []
        let offset = 0
        for (const match of child.value.matchAll(/\[(\d+)\]/g)) {
          if (!citations.has(Number(match[1]))) continue
          const start = match.index
          if (start > offset) parts.push({type: 'text', value: child.value.slice(offset, start)})
          parts.push({
            type: 'element',
            tagName: 'a',
            properties: {href: citationAnchor + match[1]},
            children: [{type: 'text', value: match[0]}],
          })
          offset = start + match[0].length
        }
        if (!parts.length) continue
        if (offset < child.value.length) parts.push({type: 'text', value: child.value.slice(offset)})
        children.splice(index, 1, ...parts)
      }
    }
    linkText(root.children)
  }
}

export default function ChatAnswer({text, citations = [], onCitation}: {
  text: string
  citations?: Citation[]
  onCitation: (citation: Citation) => void
}) {
  if (!citations.length) return <Markdown>{text}</Markdown>

  const byNumber = new Map(citations.map((citation, index) => [citation.citation_number ?? index + 1, citation]))
  const byFile = new Map<string, {name: string; numbers: number[]}>()
  for (const [number, citation] of byNumber) {
    const key = JSON.stringify([citation.source_id, citation.version_id || citation.version || citation.source_version])
    const group = byFile.get(key) || {name: citationName(citation), numbers: []}
    group.numbers.push(number)
    byFile.set(key, group)
  }

  function citationButton(number: number, citation: Citation) {
    const label = `引用 ${number}，${citationName(citation)}，${citationLocation(citation.locator || citation.location)}`
    return <button key={number} type="button" className="kh-answer-reference" aria-label={label}
      title={label} aria-controls="kh-chat-evidence" onClick={() => onCitation(citation)}>[{number}]</button>
  }

  return <>
    <Markdown rehypePlugins={[linkCitationNumbers(byNumber)]} components={{
      a: ({node: _node, href, children, ...props}) => {
        if (href?.startsWith(citationAnchor)) {
          const number = Number(href.slice(citationAnchor.length))
          const citation = byNumber.get(number)
          if (citation) return citationButton(number, citation)
        }
        return <a href={href} {...props}>{children}</a>
      },
    }}>{omitRepeatedEvidence(text, byNumber)}</Markdown>
    <div className="kh-citations" aria-label="参考文件">
      {[...byFile].map(([key, {name, numbers}]) => (
        <div key={key} className="kh-citation-file">
          <FileText size={15} aria-hidden="true" />
          <span>{name}</span>
          {numbers.map(number => citationButton(number, byNumber.get(number)!))}
        </div>
      ))}
    </div>
  </>
}
