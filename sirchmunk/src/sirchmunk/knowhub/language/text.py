"""Reading-only text transforms. Never overwrite canonical source evidence."""
from __future__ import annotations

import re
from collections.abc import Callable

RULES_VERSION = 'reading-v3-progressive'
FENCES = re.compile(r'(^[ \t]*(`{3,}|~{3,})[^\n]*\n.*?^[ \t]*\2[^\n]*(?:\n|$))', re.M | re.S)
PROTECTED = re.compile(
    r'`[^`\n]+`|!?\[[^\]\n]*\]\([^\n)]*\)|\[\d+(?:[,，\-– ]\d+)*\]'
    r'|https?://[^\s<>]+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}'
    r'|\$\$[\s\S]*?\$\$|\$[^$\n]+\$|<[^>]*>'
    r'|\b[A-Za-z]:\\[^\s]+|(?:\*\*|__|~~)'
    r'|\b(?:[A-Z]{2,}[A-Za-z\d]*|[A-Z][a-z]+(?:[A-Z][A-Za-z\d]*)+)\b'
)
CHINESE = re.compile(r'[\u3400-\u9fff]')
WORDS = re.compile(r"[A-Za-z]+(?:['’-][A-Za-z]+)*")


def _english(value: str) -> bool:
    clean = PROTECTED.sub('', value)
    if CHINESE.search(clean):
        return False
    words = WORDS.findall(clean)
    return bool(words and (len(words) >= 2 or len(words[0]) >= 3))


def _pieces(text: str):
    """Preserve code fences, line layout, table separators and sentence delimiters."""
    cursor = 0
    for match in FENCES.finditer(text):
        yield from _prose(text[cursor:match.start()])
        yield match.group(), False
        cursor = match.end()
    yield from _prose(text[cursor:])


def _prose(text: str):
    for line in text.splitlines(keepends=True):
        if re.match(r'^\s*(?:[-*_]\s*){3,}$', line) or re.match(r'^\s*\|?\s*:?-{3,}', line):
            yield line, False
            continue
        # Split on visible table separators and Chinese sentence boundaries.
        # Chinese sentences containing product names remain wholly untouched.
        for cell in _split_outside(line, r'\||\r?\n'):
            for sentence in _split_outside(cell, r'(?<=[。！？])|(?<=[.!?])(?=\s+[A-Z\u3400-\u9fff])'):
                prefix = re.match(r'^(\s*(?:#{1,6}\s+|>\s*|[-+*]\s+|\d+[.)]\s+)?)', sentence).group()
                body = sentence[len(prefix):]
                if prefix:
                    yield prefix, False
                yield body, _english(body)


def _split_outside(value: str, pattern: str):
    spans = [(m.start(), m.end()) for m in PROTECTED.finditer(value)]
    cursor = 0
    for match in re.finditer(pattern, value):
        if any(start < match.start() < end or (match.start() < end and match.end() > start) for start, end in spans):
            continue
        yield value[cursor:match.start()]
        if match.group():
            yield match.group()
        cursor = match.end()
    yield value[cursor:]


def has_english(text: str) -> bool:
    return any(translatable for _, translatable in _pieces(text or ''))


def _validate_translation(translated, protected):
    if not isinstance(translated,str) or not translated.strip():
        raise ValueError('Translation returned no text')
    if re.findall(r'__KH_KEEP_\d+__',translated)!=[token for token,_ in protected]:
        raise ValueError('Translation changed protected evidence')
    unmarked=re.sub(r'__KH_KEEP_\d+__','',translated)
    if '<' in translated or '`' in translated or '\n' in translated or re.search(r'https?://|\[\d+\]|\]\(|\|',unmarked):
        raise ValueError('Translation changed unit structure')


def translate_protected_slots(masked: str, translate_batch) -> str:
    """Repair prose around immutable slots without asking a model to copy them."""
    pieces=re.split(r'(__KH_KEEP_\d+__)',masked)
    indices=[i for i in range(0,len(pieces),2) if WORDS.search(pieces[i])]
    if not indices: return masked
    values=translate_batch([pieces[i].strip() for i in indices])
    if not isinstance(values,list) or len(values)!=len(indices):
        raise ValueError('Translation repair changed unit count')
    for i,value in zip(indices,values):
        _validate_translation(value,[])
        original=pieces[i]
        left=original[:len(original)-len(original.lstrip())]
        right=original[len(original.rstrip()):]
        pieces[i]=left+value.strip()+right
    return ''.join(pieces)


