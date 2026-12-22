"""只加载指定提交的 SAG2。每个代次独占 FTS5 文件，先校验再发布。"""
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import sys
import threading
import uuid

# 每个模块的内容指纹与技术方案核查版本绑定。
PINS={'sag2':'1774e7a6eae32742b3d23f6a6377701c49e8f47d0c817fbba2b3b48271e472a6',
      'sag2_rank':'a0f8d96f6dc95b625118b12b68d5326c15e115c3a68a77899a23aa17f1f33bd1',
      'chunking':'efca2c7d62ff950166a046fa62963b6ac0acde61aeeF970aa95b55812cc8a938'.lower()}
LOCK=threading.RLock()

def fingerprint(data):
    """绑定整个授权集合、顺序和块内容。"""
    return hashlib.sha256(json.dumps(data,ensure_ascii=False,sort_keys=True).encode()).hexdigest()

@lru_cache(maxsize=1)
def engine():
    """上游源码只读加载，不在线拉取依赖。"""
    folder=Path(os.environ['KH_SAG2_PATH']).resolve()
    for name,digest in PINS.items():
        path=folder/(name+'.py')
        # Pins use the original CRLF checkout. Only normalize an all-LF checkout.
        data=path.read_bytes()
        if b'\r' not in data:
            data=data.replace(b'\n',b'\r\n')
        if hashlib.sha256(data).hexdigest()!=digest:
            raise RuntimeError('SAG2_PIN_MISMATCH')
    sys.path.insert(0,str(folder))
    import sag2
    if any(Path(sys.modules[name].__file__).resolve().parent!=folder for name in PINS):
        raise RuntimeError('SAG2_PATH_MISMATCH')
    return sag2

class Snapshot:
    """通过 document_id 回连已授权的实际业务块。"""
    def __init__(self,root,principal,blocks):
        self.blocks=blocks
        self.generation=fingerprint([PINS,principal,blocks])
        self.path=Path(root)/'sag2'/self.generation/'corpus.sqlite'
        self.docs=[]
        # SAG2 按标题和全文做去重。只给同名同文的后续块增加内部序号，引用仍取原文件名。
        keys=set()
        for i,x in enumerate(blocks,1):
            title=x['name'].strip()
            unique=title
            while unique+'\n'+x['text'] in keys:
                unique+=f' · {i}'
            keys.add(unique+'\n'+x['text'])
            self.docs.append(dict(title=unique,text=x['text'],idx=x['source_id']+'_block'))

    def open(self):
        """新代次只会原子发布一次。读取连接归调用线程所有。"""
        with LOCK:
            if not self.path.is_file():
                self.build()
            return engine().CorpusIndex(self.path,self.docs,self.generation)

    def build(self):
        """核查文档与索引映射，异常时不切换。"""
        temp=self.path.with_suffix('.'+uuid.uuid4().hex)
        try:
            self.compile(temp)
            os.replace(temp,self.path)
        finally:
            temp.unlink(missing_ok=True)

    def compile(self,temp):
        """未通过完整校验的临时索引不会占用正式文件名。"""
        index=engine().CorpusIndex(temp,self.docs,self.generation)
        try:
            if index.db.execute('PRAGMA quick_check').fetchone()[0]!='ok':
                raise ValueError('INDEX_CORRUPT')
            rows=index.db.execute('SELECT DISTINCT document_id FROM chunks')
            if {row[0] for row in rows}!=set(range(1,len(self.docs)+1)):
                raise ValueError('INDEX_INCOMPLETE')
        finally:
            index.close()

    def evidence(self,hit):
        """核查实际文本及每一段精确偏移。"""
        from chunking import source_content
        row=self.blocks[hit['document_id']-1]
        spans=json.loads(hit['spans'])
        if not spans or any(not 0<=s<e<=len(row['text']) for s,e in spans):
            raise ValueError('SPAN_INVALID')
        excerpt=source_content(row['text'],spans)
        if excerpt!=hit['content']:
            raise ValueError('INDEX_STALE')
        return dict(row,text=excerpt,locator=dict(row['locator'],spans=spans),
                    relevance_score=hit.get('jev_score'),evidence_id=fingerprint([row['id'],spans]))
