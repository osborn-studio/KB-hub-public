'use client';
import {useState} from 'react';
import {errorText,Member,put,useResource} from '@/lib/knowhub';
import {ErrorBox,Loading,Modal} from './UI';

type Rights={read:boolean;answer:boolean;upload:boolean;edit:boolean};
type Snapshot={member:Member;library_id:string;folder_id:string|null;direct:Rights|null;effective:Rights;parent_effective:Rights|null;public:boolean;revision:string;levels:{folder_id:string|null;name:string;restricted:boolean;matched:(Rights&{subject_type:string;name:string})[]}[]};
const actions=['read','answer','upload','edit'] as const;
const labels={read:'可查看',answer:'可回答',upload:'上传文件',edit:'编辑内容'};
export default function MemberPermissions({memberId,libraryId,folderId}:{memberId:string;libraryId:string;folderId:string}){
 const path=`/members/${encodeURIComponent(memberId)}/permissions?library_id=${encodeURIComponent(libraryId)}${folderId?'&folder_id='+encodeURIComponent(folderId):''}`;
 const resource=useResource<Snapshot>(path);const [editing,setEditing]=useState(false);const [saved,setSaved]=useState(false);
 if(resource.error)return <ErrorBox error={resource.error} retry={resource.reload}/>;
 if(resource.loading||!resource.data)return <Loading/>;
 const data=resource.data;
 return <div className="kh-member-permissions">
  <div className="kh-toolbar"><h3>{data.member.name} · 当前实际权限</h3><button className="primary push" disabled={!data.member.active||data.member.role==='admin'} onClick={()=>{setSaved(false);setEditing(true);}}>编辑资源权限</button></div>
  {saved&&<p role="status" className="kh-evidence">权限已保存，后端立即生效。下表已更新为实际可用权限。</p>}
  {!data.member.active?<p className="kh-evidence">此成员已停用，公司与个人资源访问全部关闭。可在“编辑账号与角色”中启用。</p>:data.member.role==='admin'?<p className="kh-evidence">管理员可管理全部公司知识库。若需按资源限制访问，请先在“编辑账号与角色”中改为普通成员。</p>:<p className="kh-muted">直接授权与部门、全员授权合并生效；取消查看或操作的直接授权不等于撤销继承权限。文件夹只能收窄上级范围。可回答必须同时可查看；任何匹配规则禁止回答时，不会被其他授权放开。</p>}
  <div className="kh-table-wrap"><table className="kh-table"><thead><tr><th>权限</th><th>当前位置直接授权</th>{data.parent_effective&&<th>上级允许</th>}<th>实际生效</th></tr></thead><tbody>{actions.map(action=><tr key={action}><td>{labels[action]}</td><td>{data.direct?(data.direct[action]?'授予':'未授予'):'未单独设置'}</td>{data.parent_effective&&<td>{data.parent_effective[action]?'允许':'不允许'}</td>}<td><strong>{data.effective[action]?'允许':'不允许'}</strong></td></tr>)}</tbody></table></div>
  <details className="kh-card"><summary>查看权限来源与继承路径</summary>{data.public&&<p>公共知识库向有效公司成员开放根目录读取。</p>}{data.levels.map(level=><div key={level.folder_id||'root'}><h4>{level.name}{level.restricted?'（已限制访问范围）':''}</h4>{level.matched.length?level.matched.map((grant,i)=><p key={i}>{grant.subject_type==='user'?'成员':grant.subject_type==='department'?'部门':'全员'}：{grant.name} · {actions.filter(a=>grant[a]).map(a=>labels[a]).join('、')||'没有授予权限'}</p>):<p className="kh-muted">{level.restricted?'此处没有匹配此成员的授权，访问被限制。':'没有匹配的直接授权；按公共库或上级规则处理。'}</p>}</div>)}</details>
  {editing&&<MemberGrantEditor path={path} data={data} onClose={()=>setEditing(false)} onSaved={value=>{resource.setData(value);setEditing(false);setSaved(true);}}/>}
 </div>;
}
function MemberGrantEditor({path,data,onClose,onSaved}:{path:string;data:Snapshot;onClose:()=>void;onSaved:(value:Snapshot)=>void}){
 const [inherit,setInherit]=useState(!data.direct);const [rights,setRights]=useState<Rights>(data.direct||{read:false,answer:false,upload:false,edit:false});const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 const dirty=inherit!==!data.direct||(!inherit&&actions.some(a=>rights[a]!==data.direct?.[a]));
 const firstRestriction=!!data.folder_id&&!data.levels[data.levels.length-1].restricted&&!inherit;
 return <Modal drawer title={`编辑资源权限 · ${data.member.name}`} dirty={dirty} onClose={()=>{if(!busy)onClose();}}><form className="kh-form" onSubmit={async e=>{e.preventDefault();if(firstRestriction&&!window.confirm('这是此文件夹的首条授权，将使没有匹配授权的其他普通成员无法访问。确认限制此文件夹的访问范围？'))return;setBusy(true);setError('');try{onSaved(await put<Snapshot>(path,{inherit,...rights,revision:data.revision}));}catch(e){setError(errorText(e));}finally{setBusy(false);}}}>
  <p>仅修改「{data.member.name}」在「{data.levels[data.levels.length-1].name}」的直接授权。其他成员与部门的授权记录保持不变。</p>
  <label className="kh-check"><input type="checkbox" checked={inherit} disabled={busy} onChange={e=>setInherit(e.target.checked)}/>不单独设置，使用继承规则</label>
  <fieldset disabled={inherit||busy} className="kh-card"><legend>直接授权</legend>{actions.map(action=><label className="kh-check" key={action}><input type="checkbox" checked={rights[action]} onChange={e=>{const checked=e.target.checked;setRights(old=>action==='read'&&!checked?{read:false,answer:false,upload:false,edit:false}:{...old,[action]:checked,...(checked&&action!=='read'?{read:true}:{})});}}/>{labels[action]}</label>)}</fieldset>
  <p className="kh-muted">可查看、上传和编辑采用合并授权；取消“可回答”则明确禁止 AI 使用该范围的资料，即使部门或全员允许也不会放开。保存后请以“实际生效”为准。</p>
  {firstRestriction&&<p className="kh-evidence">该文件夹尚未设置独立授权；新增首条规则会限制其他未匹配成员的访问。</p>}
  {error&&<ErrorBox error={error}/>}<div className="kh-form-actions"><button className="primary" disabled={busy||!dirty}>{busy?'正在保存…':'保存成员权限'}</button></div>
 </form></Modal>;
}
