// Keep the full native picker and motion engine. Add the existing KnowHub
// characters without remapping upstream IDs or rewriting stored preferences.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const adapter = join(dirname(fileURLToPath(import.meta.url)), 'avatar-adapter.mjs')
function replaceOnce(text, anchor, replacement) {
  if (text.split(anchor).length !== 2) throw new Error('Avatar patch anchor changed: ' + anchor)
  return text.replace(anchor, replacement)
}
export function patchCharacters(source) {
  const intro = 'import {registerAvatars, avatarChoices, avatarMarkup} from ' + JSON.stringify(adapter) + ';\n'
  const start = 'export const hasShape ='
  const draw = 'export function characterMarkup(shape, color) {'
  source = replaceOnce(source, start, [
    'registerAvatars(CHARACTERS, SHAPES)',
    'PICKER_SHAPES.push(...avatarChoices.map(v => v.id))',
    start,
  ].join('\n'))
  return intro + replaceOnce(source, draw, draw + '\n  const kh = avatarMarkup(shape, color, INKS, MASK_ID)\n  if (kh !== undefined) return kh')
}
export const avatarPlugin = {name:'knowhub-animated-avatars',setup(build) {
  build.onLoad({filter:/[\\/]src[\\/]shared[\\/]characters\.js$/}, args => ({
    contents:patchCharacters(readFileSync(args.path,'utf8')),loader:'js',resolveDir:dirname(args.path),
  }))
  build.onLoad({filter:/[\\/]src[\\/]client[\\/]bot-settings\.js$/}, args => {
    let source = 'import {avatarChoiceId} from ' + JSON.stringify(adapter) + ';\n' + readFileSync(args.path,'utf8')
    source = replaceOnce(source, 'const shapes = [...PICKER_SHAPES, ...Object.keys(SHAPES).filter(id => !builtIn.has(id)', 'const shapes = [...PICKER_SHAPES, ...Object.keys(SHAPES).filter(id => !builtIn.has(id) && avatarChoiceId(id) === id')
    source = replaceOnce(source, "'aria-pressed': !hasPhoto && look.shape === id", "'aria-pressed': !hasPhoto && avatarChoiceId(look.shape) === id")
    return {contents:source,loader:'js',resolveDir:dirname(args.path)}
  })
}}
