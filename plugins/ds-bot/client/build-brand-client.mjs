// Build the original DS Bot client with a narrow, reproducible character override.
// Usage: node client/build-brand-client.mjs <directory containing esbuild>
import {createRequire} from 'node:module'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {avatarPlugin} from './avatar-patch.mjs'
import {brandPlugin} from './brand-patch.mjs'
import {avatarChoices,avatarVariants,avatarCss} from './avatar-adapter.mjs'
const plugin=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const anchor=resolve(process.argv[2]||join(plugin,'runtime'),'package.json')
const {build}=createRequire(anchor)('esbuild')
const source=join(plugin,'upstream')
const readingCss=readFileSync(join(plugin,'client/reading.css'),'utf8')+'\n'+avatarCss
const result=await build({absWorkingDir:source,entryPoints:['src/client/index.js'],bundle:true,format:'cjs',platform:'browser',target:'es2022',
  external:['react','react-dom','@deepseek-ai/dsh-client-ui-primitives'],treeShaking:false,charset:'utf8',write:false,
  nodePaths:[join(dirname(anchor),'node_modules'),join(plugin,'runtime/node_modules')],
  preserveSymlinks:true,
  plugins:[avatarPlugin,brandPlugin,{
    name:'ds-bot-deep-view-rich-split',
    setup(builder) {
      builder.onResolve({filter:/^\.\/rich-lazy\.jsx$/}, args => {
        if (args.importer.replaceAll('\\','/').includes('/src/deep-view/')) {
          return {path:join(source,'src/deep-view/react/rich-lazy-plugin.jsx')}
        }
      })
    },
  }]})
const output=`// DS Bot source client with Knowhub Me avatar; see client/build-brand-client.mjs.\nwindow.__ModuleLoader__.load({id:'ds-bot',factory:(require)=>{const module={exports:{}};\n${result.outputFiles[0].text}\ndocument.documentElement.dataset.knowhub='';\nif(!document.getElementById('knowhub-reading-style')){const style=document.createElement('style');style.id='knowhub-reading-style';style.textContent=${JSON.stringify(readingCss)};document.head.appendChild(style);}\nreturn Object.defineProperty({...module.exports},Symbol.toStringTag,{value:'Module'});}});\n`
writeFileSync(join(plugin,'client/knowhub-client.js'),output)
writeFileSync(join(plugin,'runtime/node_modules/ds-bot/client.js'),output)
console.log(`Built DS Bot source client with native 3D characters plus ${avatarChoices.length} shape choices and ${avatarVariants.length} compatible avatars (${Buffer.byteLength(output)} bytes)`)
