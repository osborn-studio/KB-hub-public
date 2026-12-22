<script setup lang="ts">
// 仅渲染经后端复核的个人证据，使用 Vue 文本插值。
import {ref,computed,onMounted} from 'vue'
import {metrics} from './metrics'
type Evidence={source:string,version:string,name:string,block:string,locator:Record<string,any>}
type Episode={outcome:string,estimatedCny?:number,trace_id:string,created_at:string,relation:string,duration_ms:number,feedback:number,degraded:boolean,tokens?:number,scorer_failed?:boolean,invalid_citations?:number,evidence:Evidence[]}
type Trial={covered:number,cases:number}
type Overview={libraries:{id:string,name:string}[],operations:Record<string,number>,sources:number,episodes:Episode[],experiences:{id:string,status:string,term:string,trigger_word:string,baseline?:Trial,trial?:Trial}[],tasks:{steps:number,skill?:string,reused:boolean,resumable:boolean,id:string,state:string,delivery:string,attempts:number,report?:string}[],tokens:number}
const data=ref<Overview>()
const summaryMode=new URLSearchParams(location.search).get('view')==='summary'
const summary=ref<{answers:number,conflicts:number,p50?:number,referenced:number,recent:{id:string,name:string,count:number}[]}>()
const error=ref('')
const busy=ref(false)
const tab=ref('全部记录')
const status:Record<string,string>={candidate:'待验证',validated:'验证通过',shadow:'灰度观察',active:'已启用',rolled_back:'已回滚',stale:'已失效',rejected:'未通过',succeeded:'已完成',running:'执行中',paused_by_policy:'等待核对',delivery_unknown:'回执未知',accepted:'已受理',sent:'已回传',pending:'待回传',uploaded:'已上传',retry_scheduled:'待恢复',failed:'失败',waiting_dependency:'等待资料'}
const actionId=ref('')
const personal=ref('')
const fileTask=ref<HTMLFormElement>()
const notice=ref('')
function changed(){actionId.value='';notice.value=''}
// 本机演练只会在本人选定的个人资料库里创建原件和成果。
async function localAction(name:'rehearsal'|'reindex'){
  if(!fileTask.value||!personal.value)return
  busy.value=true
  notice.value=''
  error.value=''
  try{
    if(!actionId.value)actionId.value=crypto.randomUUID()
    const doc=name==='rehearsal'
    const res=await fetch('/api/kh/evolution/'+name,{
      method:'POST',signal:AbortSignal.timeout(165000),
      headers:doc?{'Idempotency-Key':actionId.value}:{'Content-Type':'application/json'},
      body:doc?new FormData(fileTask.value):JSON.stringify({library:personal.value})
    })
    const resp=await res.json()
    if(!res.ok)throw new Error(resp.error?.message||'操作未完成，请先核对任务记录。')
    notice.value=doc?'本机演练已完成，可在下方下载 Word。':'已核验 '+resp.data.count+' 份资料的检索索引。'
    await load()
  }catch(reason){error.value=reason instanceof Error?reason.message:'读取失败，请刷新任务记录。'}
  finally{busy.value=false}
}
const editing=ref('')
const initial=()=>({trigger:'',term:'',block:'',queries:['','']})
const form=ref(initial())
function open(row:Episode){
  editing.value=editing.value===row.trace_id?'':row.trace_id
  form.value={...initial(),block:row.evidence[0].block}
}
// 回放只比较独立问题的原文覆盖，模型建议不会自动发布。
async function replay(){
  busy.value=true
  error.value=''
  try{
    const res=await fetch('/api/kh/evolution/'+editing.value+'/replay',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(form.value),signal:AbortSignal.timeout(55000)
    })
    if(!res.ok)throw new Error((await res.json()).error?.message||'请检查原词和两个新问题。')
    editing.value=''
    tab.value='检索经验'
    await load()
  }catch(reason){error.value=reason instanceof Error?reason.message:'回放未完成，请刷新。'}
  finally{busy.value=false}
}
const detail=ref<{trace:string,texts:string[]}>()
async function preview(trace:string){
  if(detail.value?.trace===trace){detail.value=undefined;return}
  busy.value=true
  detail.value=undefined
  error.value=''
  try{
    const res=await fetch('/api/kh/evolution/'+encodeURIComponent(trace)+'/evidence',{signal:AbortSignal.timeout(12000),cache:'no-store'})
    if(!res.ok)throw new Error('引用可能已更新或授权已变化，请刷新。')
    detail.value={trace,texts:(await res.json()).data.map((x:{text:string})=>x.text)}
  }catch(reason){error.value=reason instanceof Error?reason.message:'读取原文失败'}
  finally{busy.value=false}
}
const episodes=computed(()=>data.value?.episodes||[])
const filtered=computed(()=>episodes.value.filter(x=>tab.value!=='冲突待核对'||x.relation==='contradicts'))
const counts=computed(()=>metrics(episodes.value))
// 操作后重新获取当前权限下的结果，网络异常时可重试。
async function load(path=''){
  detail.value=undefined
  busy.value=true
  error.value=''
  try{
    const fetchPage=(key:string)=>fetch('/api/kh/evolution'+key,{method:key?'POST':'GET',signal:AbortSignal.timeout(key.endsWith('/resume')?165000:12000)})
    if(path && !(await fetchPage(path)).ok)throw new Error('操作未完成，请刷新后重试。')
    const response=await fetchPage('')
    if(response.status===401){location.assign('/login');return}
    if(!response.ok)throw new Error('读取失败，请稍后重试。')
    data.value=(await response.json()).data
    if(summaryMode){
      const aggregate=await fetch('/api/kh/evolution/summary',{signal:AbortSignal.timeout(12000)})
      if(!aggregate.ok)throw new Error('总结读取失败，请刷新。')
      summary.value=(await aggregate.json()).data
    }
  }catch(reason){error.value=reason instanceof Error?reason.message:'连接超时'}
  finally{busy.value=false}
}
// 优先展示文件原生的页码、工作表和段落。
function position(b:Evidence){
 const l=b.locator
 return l.page?'第 '+l.page+' 页':l.sheet?l.sheet+' · '+(l.row||'表格'):l.line?'第 '+l.line+' 行':l.paragraph?'段落 '+l.paragraph:'原文片段'
}
onMounted(()=>load())
</script>

