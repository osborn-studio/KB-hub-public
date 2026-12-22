import land from './planet-land.json'

// Natural Earth 1:110m land, public domain. See planet-sources.md.
// Canvas texture is generated locally; the login makes no map/font network requests.
function createTexture() {
  const texture = document.createElement('canvas')
  texture.width = 2048; texture.height = 1024
  const ctx = texture.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#f9fdff'; ctx.fillRect(0, 0, 2048, 1024)
  ctx.textBaseline = 'middle'
  for (const [y, text, size] of [[260, 'KNOWHUB   KNOWHUB   ', 220], [555, '2027  KNOWLEDGE  ', 228], [810, 'CONNECT   DISCOVER   ', 186]] as const) {
    ctx.fillStyle = '#122e43'; ctx.font = `800 ${size}px "Bricolage Grotesque", sans-serif`
    const w = ctx.measureText(text).width
    for (let x = -140; x < 2048; x += w) ctx.fillText(text, x, y)
  }
  for (const y of [402, 690, 930]) {
    ctx.fillStyle = '#17364b'; ctx.fillRect(0, y, 2048, 38)
    ctx.fillStyle = '#ffffff'; ctx.font = '600 24px "Bricolage Grotesque", sans-serif'
    for (let x = -60; x < 2048; x += 420) ctx.fillText('READ  /  LINK  /  THINK  /  2027', x, y + 20)
  }
  const path = new Path2D()
  for (const ring of land) {
    ring.forEach(([lon, lat], i) => { const x = (lon + 180) / 360 * 2048, y = (90 - lat) / 180 * 1024; if (i === 0) path.moveTo(x, y); else path.lineTo(x, y) })
    path.closePath()
  }
  ctx.save(); ctx.shadowColor = '#163d6490'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 5
  const spectrum = ctx.createLinearGradient(0, 0, 2048, 1024)
  spectrum.addColorStop(0, '#7038ff'); spectrum.addColorStop(.28, '#3464ff'); spectrum.addColorStop(.52, '#00c7ee'); spectrum.addColorStop(.76, '#3659ff'); spectrum.addColorStop(1, '#a444ff')
  ctx.fillStyle = spectrum; ctx.fill(path); ctx.restore()
  ctx.strokeStyle = '#94d9ff'; ctx.lineWidth = 2.3; ctx.stroke(path)
  return texture
}

const VERTEX = `attribute vec2 position;
void main() {gl_Position = vec4(position, 0.0, 1.0);}`
const FRAGMENT = `precision highp float;
uniform sampler2D surface;
uniform vec2 resolution;
uniform float rotation;
void main() {
  float radius = min(resolution.x, resolution.y) * 0.365;
  vec2 p = (gl_FragCoord.xy - resolution * 0.5) / radius;
  float d = dot(p, p);
  if (d > 1.0) discard;
  float z = sqrt(max(0.0, 1.0-d));
  float tilt = -0.28;
  vec2 tilted = mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt)) * p;
  vec2 uv = vec2(fract(atan(tilted.x,z) / 6.28318530718 + 0.5 + rotation / 6.28318530718), 0.5 - asin(tilted.y) / 3.14159265359);
  vec3 color = texture2D(surface, uv).rgb;
  float light = min(1.12, 0.61 + 0.4*z - 0.17*p.x + 0.12*p.y);
  float rim = pow(1.0-z, 4.0);
  color = color * light + vec3(0.04,0.09,0.18)*rim;
  float edge = clamp((1.0-sqrt(d))*radius, 0.0, 1.0);
  gl_FragColor = vec4(color, edge);
}`

// The texture is prepared once. Rotation and sphere projection run on the GPU.
// A bounded CPU renderer keeps the same design available without WebGL.
export function createPlanetSurface(canvas: HTMLCanvasElement) {
  const texture = createTexture()
  if (!texture) return null
  const gl = canvas.getContext('webgl', {alpha:true, antialias:false, premultipliedAlpha:false, depth:false, stencil:false})
  if (gl) {
    const shaders: WebGLShader[] = []
    let program: WebGLProgram | null = null, buffer: WebGLBuffer | null = null, map: WebGLTexture | null = null
    const dispose = () => {shaders.forEach(shader => gl.deleteShader(shader)); gl.deleteProgram(program); gl.deleteBuffer(buffer); gl.deleteTexture(map)}
    try {
      const compile = (type:number, source:string) => {
        const shader = gl.createShader(type)
        if (!shader) throw new Error('Shader unavailable')
        shaders.push(shader); gl.shaderSource(shader, source); gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Shader compile failed')
        return shader
      }
      program = gl.createProgram()
      if (!program) throw new Error('Program unavailable')
      gl.attachShader(program,compile(gl.VERTEX_SHADER,VERTEX)); gl.attachShader(program,compile(gl.FRAGMENT_SHADER,FRAGMENT)); gl.linkProgram(program)
      if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error('Program link failed')
      gl.useProgram(program)
      buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW)
      const position = gl.getAttribLocation(program,'position')
      gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0)
      map = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,map)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,texture)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
      const resolution = gl.getUniformLocation(program,'resolution'), angle = gl.getUniformLocation(program,'rotation')
      canvas.dataset.renderer = 'webgl'
      return {dispose, render(rotation:number) {
        if (gl.isContextLost()) return
        gl.viewport(0,0,canvas.width,canvas.height); gl.clear(gl.COLOR_BUFFER_BIT)
        gl.uniform2f(resolution,canvas.width,canvas.height); gl.uniform1f(angle,rotation)
        gl.drawArrays(gl.TRIANGLE_STRIP,0,4)
      }}
    } catch {dispose(); return null}
  }
  const target = canvas.getContext('2d'), paint = document.createElement('canvas').getContext('2d')
  if (!target || !paint) return null
  const size=320, pixels=texture.getContext('2d')!.getImageData(0,0,2048,1024).data
  paint.canvas.width=size; paint.canvas.height=size
  const output=paint.createImageData(size,size), points:number[]=[]
  const ct=Math.cos(-.28), st=Math.sin(-.28)
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const nx=(x+.5-size/2)/(size/2), ny=(size/2-y-.5)/(size/2), d=nx*nx+ny*ny
    if(d>1) continue
    const z=Math.sqrt(1-d)
    points.push((y*size+x)*4,Math.atan2(nx*ct-ny*st,z)/ (Math.PI*2)+.5,Math.floor((.5-Math.asin(nx*st+ny*ct)/Math.PI)*1023)*2048,
      Math.min(1.12,.61+.4*z-.17*nx+.12*ny),Math.min(255,(1-Math.sqrt(d))*size*255))
  }
  const sphere=new Float32Array(points)
  canvas.dataset.renderer='canvas'
  return {dispose() {}, render(rotation:number) {
    const turn=rotation/(Math.PI*2)
    for(let i=0;i<sphere.length;i+=5) {
      const j=sphere[i], u=((sphere[i+1]+turn)%1+1)%1, index=(sphere[i+2]+Math.floor(u*2048))*4, light=sphere[i+3]
      output.data[j]=pixels[index]*light; output.data[j+1]=pixels[index+1]*light; output.data[j+2]=pixels[index+2]*light; output.data[j+3]=sphere[i+4]
    }
    paint.putImageData(output,0,0)
    const r=Math.min(canvas.width,canvas.height)*.365
    target.clearRect(0,0,canvas.width,canvas.height)
    target.drawImage(paint.canvas,canvas.width/2-r,canvas.height/2-r,r*2,r*2)
  }}
}
