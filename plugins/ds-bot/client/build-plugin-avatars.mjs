// Reuse the exact avatar renderer and legacy mapping from the native Bot client.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { avatarPlugin } from './avatar-patch.mjs'
const here = dirname(fileURLToPath(import.meta.url))
const { build } = createRequire(resolve(process.argv[2] || resolve(here, '../runtime'), 'package.json'))('esbuild')
await build({
  stdin: { contents: `export {lookOf,characterMarkup,MASK_ID} from './upstream/src/client/characters.js'; export {avatarVariants} from './client/avatar-adapter.mjs'`, resolveDir: resolve(here, '..'), loader:'js' },
  bundle: true, format:'esm', platform:'browser', target:'es2022', charset:'utf8',
  outfile:resolve(here,'../../../sirchmunk/web/lib/bot-avatars.js'), plugins:[avatarPlugin],
})
