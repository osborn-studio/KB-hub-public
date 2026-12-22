/** Convert a short microphone recording to the local recognizer's PCM contract. */
export function pcmWave(chunks: Float32Array[], sampleRate: number): Blob {
  if (!Number.isFinite(sampleRate) || sampleRate < 8000) throw new Error('录音采样率无效')
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  if (!length || length / sampleRate > 121) throw new Error('录音为空或过长，请重新录音')
  const input = new Float32Array(length)
  let offset = 0
  for (const chunk of chunks) { input.set(chunk, offset); offset += chunk.length }
  const frames = Math.min(16000 * 120, Math.floor(length * 16000 / sampleRate))
  const buffer = new ArrayBuffer(44 + frames * 2)
  const view = new DataView(buffer)
  const ascii = (at: number, value: string) => Array.from(value).forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  ascii(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); ascii(8, 'WAVE')
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  ascii(36, 'data'); view.setUint32(40, frames * 2, true)
  for (let i = 0; i < frames; i++) {
    // Average each input window when downsampling to reduce aliasing.
    const start = Math.floor(i * sampleRate / 16000)
    const end = Math.max(start + 1, Math.floor((i + 1) * sampleRate / 16000))
    let sample = 0
    for (let j = start; j < Math.min(end, length); j++) sample += input[j]
    sample = Math.max(-1, Math.min(1, sample / (Math.min(end, length) - start)))
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true)
  }
  return new Blob([buffer], { type: 'audio/wav' })
}
