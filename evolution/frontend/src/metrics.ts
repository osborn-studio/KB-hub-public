// 最近一次已授权回放的观测数据。
export function metrics(items:{duration_ms:number,degraded:boolean}[]) {
  const sorted=items.map(x=>x.duration_ms).sort((a,b)=>a-b)
  return {p95:sorted[Math.ceil(sorted.length*.95)-1]??null,degraded:items.filter(x=>x.degraded).length}
}
