const TEAM_TOOLS=new Set(['list_bots','message_bot','stop_bot','create_bot','update_bot',
 'list_bot_models','create_group','update_group','group_todo','delete_group','post_to_group',
 'ask_user','show_view','read_own_chat','list_own_chats','read_chat','read_group_chat',
 'list_capabilities','read_capability','bot_task','list_tasks','read_task','stop_task',
 'group_relay','group_task','group_goal']);
const KNOWLEDGE_TOOLS=new Set(['kh_list_files','kh_read_file','kh_search','kh_propose_artifact','kh_submit_result','kh_report_run']);
export function toolAllowed(name,args={}){
 if(KNOWLEDGE_TOOLS.has(name))return true;
 if(name==='skill')return ['kh-organize','goal-grill','ds-bot-manual'].includes(args.name);
 if(!TEAM_TOOLS.has(name))return false;
 if(['create_bot','update_bot','create_group','update_group'].includes(name)){
  for(const key of ['workDir','work_dir','permission','permissions','tools','provider','base_url','api_key','connectors'])if(args[key]!=null)return false;
  if(args.model!=null&&args.model!=='knowhub/knowhub')return false;
  // Upstream avatar strings support host files and HTTP URLs. Only inline image
  // bytes may cross this capability boundary; empty clears an existing avatar.
  if(args.avatar!=null&&args.avatar!==''&&!(typeof args.avatar==='string'&&/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(args.avatar)))return false;
 }
 return true;
}
