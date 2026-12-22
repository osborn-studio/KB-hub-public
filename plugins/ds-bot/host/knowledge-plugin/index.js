import { defineTool } from '@deepseek-ai/dsh-tools';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
export const name='knowhub-dsbot-capabilities';
export const inject=['tools','skills','connection','sessionController'];
export function apply(ctx){
 const base=process.env.KH_API_URL;
 const headers={'content-type':'application/json',authorization:'Bearer '+process.env.KH_ASSISTANT_TOKEN};
 const lease=async signal=>{
  const response=await fetch(base+'/api/kh/assistant/lease',{headers,signal});
  if(!response.ok)throw new Error('KnowHub execution authorization is no longer valid');
 };
 const forward=async(name,args,signal)=>{
  let destination;
  if(name==='upload_file' && args.file_path!==undefined){
   if(!isAbsolute(args.file_path)||args.text_content!==undefined||args.content_base64!==undefined)throw new Error('file_path must be absolute and cannot be combined with inline content');
   const info=await stat(args.file_path);
   const maximum=Number(process.env.KNOWHUB_BOT_MAX_BYTES||8*1024*1024);
   if(!info.isFile()||info.size>maximum)throw new Error('Local upload exceeds the Bot file transfer budget');
   const {file_path,...rest}=args;args={...rest,content_base64:(await readFile(file_path)).toString('base64')};
  }
  if(name==='download_file'){
   if(typeof args.destination!=='string'||!isAbsolute(args.destination))throw new Error('Choose an absolute destination path for the original file');
   const {destination:target,...rest}=args;destination=target;args=rest;
  }
  const response=await fetch(base+'/api/kh/assistant/tool',{method:'POST',headers,body:JSON.stringify({name,args}),signal});
  if(!response.ok)throw new Error('KnowHub tool refused: HTTP '+response.status);
  const result=(await response.json()).data;
  if(destination){
   const {content_base64,...metadata}=result;
   const data=Buffer.from(content_base64,'base64');
   await writeFile(destination,data,{flag:'wx'});
   return {...metadata,path:destination,bytes:data.length};
  }
  return result;
 };
 const global=process.env.KH_LIBRARY_ID==='*';
 ctx.skills.registerProvider(()=>({name:'knowhub',list:async()=>[{name:'kh-organize',description:global?'管理全部知识库，跨库检索、读取与写入':'整理当前授权知识库',provider:'knowhub',source:'bundled',rank:100,invocation:{modelInvocable:true,userInvocable:true}}],
  get:async()=>({name:'kh-organize',description:'知识库管理',content:global?
   '你是整个 KnowHub 的助手，不绑定单库。用 kh_list_libraries 发现知识库；kh_search、kh_list_files 默认跨库，kh_read_file 读取原文。用户已授权知识库全部操作，按用户意图直接执行。用 kh_api_schema 查找业务 API，用 kh_api_request 调用 GET/POST/PUT/PATCH/DELETE，继承当前账号权限。写入时指定目标 library_id；用 kh_upload_file 上传或替换文件；笔记、待办、Wiki、目录等通过业务 API 管理。引用需标明来源与版本，不虚构材料。破坏性操作应与用户指令范围一致。':
   '先使用 kh_search 或 kh_list_files，接着 kh_read_file 阅读原文；回答标明来源和版本。产物用 kh_propose_artifact 提案。'})}));
 const definitions=[
  ['list_files','列出当前知识库授权资料',{}],
  ['search','搜索当前授权知识库原文',{query:{type:'string',required:true}}],
  ['read_file','分页读取授权原文和可引用块；返回 next_offset 时可继续读取',{source_id:{type:'string',required:true},version_id:{type:'string'},offset:{type:'integer'},limit:{type:'integer'}}],
  ['propose_artifact','提出笔记或待办草稿，等待用户确认',{kind:{type:'string',enum:['note','todo'],required:true},title:{type:'string',required:true},content:{type:'string',required:true},source_ids:{type:'array',items:{type:'string'}}}],
  ['submit_result','提交已确认待办的最终Markdown及逐字原文引文',{run_id:{type:'string',required:true},markdown:{type:'string',required:true},citations:{type:'array',items:{type:'object',additionalProperties:false,properties:{source_id:{type:'string'},version_id:{type:'string'},excerpt:{type:'string'}}}}}],
  ['report_run','报告任务失败或取消',{run_id:{type:'string',required:true},status:{type:'string',enum:['failed','cancelled'],required:true},message:{type:'string',required:true}}],
 ];
 if(global){
  for(const item of definitions){
   item[1]=item[1].replaceAll('当前知识库','全部知识库').replaceAll('当前授权知识库','全部授权知识库');
   item[2].library_id={type:'string',description:'可选目标知识库；检索省略时覆盖全部可访问知识库，写入草稿时必须指定'};
  }
  definitions.push(
   ['list_libraries','列出全部可访问知识库及其读写权限',{}],
   ['api_schema','发现知识库业务 API。query 为路径关键词，如 notes、tasks、wiki、libraries；返回对应方法和参数定义',{query:{type:'string'}}],
   ['api_request','以当前账号权限调用知识库业务 API，支持创建、编辑、删除与管理。path 如 /libraries 或 /notes；POST /notes 的 body 包括 library_id、title、markdown；写入前先查询现有对象与接口',{method:{type:'string',enum:['GET','POST','PUT','PATCH','DELETE'],required:true},path:{type:'string',required:true},query:{type:'object',additionalProperties:true},body:{type:'object',additionalProperties:true}}],
   ['download_file','将授权文件原件下载到绝对路径 destination，供编辑 Office/PDF 等文件；目标须不存在，返回文件路径和版本信息',{source_id:{type:'string',required:true},version_id:{type:'string'},destination:{type:'string',required:true}}],
   ['upload_file','向指定知识库上传或替换文件，保留历史版本。file_path（本机绝对路径）、text_content、content_base64 三选一。Office 文件编辑后用 file_path 和 replaces_id 回写',{library_id:{type:'string',required:true},filename:{type:'string',required:true},file_path:{type:'string'},text_content:{type:'string'},content_base64:{type:'string'},folder_id:{type:'string'},replaces_id:{type:'string'},idempotency_key:{type:'string'}}],
  );
 }
 for(const [id,description,parameters] of definitions)ctx.tools.register(defineTool({name:'kh_'+id,description,parameters,
  output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  execute:async(args,exec)=>JSON.stringify(await forward(id,args,exec.signal))}));
 // Guard is synchronous in DSH. Revocation is checked in the async dispatch
 // middleware as well as the platform's model/knowledge boundaries.
 // No additional tool gate: preserve upstream tools and per-Bot permission choices.
 ctx.on('tools/execute',async(exec,next)=>{await lease(exec.signal);return next();});
 ctx.effect(()=>ctx.connection.fetch.register({path:'/api/kh-plugin',methods:['POST'],requestBody:'buffered',fetch:async request=>{
  try{
   const value=await request.json();await lease(request.signal);
   if(value.action!=='prompt')return Response.json({error:'unsupported action'},{status:400});
   const sessionId=value.session_id||value.bot_id;
   if(typeof sessionId!=='string'||typeof value.text!=='string'||typeof value.run_id!=='string')return Response.json({error:'invalid prompt'},{status:400});
   await ctx.sessionController.prompt({requestId:value.run_id,sessionId,mode:'queue',content:[{type:'text',text:'当前用户已确认该知识库待办。只使用当前授权库原文，完成后调用kh_submit_result，找不到依据调用kh_report_run。不得把业务待办自动标完成。\n'+value.text}]},request.signal);
   return Response.json({accepted:true,session_id:sessionId});
  }catch{return Response.json({error:'plugin request refused'},{status:403});}
 }}),'KnowHub private task bridge');
}
