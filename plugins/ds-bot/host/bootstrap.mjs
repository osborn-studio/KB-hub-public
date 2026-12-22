// Adapt the upstream app's plain-Node runProfile/IPC pattern; no Electron shell.
// DS Bot is Apache-2.0. The upstream host pattern credits DSH (MIT); see NOTICE.
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { brandWorkspace } from './brand-workspace.mjs';
const anchor=fileURLToPath(new URL('../runtime/package.json',import.meta.url));
const require=createRequire(anchor);
const load=async name=>import(pathToFileURL(require.resolve(name)).href);
const send=message=>new Promise(done=>{if(process.send&&process.connected)process.send(message,()=>done());else done();});
let running,stopping=false;
const stop=async()=>{if(stopping)return;stopping=true;await running?.shutdown.shutdown(0);await send({type:'shutdown-complete'});process.disconnect?.();};
process.on('message',message=>{if(message?.type==='shutdown')void stop();});
process.on('disconnect',()=>void stop());
try{
 const {initProfile,loadProfileDirectory,loadLayeredEnv}=await load('@deepseek-ai/dsh-app-boot');
 const {runProfile}=await load('@deepseek-ai/dsh/profile-boot');
 const profileDir=resolve(process.env.DSH_HOME,'profiles/knowhub-plugin');
 const bundles=['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','ds-bot','knowhub-dsbot-capabilities'];
 initProfile(profileDir,bundles);
 const profile=loadProfileDirectory('dsh',profileDir,anchor);
 if(profile.skippedBundles.some(row=>bundles.includes(row.packageName)))throw new Error('A required plugin bundle could not be loaded');
 running=await runProfile({environment:loadLayeredEnv('dsh'),profile:'knowhub-plugin',
  resolvedProfile:{profile,installAnchor:anchor},patchFiles:[],
  args:['--no-open','--host','127.0.0.1','--port',process.env.KH_PORT||'0','--public-url',process.env.KH_PUBLIC_URL],
 });
 for(const service of ['webServer','connection','sessionController','workspaceRegistry']){
  if(!running.ctx.get(service))throw new Error('DSH required service missing: '+service);
 }
 await brandWorkspace(running.ctx.get('workspaceRegistry'),process.env.KH_WORKSPACE);
 const port=running.ctx.get('webServer').port;
 const url=running.ctx.get('connection').authenticatedUrl('http://127.0.0.1:'+port);
 await send({type:'ready',url});
}catch(error){
 // Private operator log only; no environment or configuration dumps.
 console.error(error?.stack||String(error));
 await send({type:'fatal',message:'DS Bot plugin activation failed'});
 process.exitCode=1;
 if(process.connected)process.disconnect();
}
