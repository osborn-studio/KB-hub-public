// Approved v3 artwork, adapted for the DS Bot renderer.

  const variants = [
    {id:'sunny', name:'元气', expression:'smile', motion:'float', color:'#FFB800', accent:'#FF006B'},
    {id:'ocean', name:'灵感', expression:'wink', motion:'sway', color:'#2185FF', accent:'#00C9AE'},
    {id:'mint', name:'治愈', expression:'smile', motion:'breathe', color:'#84F7B4', accent:'#DCFFAD'},
    {id:'berry', name:'开心', expression:'laugh', motion:'bounce', color:'#FF3377', accent:'#B50059'},
    {id:'lilac', name:'好奇', expression:'curious', motion:'sway', color:'#B69AFF', accent:'#FFBD92'},
    {id:'night', name:'酷酷', expression:'smirk', motion:'float', color:'#24202F', accent:'#C7F56C'},
    {id:'lemon', name:'期待', expression:'happy', motion:'bounce', color:'#FFD94A', accent:'#FF8D3A'},
    {id:'coral', name:'害羞', expression:'shy', motion:'breathe', color:'#FF958B', accent:'#FFE8A1'},
    {id:'dream', name:'困困', expression:'sleepy', motion:'breathe', color:'#8EA9FF', accent:'#DCCEFF'},
    {id:'lagoon', name:'专注', expression:'focus', motion:'float', color:'#00C5AC', accent:'#007F86'},
    {id:'peach', name:'俏皮', expression:'wink', motion:'sway', color:'#FFC292', accent:'#FF668A'},
    {id:'lime', name:'惊喜', expression:'surprise', motion:'bounce', color:'#C8F56B', accent:'#5ABF93'}
  ];
  variants.forEach(v=>v.shape='planet');
  variants.push(
    {id:'star-honey',shape:'star',name:'蜜糖星',expression:'happy',motion:'bounce',color:'#FFD44F',accent:'#FF8A54'},
    {id:'star-rose',shape:'star',name:'莓莓星',expression:'wink',motion:'sway',color:'#FF739D',accent:'#A64BC5'},
    {id:'star-tangerine',shape:'star',name:'橘子星',expression:'laugh',motion:'bounce',color:'#FFAA5C',accent:'#FF576D'},
    {id:'star-violet',shape:'star',name:'紫薯星',expression:'curious',motion:'float',color:'#BFA0F6',accent:'#F487B3'},
    {id:'star-matcha',shape:'star',name:'抹茶星',expression:'smile',motion:'sway',color:'#C1DC83',accent:'#65A385'},
    {id:'star-night',shape:'star',name:'夜光星',expression:'smirk',motion:'float',color:'#35314F',accent:'#F8D66C'},
    {id:'cloud-milk',shape:'cloud',name:'奶油云',expression:'smile',motion:'float',color:'#FFE9B9',accent:'#EABF98'},
    {id:'cloud-peach',shape:'cloud',name:'蜜桃云',expression:'shy',motion:'breathe',color:'#FFD0CF',accent:'#ECA5BB'},
    {id:'cloud-blue',shape:'cloud',name:'晴空云',expression:'happy',motion:'float',color:'#A8DBF5',accent:'#739DD9'},
    {id:'cloud-lavender',shape:'cloud',name:'晚安云',expression:'sleepy',motion:'breathe',color:'#D9C7F6',accent:'#A498D3'},
    {id:'cloud-pistachio',shape:'cloud',name:'开心果云',expression:'wink',motion:'sway',color:'#D2E9BD',accent:'#90C3A5'},
    {id:'cloud-oolong',shape:'cloud',name:'乌龙云',expression:'focus',motion:'float',color:'#D6BBA3',accent:'#A58172'},
    {id:'mushroom-berry',shape:'mushroom',form:'round',name:'莓莓圆帽菇',expression:'smile',motion:'bounce',color:'#FF285B',accent:'#FFE34A'},
    {id:'mushroom-ocean',shape:'mushroom',form:'wide',name:'蓝莓宽帽菇',expression:'wink',motion:'sway',color:'#2480FF',accent:'#FF8BD5'},
    {id:'mushroom-violet',shape:'mushroom',form:'bell',name:'紫色铃铛菇',expression:'curious',motion:'float',color:'#9C40FF',accent:'#C5F53D'},
    {id:'mushroom-orange',shape:'mushroom',form:'ruffle',name:'橘子裙边菇',expression:'happy',motion:'bounce',color:'#FF831D',accent:'#35E5C5'},
    {id:'mushroom-pink',shape:'mushroom',form:'umbrella',name:'桃红小伞菇',expression:'shy',motion:'sway',color:'#FF30B1',accent:'#FFDF35'},
    {id:'mushroom-twins',shape:'mushroom',form:'twins',name:'青柠双子菇',expression:'smile',motion:'float',color:'#9FE824',accent:'#B069FF'},
    {id:'flower-peach',shape:'flower',name:'灼灼桃花',expression:'shy',motion:'sway',color:'#FF4D91',accent:'#FFE052'},
    {id:'flower-coral',shape:'flower',name:'珊瑚花花',expression:'happy',motion:'bounce',color:'#FF6343',accent:'#FBEA48'},
    {id:'flower-sun',shape:'flower',name:'向阳花花',expression:'laugh',motion:'sway',color:'#FFD52B',accent:'#FF753A'},
    {id:'flower-purple',shape:'flower',name:'紫莓花花',expression:'wink',motion:'float',color:'#AC52FF',accent:'#FFB2E0'},
    {id:'flower-blue',shape:'flower',name:'蓝宝花花',expression:'curious',motion:'sway',color:'#3689FF',accent:'#5EF0DE'},
    {id:'flower-green',shape:'flower',name:'青柠花花',expression:'smile',motion:'breathe',color:'#8CE72E',accent:'#FFE54A'},
    {id:'cat-orange',shape:'cat',form:'tabby',name:'橘子虎斑猫',expression:'happy',motion:'sway',color:'#FFAC24',accent:'#F05A28'},
    {id:'cat-pink',shape:'cat',form:'patch',name:'桃桃花脸猫',expression:'wink',motion:'float',color:'#FF73B6',accent:'#A13DEA'},
    {id:'cat-blue',shape:'cat',form:'tuxedo',name:'蓝莓奶牛猫',expression:'smile',motion:'breathe',color:'#2979FF',accent:'#B1F2FF'},
    {id:'cat-mint',shape:'cat',form:'tabby',name:'薄荷小虎猫',expression:'curious',motion:'sway',color:'#35DDB0',accent:'#147EAF'},
    {id:'cat-purple',shape:'cat',form:'patch',name:'葡萄奶糖猫',expression:'sleepy',motion:'breathe',color:'#AF69F5',accent:'#FFD752'},
    {id:'cat-night',shape:'cat',form:'tuxedo',name:'夜色荧光猫',expression:'smirk',motion:'float',color:'#37304F',accent:'#C0F943'},
    {id:'dog-orange',shape:'dog',form:'floppy',name:'芒果垂耳狗',expression:'happy',motion:'bounce',color:'#FFC02B',accent:'#F16B25'},
    {id:'dog-coral',shape:'dog',form:'pointy',name:'西柚柴柴',expression:'smile',motion:'sway',color:'#FF704C',accent:'#FFE699'},
    {id:'dog-blue',shape:'dog',form:'floppy',name:'蓝莓长耳狗',expression:'wink',motion:'float',color:'#4A96FF',accent:'#8E40DA'},
    {id:'dog-pink',shape:'dog',form:'curly',name:'莓果卷卷狗',expression:'shy',motion:'breathe',color:'#FF63A7',accent:'#B742DC'},
    {id:'dog-green',shape:'dog',form:'pointy',name:'青柠柯基',expression:'surprise',motion:'bounce',color:'#B2E92E',accent:'#22AE8B'},
    {id:'dog-purple',shape:'dog',form:'curly',name:'葡萄棉花狗',expression:'sleepy',motion:'breathe',color:'#A776FF',accent:'#4D62E5'}
  );
  const shapes={
    planet:{label:'地球小人',outline:'<circle cx="80" cy="80" r="54"/>',patch:'M80 26 C62 40 47 55 57 68 C69 81 90 103 112 125 L62 151 L0 100 L20 36Z',face:'translate(0 0)'},
    star:{label:'星星小人',outline:'<path d="M75 25 Q80 15 85 25 L99 51 Q101 55 106 56 L134 61 Q145 63 137 72 L117 93 Q114 96 115 102 L119 130 Q121 142 109 137 L84 125 Q80 123 76 125 L51 137 Q39 142 41 130 L45 102 Q46 97 42 93 L23 73 Q15 64 27 61 L54 56 Q59 55 61 50Z"/>',patch:'M0 49 C62 44 49 93 86 119 C106 133 132 142 160 145 L160 160 L0 160Z',face:'translate(-8 12)'},
    cloud:{label:'云朵小人',outline:'<path d="M45 119 C28 119 18 107 18 93 C18 80 27 70 39 68 C37 48 51 35 66 38 C76 23 100 28 108 47 C124 44 137 58 135 74 C149 84 147 106 134 114 C128 121 116 122 105 118 C92 129 76 129 65 120 C58 123 51 122 45 119Z"/>',patch:'M0 99 C31 90 45 105 73 105 C105 105 117 85 160 98 L160 160 L0 160Z',face:'translate(-8 12)'},
    mushroom:{label:'蘑菇小人'},flower:{label:'五瓣桃花'},cat:{label:'小猫头像'},dog:{label:'小狗头像'}
  };
  const hex = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
  const rgb = color => [1,3,5].map(i => parseInt(color.slice(i,i+2),16));
  function textColor(color) {
    const c=rgb(color).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    return c[0]*.2126+c[1]*.7152+c[2]*.0722>.30 ? '#231E30' : '#FFFFFF';
  }
  function companion(color) {
    return '#'+rgb(color).map(v=>Math.round(v+(255-v)*.58).toString(16).padStart(2,'0')).join('');
  }
  const styles = `
    .orb-drift,.orb-body,.orb-face{transform-origin:80px 80px}
    .orb-drift{animation:orb-float 4.8s ease-in-out infinite}
    .orb-body{animation:orb-breathe 4.8s ease-in-out infinite}
    .orb-eye{transform-box:fill-box;transform-origin:center;animation:orb-blink 5.4s ease-in-out infinite}
    .orb-wink{animation:orb-wink 5.4s ease-in-out infinite}
    .orb-wink-line{opacity:0;animation:orb-wink-line 5.4s ease-in-out infinite}
    .orb-cheeks{animation:orb-blush 4.8s ease-in-out infinite}
    .orb-mouth{transform-box:fill-box;transform-origin:center;animation:orb-mouth 4.8s ease-in-out infinite}
    .orb-sway .orb-drift{animation:orb-sway 5.4s ease-in-out infinite}
    .orb-bounce .orb-drift{animation:orb-bounce 4.8s ease-in-out infinite}
    .orb-breathe .orb-drift{animation:none}
    .orb-off *{animation:none!important}
    @keyframes orb-float{0%,100%{transform:translateY(2px) rotate(-2deg)}50%{transform:translateY(-3px) rotate(2deg)}}
    @keyframes orb-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.025,.985)}}
    @keyframes orb-sway{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(4deg)}}
    @keyframes orb-bounce{0%,42%,100%{transform:translateY(1px)}53%{transform:translateY(2px) scale(1.025,.98)}65%{transform:translateY(-6px) scale(.99,1.01)}78%{transform:translateY(2px) scale(1.025,.98)}90%{transform:translateY(0)}}
    @keyframes orb-blink{0%,39%,43%,74%,78%,100%{transform:scaleY(1)}41%,76%{transform:scaleY(.08)}}
    @keyframes orb-wink{0%,35%,52%,100%{opacity:1}38%,49%{opacity:0}}
    @keyframes orb-wink-line{0%,35%,52%,100%{opacity:0}38%,49%{opacity:1}}
    @keyframes orb-blush{0%,100%{opacity:.3}50%{opacity:.65}}
    @keyframes orb-mouth{0%,100%{transform:scaleY(1)}50%{transform:scaleY(1.14)}}
    @media(prefers-reduced-motion:reduce){.orb-drift,.orb-body,.orb-eye,.orb-wink,.orb-wink-line,.orb-cheeks,.orb-mouth{animation:none!important}}
  `;
  function svg(options={}) {
    const color=hex(options.color,'#FFB800');
    const accent=hex(options.accent,companion(color));
    const shapeName=Object.hasOwn(shapes,options.shape)?options.shape:'planet';
    const shape=shapes[shapeName];
    const form=String(options.form||'');
    const faceColor=['mushroom','flower'].includes(shapeName)?accent:color;
    const ink=textColor(faceColor);
    const expression=variants.some(v=>v.expression===options.expression)?options.expression:'smile';
    const motion=['float','sway','bounce','breathe','off'].includes(options.motion)?options.motion:'float';
    const uid=String(options.uid || 'planet').replace(/[^a-zA-Z0-9_-]/g,'');
    const dot=(x,y,cls='orb-eye')=>`<ellipse class="${cls}" cx="${x}" cy="${y}" rx="1.8" ry="2.25" fill="${ink}"/>`;
    const path=d=>`<path d="${d}" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    let eyes=dot(77,65)+dot(101,69), mouth=path('M84 78 Q89 82 94 79'), detail='';
    if(expression==='wink')eyes=dot(77,65)+dot(101,69,'orb-wink')+`<g class="orb-wink-line">${path('M98 69 Q101 66 104 69')}</g>`;
    if(expression==='laugh'){eyes=path('M73 66 Q77 60 81 66')+path('M97 69 Q101 63 105 69');mouth=`<path class="orb-mouth" d="M80 78 Q89 82 99 80 Q94 95 86 89 Q82 85 80 78" fill="${ink}"/><path d="M83 80 L96 82 L94 85 L85 83Z" fill="${faceColor}"/>`;}
    if(expression==='happy'){eyes=path('M73 66 Q77 60 81 66')+path('M97 69 Q101 63 105 69');mouth=path('M83 78 Q89 87 97 80');}
    if(expression==='curious'){detail=path('M97 61 L104 59');mouth=`<ellipse class="orb-mouth" cx="90" cy="81" rx="2.5" ry="3.4" fill="${ink}"/>`;}
    if(expression==='smirk'){eyes=dot(77,65)+dot(101,69);mouth=path('M84 80 Q92 83 98 77');}
    if(expression==='shy'){mouth=path('M85 80 Q90 83 95 81');detail=`<g class="orb-cheeks" fill="#E34F70"><ellipse cx="71" cy="76" rx="5" ry="2.7"/><ellipse cx="106" cy="80" rx="5" ry="2.7"/></g>`;}
    if(expression==='sleepy'){eyes=path('M73 66 Q77 70 81 66')+path('M97 70 Q101 74 105 70');mouth=`<ellipse class="orb-mouth" cx="90" cy="82" rx="2" ry="2.8" fill="${ink}"/>`;}
    if(expression==='focus'){detail=path('M73 60 L80 61')+path('M98 64 L105 63');mouth=path('M86 80 Q90 82 94 81');}
    if(expression==='surprise'){eyes=dot(77,63)+dot(101,67);mouth=`<ellipse class="orb-mouth" cx="90" cy="81" rx="4" ry="5.2" fill="${ink}"/>`;detail=path('M74 56 Q78 54 81 56')+path('M98 60 Q102 58 105 60');}
    let artwork, silhouette;
    const face=(transform)=>`<g transform="${transform}"><g class="orb-face">${detail}${eyes}${mouth}</g></g>`;
    if(shapeName==='mushroom'){
      const caps={
        round:'M24 78 C29 43 48 24 80 24 C112 24 132 46 136 78 Q140 94 126 94 L34 94 Q20 94 24 78Z',
        wide:'M18 79 Q23 50 58 44 Q92 30 128 55 Q150 70 143 84 Q80 103 23 91 Q14 89 18 79Z',
        bell:'M42 76 C47 65 45 24 76 22 C102 18 112 39 114 62 Q119 80 130 89 Q130 100 113 96 Q105 106 94 98 Q82 109 72 99 Q60 108 50 98 Q32 103 32 90Z',
        ruffle:'M21 53 Q31 39 43 48 Q50 27 65 40 Q80 22 92 39 Q110 27 118 46 Q140 38 140 56 C133 85 105 96 80 95 C54 89 28 83 21 53Z',
        umbrella:'M77 23 Q81 17 86 25 Q108 57 139 77 Q149 87 135 92 Q122 98 108 92 Q94 99 80 94 Q65 101 51 94 Q35 99 23 91 Q13 83 24 76 Q52 56 77 23Z'
      };
      const cap=caps[form]||caps.round;
      const shroom=(suffix,transform,capPath,capColor,stemColor)=>`<g transform="${transform}"><path d="M62 78 L98 78 Q98 100 108 126 Q114 143 80 143 Q46 143 52 126 Q62 101 62 78Z" fill="${stemColor}"/><defs><clipPath id="${uid}-${suffix}"><path d="${capPath}"/></clipPath></defs><g class="orb-base" fill="${capColor}"><path d="${capPath}"/></g><g fill="${stemColor}" clip-path="url(#${uid}-${suffix})"><ellipse cx="53" cy="59" rx="10" ry="7" transform="rotate(-23 53 59)"/><ellipse cx="82" cy="42" rx="8" ry="6"/><ellipse cx="111" cy="65" rx="10" ry="8"/></g>${face('translate(-9 45)')}</g>`;
      const solid=(transform,capPath)=>`<g transform="${transform}"><path d="M62 78 L98 78 Q98 100 108 126 Q114 143 80 143 Q46 143 52 126 Q62 101 62 78Z"/><path d="${capPath}"/></g>`;
      silhouette=form==='twins'?solid('translate(32 5) scale(.82)',caps.round)+solid('translate(-3 57) scale(.58)',caps.bell):solid('',cap);
      artwork=form==='twins'?shroom('big','translate(32 5) scale(.82)',caps.round,color,accent)+shroom('small','translate(-3 57) scale(.58)',caps.bell,color,accent):shroom('cap','',cap,color,accent);
    }else if(shapeName==='flower'){
      const petal='M80 81 C61 69 49 48 59 33 Q69 20 80 31 Q91 20 102 33 C111 49 99 69 80 81Z';
      silhouette=[0,72,144,216,288].map(angle=>`<path d="${petal}" transform="rotate(${angle} 80 80)"/>`).join('');
      artwork=`<g class="orb-base" fill="${color}">${[0,72,144,216,288].map(angle=>`<path d="${petal}" transform="rotate(${angle} 80 80)"/>`).join('')}</g><circle cx="80" cy="80" r="24" fill="${accent}"/>${face('translate(-9 10)')}`;
    }else if(shapeName==='cat'){
      const outline='M30 74 L25 31 Q24 23 34 27 L59 43 Q80 35 102 43 L128 27 Q138 23 135 35 L130 75 C144 111 115 135 80 135 C45 135 16 111 30 74Z';
      silhouette=`<path d="${outline}"/>`;
      const patch=form==='patch'?'<path d="M106 39 Q132 40 135 76 Q132 98 116 98 Q101 90 102 69Z"/>':form==='tuxedo'?'<path d="M79 41 Q75 67 63 79 Q43 96 35 111 Q55 138 80 138 Q105 138 125 111 Q108 94 97 79 Q84 65 79 41Z"/>':'<path d="M62 43 L68 63 L73 42Z M78 40 L80 65 L85 40Z M92 42 L91 64 L102 44Z"/>';
      const catInk=textColor(form==='tuxedo'?accent:color);
      // Keep both eyes legible on split patches as well as after theme recoloring.
      const catEyes=eyes.replaceAll(ink,catInk);
      const catFace=`<g transform="translate(-9 19)"><g class="orb-face">${detail.replaceAll(ink,catInk)}${catEyes}<path d="M86 78 Q89 76 92 78 L89 82Z" fill="${catInk}"/><path d="M89 82 Q84 89 81 83 M89 82 Q94 89 98 83" fill="none" stroke="${catInk}" stroke-width="1.7" stroke-linecap="round"/></g></g>`;
      artwork=`<defs><clipPath id="${uid}-head"><path d="${outline}"/></clipPath></defs><g class="orb-base" fill="${color}"><path d="${outline}"/></g><g fill="${accent}" clip-path="url(#${uid}-head)">${patch}<path d="M35 38 L42 65 L54 50Z M124 38 L118 65 L107 50Z"/></g>${catFace}<g stroke="${catInk}" stroke-width="1.5" stroke-linecap="round" opacity=".7"><path d="M41 91 L53 94 M40 101 L53 100 M107 94 L119 91 M107 100 L120 101"/></g>`;
    }else if(shapeName==='dog'){
      const pointy=form==='pointy',curly=form==='curly',noseInk=textColor(accent);
      const ears=pointy?'<path d="M31 75 L29 26 Q31 18 38 25 L65 57Z M95 57 L122 25 Q130 18 132 28 L129 75Z"/>':curly?'<path d="M41 49 C20 44 14 57 21 69 C7 78 13 93 23 94 C15 111 29 122 45 112 L57 59Z M119 49 C140 44 146 57 139 69 C153 78 147 93 137 94 C145 111 131 122 115 112 L103 59Z"/>':'<path d="M44 48 C22 41 15 61 18 87 C18 107 29 122 41 111 L57 64Z M116 48 C138 41 145 61 142 87 C142 107 131 122 119 111 L103 64Z"/>';
      const outline=curly?'M40 62 Q40 45 54 43 Q59 28 75 35 Q87 24 100 38 Q119 36 124 57 C140 101 121 133 80 135 C39 133 20 101 40 62Z':'M38 68 C38 43 59 36 80 36 C101 36 122 43 122 68 L127 95 C132 121 110 138 80 138 C50 138 28 121 33 95Z';
      silhouette=ears+`<path d="${outline}"/>`;
      artwork=`<g fill="${accent}">${ears}</g><g class="orb-base" fill="${color}"><path d="${outline}"/></g><ellipse cx="80" cy="108" rx="26" ry="19" fill="${accent}"/><g transform="translate(-9 17)"><g class="orb-face">${detail}${eyes}</g></g><path d="M74 98 Q80 94 86 98 Q88 102 80 106 Q72 102 74 98Z" fill="${noseInk}"/><path d="M80 106 Q75 114 70 109 M80 106 Q85 114 90 109" fill="none" stroke="${noseInk}" stroke-width="1.8" stroke-linecap="round"/>${['happy','wink','surprise'].includes(expression)?'<path class="orb-mouth" d="M75 112 Q80 115 85 112 L85 120 Q80 128 75 120Z" fill="#FF4283"/>':''}`;
    }else{
      silhouette=shape.outline;
      artwork=`<defs><clipPath id="${uid}-clip">${shape.outline}</clipPath></defs><g class="orb-base" fill="${color}">${shape.outline}</g><path d="${shape.patch}" fill="${accent}" clip-path="url(#${uid}-clip)"/>${face(shape.face)}`;
    }
    if(options.silhouette)return silhouette;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160" role="img" aria-labelledby="${uid}-title" class="orb-${motion}" data-shape="${shapeName}"><title id="${uid}-title">${shape.label}</title><g class="orb-drift"><g class="orb-body">${artwork}</g></g></svg>`;
  }

export {variants, svg, companion, styles};
