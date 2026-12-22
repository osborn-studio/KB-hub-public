'use client'
import {useEffect, useRef, useState} from 'react'
import {createPlanetSurface} from './planet-surface'

type Point = {x: number; y: number; z: number}
const TAU = Math.PI * 2
const point = (lat: number, lon: number): Point => ({x: Math.cos(lat) * Math.sin(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.cos(lon)})
const ROUTES = Array.from({length: 7}, (_, i) => {
  const a = point(.2 + Math.sin(i * 1.7) * .65, i * .82), b = point(-.3 + Math.cos(i * 2) * .6, i * .82 + 1.7)
  return Array.from({length: 81}, (_, j) => {const t = j / 80, h = 1 + Math.sin(t * Math.PI) * (.25 + i % 3 * .08)
    const x = a.x * (1 - t) + b.x * t, y = a.y * (1 - t) + b.y * t, z = a.z * (1 - t) + b.z * t, d = Math.hypot(x,y,z)
    return {x:x/d*h,y:y/d*h,z:z/d*h}
  })
})

export default function KnowledgePlanet({paused, active}: {paused: boolean; active: boolean}) {
  const canvasRef = useRef<HTMLCanvasElement>(null), sphereRef = useRef<HTMLCanvasElement>(null), rotation = useRef(2.5)
  const drag = useRef<{x: number; rotation: number} | null>(null)
  const controls = useRef({paused, active}); controls.current = {paused, active}
  const redraw = useRef<() => void>(() => {})
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const canvas = canvasRef.current, sphereCanvas = sphereRef.current, ctx = canvas?.getContext('2d', {alpha: true})
    if (!canvas || !sphereCanvas || !ctx) return
    let width = 600, height = 600, frame = 0, last = 0, time = 0, stopped = false, visible = true
    const project = (p: Point, r: number, cx: number, cy: number, angle: number) => {
      const x = p.x * Math.cos(angle) + p.z * Math.sin(angle), z = p.z * Math.cos(angle) - p.x * Math.sin(angle), tilt = -.24
      return {x: cx + (x * Math.cos(tilt) - p.y * Math.sin(tilt)) * r, y: cy + (x * Math.sin(tilt) + p.y * Math.cos(tilt)) * r, z}
    }
    let surface = createPlanetSurface(sphereCanvas)
    const render = () => {
      const r = Math.min(width, height) * .365, cx = width / 2, cy = height / 2, angle = rotation.current
      ctx.clearRect(0, 0, width, height)
      ctx.save(); ctx.translate(cx, cy + r * 1.08); ctx.scale(1, .12)
      const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, r * .9)
      shadow.addColorStop(0, '#164c7038'); shadow.addColorStop(1, '#164c7000')
      ctx.fillStyle = shadow; ctx.beginPath(); ctx.arc(0, 0, r * .9, 0, TAU); ctx.fill(); ctx.restore()
      const routes = ROUTES.map(route => route.map(p => project(p, r, cx, cy, angle)))
      const drawRoutes = (front:boolean) => routes.forEach((route, i) => {
        const color = ['#00b9e4', '#6954f5', '#287dff'][i % 3]
        ctx.beginPath(); let pen = false
        for (const p of route) {if ((p.z >= 0) !== front) {pen = false; continue}; if (pen) ctx.lineTo(p.x,p.y); else ctx.moveTo(p.x,p.y); pen = true}
        ctx.strokeStyle = color; ctx.globalAlpha = front ? .72 : .28; ctx.lineWidth = 1.25; ctx.stroke(); ctx.globalAlpha = 1
        const progress = (time * 17 + i * 11) % (route.length - 1), index = Math.floor(progress), t = progress - index
        const a = route[index], b = route[index + 1]
        const p = {x:a.x+(b.x-a.x)*t, y:a.y+(b.y-a.y)*t, z:a.z+(b.z-a.z)*t}
        if ((p.z >= 0) === front) {ctx.fillStyle = '#fff'; ctx.strokeStyle = '#0879b0'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p.x,p.y,3.5,0,TAU); ctx.fill(); ctx.stroke()}
      })
      // Back arcs remain visible outside the opaque globe, without a GPU readback.
      ctx.save(); ctx.beginPath(); ctx.rect(0,0,width,height); ctx.arc(cx,cy,r,0,TAU); ctx.clip('evenodd')
      drawRoutes(false); ctx.restore()
      surface?.render(angle)
      drawRoutes(true)
    }
    const tick = (stamp: number) => {
      frame = 0
      if (stopped || document.hidden || !visible) return
      // RAF timestamps can precede performance.now() sampled during this frame.
      const dt = Math.max(0, Math.min((stamp-last)/1000,.05))
      last = stamp
      if (!controls.current.paused) {
        time += dt
        if (!drag.current) rotation.current += dt * (controls.current.active ? .32 : .085)
      }
      render()
      if (!controls.current.paused) frame = requestAnimationFrame(tick)
    }
    const start = () => {
      if (frame || stopped || document.hidden || !visible) return
      last = performance.now(); frame = requestAnimationFrame(tick)
    }
    const stop = () => {cancelAnimationFrame(frame); frame = 0}
    redraw.current = start
    const resize = new ResizeObserver(entries => {const box = entries[0].contentRect; width = box.width; height = box.height
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75); canvas.width = sphereCanvas.width = Math.max(1,Math.round(width * dpr)); canvas.height = sphereCanvas.height = Math.max(1,Math.round(height * dpr)); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); start()})
    resize.observe(canvas)
    const observer = new IntersectionObserver(entries => {visible = entries[0].isIntersecting; if (visible) start(); else stop()})
    observer.observe(canvas)
    const visibility = () => {if (document.hidden) stop(); else start()}
    document.addEventListener('visibilitychange', visibility)
    void document.fonts.ready.then(() => {if (!stopped) {surface?.dispose(); surface = createPlanetSurface(sphereCanvas); setReady(!!surface); start()}})
    const lost = (event: Event) => {event.preventDefault(); stop(); setReady(false)}
    const restored = () => {surface?.dispose(); surface=createPlanetSurface(sphereCanvas); setReady(!!surface); start()}
    sphereCanvas.addEventListener('webglcontextlost',lost)
    sphereCanvas.addEventListener('webglcontextrestored',restored)
    setReady(!!surface)
    return () => {stopped = true; stop(); surface?.dispose(); sphereCanvas.removeEventListener('webglcontextlost',lost); sphereCanvas.removeEventListener('webglcontextrestored',restored); resize.disconnect(); observer.disconnect(); document.removeEventListener('visibilitychange', visibility); redraw.current = () => {}}
  }, [])
  useEffect(() => {redraw.current()}, [paused, active])
  return <div className="kp-planet">
    {!ready && <svg viewBox="0 0 600 600" className="kp-planet-fallback" aria-hidden="true"><circle cx="300" cy="300" r="210" fill="#3178e4"/><ellipse cx="300" cy="300" rx="90" ry="210" fill="none" stroke="#c8dcff"/><ellipse cx="300" cy="300" rx="210" ry="75" fill="none" stroke="#c8dcff"/><text x="300" y="325" textAnchor="middle" fill="white" fontSize="64" fontWeight="700">2027</text></svg>}
    <canvas className="kp-sphere" ref={sphereRef} aria-hidden="true"/>
    <canvas className="kp-orbits" ref={canvasRef} tabIndex={0} role="img" aria-label="旋转的电光蓝、青色与紫色知识地球。环绕文字展示 Knowhub 与 2027，拖动或使用左右方向键旋转。"
      onKeyDown={e => {if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {e.preventDefault(); rotation.current += e.key === 'ArrowLeft' ? -.25 : .25; redraw.current()}}}
      onPointerDown={e => {drag.current = {x: e.clientX, rotation: rotation.current}; e.currentTarget.setPointerCapture(e.pointerId)}}
      onPointerMove={e => {if (drag.current) {rotation.current = drag.current.rotation + (e.clientX - drag.current.x) * .008; redraw.current()}}}
      onPointerUp={() => {drag.current = null}} onPointerCancel={() => {drag.current = null}} onLostPointerCapture={() => {drag.current = null}}/>
  </div>
}
