"""Provision only private team data; use the plugin's pinned installed runtime."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import yaml

PLUGIN=Path(__file__).resolve().parent

def workspace_root(data_root, actor_id, library_id):
    owner=hashlib.sha256(actor_id.encode()).hexdigest()[:24]
    spaces=Path(data_root).resolve()/'plugins/ds-bot/spaces'/owner
    if library_id != '*':
        return spaces/hashlib.sha256(library_id.encode()).hexdigest()[:24]
    spaces.mkdir(parents=True,exist_ok=True)
    manifest=spaces/'global-workspace.json'
    if manifest.exists():
        selected=json.loads(manifest.read_text('utf8'))['space']
        root=(spaces/selected).resolve()
        if root.parent != spaces.resolve():
            raise RuntimeError('Invalid global workspace path')
        return root
    # Prefer an established team over an empty first-launch workspace, then
    # adopt the most recently used one in place. Keep all other histories.
    candidates=[p for p in spaces.iterdir() if p.is_dir() and (p/'bot/state.json').is_file()]
    configured=[p for p in candidates if any(b.get('model') or b.get('appliedModel')
        for b in json.loads((p/'bot/state.json').read_text('utf8')).get('bots',{}).values())]
    candidates=configured or candidates
    def used(path):
        return max(p.stat().st_mtime for p in (path/'bot/state.json',path/'logs/runtime.log') if p.exists())
    root=max(candidates,key=used) if candidates else spaces/'global'
    manifest.write_text(json.dumps({'space':root.name},indent=2),encoding='utf8')
    return root


def provision(*,data_root,scope_id,actor_id,library_id,api_url,tool_token,port):
    runtime=PLUGIN/'runtime'
    required=(runtime/'node_modules/@deepseek-ai/dsh/package.json',runtime/'node_modules/ds-bot/package.json')
    versions=[json.loads(path.read_text(encoding='utf8'))['version'] for path in required]
    manifest=json.loads((PLUGIN/'plugin.json').read_text(encoding='utf8'))
    if versions!=[manifest['harness_version'],manifest['version']]:
        raise RuntimeError('DS Bot installed dependency versions do not match its manifest')
    # Never include a login token in a filesystem key or public identifier.
    root=workspace_root(data_root,actor_id,library_id)
    home=root/'dsh-home';workspace=root/'workspace';profile=home/'profiles/knowhub-plugin'
    for path in (home,workspace,profile,root/'logs'):path.mkdir(parents=True,exist_ok=True)
    manifest_path=profile/'package.json'
    manifest=json.loads(manifest_path.read_text('utf8')) if manifest_path.exists() else {'name':'knowhub-private-team','private':True}
    profile_config=manifest.setdefault('dsh',{}).setdefault('profile',{})
    required_bundles=['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','ds-bot','knowhub-dsbot-capabilities']
    profile_config['bundles']=list(dict.fromkeys(required_bundles+profile_config.get('bundles',[])))
    manifest_path.write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf8')
    if not (profile/'cordis.yml').exists():
        (profile/'cordis.yml').write_text('[]\n',encoding='utf8')
    # Load the upstream modules unchanged; native DS Bot permissions remain
    # responsible for tools. The companion adds knowledge tools, not an allowlist.
    patches=[]
    patches.extend([
        {'id':'agent-default-model','config':{'provider':'knowhub','model':'knowhub'}},
        {'id':'bot','config':{'home':str(root/'bot'),'workspace':str(workspace),'mainName':'Chief',
            'mainRole':'知识库团队主管','updateCheck':False}},
        {'id':'llm-pi-ai','config':{'providers':{'knowhub':{'displayName':'KnowHub','api':'openai-completions',
            'baseURL':api_url.rstrip('/')+'/api/kh/assistant/model/v1','apiKeyEnv':'KH_ASSISTANT_TOKEN',
            'models':[{'id':'knowhub','name':'知识库默认模型'}]}}}},
    ])
    # Knowledge-library scope does not select host execution permissions.
    # Preserve the user's existing per-Bot, room and profile permission choices.
    # DSH Settings persists speech/provider preferences in this YAML file.
    # Refresh managed connection fields without resetting those preferences.
    patch_path=profile/'cordis.patch.yml'
    saved=yaml.safe_load(patch_path.read_text('utf8')) if patch_path.exists() else []
    if saved is None:saved=[]
    if not isinstance(saved,list) or any(not isinstance(p,dict) or not isinstance(p.get('id'),str) for p in saved):
        raise RuntimeError('Invalid DS Bot profile patches; existing settings were preserved')
    def merge(previous,required):
        result=dict(previous)
        for key,value in required.items():
            result[key]=merge(result[key],value) if isinstance(result.get(key),dict) and isinstance(value,dict) else value
        return result
    for patch in patches:
        index=next((i for i,p in enumerate(saved) if p['id']==patch['id']),None)
        if index is None:saved.append(patch)
        else:saved[index]=merge(saved[index],patch)
    patch_path.write_text(json.dumps(saved,ensure_ascii=False,indent=2),encoding='utf8')
    cache=Path(data_root).resolve()/'plugins/ds-bot/cache/node-compile';cache.mkdir(parents=True,exist_ok=True)
    env={'DSH_HOME':str(home),'KH_BOT_HOME':str(root/'bot'),'KH_WORKSPACE':str(workspace),
        'KH_SCOPE_ID':scope_id,'KH_LIBRARY_ID':library_id,'KH_API_URL':api_url.rstrip('/'),
        'KH_ASSISTANT_TOKEN':tool_token,'KH_PORT':str(port),
        'KH_PUBLIC_URL':api_url.rstrip('/')+'/api/kh/assistant/frame/'+scope_id+'/',
        'NODE_COMPILE_CACHE':str(cache),'DSH_TELEMETRY_DISABLED':'1'}
    return {'command':[shutil.which('node') or 'node',str(PLUGIN/'host/supervisor.mjs')],
        'cwd':str(workspace),'env':env,'log_path':str(root/'logs/runtime.log'),'root':str(root)}
