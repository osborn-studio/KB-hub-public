'use client'
import {useEffect} from 'react'
import {useRouter} from 'next/navigation'
import {Loading} from '@/components/knowhub/UI'
export default function CalendarRedirect(){
  const router=useRouter()
  useEffect(()=>{const query=new URLSearchParams(window.location.search);query.set('area','tasks');query.set('view','calendar');router.replace('/notes?'+query.toString())},[router])
  return <Loading text="正在打开待办日程…"/>
}
