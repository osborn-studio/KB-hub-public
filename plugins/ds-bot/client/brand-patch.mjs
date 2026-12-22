// Presentation only: keep upstream protocol IDs, translation keys and user data.
import {readFileSync} from 'node:fs'
import {basename,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
const mark = join(dirname(fileURLToPath(import.meta.url)), 'kbot-mark.mjs')

export function patchBrand(file, source) {
  if (file === 'dsh-primitives.js') {
    if (!source.includes('FishLogo, MarkdownText')) throw new Error('kbot primitive patch anchor changed')
    source = `export {KbotMark as FishLogo} from ${JSON.stringify(mark)};\n` + source.replace('FishLogo, MarkdownText','MarkdownText')
  } else if (file === 'index.js') {
    const anchor = 'const installShell = () => ['
    if (!source.includes(anchor)) throw new Error('kbot hero patch anchor changed')
    // Shell group also stays mounted in the native Agent view shown in the rail.
    source = `import {KbotMark} from ${JSON.stringify(mark)};\n` + source.replace(anchor,
      anchor + "\n    () => shadow('conversation.hero.brand.mark', {priority: BOT_PRIORITY}, KbotMark),")
  } else if (file === 'i18n.js') {
    const anchor = 'return bound ? bound(key, params) : fill(key, params)'
    if (!source.includes(anchor)) throw new Error('kbot translation patch anchor changed')
    // Rebrand translated templates before interpolating user-supplied names.
    source = source.replace(anchor, "return fill((bound ? bound(key) : key).replaceAll('DS Bot', 'kbot'), params)")
    source = source.replace('message.replace(pattern, template)', "message.replace(pattern, template.replaceAll('DS Bot', 'kbot'))")
  } else if (['sidebar.js', 'about.js', 'notify.js', 'branding.js'].includes(file)) {
    source = source.replaceAll("'DS Bot'", "'kbot'")
  } else if (file === 'diagnostics.js') {
    source = source.replaceAll('DS Bot copied the diagnostics', 'kbot copied the diagnostics')
  }
  return source
}

export const brandPlugin = {name:'knowhub-kbot-brand',setup(build) {
  build.onLoad({filter:/[\\/]src[\\/]client[\\/](index|dsh-primitives|i18n|sidebar|about|notify|branding|diagnostics)\.js$/},args=>({
    contents:patchBrand(basename(args.path),readFileSync(args.path,'utf8')),
    loader:'js',resolveDir:dirname(args.path),
  }))
}}
