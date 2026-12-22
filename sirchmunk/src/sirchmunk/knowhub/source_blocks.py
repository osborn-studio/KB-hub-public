"""独立原文切块，与旧版本保持相同的规范化偏移及身份。"""
import hashlib
import re

def split_blocks(text, version_id):
    """按空行或 Markdown 标题分隔，保留原文中的换行。"""
    text=text.replace('\r\n','\n').replace('\r','\n')
    parts=[]
    start=0
    # 分隔行不进入正文，标题属于下一个片段。
    for m in re.finditer(r'(?m)^(?:[^\S\n]*\n|(?=#{1,6}[ \t]+\S))',text):
        appendSpan(parts,text,version_id,(start,m.start()))
        start=m.end()
    appendSpan(parts,text,version_id,(start,len(text)))
    return parts

def appendSpan(parts,text,version,span):
    """根据原偏移生成稳定标识。"""
    start,end=span
    if text[start:end].strip():
        key=hashlib.sha256(f'{version}:{start}:{end}'.encode()).hexdigest()[:24]
        parts.append(dict(block_id='b_'+key,text=text[start:end],start=start,end=end))
