// A structured private channel to the Python plugin host. Never a browser API.
import { fork } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
const child=fork(fileURLToPath(new URL('./bootstrap.mjs',import.meta.url)),[],{
  stdio:['ignore','pipe','pipe','ipc'],env:process.env,windowsHide:true,
});
let stopping=false;
const emit=value=>process.stdout.write(JSON.stringify(value)+'\n');
// Private launch URLs must not be mixed into human-readable log output.
const scrub=text=>text.replace(/([?&]token=)[^\s&]+/g,'$1<redacted>');
for(const stream of [child.stdout,child.stderr])stream.on('data',data=>process.stderr.write(scrub(String(data))));
child.on('message',message=>{
  if(message?.type==='ready')emit({...message,worker_pid:child.pid});
  else if(message?.type==='fatal')emit({type:'fatal',message:'DS Bot 插件启动失败，请检查本机私有日志'});
  else if(message?.type==='shutdown-complete'){stopping=true;process.exitCode=0;}
});
child.on('error',()=>emit({type:'fatal',message:'DS Bot 插件进程创建失败'}));
child.on('exit',code=>{if(!stopping)emit({type:'fatal',message:'DS Bot 插件进程已退出'});process.exit(code??1);});
const stop=()=>{if(stopping)return;stopping=true;if(child.connected)child.send({type:'shutdown'});setTimeout(()=>child.kill(),3000).unref();};
createInterface({input:process.stdin}).on('line',line=>{try{if(JSON.parse(line).type==='shutdown')stop();}catch{}}).on('close',stop);
process.on('SIGTERM',stop);process.on('SIGINT',stop);
