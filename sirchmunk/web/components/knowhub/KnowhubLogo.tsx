'use client'
import {useEffect, useRef, useState, type CSSProperties} from 'react'
import './brand.css'

export default function KnowhubLogo({large=false}:{large?:boolean}) {
  const [flipping,setFlipping]=useState(false)
  const end=useRef<ReturnType<typeof setTimeout>|null>(null)
  const flip=()=>{
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return
    if(end.current)clearTimeout(end.current)
    setFlipping(true)
    end.current=setTimeout(()=>setFlipping(false),1900)
  }
  useEffect(()=>{
    return()=>{if(end.current)clearTimeout(end.current)}
  },[])
  return <span className={`kh-wordmark ${large?'kh-wordmark-large':''}`} aria-label="Knowhub" data-flipping={flipping||undefined} onMouseEnter={flip}>
    {'Knowhub'.split('').map((letter,index)=><span className="kh-logo-letter" key={index} style={{'--letter-index':index} as CSSProperties} aria-hidden="true"><span>{letter}</span><i>{index%2?'1':'0'}</i></span>)}
  </span>
}
