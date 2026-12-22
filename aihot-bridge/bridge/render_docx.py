"""Render native public editions and event archives without competing editorial rules."""

from __future__ import annotations

import io
import zipfile
from html.parser import HTMLParser
from datetime import date, datetime
from typing import Any

from docx import Document
from zoneinfo import ZoneInfo

def today_in(tz: ZoneInfo) -> date:  # P1-07:与窗口同一时区
    return datetime.now(tz).date()


def _base_doc(title: str) -> Document:
    doc = Document()
    doc.add_heading(title, level=0)
    return doc


def render_event(industry: str, story: dict[str, Any]) -> bytes:
    """Semantic event snapshot; transient heat/rank changes never create a new version."""
    doc = _base_doc(f"AIHOT {industry} 事件 · {story.get('title', '')}")
    doc.add_paragraph(f"事件标识：{story.get('publicId', '')}")
    doc.add_paragraph('资料类型：AIHOT事件档案。综述与摘要为AI整理，核实事实请查看各报道原文链接。')
    for label, content in [('事件综述（AI整理）', story.get('digest') or story.get('summary') or (story.get('excerpt') or {}).get('text')),
                           ('最新进展', story.get('latest'))]:
        if content:
            doc.add_heading(label, 1)
            for line in str(content).splitlines():
                if line.strip(): doc.add_paragraph(line)
    if story.get('reports_truncated'):
        doc.add_paragraph('报道数量超过单份事件档案上限，本版只包含部分报道。')
    for item in sorted(story.get('reports', []), key=lambda x: (x.get('publishedAt') or '', x['id'])):
        doc.add_heading(item['title'], 1)
        source = item.get('source') or {}
        doc.add_paragraph(f"来源：{source.get('name', '')}；发布时间：{item.get('publishedAt') or item.get('discoveredAt') or ''}")
        doc.add_paragraph('原文链接：' + (item.get('links') or {}).get('original', ''))
        doc.add_paragraph('标签：' + ' / '.join(item.get('tags') or []))
        for label, text in [('报道摘要（AI整理）', item.get('summary')), ('推荐理由', item.get('reason'))]:
            if text: doc.add_paragraph(f'{label}：{text}')
        body = item.get('body') if item.get('readingMode') == 'full' else None
        if body:
            class Text(HTMLParser):
                def __init__(self): super().__init__(); self.parts=[]; self.blocked=0
                def handle_starttag(self, tag, attrs):
                    if tag in ('script','style','iframe'): self.blocked+=1
                    elif not self.blocked and tag in ('p','div','br','li','h1','h2','h3'): self.parts.append('\n')
                def handle_endtag(self,tag):
                    if tag in ('script','style','iframe') and self.blocked: self.blocked-=1
                def handle_data(self,text):
                    if not self.blocked: self.parts.append(text)
            parser=Text();parser.feed(body.get('zh') or body.get('original') or '')
            for line in ''.join(parser.parts).splitlines():
                if line.strip(): doc.add_paragraph(line)
    buf = io.BytesIO()
    doc.save(buf)
    output = io.BytesIO()
    with zipfile.ZipFile(buf) as source, zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED) as target:
        for name in sorted(source.namelist()):
            info=zipfile.ZipInfo(name,(1980,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED
            target.writestr(info,source.read(name))
    return output.getvalue()


def render_native_report(industry: str, report: dict[str, Any]) -> bytes:
    """Keep the full public edition, including all sections and source citations."""
    import zipfile
    kind = {'daily': '日报', 'weekly': '周报', 'monthly': '月报'}[report['kind']]
    doc = _base_doc(f"{industry} 行业{kind} · {report['key']}")
    doc.add_paragraph(report['title'])
    doc.add_paragraph(f"第 {report['issueNumber']} 期 · 生成时间 {report['generatedAt']} · 预计阅读 {report['readingMinutes']} 分钟")
    briefing = report.get('briefing')
    if briefing:
        doc.add_heading('本期研究综述（AI 基于来源材料整理）', 1)
        doc.add_paragraph(briefing['title'])
        for section in briefing['sections']:
            doc.add_heading(section['heading'], 2)
            doc.add_paragraph(section['text'])
        doc.add_heading('资料局限', 2)
        doc.add_paragraph(briefing['limitations'])
        for source in briefing['sources']:
            doc.add_paragraph(f"[{source['number']}] {source['title']} · {source['name']}\n{source['url']}")
    for label, text in [('本期导读', (report.get('lead') or {}).get('leadParagraph')), ('本期综述', report.get('overview'))]:
        if text:
            doc.add_heading(label, 1)
            doc.add_paragraph(text)
    def citation(item, level=2):
        doc.add_heading(item['title'], level)
        if item.get('summary'): doc.add_paragraph(item['summary'])
        doc.add_paragraph(f"来源：{item['sourceName']} · 发布时间：{item.get('publishedAt') or '未提供'}")
        doc.add_paragraph(f"原文：{item.get('sourceUrl') or '不可用'}")
        if not item.get('available'): doc.add_paragraph('该报道当前已不可用。')
        if item.get('followUp'): doc.add_paragraph('后续进展：' + item['followUp'])
        for related in item.get('related') or []: citation(related, min(level+1, 4))
    sections = ([{'label':'重点关注', 'items':report.get('highlights', [])}] + report['sections']
                + [{'label':'行业快讯', 'items':report.get('flashes', [])}])
    for section in sections:
        if not section['items']: continue
        doc.add_heading(section['label'], 1)
        if section.get('summary'): doc.add_paragraph(section['summary'])
        for item in section['items']: citation(item)
    doc.add_paragraph('简报由行业引擎依据公开材料整理；事实核实请以各条来源原文为准。')
    buf, output = io.BytesIO(), io.BytesIO()
    doc.save(buf)
    with zipfile.ZipFile(buf) as source, zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as target:
        for name in sorted(source.namelist()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            target.writestr(info, source.read(name))
    return output.getvalue()


