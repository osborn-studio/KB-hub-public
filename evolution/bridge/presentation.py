"""Format validated SAG2 extracts for chat, without changing the evidence records."""
from decimal import Decimal
import re

_QUOTE = re.compile(r'「(.+)」\[(\d{1,6})\]', re.S)
_AMOUNT = r'[-+]?\d+(?:,\d{3})*(?:\.\d+)?\s*(?:[万亿千]?元|万元人民币|%|％|人|件|台|家|天|小时|分钟|吨)'
_ITEM = re.compile(rf'([^，、。；|]{{1,32}}?)\s*({_AMOUNT})')
_TOTAL = re.compile(rf'(?:合计|总计)\s*({_AMOUNT})[。；]?$')


def _key(text):
    return re.sub(r'\s+', '', text).rstrip('。；')


def _literal(text):
    # A footnote copied from a source is not an index into this conversation.
    return text.replace('[', '［').replace(']', '］').replace('<', '＜').replace('>', '＞')


def _facts(answer, by_number):
    """Recognize only the complete, source-backed serialization from grounded()."""
    facts = []
    for part in answer.split('\n\n'):
        if re.fullmatch(r'《[^\n]+》', part):
            continue
        match = _QUOTE.fullmatch(part)
        if not match:
            return []
        text, number = match[1], int(match[2])
        citation = by_number.get(number, {})
        source = citation.get('excerpt') or ''
        if text not in source:
            return []
        locator = citation.get('locator') or {}
        if isinstance(locator, dict) and locator.get('type') == 'pdf' and facts and facts[-1][1] == number:
            # Only join adjacent lines actually present in the same PDF block.
            previous = facts[-1][0]
            combined = previous + '\n' + text
            if (combined in source and not re.search(r'[。！？：；.!?]$', previous)
                    and not re.match(r'(?:\d+[.、 /]|[#|•-])', text)):
                facts[-1] = (combined, number)
                continue
        facts.append((text, number))
    return facts


def _table_row(text, excerpt):
    """Read the unit from a two-column table, never infer it from a nearby value."""
    def cells(row):
        return [cell.strip().replace('**', '') for cell in row.strip('|').split('|')]
    values = cells(text)
    if len(values) == 3 and re.fullmatch(r'(?:\[\d+\]\s*)+', values[2]):
        values.pop()
    if len(values) != 2 or not re.fullmatch(r'[-+]?\d+(?:,\d{3})*(?:\.\d+)?', values[1]):
        return None
    header = cells(excerpt.split('\n', 1)[0])
    unit = re.search(r'[（(]([^()（）]+)[）)]', header[1]) if len(header) > 1 else None
    if not unit or not re.fullmatch(_AMOUNT, values[1] + unit[1]):
        return None
    return values[0], values[1] + ' ' + unit[1]


def _statement_key(text):
    """Ignore preambles and table introductions only when the entire fact matches."""
    text = re.sub(r'^(?:依据|根据)[^，。]{1,50}\[\d+\]\s*，', '', text)
    text = re.sub(r'，[^，。]{0,16}如下[：:]$', '', text)
    return _key(text.replace('**', '').replace('总额为', '为'))


def _redundant_sum(text, total, amounts):
    """Suppress only a matching addition check, never a discrepancy or a different unit."""
    line = _key(text.replace('**', ''))
    match = re.fullmatch(r'(\d+(?:\.\d+)?(?:\+\d+(?:\.\d+)?)+)=' + re.escape(total)
                         + r'(?:，与原文“合计' + re.escape(total) + r'”一致(?:\[\d+\])?)?', line)
    value = re.fullmatch(r'(\d+(?:\.\d+)?)(.+)', total)
    if not match or not value:
        return False
    parts = match[1].split('+')
    return (sorted(part + value[2] for part in parts) == sorted(amounts)
            and sum(map(Decimal, parts)) == Decimal(value[1]))


def present(answer, citations, question=''):
    """Project verified chat turns, including old turns. Leave ambiguous formats alone."""
    if '」[' not in answer or '原文存在不同口径' in answer:
        return answer
    by_number = {c.get('citation_number', i): c for i, c in enumerate(citations, 1)}
    facts = _facts(answer, by_number)
    if not facts:
        return answer
    prose, items, totals = {}, {}, {}

    def add(group, label, amount, number):
        key = (_statement_key(label) if group is prose else _key(label), _key(amount))
        refs = group.setdefault(key, (label, amount, set()))[2]
        if len(label) < len(group[key][0]):
            group[key] = (label, amount, refs)
        refs.add(number)

    for text, number in facts:
        text = re.sub(r'(?<=[\u3400-\u9fff])\n(?=[\u3400-\u9fff])', '', text).replace('\n', ' ')
        text = re.sub(r'^原文表述为[：:]\s*“', '', text).removesuffix('”') if text.startswith('原文表述为') else text
        if text.startswith('|') and text.endswith('|'):
            row = _table_row(text, by_number[number]['excerpt'])
            if row:
                label, value = row
                add(totals if label in ('合计', '总计') else items, label, value, number)
            else:
                add(prose, ' · '.join(x.strip() for x in text.strip('|').split('|')), '', number)
            continue
        parts = re.split(r'[、，；]', text.rstrip('。'))
        matches = [_ITEM.fullmatch(part.strip()) for part in parts]
        if len(parts) > 1 and all(matches):
            for match in matches:
                label, value = match[1].strip(), match[2]
                add(totals if label in ('合计', '总计') else items, label, value, number)
        elif total := _TOTAL.fullmatch(text):
            add(totals, '合计', total[1], number)
        else:
            add(prose, text, '', number)

    # A single unambiguous total already stated in the lead needs no second row.
    for label, amount, refs in totals.values():
        same = [p for p in prose.values() if re.search(
            r'(?:合计|总|预算|投入|共计)[^\d。]{0,10}' + re.escape(_key(amount)) + '$', _statement_key(p[0]))]
        if len(same) == 1 and len(totals) == 1:
            same[0][2].update(refs)
        else:
            for n in refs:
                add(prose, label, amount, n)
    if len(totals) == 1 and not re.search('核算|核对|校验|计算|算式|验算|过程|逐字|全文', question):
        total = _key(next(iter(totals.values()))[1])
        amounts = [_key(value) for _, value, _ in items.values()]
        prose = {k: v for k, v in prose.items() if not _redundant_sum(v[0], total, amounts)}

    def badges(refs):
        return ''.join(f'[{n}]' for n in sorted(refs))

    paragraphs = []
    for label, value, refs in prose.values():
        line = _literal(label)
        if value:
            line += f' **{value}**'
        elif '**' not in line:
            line = re.sub(rf'({_AMOUNT})([。；]?)$', r'**\1**\2', line)
        paragraphs.append(line + ' ' + badges(refs))

    selected = [row for row in items.values() if _key(row[0]) in _key(question)]
    if not selected or re.search('全部|所有|逐项|明细|完整|逐字|全文', question):
        selected = items.values()
    if selected:
        paragraphs.append('\n'.join(f'- {_literal(label)} **{amount}** {badges(refs)}'
                                    for label, amount, refs in selected))
    return '\n\n'.join(paragraphs) or answer
