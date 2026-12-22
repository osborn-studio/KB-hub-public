import {createElement as h} from 'react'

// Product mark, independent of the provider selected for a conversation.
export function KbotMark({size=32, className, style, ...props}={}) {
  return h('svg', {viewBox:'0 0 32 32', width:size, height:size, className,
    style:{color:'var(--ds-primary-color, #087bbd)', ...style}, 'aria-hidden':true,
    'data-kbot-mark':'', ...props},
    h('circle',{cx:16,cy:16,r:11,fill:'currentColor',opacity:.12}),
    h('path',{d:'M10 10v12m12-12-7 6 7 6M6 7l3-2M25 27l2-3',fill:'none',stroke:'currentColor',strokeWidth:2.5,strokeLinecap:'round',strokeLinejoin:'round'}),
    h('ellipse',{cx:16,cy:16,rx:15,ry:8,transform:'rotate(-35 16 16)',fill:'none',stroke:'currentColor',strokeWidth:1.25,opacity:.65}),
    h('circle',{cx:27,cy:7,r:2.5,fill:'#00c9cf'}))
}
