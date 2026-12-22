import {localDateTime} from './calendar'

export function taskTimeRange(start = new Date(), minutes = 60) {
  const from = new Date(start)
  from.setSeconds(0, 0)
  return {start:localDateTime(from), due:localDateTime(new Date(from.getTime()+minutes*60000))}
}

export function taskTimeISO(value:string) {
  const date = new Date(value)
  if (!value || !Number.isFinite(date.getTime()) || localDateTime(date)!==value) {
    throw new Error('请选择有效的电脑本地时间')
  }
  return date.toISOString()
}

export function taskTimePayload(start:string,due:string) {
  const start_at=taskTimeISO(start),due_at=taskTimeISO(due)
  if(Date.parse(due_at)<=Date.parse(start_at)) throw new Error('截止时间必须晚于开始时间')
  return {start_at,due_at}
}
