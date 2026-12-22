// Date-only tasks remain due through the end of their local calendar day.
export function isTaskOverdue(value: string | null, now = new Date()): boolean {
  if (!value) return false
  const deadline = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999` : value)
  return Number.isFinite(deadline.getTime()) && deadline.getTime() < now.getTime()
}
