import {api,patch,post,type Permissions} from './knowhub'
export type CalendarEvent={id:string;library_id:string;owner_id:string;title:string;start_at:string;end_at:string;all_day:boolean;participants:string;location:string;meeting_url:string;description:string;revision:number;permissions:Permissions}
export type EventDraft=Pick<CalendarEvent,'title'|'start_at'|'end_at'|'all_day'|'participants'|'location'|'meeting_url'|'description'>
export const localDate=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
export const localDateTime=(d:Date)=>`${localDate(d)}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
export const addDays=(d:Date,n:number)=>{const out=new Date(d);out.setDate(out.getDate()+n);return out}
export const midnight=(d:Date)=>new Date(d.getFullYear(),d.getMonth(),d.getDate())
export const calendarApi={
 list:(library:string,start:Date,end:Date)=>api<CalendarEvent[]>(`/calendar/events?${new URLSearchParams({library_id:library,start:start.toISOString(),end:end.toISOString()})}`),
 create:(library:string,body:EventDraft)=>post<CalendarEvent>('/calendar/events',{library_id:library,...body}),
 update:(event:CalendarEvent,body:EventDraft)=>patch<CalendarEvent>(`/calendar/events/${encodeURIComponent(event.id)}`,{revision:event.revision,...body}),
 remove:(event:CalendarEvent)=>api(`/calendar/events/${encodeURIComponent(event.id)}?revision=${event.revision}`,{method:'DELETE'}),
}
