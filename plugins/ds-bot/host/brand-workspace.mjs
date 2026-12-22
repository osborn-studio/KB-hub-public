// Only the provisioned team workspace's default title is a product label.
// Custom titles, paths, IDs, sessions and file contents stay untouched.
export async function brandWorkspace(registry, path) {
  if (!path) return
  const workspace = await registry.create(path, 'kbot')
  if (workspace.title === 'DS Bot') await workspace.setTitle('kbot')
}