def translate_document(text: str, translate: Callable[[str], str] | None, *, translate_batch=None,
                       batch_chars=3000, first_batch_chars=600, on_progress=None) -> dict:
    pieces=list(_pieces(text))
    prepared={}; units=[]; offset=0
    for index,(value,translatable) in enumerate(pieces):
        units.append({'id':str(index),'original':value,'text':value,'translated':False,
                      'start':offset,'end':offset+len(value)})
        offset+=len(value)
        if not translatable: continue
        if re.search(r'__KH_KEEP_\d+__',value):
            raise ValueError('Reserved translation marker in input')
        protected=[]
        def mask(match):
            token=f'__KH_KEEP_{len(protected)}__'
            protected.append((token,match.group()))
            return token
        prepared[index]=(PROTECTED.sub(mask,value),protected)
    completed=set()
    def snapshot():
        return {'text':''.join(u['text'] for u in units),'units':[dict(u) for u in units],
                'progress':{'completed_units':len(completed),'total_units':len(prepared)}}
    def publish():
        if on_progress and completed: on_progress(snapshot())
    def accept(index,translated):
        value=pieces[index][0]
        _,protected=prepared[index]
        _validate_translation(translated,protected)
        for token,original in protected: translated=translated.replace(token,original)
        left=value[:len(value)-len(value.lstrip())]
        right=value[len(value.rstrip()):]
        units[index]['text']=left+translated.strip()+right
        units[index]['translated']=True
        completed.add(index)
    if translate_batch:
        batch=[]; size=0; first=True
        def flush():
            values=translate_batch([prepared[i][0] for i in batch])
            if not isinstance(values,list) or len(values)!=len(batch) or not all(isinstance(v,str) for v in values):
                raise ValueError('Translation batch changed unit count')
            invalid=[]
            for index,value in zip(batch,values):
                try: accept(index,value)
                except ValueError: invalid.append(index)
            # Publish verified siblings immediately; invalid/pending units remain
            # the exact original until their own validation succeeds.
            publish()
            for index in invalid:
                if translate is None: raise ValueError('Translation changed protected evidence')
                accept(index,translate(prepared[index][0]))
                publish()
        for index,(masked,_) in prepared.items():
            limit=min(first_batch_chars,batch_chars) if first else batch_chars
            if batch and size+len(masked)>limit:
                flush(); batch=[]; size=0; first=False
            batch.append(index); size+=len(masked)
        if batch: flush()
    else:
        for index,(masked,_) in prepared.items():
            accept(index,translate(masked))
            publish()
    return snapshot()


def speech_segments(text: str, max_chars: int = 500, *, first_chars: int | None = None) -> list[str]:
    if max_chars < 16:
        raise ValueError('Speech segment size must be at least 16')
    clean = FENCES.sub('', text)
    clean = re.sub(r'`[^`]*`', '', clean)
    clean = re.sub(r'!?\[([^\]]*)\]\([^)]*\)', r'\1', clean)
    clean = re.sub(r'https?://\S+|\[\d+(?:[,，\-– ]\d+)*\]', '', clean)
    clean = re.sub(r'<[^>]*>', '', clean)
    clean = re.sub(r'(?m)^\s*(?:#{1,6}|>|[-+*]|\d+[.)])\s*', '', clean)
    clean = re.sub(r'[*_~|]', ' ', clean)
    clean = re.sub(r'\s+', ' ', clean).strip()
    sentences = re.findall(r'[^。！？.!?]+[。！？.!?]*|[。！？.!?]+', clean)
    result, pending = [], ''
    for sentence in sentences:
        while len(sentence) > max_chars:
            if pending:
                result.append(pending.strip()); pending = ''
            cut = sentence.rfind(' ', 0, max_chars + 1)
            cut = cut if cut > max_chars // 2 else max_chars
            result.append(sentence[:cut].strip())
            sentence = sentence[cut:]
        if len(pending) + len(sentence) > max_chars:
            result.append(pending.strip()); pending = ''
        pending += sentence
    if pending.strip():
        result.append(pending.strip())
    result=[part for part in result if part]
    if result and first_chars is not None and len(result[0])>first_chars:
        if first_chars<16: raise ValueError('First speech segment must be at least 16')
        # Split just the opening segment; subsequent pieces retain normal size.
        first=speech_segments(result[0],min(first_chars,max_chars))[0]
        remainder=result[0][len(first):].lstrip()
        result=[first]+([remainder] if remainder else [])+result[1:]
    return result