<template>
<header><a href="/" class="logo">Knowhub</a><span> / </span><a href="/library">知识库</a><span> / </span><a href="/knowledge">知识簇</a><span> / </span><a :href="summaryMode?'/evolution/':'/evolution/?view=summary'">{{summaryMode?'证据关系':'引用统计'}}</a><a href="/assistant" class="end">打开 kbot ↗</a></header>
<main>
  <div class="title"><div><h1>{{summaryMode?'引用统计':'证据关系'}}</h1><p>{{summaryMode?'统计最近 80 条记录中，当前仍有权使用的原文和引用。':'查看回答引用的原文，核对冲突，管理个人检索经验。'}}</p></div>
  <button @click="load()" :disabled="busy">{{busy?'读取中…':'刷新记录'}}</button></div>
  <p role="alert" v-if="error">{{error}}</p>
  <template v-if="data">
  <section class="metrics">
    <div><label>可用于回答的资料</label><strong>{{data.sources}}</strong></div>
    <div><label>近期回答</label><strong>{{episodes.length}}</strong></div>
    <div><label>降级次数</label><strong>{{counts.degraded}}</strong></div>
    <div><label>响应时间 P95</label><strong>{{counts.p95===null?'—':(counts.p95/1000).toFixed(2)+' s'}}</strong></div>
    <div><label>累计 Token</label><strong>{{data.tokens?.toLocaleString()||'0'}}</strong></div>
  </section>
  <section v-if="summaryMode && summary">
    <div class="row"><strong>原文引用排行</strong><span>{{summary.referenced}} 份原件</span><span>{{summary.conflicts}} 组冲突</span>
    <span>响应时间 P50 {{summary.p50==null?'—':summary.p50+' ms'}}</span><a class="end" href="/evolution/">查看证据关系 →</a></div>
    <div v-if="summary.recent.length===0" class="empty">暂无可统计的原文引用</div>
    <div v-for="item in summary.recent" :key="item.id" class="row">
      <a :href="'/library?source='+encodeURIComponent(item.id)">{{item.name}}</a>
      <progress class="end" :value="item.count" :max="summary.answers"/><span>{{item.count}} 次引用</span>
    </div>
    <div class="row"><b>入库与索引</b><span>已处理 {{data.operations.indexed}} / {{data.sources}} 份</span>
      <span>解析 P95 {{data.operations.parseMs==null?'—':data.operations.parseMs+' ms'}}</span>
      <span>索引 P95 {{data.operations.indexMs==null?'—':data.operations.indexMs+' ms'}}</span></div>
    <div class="row"><b>核验记录</b><span>有引用 {{data.operations.withEvidence}} / {{episodes.length}}</span><span>评分失败 {{episodes.filter(x=>x.scorer_failed).length}} 次</span><span>拦截无效引用 {{episodes.filter(x=>x.invalid_citations).length}} 次</span><span>检索经验命中 {{data.operations.hits}} 次</span></div>
  </section>
  <template v-if="!summaryMode">
  <nav><button v-for="key in ['全部记录','冲突待核对','检索经验','任务回传']" :key="key" :aria-pressed="tab===key" @click="tab=key">{{key}}</button></nav>
  <section v-if="tab==='检索经验'">
    <div class="row"><span>近期命中 {{data.operations.hits}} 次</span><span>已过期 {{data.operations.stale}} 条</span><span>已回滚 {{data.operations.rollbacks}} 条</span></div>
    <div v-if="!data.experiences.length"  class="empty">暂无个人检索经验</div>
    <div v-for="item in data.experiences" :key="item.id" class="row"><span>{{item.trigger_word}} → {{item.term}}</span><b>{{status[item.status]}}</b>
      <span v-if="item.trial && item.baseline">证据命中 {{item.baseline.covered}} → {{item.trial.covered}} / {{item.trial.cases}}</span>
      <button v-if="item.status==='shadow'" @click="load('/'+item.id+'/activate')" :disabled="busy">仅为我启用</button><button v-if="item.status==='active'" @click="load('/'+item.id+'/rollback')" :disabled="busy">回滚</button></div>
  </section>
  <section v-else-if="tab==='任务回传'">
    <div class="row"><strong>本机演练</strong><span>已回传 {{data.operations.sent}}</span><span>恢复 {{data.operations.retries}} 次</span><span>回执待核对 {{data.operations.pending}}</span></div>
    <template v-if="data.libraries?.length">
      <p>原件和 Word 会保存到所选个人库。本机接收回执，不会发送到飞书群。</p>
      <form ref="fileTask" @input="changed" @submit.prevent="localAction('rehearsal')">
        <label>个人资料库<select name="library" v-model="personal" required><option value="" disabled>选择保存位置</option>
          <option v-for="lib in data.libraries" :key="lib.id" :value="lib.id">{{lib.name}}</option></select></label>
        <label>原件或网页快照（合计 16 MB 内）<input required type="file" name="files" multiple></label>
        <label>核对问题<input required name="query" maxlength="500" placeholder="根据所选附件核对要点"></label>
        <button :disabled="busy||!personal">{{busy?'处理中…':'本机生成 Word'}}</button>
        <button type="button" @click="localAction('reindex')" :disabled="busy||!personal">核验资料库索引</button>
      </form>
      <p role="status" v-if="notice">{{notice}}</p>
    </template>
    <div v-if="!data.tasks.length"  class="empty">暂无回传任务</div>
    <div v-for="item in data.tasks" :key="item.id" class="row"><span>{{item.id}}</span><b>{{status[item.state]||item.state}}</b><span>执行 {{item.attempts}} 次</span><span>已完成 {{item.steps}} / 4 步</span>
      <span v-if="item.skill">{{item.reused?'已复用模板':'已保存模板'}}</span>
      <button v-if="item.resumable" :disabled="busy" @click="load('/'+item.id+'/resume')">继续任务</button><a v-if="item.report" :href="'/api/kh/sources/'+encodeURIComponent(item.report)+'/original'">下载 Word ↓</a><span>{{status[item.delivery]||'无回传'}}</span></div>
  </section>
  <section v-else>
    <div class="empty" v-if="!filtered.length"><strong>{{tab==='全部记录'?'暂无原文引用':'当前没有待核对的冲突'}}</strong><p>对话中引用资料后，可在这里查看证据和来源版本。</p><a href="/">进入对话 →</a></div>
    <article v-for="row in filtered" :key="row.trace_id">
      <div class="row"><b :class="{warn:row.relation==='contradicts'}">{{row.outcome==='no_evidence'?'依据不足':row.outcome==='snippets'?'原文摘录':row.relation==='contradicts'?'存在冲突':'原文支持'}}</b><time>{{new Date(row.created_at).toLocaleString('zh-CN')}}</time><span>{{row.evidence.length}} 处引用</span><span v-if="row.degraded">{{row.scorer_failed?'评分降级':'仅原文'}}</span><span v-if="row.invalid_citations">已拦截无效引用</span><span v-if="row.tokens">{{row.tokens.toLocaleString()}} Token</span><span v-if="row.estimatedCny!=null">估算 ¥{{row.estimatedCny}}</span><span class="end">{{row.duration_ms}} ms</span>
        <button v-if="row.evidence.length" :disabled="busy" @click="preview(row.trace_id)">{{detail?.trace===row.trace_id?'收起原文':'核对原文'}}</button></div>
      <div class="line" v-for="(item,i) in row.evidence" :key="i"><i></i><a :href="'/library?source='+encodeURIComponent(item.source)">{{item.name}}</a><span>{{position(item)}}</span><code :title="item.version">{{item.version.slice(0,10)}}</code><a class="end" :href="'/api/kh/sources/'+encodeURIComponent(item.source)+'/original?version='+encodeURIComponent(item.version)">下载原件 ↓</a>
        <blockquote v-if="detail?.trace===row.trace_id">{{detail.texts[i]}}</blockquote>
      </div>
      <footer v-if="row.evidence.length">这组依据有帮助吗？ <button v-for="vote in [1,-1]" :key="vote" :aria-pressed="vote===row.feedback" :disabled="busy" @click="load('/'+row.trace_id+'/feedback?value='+vote)">{{vote===1?'有用':'需要纠正'}}</button><button v-if="row.feedback===1 && row.evidence.length" @click="open(row)" :disabled="busy">{{editing===row.trace_id?'收起':'添加检索别名'}}</button></footer>
      <form v-if="row.feedback===1 && editing===row.trace_id" @submit.prevent="replay">
        <label>依据<select v-model="form.block"><option v-for="(b,i) in row.evidence" :key="i" :value="b.block">{{i+1}} · {{b.name}} · {{position(b)}}</option></select></label>
        <label>常用别名<input required minlength="2" maxlength="60" v-model.trim="form.trigger" placeholder="你通常怎么称呼它"></label>
        <label>原文用词<input maxlength="60" v-model.trim="form.term" placeholder="留空时由模型从原文提取"></label>
        <label v-for="n in [0,1]" :key="n">新问题 {{n+1}}<input required maxlength="200" v-model.trim="form.queries[n]" placeholder="使用该别名提出不同的新问题"></label>
        <button :disabled="busy">{{busy?'正在回放…':'对比检索效果'}}</button>
      </form>
    </article>
  </section>
  </template>
  </template>
</main>
</template>
