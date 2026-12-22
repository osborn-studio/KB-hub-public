'use client'
import {useEffect, useRef, useState} from 'react'
import {languageRequest, LanguageTask, waitTask} from '@/lib/language'
import {ErrorBox, Loading, useDirty} from './UI'

type Provider = {enabled:boolean; endpoint:string; has_key?:boolean; api_key?:string; clear_key?:boolean; timeout_seconds:number; provider?:string; model?:string; reasoning_effort?:string; engine?:string; voice?:string; format?:string; speed?:number}
type Config = {version:number; translation:Provider; speech:Provider; limits:Record<string,number>; worker?:{available:boolean}}

export default function LanguageSettings() {
  const [config,setConfig]=useState<Config|null>(null)
  const [error,setError]=useState(''), [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false), [dirty,setDirty]=useState(false)
  const controller=useRef<AbortController|null>(null)
  useDirty(dirty)
  useEffect(()=>{const ac=new AbortController(); controller.current=ac; languageRequest<Config>('/config',undefined,ac.signal).then(setConfig).catch(e=>{if(!ac.signal.aborted)setError(e.message)});return()=>controller.current?.abort()},[])
  function update(kind:'translation'|'speech', field:string, value:string|boolean|number) {
    setConfig(old=>old?{...old,[kind]:{...old[kind],[field]:value}}:old);setDirty(true);setNotice('')
  }
  async function save() {
    if(!config)return
    setBusy(true);setError('');setNotice('')
    try {
      const clean=(value:Provider)=>{const {has_key,...rest}=value;return rest}
      const result=await languageRequest<Config>('/config',{translation:clean(config.translation),speech:clean(config.speech),limits:config.limits},undefined,'PUT')
      setConfig(result);setDirty(false);setNotice('配置已保存。请启动独立语言 worker 后测试服务。')
    } catch(e){setError(e instanceof Error?e.message:'保存失败')} finally{setBusy(false)}
  }
  async function test(kind:'translation'|'speech') {
    setError('');setNotice('已提交固定样例测试，等待语言 worker。');setBusy(true)
    const ac=new AbortController();controller.current?.abort();controller.current=ac
    try {
      const task=await languageRequest<LanguageTask>('/config/test',{kind},ac.signal)
      const result=await waitTask(task,ac.signal)
      setNotice(kind==='translation'?'翻译服务测试成功：'+(result.text || ''):'语音服务已返回音频。请在阅读页点击朗读验证实际播放与音质。')
    }catch(e){if(!ac.signal.aborted)setError(e instanceof Error?e.message:'测试失败')}
    finally{if(!ac.signal.aborted)setBusy(false)}
  }
  if(!config)return error?<ErrorBox error={error}/>:<Loading/>
  const field=(kind:'translation'|'speech',key:keyof Provider,label:string,placeholder='',type='text')=><label className="kh-language-field" key={key}>{label}<input type={type} autoComplete={type==='password'?'new-password':'off'} value={String(config[kind][key]??'')} placeholder={placeholder} disabled={busy} onChange={e=>update(kind,key,type==='number'?Number(e.target.value):e.target.value)}/></label>
  return <div className="kh-language-settings">
    <h2>翻译与朗读</h2><p className="kh-muted">为阅读页与已完成回答提供英文转中文和朗读。服务默认关闭；原文与引用保持不变。</p>
    <p className="kh-muted">语言任务进程：{config.worker?.available ? '运行中' : '尚未运行，请按本地接入文档启动 worker'}</p>
    {(['translation','speech'] as const).map(kind=><section className="kh-language-config" key={kind}>
      <h3>{kind==='translation'?'EasyTL 翻译':'朗读服务'}</h3>
      <label className="kh-language-switch"><input type="checkbox" checked={config[kind].enabled} disabled={busy} onChange={e=>update(kind,'enabled',e.target.checked)}/>启用{kind==='translation'?'翻译':'朗读'}</label>
      {kind==='translation'?<><p className="kh-muted">通过 EasyTL 0.6.0 调用 OpenAI 接口，目标为简体中文。兼容服务需要单独测试。</p>{field(kind,'endpoint','服务地址','留空使用 OpenAI 官方地址')}{field(kind,'model','模型 ID','填写供应商实际可用的模型')}<label className="kh-language-field">推理强度（供应商支持时）<select value={config.translation.reasoning_effort || ''} disabled={busy} onChange={e=>update(kind,'reasoning_effort',e.target.value)}><option value="">供应商默认</option><option value="low">低（翻译推荐）</option><option value="medium">中</option><option value="high">高</option></select></label></>:<><p className="kh-muted">支持 VoiceStudio 或 OpenAI 兼容朗读服务，例如硅基流动。</p>{field(kind,'endpoint','朗读服务地址','http://127.0.0.1:3900')}{field(kind,'engine','模型 / 引擎 ID','供应商模型 ID 或本地引擎 ID')}{field(kind,'voice','音色 ID','供应商音色 ID 或本地 voice profile ID')}{field(kind,'speed','默认语速','1','number')}<label className="kh-language-field">音频格式<select value={config.speech.format} disabled={busy} onChange={e=>update(kind,'format',e.target.value)}><option value="wav">WAV</option><option value="mp3">MP3（服务需支持编码）</option></select></label></>}
      {field(kind,'api_key',config[kind].has_key?'服务密钥（已保存，留空保留）':'服务密钥',kind==='speech'?'填写供应商密钥；本地服务按需填写':'填写 API key','password')}
      {config[kind].has_key&&<label className="kh-language-switch"><input type="checkbox" checked={!!config[kind].clear_key} onChange={e=>update(kind,'clear_key',e.target.checked)} disabled={busy}/>清除已保存的密钥</label>}
      {field(kind,'timeout_seconds','单次调用超时（秒）','90','number')}
      <button type="button" disabled={busy||dirty||!config[kind].enabled} onClick={()=>void test(kind)}>测试{kind==='translation'?'翻译':'朗读'}服务</button>
    </section>)}
    <details><summary>任务与缓存限制</summary><div className="kh-language-limits">{Object.entries(config.limits).map(([key,value])=><label className="kh-language-field" key={key}>{({max_task_seconds:'整项任务时限（秒）',max_chars:'单篇字符上限',max_pending:'每用户等待任务上限',max_queue:'全局等待任务上限',segment_chars:'语音分段字符上限',first_segment_chars:'朗读首段字符上限',translation_batch_chars:'每批翻译字符上限',first_translation_chars:'首批翻译字符上限',cache_days:'产物保留天数',max_audio_mb:'每用户音频缓存上限（MB）',per_user_per_minute:'每用户每分钟新任务上限'} as Record<string,string>)[key] || key}<input type="number" value={value} disabled={busy} onChange={e=>{setConfig({...config,limits:{...config.limits,[key]:Number(e.target.value)}});setDirty(true)}}/></label>)}</div></details>
    <p className="kh-muted">测试会发送固定样例，可能产生供应商费用或本地推理开销。服务密钥加密保存在服务器，读取时不回显。</p>
    <div className="kh-actions"><button type="button" className="primary" disabled={busy||!dirty} onClick={()=>void save()}>{busy?'处理中…':'保存语言配置'}</button>{busy&&<button onClick={()=>{controller.current?.abort();setBusy(false);setNotice('已停止等待；已提交任务可能继续执行。')}}>停止等待</button>}</div>
    {error&&<ErrorBox error={error}/>}{notice&&<p role="status">{notice}</p>}
  </div>
}
