// Run after npm ci in ../runtime; installs the committed, prebuilt avatar client.
import {readFileSync, copyFileSync} from 'node:fs'
import {dirname, resolve, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const plugin = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const installed = join(plugin, 'runtime/node_modules/ds-bot')
const version = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')).version
const expected = JSON.parse(readFileSync(join(plugin,'plugin.json'),'utf8')).version
if (version !== expected) throw new Error(`Expected DS Bot ${expected}; found ${version}. Rebuild against the new version before installing.`)
copyFileSync(join(plugin, 'client/knowhub-client.js'), join(installed, 'client.js'))
console.log('Installed KnowHub client with native 3D and 14 distinct KnowHub avatar shapes (48 saved avatar IDs remain compatible).')
