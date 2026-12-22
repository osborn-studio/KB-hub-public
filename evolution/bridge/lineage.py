"""派生文档应持续满足所有来源的可见范围。"""
import json

def eligible(allowed,dependencies):
    """检查每个依赖来源和当前版本。"""
    return all(x['source'] in allowed and allowed[x['source']]==x['version'] for x in dependencies)

def filterRows(service,user,rows):
    """一次取回依赖图，以目录权限过滤，避免跨库迁移扩大可见性。"""
    origins=service.store.all("SELECT source_id,dependencies FROM kh_source_origins WHERE dependencies<>'[]'")
    links={r['source_id']:json.loads(r['dependencies']) for r in origins}
    if not set(links).intersection(x['id'] for x in rows):
        return rows
    # 二次派生必须满足整个链路，循环依赖保持关闭。
    allRows=service.visible_source_rows(user,_lineage=False)
    valid={x['id']:x['current_version'] for x in allRows if x['id'] not in links}
    for _ in range(len(links)):
        added={x['id']:x['current_version'] for x in allRows if x['id'] in links and
               x['id'] not in valid and eligible(valid,links[x['id']])}
        if not added:
            break
        valid.update(added)
    return [x for x in rows if x['id'] in valid]
