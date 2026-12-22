// client/animated-avatars.mjs
var variants = [
  { id: "sunny", name: "元气", expression: "smile", motion: "float", color: "#FFB800", accent: "#FF006B" },
  { id: "ocean", name: "灵感", expression: "wink", motion: "sway", color: "#2185FF", accent: "#00C9AE" },
  { id: "mint", name: "治愈", expression: "smile", motion: "breathe", color: "#84F7B4", accent: "#DCFFAD" },
  { id: "berry", name: "开心", expression: "laugh", motion: "bounce", color: "#FF3377", accent: "#B50059" },
  { id: "lilac", name: "好奇", expression: "curious", motion: "sway", color: "#B69AFF", accent: "#FFBD92" },
  { id: "night", name: "酷酷", expression: "smirk", motion: "float", color: "#24202F", accent: "#C7F56C" },
  { id: "lemon", name: "期待", expression: "happy", motion: "bounce", color: "#FFD94A", accent: "#FF8D3A" },
  { id: "coral", name: "害羞", expression: "shy", motion: "breathe", color: "#FF958B", accent: "#FFE8A1" },
  { id: "dream", name: "困困", expression: "sleepy", motion: "breathe", color: "#8EA9FF", accent: "#DCCEFF" },
  { id: "lagoon", name: "专注", expression: "focus", motion: "float", color: "#00C5AC", accent: "#007F86" },
  { id: "peach", name: "俏皮", expression: "wink", motion: "sway", color: "#FFC292", accent: "#FF668A" },
  { id: "lime", name: "惊喜", expression: "surprise", motion: "bounce", color: "#C8F56B", accent: "#5ABF93" }
];
variants.forEach((v) => v.shape = "planet");
variants.push(
  { id: "star-honey", shape: "star", name: "蜜糖星", expression: "happy", motion: "bounce", color: "#FFD44F", accent: "#FF8A54" },
  { id: "star-rose", shape: "star", name: "莓莓星", expression: "wink", motion: "sway", color: "#FF739D", accent: "#A64BC5" },
  { id: "star-tangerine", shape: "star", name: "橘子星", expression: "laugh", motion: "bounce", color: "#FFAA5C", accent: "#FF576D" },
  { id: "star-violet", shape: "star", name: "紫薯星", expression: "curious", motion: "float", color: "#BFA0F6", accent: "#F487B3" },
  { id: "star-matcha", shape: "star", name: "抹茶星", expression: "smile", motion: "sway", color: "#C1DC83", accent: "#65A385" },
  { id: "star-night", shape: "star", name: "夜光星", expression: "smirk", motion: "float", color: "#35314F", accent: "#F8D66C" },
  { id: "cloud-milk", shape: "cloud", name: "奶油云", expression: "smile", motion: "float", color: "#FFE9B9", accent: "#EABF98" },
  { id: "cloud-peach", shape: "cloud", name: "蜜桃云", expression: "shy", motion: "breathe", color: "#FFD0CF", accent: "#ECA5BB" },
  { id: "cloud-blue", shape: "cloud", name: "晴空云", expression: "happy", motion: "float", color: "#A8DBF5", accent: "#739DD9" },
  { id: "cloud-lavender", shape: "cloud", name: "晚安云", expression: "sleepy", motion: "breathe", color: "#D9C7F6", accent: "#A498D3" },
  { id: "cloud-pistachio", shape: "cloud", name: "开心果云", expression: "wink", motion: "sway", color: "#D2E9BD", accent: "#90C3A5" },
  { id: "cloud-oolong", shape: "cloud", name: "乌龙云", expression: "focus", motion: "float", color: "#D6BBA3", accent: "#A58172" },
  { id: "mushroom-berry", shape: "mushroom", form: "round", name: "莓莓圆帽菇", expression: "smile", motion: "bounce", color: "#FF285B", accent: "#FFE34A" },
  { id: "mushroom-ocean", shape: "mushroom", form: "wide", name: "蓝莓宽帽菇", expression: "wink", motion: "sway", color: "#2480FF", accent: "#FF8BD5" },
  { id: "mushroom-violet", shape: "mushroom", form: "bell", name: "紫色铃铛菇", expression: "curious", motion: "float", color: "#9C40FF", accent: "#C5F53D" },
  { id: "mushroom-orange", shape: "mushroom", form: "ruffle", name: "橘子裙边菇", expression: "happy", motion: "bounce", color: "#FF831D", accent: "#35E5C5" },
  { id: "mushroom-pink", shape: "mushroom", form: "umbrella", name: "桃红小伞菇", expression: "shy", motion: "sway", color: "#FF30B1", accent: "#FFDF35" },
  { id: "mushroom-twins", shape: "mushroom", form: "twins", name: "青柠双子菇", expression: "smile", motion: "float", color: "#9FE824", accent: "#B069FF" },
  { id: "flower-peach", shape: "flower", name: "灼灼桃花", expression: "shy", motion: "sway", color: "#FF4D91", accent: "#FFE052" },
  { id: "flower-coral", shape: "flower", name: "珊瑚花花", expression: "happy", motion: "bounce", color: "#FF6343", accent: "#FBEA48" },
  { id: "flower-sun", shape: "flower", name: "向阳花花", expression: "laugh", motion: "sway", color: "#FFD52B", accent: "#FF753A" },
  { id: "flower-purple", shape: "flower", name: "紫莓花花", expression: "wink", motion: "float", color: "#AC52FF", accent: "#FFB2E0" },
  { id: "flower-blue", shape: "flower", name: "蓝宝花花", expression: "curious", motion: "sway", color: "#3689FF", accent: "#5EF0DE" },
  { id: "flower-green", shape: "flower", name: "青柠花花", expression: "smile", motion: "breathe", color: "#8CE72E", accent: "#FFE54A" },
  { id: "cat-orange", shape: "cat", form: "tabby", name: "橘子虎斑猫", expression: "happy", motion: "sway", color: "#FFAC24", accent: "#F05A28" },
  { id: "cat-pink", shape: "cat", form: "patch", name: "桃桃花脸猫", expression: "wink", motion: "float", color: "#FF73B6", accent: "#A13DEA" },
  { id: "cat-blue", shape: "cat", form: "tuxedo", name: "蓝莓奶牛猫", expression: "smile", motion: "breathe", color: "#2979FF", accent: "#B1F2FF" },
  { id: "cat-mint", shape: "cat", form: "tabby", name: "薄荷小虎猫", expression: "curious", motion: "sway", color: "#35DDB0", accent: "#147EAF" },
  { id: "cat-purple", shape: "cat", form: "patch", name: "葡萄奶糖猫", expression: "sleepy", motion: "breathe", color: "#AF69F5", accent: "#FFD752" },
  { id: "cat-night", shape: "cat", form: "tuxedo", name: "夜色荧光猫", expression: "smirk", motion: "float", color: "#37304F", accent: "#C0F943" },
  { id: "dog-orange", shape: "dog", form: "floppy", name: "芒果垂耳狗", expression: "happy", motion: "bounce", color: "#FFC02B", accent: "#F16B25" },
  { id: "dog-coral", shape: "dog", form: "pointy", name: "西柚柴柴", expression: "smile", motion: "sway", color: "#FF704C", accent: "#FFE699" },
  { id: "dog-blue", shape: "dog", form: "floppy", name: "蓝莓长耳狗", expression: "wink", motion: "float", color: "#4A96FF", accent: "#8E40DA" },
  { id: "dog-pink", shape: "dog", form: "curly", name: "莓果卷卷狗", expression: "shy", motion: "breathe", color: "#FF63A7", accent: "#B742DC" },
  { id: "dog-green", shape: "dog", form: "pointy", name: "青柠柯基", expression: "surprise", motion: "bounce", color: "#B2E92E", accent: "#22AE8B" },
  { id: "dog-purple", shape: "dog", form: "curly", name: "葡萄棉花狗", expression: "sleepy", motion: "breathe", color: "#A776FF", accent: "#4D62E5" }
);
var shapes = {
  planet: { label: "地球小人", outline: '<circle cx="80" cy="80" r="54"/>', patch: "M80 26 C62 40 47 55 57 68 C69 81 90 103 112 125 L62 151 L0 100 L20 36Z", face: "translate(0 0)" },
  star: { label: "星星小人", outline: '<path d="M75 25 Q80 15 85 25 L99 51 Q101 55 106 56 L134 61 Q145 63 137 72 L117 93 Q114 96 115 102 L119 130 Q121 142 109 137 L84 125 Q80 123 76 125 L51 137 Q39 142 41 130 L45 102 Q46 97 42 93 L23 73 Q15 64 27 61 L54 56 Q59 55 61 50Z"/>', patch: "M0 49 C62 44 49 93 86 119 C106 133 132 142 160 145 L160 160 L0 160Z", face: "translate(-8 12)" },
  cloud: { label: "云朵小人", outline: '<path d="M45 119 C28 119 18 107 18 93 C18 80 27 70 39 68 C37 48 51 35 66 38 C76 23 100 28 108 47 C124 44 137 58 135 74 C149 84 147 106 134 114 C128 121 116 122 105 118 C92 129 76 129 65 120 C58 123 51 122 45 119Z"/>', patch: "M0 99 C31 90 45 105 73 105 C105 105 117 85 160 98 L160 160 L0 160Z", face: "translate(-8 12)" },
  mushroom: { label: "蘑菇小人" },
  flower: { label: "五瓣桃花" },
  cat: { label: "小猫头像" },
  dog: { label: "小狗头像" }
};
var hex = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || "") ? value : fallback;
var rgb = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
function textColor(color) {
  const c = rgb(color).map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722 > 0.3 ? "#231E30" : "#FFFFFF";
}
function companion(color) {
  return "#" + rgb(color).map((v) => Math.round(v + (255 - v) * 0.58).toString(16).padStart(2, "0")).join("");
}
var styles = `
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
function svg(options = {}) {
  const color = hex(options.color, "#FFB800");
  const accent = hex(options.accent, companion(color));
  const shapeName = Object.hasOwn(shapes, options.shape) ? options.shape : "planet";
  const shape = shapes[shapeName];
  const form = String(options.form || "");
  const faceColor = ["mushroom", "flower"].includes(shapeName) ? accent : color;
  const ink = textColor(faceColor);
  const expression = variants.some((v) => v.expression === options.expression) ? options.expression : "smile";
  const motion = ["float", "sway", "bounce", "breathe", "off"].includes(options.motion) ? options.motion : "float";
  const uid = String(options.uid || "planet").replace(/[^a-zA-Z0-9_-]/g, "");
  const dot = (x, y, cls = "orb-eye") => `<ellipse class="${cls}" cx="${x}" cy="${y}" rx="1.8" ry="2.25" fill="${ink}"/>`;
  const path = (d) => `<path d="${d}" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
  let eyes = dot(77, 65) + dot(101, 69), mouth = path("M84 78 Q89 82 94 79"), detail = "";
  if (expression === "wink") eyes = dot(77, 65) + dot(101, 69, "orb-wink") + `<g class="orb-wink-line">${path("M98 69 Q101 66 104 69")}</g>`;
  if (expression === "laugh") {
    eyes = path("M73 66 Q77 60 81 66") + path("M97 69 Q101 63 105 69");
    mouth = `<path class="orb-mouth" d="M80 78 Q89 82 99 80 Q94 95 86 89 Q82 85 80 78" fill="${ink}"/><path d="M83 80 L96 82 L94 85 L85 83Z" fill="${faceColor}"/>`;
  }
  if (expression === "happy") {
    eyes = path("M73 66 Q77 60 81 66") + path("M97 69 Q101 63 105 69");
    mouth = path("M83 78 Q89 87 97 80");
  }
  if (expression === "curious") {
    detail = path("M97 61 L104 59");
    mouth = `<ellipse class="orb-mouth" cx="90" cy="81" rx="2.5" ry="3.4" fill="${ink}"/>`;
  }
  if (expression === "smirk") {
    eyes = dot(77, 65) + dot(101, 69);
    mouth = path("M84 80 Q92 83 98 77");
  }
  if (expression === "shy") {
    mouth = path("M85 80 Q90 83 95 81");
    detail = `<g class="orb-cheeks" fill="#E34F70"><ellipse cx="71" cy="76" rx="5" ry="2.7"/><ellipse cx="106" cy="80" rx="5" ry="2.7"/></g>`;
  }
  if (expression === "sleepy") {
    eyes = path("M73 66 Q77 70 81 66") + path("M97 70 Q101 74 105 70");
    mouth = `<ellipse class="orb-mouth" cx="90" cy="82" rx="2" ry="2.8" fill="${ink}"/>`;
  }
  if (expression === "focus") {
    detail = path("M73 60 L80 61") + path("M98 64 L105 63");
    mouth = path("M86 80 Q90 82 94 81");
  }
  if (expression === "surprise") {
    eyes = dot(77, 63) + dot(101, 67);
    mouth = `<ellipse class="orb-mouth" cx="90" cy="81" rx="4" ry="5.2" fill="${ink}"/>`;
    detail = path("M74 56 Q78 54 81 56") + path("M98 60 Q102 58 105 60");
  }
  let artwork, silhouette;
  const face = (transform) => `<g transform="${transform}"><g class="orb-face">${detail}${eyes}${mouth}</g></g>`;
  if (shapeName === "mushroom") {
    const caps = {
      round: "M24 78 C29 43 48 24 80 24 C112 24 132 46 136 78 Q140 94 126 94 L34 94 Q20 94 24 78Z",
      wide: "M18 79 Q23 50 58 44 Q92 30 128 55 Q150 70 143 84 Q80 103 23 91 Q14 89 18 79Z",
      bell: "M42 76 C47 65 45 24 76 22 C102 18 112 39 114 62 Q119 80 130 89 Q130 100 113 96 Q105 106 94 98 Q82 109 72 99 Q60 108 50 98 Q32 103 32 90Z",
      ruffle: "M21 53 Q31 39 43 48 Q50 27 65 40 Q80 22 92 39 Q110 27 118 46 Q140 38 140 56 C133 85 105 96 80 95 C54 89 28 83 21 53Z",
      umbrella: "M77 23 Q81 17 86 25 Q108 57 139 77 Q149 87 135 92 Q122 98 108 92 Q94 99 80 94 Q65 101 51 94 Q35 99 23 91 Q13 83 24 76 Q52 56 77 23Z"
    };
    const cap = caps[form] || caps.round;
    const shroom = (suffix, transform, capPath, capColor, stemColor) => `<g transform="${transform}"><path d="M62 78 L98 78 Q98 100 108 126 Q114 143 80 143 Q46 143 52 126 Q62 101 62 78Z" fill="${stemColor}"/><defs><clipPath id="${uid}-${suffix}"><path d="${capPath}"/></clipPath></defs><g class="orb-base" fill="${capColor}"><path d="${capPath}"/></g><g fill="${stemColor}" clip-path="url(#${uid}-${suffix})"><ellipse cx="53" cy="59" rx="10" ry="7" transform="rotate(-23 53 59)"/><ellipse cx="82" cy="42" rx="8" ry="6"/><ellipse cx="111" cy="65" rx="10" ry="8"/></g>${face("translate(-9 45)")}</g>`;
    const solid = (transform, capPath) => `<g transform="${transform}"><path d="M62 78 L98 78 Q98 100 108 126 Q114 143 80 143 Q46 143 52 126 Q62 101 62 78Z"/><path d="${capPath}"/></g>`;
    silhouette = form === "twins" ? solid("translate(32 5) scale(.82)", caps.round) + solid("translate(-3 57) scale(.58)", caps.bell) : solid("", cap);
    artwork = form === "twins" ? shroom("big", "translate(32 5) scale(.82)", caps.round, color, accent) + shroom("small", "translate(-3 57) scale(.58)", caps.bell, color, accent) : shroom("cap", "", cap, color, accent);
  } else if (shapeName === "flower") {
    const petal = "M80 81 C61 69 49 48 59 33 Q69 20 80 31 Q91 20 102 33 C111 49 99 69 80 81Z";
    silhouette = [0, 72, 144, 216, 288].map((angle) => `<path d="${petal}" transform="rotate(${angle} 80 80)"/>`).join("");
    artwork = `<g class="orb-base" fill="${color}">${[0, 72, 144, 216, 288].map((angle) => `<path d="${petal}" transform="rotate(${angle} 80 80)"/>`).join("")}</g><circle cx="80" cy="80" r="24" fill="${accent}"/>${face("translate(-9 10)")}`;
  } else if (shapeName === "cat") {
    const outline = "M30 74 L25 31 Q24 23 34 27 L59 43 Q80 35 102 43 L128 27 Q138 23 135 35 L130 75 C144 111 115 135 80 135 C45 135 16 111 30 74Z";
    silhouette = `<path d="${outline}"/>`;
    const patch = form === "patch" ? '<path d="M106 39 Q132 40 135 76 Q132 98 116 98 Q101 90 102 69Z"/>' : form === "tuxedo" ? '<path d="M79 41 Q75 67 63 79 Q43 96 35 111 Q55 138 80 138 Q105 138 125 111 Q108 94 97 79 Q84 65 79 41Z"/>' : '<path d="M62 43 L68 63 L73 42Z M78 40 L80 65 L85 40Z M92 42 L91 64 L102 44Z"/>';
    const catInk = textColor(form === "tuxedo" ? accent : color);
    const catEyes = eyes.replaceAll(ink, catInk);
    const catFace = `<g transform="translate(-9 19)"><g class="orb-face">${detail.replaceAll(ink, catInk)}${catEyes}<path d="M86 78 Q89 76 92 78 L89 82Z" fill="${catInk}"/><path d="M89 82 Q84 89 81 83 M89 82 Q94 89 98 83" fill="none" stroke="${catInk}" stroke-width="1.7" stroke-linecap="round"/></g></g>`;
    artwork = `<defs><clipPath id="${uid}-head"><path d="${outline}"/></clipPath></defs><g class="orb-base" fill="${color}"><path d="${outline}"/></g><g fill="${accent}" clip-path="url(#${uid}-head)">${patch}<path d="M35 38 L42 65 L54 50Z M124 38 L118 65 L107 50Z"/></g>${catFace}<g stroke="${catInk}" stroke-width="1.5" stroke-linecap="round" opacity=".7"><path d="M41 91 L53 94 M40 101 L53 100 M107 94 L119 91 M107 100 L120 101"/></g>`;
  } else if (shapeName === "dog") {
    const pointy = form === "pointy", curly = form === "curly", noseInk = textColor(accent);
    const ears = pointy ? '<path d="M31 75 L29 26 Q31 18 38 25 L65 57Z M95 57 L122 25 Q130 18 132 28 L129 75Z"/>' : curly ? '<path d="M41 49 C20 44 14 57 21 69 C7 78 13 93 23 94 C15 111 29 122 45 112 L57 59Z M119 49 C140 44 146 57 139 69 C153 78 147 93 137 94 C145 111 131 122 115 112 L103 59Z"/>' : '<path d="M44 48 C22 41 15 61 18 87 C18 107 29 122 41 111 L57 64Z M116 48 C138 41 145 61 142 87 C142 107 131 122 119 111 L103 64Z"/>';
    const outline = curly ? "M40 62 Q40 45 54 43 Q59 28 75 35 Q87 24 100 38 Q119 36 124 57 C140 101 121 133 80 135 C39 133 20 101 40 62Z" : "M38 68 C38 43 59 36 80 36 C101 36 122 43 122 68 L127 95 C132 121 110 138 80 138 C50 138 28 121 33 95Z";
    silhouette = ears + `<path d="${outline}"/>`;
    artwork = `<g fill="${accent}">${ears}</g><g class="orb-base" fill="${color}"><path d="${outline}"/></g><ellipse cx="80" cy="108" rx="26" ry="19" fill="${accent}"/><g transform="translate(-9 17)"><g class="orb-face">${detail}${eyes}</g></g><path d="M74 98 Q80 94 86 98 Q88 102 80 106 Q72 102 74 98Z" fill="${noseInk}"/><path d="M80 106 Q75 114 70 109 M80 106 Q85 114 90 109" fill="none" stroke="${noseInk}" stroke-width="1.8" stroke-linecap="round"/>${["happy", "wink", "surprise"].includes(expression) ? '<path class="orb-mouth" d="M75 112 Q80 115 85 112 L85 120 Q80 128 75 120Z" fill="#FF4283"/>' : ""}`;
  } else {
    silhouette = shape.outline;
    artwork = `<defs><clipPath id="${uid}-clip">${shape.outline}</clipPath></defs><g class="orb-base" fill="${color}">${shape.outline}</g><path d="${shape.patch}" fill="${accent}" clip-path="url(#${uid}-clip)"/>${face(shape.face)}`;
  }
  if (options.silhouette) return silhouette;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160" role="img" aria-labelledby="${uid}-title" class="orb-${motion}" data-shape="${shapeName}"><title id="${uid}-title">${shape.label}</title><g class="orb-drift"><g class="orb-body">${artwork}</g></g></svg>`;
}

// client/avatar-adapter.mjs
var avatarVariants = variants.map((v) => ({ ...v, id: `kh-${v.id}` }));
var presets = new Map(avatarVariants.map((v) => [v.id, v]));
var accents = {
  deepseek: "#00D9BC",
  black: "#C7F56C",
  brown: "#FFD14A",
  red: "#FFE34A",
  orange: "#35E5C5",
  yellow: "#FF3389",
  green: "#C9F83E",
  cyan: "#FF97D4",
  blue: "#4DE6C4",
  violet: "#C5F53D",
  magenta: "#FFDF35",
  gray: "#B9A0FF",
  aurora: "#A4FFB0",
  rose: "#FFD94A",
  sky: "#FFBD92",
  tangerine: "#35E5C5",
  cobalt: "#FF8BD5",
  charcoal: "#C7F56C",
  graphite: "#FFBD92"
};
function registerAvatars(characters, shapes2) {
  for (const v of avatarVariants) {
    characters[v.id] = { label: v.name };
    shapes2[v.id] = {
      label: v.name,
      size: 160,
      eyes: [],
      body: (paint) => `<g fill="${paint}">${svg({ ...v, silhouette: true })}</g>`
    };
  }
}
function legacyAvatars(ids) {
  const preferred = { whale: "kh-ocean", star: "kh-star-honey", kitty: "kh-cat-orange", moon: "kh-cloud-lavender", acorn: "kh-mushroom-berry" };
  return Object.fromEntries(ids.map((id, i) => [id, preferred[id] || avatarVariants[i % avatarVariants.length].id]));
}
var cache = /* @__PURE__ */ new Map();
function avatarMarkup(id, color, inks, maskId) {
  const preset = presets.get(id);
  if (!preset) return void 0;
  const key = `${id}|${color}`;
  if (!cache.has(key)) {
    const primary = /^#[0-9a-f]{6}$/i.test(color || "") ? color : inks[color]?.[0] || preset.color;
    const accent = accents[color] || companion(primary);
    const art = svg({ ...preset, color: primary, accent, uid: "kh-avatar-id" }).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "").replaceAll("kh-avatar-id", maskId);
    cache.set(key, `<g class="kh-avatar orb-${preset.motion}" data-avatar="${preset.shape}">${art}</g>`);
  }
  return cache.get(key);
}
var avatarCss = styles + `
.bt-avedit .bt-shapes{max-height:min(280px,42dvh);overflow-y:auto;overscroll-behavior:contain}
.bt-avedit .bt-shape-row{grid-template-columns:repeat(5,minmax(0,1fr))}
.bt-mark:not([data-live]) .kh-avatar *,
body[data-bt-motion="quiet"] .kh-avatar *,
body[data-bt-effects="reduced"] .kh-avatar *,
body[data-bt-effects="off"] .kh-avatar *,
html[data-bt-effects="reduced"] .kh-avatar *,
html[data-bt-effects="off"] .kh-avatar * { animation:none!important }
`;

// upstream/src/client/inks.js
var INKS = {
  deepseek: ["#4D6BFE", "#6A84FF"],
  charcoal: ["#141416", "#F1F2F4"],
  graphite: ["#2D2D2D", "#D6D6DA"],
  rose: ["#EC2F6B", "#FF5A7A"],
  sky: ["#0AA8D6", "#2EE6E0"],
  tangerine: ["#FF6900", "#FF8A2E"],
  cobalt: ["#082DFF", "#5C78FF"],
  black: ["#000000", "#FFFFFF"],
  brown: ["#9A6B44", "#7C5332"],
  red: ["#FF3E51", "#E02135"],
  orange: ["#FF6B1A", "#FF5E00"],
  yellow: ["#FFB020", "#F59E0B"],
  green: ["#10B981", "#059669"],
  cyan: ["#06B6D4", "#0891B2"],
  blue: ["#2563EB", "#3B82F6"],
  violet: ["#8B5CF6", "#7C3AED"],
  magenta: ["#F43F85", "#E11D74"],
  gray: ["#8A8F98", "#6E737B"],
  aurora: ["#00B8D4", "#2EE6E0"]
};
var GRADIENTS = { aurora: [[0, "#A4FFB0"], [0.42, "#00F0E4"], [1, "#2E9EF7"]] };
var LEGACY_INKS = { kimi: "charcoal", zai: "graphite", minimax: "rose", stepfun: "sky", mimo: "tangerine", qwen: "cobalt" };
var isHex = (color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color);
var inkName = (color) => INKS[color] ? color : INKS[LEGACY_INKS[color]] ? LEGACY_INKS[color] : "gray";
var inkFill = (color) => isHex(color) ? color : `var(--bt-ink-${inkName(color)})`;

// upstream/src/client/characters.js
var CHARACTERS = {
  whale: { label: "Whale", body: "M65.3 20.9l5.1 .1 4.8 .9 4.8 1.7 4.3 2.3 3.8 3.1 3 3.4 2.3 3.8 1.6 4.3 .9 4.3 0 4.8-.8 4.8-1.4 4.3-2.3 4.3-3.2 4.3-3.4 3.3-4.3 3.1-7.2 3.5-7.6 1.7-7.2 .1-9.6-1.6-3.3-1-2.9-1.7-8.8-8.9-6-4.7-3.3-.5-7.7 1.1-4.8-.1-4.7-1.2-1.9-1.2-1-1-.5-1.5 .4-1.4 1.1-1.3 1.9-1.3 4.7-1.5 7.7-.6 1.1-.5 .7-1 0-1.4-2.8-7.2-1.2-5.3-.1-4.3 .4-1.4 .9-1.2 1.9-.2 2 1 2.2 2.3 2.2 3.4 3.2 7.6 1.9 9.7 .5-.1 1.1-7.2 1.8-4.8 3.2-5.2 3.9-4.3 4.9-3.9 5.6-2.9 5.8-1.9z", paints: [["M93.3 55.8l1-.3 .1 1.2-2.4 5.3-3.4 4.8-3.8 3.8-4.8 3.4-5.7 2.8-4.8 1.5-4.8 .4 20.1-17.4 5.2-3.7z", "#fff", 1]], shade: "M88.6 29.5l2.4 2.9 1.9 2.8 2.4 6.3 .5 3.3 .1 5.3-1.5 6.6-1.9 4.3-2 3.3-4.8 5.4-5.7 4.3-7.2 3.3-6.2 1.5-6.7 .1-3.3-.2-9.6-1.8-3.3-1.5-2.4-1.9-8.6-8.9-5.3-3.9-3.3-.1-2.9 .2-3.3 .8-5.8 0-4.3-1-2.9-1.9 .6-.6 3.8-1.3 10.5-2.5 4.3 .9 1.4-.1 2.2-1.7 .5-1.4-.3-1.5-1.2-1.4-2.2-1.4-1.2-1.9-.6-12 .4-3.3 .5-.5 2.9 3.8 2.4 4.8 1.9 5.7 .7 5.8 .7 2.8 2.1 2.4 2.7 5.5 3.8 4.3 2.9 2.2 3.3 1 3.4-.4 6.2-3 7.1-4.5 7.3-5.6 6.6-5.9 5.9-6.5 3.7-5.3 1.7-4.2 .1-2.9z", light: "M55.6 22.8l1.9-.3 1.5 .3 .6 1 .1 .9-2 4.3-3.8 5.3-5.8 6.2-5.4 4.4-4.8 2.3-1.4 0-1.2-.5-.8-1.9 .5-3.3 2.5-4.8 3.3-4.3 2.4-2.4 5.3-3.9zM19.3 28.1l-1.4 2 .3-1.1zM21.7 49.1l.6 .5-.3 .5-.8 0zM35.8 52l1.2-.4 .9 .7 .7 1.6-.4 .9-1.2 .1-2.6-.5zM7.2 52.9l-2.9 2.9 1.2-1.6z", eyes: [[72.5, 48.4, 9.3, 23, -15.8], [85.6, 43.4, 7, 22.9, -21.2]] },
  star: { label: "Star", body: "M40.1 4.4l1.5-.4 1.9 .1 5.2 1.1 1.9 .9 13.2 14.9 17.1-.8 5.2 1.1 1.8 .9 1.7 1.6 .7 2.4-.4 1.9-9.7 23.6 5.6 23.7 .1 1.9-.6 1.4-2.1 1.8-2.3 .5-19.9-1.8-16.6 15.5-1.9 1-1.9 .3-7-1.5-2.6-2.1-.9-2.4-2.8-24.1-16-13.6-1.1-1.5-.5-1.9 .4-1.9 1.2-1.5 18.9-13.6 7.1-24.6 1-1.7z", shade: "M52 7.7l14.3 16.1 1 2.9 .3 3.1 19.4-1.3 2-1.4 .7-2.3-.4-1 .5 .5 .5 1.9-.4 1.9-9.8 23.2 5.5 23.1 .1 3.4-2 2.4-2.8 .8-19.4-2.1-1.9 1.4-14.7 14-2.4 1.4-3.3 .1-4.7-1-2-1 .6-.2 3.3 .8 2.8 .1 5.1-2.1 .7-.9 .4-2.4-2.6-22.7-.3-.3-1.4 .2-1.4 .7-5.7 .7-5.6-1.2-16.7-13.8 1-.1 5.2 1 3.8-1.1 1-.7 1.9-.4 .4-.4 1.5 .3 .4-.4 1 .2 18-12.8 6.7-23.5 0-1.8-.4-.5-.3-1.9 .4-2.4z", light: "M40.1 4.4l2-.1 4.7 1 .7 1-.5 1.4-2.8 1.5-6.6 23.1 .7 1.2 .6 .3-18.1 12.5-1.8 2.1-3.4 .7-5.2-1.2-.3-.4 .3-.9 1.4-1.4 18.3-12.9 .9-2.3 6.4-22.7 .8-1.4z", eyes: [[53.9, 53.4, 7.2, 18.8, -10], [65.1, 49.2, 7.2, 18.8, -10]] },
  moon: { label: "Moon", body: "M45.8 4.2l4.7-.2 4.2 .4 10.2 2.4 3.7 1.6 3.6 2.1 3.3 2.5 3 3.1 4.6 6.7 3.4 8.3 1.5 8.8 .1 4.6-.8 7.8-2.6 8.8-3.9 7.7-5.1 6.7-6.1 5.3-4.1 2.6-3.6 1.6-27.2 10.2-2.8 .7-2.6 0-5.7-1.3-2-.8-1.9-1.7-1.1-2.6-6.5-37.7-.2-5.2 .8-7.7 1.3-5.2 3.1-7.8 4.2-6.7 3-3.6 3.9-3.6 6.3-4.2 4.1-1.8z", paints: [["M57.6 9.9l.2-.3 .2 .3 2 4.7 1.9 1.9 2.6 .5 1.5-.7 1.1-1.1 .4 .4-.1 1.6-.7 1.5-2.2 2.5-1.6 .7-2 0-1.6-.8-1.3-1.4-.8-2-.4-2.6 .1-3.1z", "#1783FF", 1]], shade: "M74.3 13.5l2.1 1.5 .3-.4-.3-.6 2.1 2.1 4.6 6.7 3.1 7.4 1.5 7.6 .1 10.4-.6 4.6-2.5 8.3-4.2 8.2-3.1 4.2-5.7 5.7-6.2 4.2-4.6 2-28 10.3-4.1 0-5.2-1.1-2-.9-.5-.7 .5 .5 1.5 0 3.6 1 2.6-.3 5.7-2.1 2.1-2.1-5.4-31.5-.2-4.1 .4-1.1-.1-2.6 .5-3.6 1.8-7.7 2.8-6.7 1.9-3.1 3.9-5.2 3.2-3.1 2.5-2 5.2-2.9 3.1-1.1 3.1-.8 2.1 0 .5-.4 2.6 .2 1-.3 1.6 .4 1-.5 2.1 .8 1-.8 2.1 1.2z", light: "M38 6.3l1.7-.3 2.5 .2 .6 .4 1.5 0 .5 .5 1.6 .3-3.1 1.3 .4 .7-2.5 1.6-.5 1-2.5 2.1-2.7 2.9-6.2 7.9-1.5 2.7-1 .9-1.2 2.6-1.4 1-1.3 3.7-1.3 .3-6-1.4-1 3.6-.8 0 .9-3.6-.5-1 1.1-3.6 2.7-5.7 4.1-6.2 5.7-5.8 3.1-2.4 3.6-2.2z", eyes: [[51.6, 48.5, 8.4, 22.1, -10], [66.8, 42.9, 8.4, 22.1, -10]] },
  wave: { label: "Wave", body: "M46.1 4l6.1 .3 9.6 2.1 4.5 1.8 4.1 2.4 3.5 2.8 4.4 4.8 2.6 4 2.1 4.1 2.2 6 4.8 26 .5 5.3-.3 4.1-1.2 3.8-1.5 2.8-2.4 2.5-2.1 1.4-3.1 1-3 .3-8.1-1.5-3.2 5.3-2.1 2.1-2.5 1.5-2.8 1-3 .4-9.1-1.6-2.7 4.2-3.4 3.1-4 1.7-4.6 .1-7-1.5-3.5-1.9-3.4-3.5-2.1-4-1.5-5.6-3.7-20.7-.6-5.6-.1-5 .5-6.1 2.3-9.6 2.3-5.5 2.7-4.9 2.7-3.7 3.2-3.6 4.2-3.6 4.7-2.9 4.4-2 4-1.2z", paints: [["M61.6 48.5l2.2-.3 2 1.1 1.1 2.2 .3 3-.6 3.1-1.5 3.5-2.5 4.1-2.4 2.8-5-2.2-3-2.2-2.3-3-.7-3.5 .6-2.6 1.8-2.1 1.6-.7 1.5 0 1.5 .6 1.5 1.3 2-3.6z", "#fff", 0.4]], shade: "M69.3 13.6l2.6 1.3 .5-.3 .5-1.3 2 1.7 .5 0 2.5 2.7 3.5 5.5 3.6 8.6 1.5 6.6 3.5 19.7 .5 5.5-.4 4.6-2 5-1 1.6-2.6 2.5-3 1.5-2.1 .5-4 0-6.6-1.4-1.4 2.9-1.9 2.5-2.7 2.6-3.1 1.5-2.5 .6-4 .1-7.1-1.5-1.5 2.8-2.6 3-2 1.6-3 1.4-4.5 .6-7.1-1.5-3.6-1.5-3.5-3.1 6.6 1.5 2.8-.5 .5-.5-.3-.5 3.2-2-.4-1 1.4-1.5-.3-1 .7-1.6-.2-2.5-3.4-19.2 .3-.5-.6-5 .5-.5-.1-4.6 .4-.5 .3-4 1-4.1 1.5-4.5 3.8-7.7 5.5-6.9 3.1-2.6 6.5-3.9 7.6-2.2 3.1 0 .5-.4 3 .5 1-.5 2.5 1z", light: "M36.5 6.1l2-.3 .5 .6 4.1 .5 1 .7-3.3 1.5-.3 1.2-3 2-.3 .8-2.8 2.6-3.5 4-3.9 5-2 3.6-1 .5-1.7 4-1.5 .5-1.4 4.6-1.6 .2-.5-.4-5.6-.9-.4-.4 1.4-5.1 1.5-3.5 2.6-5.1 4-5.5 6.6-6.2 4-2.5z", eyes: [[47.5, 37.2, 8.4, 22.1, -10], [61.6, 31.9, 8.4, 22.1, -10]] },
  squircle: { label: "Squircle", body: "M54.5 4.2l3.9-.2 3.7 .3 11.6 2.7 3.1 1.6 2.8 1.9 2.6 2.7 2.2 3.1 2.4 4.8 1.9 5.8 3.7 19.4 .8 11.1-.4 4.7-1 4.7-1.3 3.5-1.8 3.4-4.8 5.8-6.4 4.7-8 4-14.2 5.3-9.5 2.2-7.4 .1-10.5-2.2-5.3-2.5-4.3-3.7-3.3-4.8-2.7-6.3-2.4-9.5-2.8-17.9-.2-7.8 1.3-7.9 2.2-5.3 2.8-4.2 4.1-4.2 4.3-3.1 6.3-3.4 11.6-4.6 7.9-2.7z", shade: "M80.5 11.6l2.1 2.1 2.1 3.2 3.2 7.3 2.1 8.4 2.7 15.8 .5 7.9-.6 7.4-2 6.3-3.8 6.3-4.2 4.3-2.6 2-6.9 3.8-15.2 6.2-9.5 2.7-6.8 .6-6.2-.7-8.5-2-5.8-3.2-3.2-3.3 .5 .4 1.1-.2 5.8 1.4 2.1-.8 1.4-.7-.3-.5 1.4-1.1-.1-1 .8-.5 0-1.1 1.1-1 .1-2.1 .4-.6-.2-3.6-2.4-17.9-.2-9.5 .8-5.3 1.1-3.6 1.2-2.7 2.2-3.5 2.7-2.8 3.1-2.5 5.8-3.2 17.9-6.9 5.3-1.4 8.4-1.4 1.6-1.1 .5 .1 .9-1.5z", light: "M39.4 8.4l1.2 0-1.6 .7-1-.1 1-.1zM36.8 9.5l1 0 .6 .9 4.2 .6 .7 .6-3.8-.4-.3 .4 1.9 .3 .1 .7-3.2 1.6-6.9 5.8-5.3 6-4.7 6.1-3.8 3.7-.2 .5-1.8 .1-6.8-1.7 .4-3.6 2.1-4.2 2.2-3.2 4.2-4.3 4.2-3 3.1-1.8 5.3-2.5zM35.1 10.5l1.7 0-.5 .4zM36.5 11.1l.3-.5 2.2 .1 .4 .4-.4 .3z", eyes: [[52.6, 52.4, 8.4, 22.1, -10], [67.3, 46.9, 8.4, 22.1, -10]] },
  zed: { label: "Bull", body: "M77 4.4l1.1-.4 1.1 .2 1.2 1.3 2 9.8 2.2 5.9 .4 2.8-.3 2.1-.8 1.7-4.7 5.1-1.3 1.9-.4 1.7 .1 1.6 1 1.7 4.4 .2 3.8 1.3 2 1.7 .6 1.6-.3 1.7-.7 1.1-3.5 2.7 1.7 6 .4 5.9-.8 6.6-1.9 6-3.4 5.9-4.4 5.3-5.5 4.4-6 3.1-6.5 2-7.1 .7-6.5-.7-6.5-2.1-6-3.4-4.8-4.4-3.5-4.9-3.1-6.7-3.3 1.1-2.7 .3-2-.6-1.1-1.1-.3-2.2 .9-2.7 2.9-3.8 4.6-3.8 1.8-7.1-6.3-1.8-1.6-1.3-1.3-1.8-.6-2.7 0-6.6-1.4-8.7 .2-1.1 1.5-1.4 1.1-.1 1 .5 5.5 7.9 2.2 2.2 2.7 1.4 4.9 .4 .5-.1 6.5-5.1 6.6-3.2 6-1.6 8.7-.7 3.8-.9 2.7-1.5 3.9-3.2 3-3.8 2.4-4.9 2.1-10z", paints: [["M61 36.5l1.9 .7 1.4 2-.7 5.4 .3 .4 2.8-1.2 1.1 0 1 .9 .5 1.6-.5 .8-1 .5-7.1 2.4-1.1-.5-.9-1.6 1.4-5.4-.5-.6-3.3 1.1-1.1-.1-1.6-1-1-1.6 .5-.9z", "#fff", 1]], shade: "M80.2 5.5l.6 1.6 1.3 8.2 2.5 6 .2 3.7-.1 1.1-1.2 2.2-5.2 5.4-1.1 3.3 .9 2.7 3.8 3.9 1.6 .1 4.4-1.4 1.2 1.2 .1 1.1-.2 1.7-.6 1.1-3.6 2.7 .9 2.2 1.1 5.4 .1 6-1.1 6.5-2.3 6-3.8 6-6 6-4.9 3.3-5.9 2.6-7.1 1.7-7.1 .1-6-1.1-5.9-2.3-4.4-2.7-4.4-4.5 3.8 .4 5.5-1.5 7.6-3.9 6.8-4.7 7.9-6.5 7.1-6.9 5.4-6.5 4.4-6.7 1.8-4.4 .4-3.2-.3-1.1-3.3-3.8-.8-2.8 .8-2.7 6.2-7 .8-2.2-.1-2.7-1.7-4.4-.8-8.2zM14.9 29.9l.1-.5 4 6.5 2.3 2.7-1.4 .1-2-.6-3.6-7.1zM24.3 44.6l1-.3 1.1 .2 3.3 2.9 1.7 .5 .3 1.6-.5 2.2-1 1.6-1.6 1.5-1.6 .7-1.7 .1-3.2-2.2-2.2 0-2.7-.6-2.9-1.6 3.9-1.6 2.2-1.7 2.2-2.3zM21 68.6l.5-.5 1.1 .1 1.1 .5 .8 1 .6 2.7-.1 1.1-.7 1.1-.6 .1-2.2-1.2-2.7 1.1-3.8 .6-2.7-1.2 3.4-1.6z", light: "M77 4.4l.6-.2 .1 .7-1.2 .8-.1-.8zM74.2 15.8l.6 1.1 .1 2.7-.6 2.2-1 1.6-5.5 5-1.7 .7-3.3 .3 .1-.6 2.1-1.2 4.2-3.6 2.7-3.9zM11.7 28.9l.8 0-.1 .5-1.2 .8-.1-.8zM44.3 32.1l3.1 0 .8 1.1 0 1.1-1.9 4.3-3 4.1-1.7-1.1-2.1-.8-4.4-.6-4.4 .1 5.5-4.4zM22 54.4l.6 0-.3 .6 .2 .5 2.3 2.7 .4 1.7-1 .9-4.8 2.3-7.1 7.8 0-1.8 2.1-3.3 6.4-5.4 1.2-4.3z", eyes: [[61.8, 69, 9.5, 22.3, -10.5], [78.4, 62.7, 6.9, 22.2, -11.2]] },
  hex: { label: "Blossom", body: "M38.8 4.2l2.6-.1 6 1.3 2 1.3 3 3.3 12-4.5 2-.5 6.5 1.1 2.9 1.6 4.9 6 .8 2 .3 2-.2 2.5-1.9 7-1.3 2.2-1.9 1.8 2.9 1.3 1.8 1.7 10.1 12.5 1.5 3 .1 4-1.8 7-.9 2-2.8 2.7-7.1 2.7-5.2 20-.8 2-1.4 1.9-1.5 1.1-6.5 2.6-3 .2-6.5-1.6-2-1.4-4-4.9-16 5.7-2 .1-4.5-1-3-1.2-5.2-6-1.3-3 0-3.5 2-8.5-10.8-13.4-1.4-3-.3-2 .3-2.5 1.7-6.5 1.8-3 2.2-1.8 5.9-2.2 2.1-.4 2.5 .3 .4-.4-.7-2.5 .1-2.5 4.8-18.5 1-2.5 2.9-2.9z", shade: "M49.7 7.7l.2-.4 .5 .4 2 2.3 0 .7 1.6 1.5 1 2 .1 1.5-.3 .5 .6 1.3 17.5-6.5 2.5-1.3 1-1.5 4.5 6 .6 1.5 .3 3-1.9 8-1 2-3 3-.3 1 .4 .5-1.7 3 .1 .5-.5 .5 0 .7 5.5-2.2 1.5-1.5 2 2 8 10 1 1.5 1 2.5-.1 4-1.9 7-1.1 1.9-2.9 2.5-6.8 2.5-4.7 19-1.5 3.5-2.5 2.5-6.5 2.6-4 0-5.5-1.4-2.2-1.7-3.2-4 4.9 .8 2.5-1.4 1.5-2.6 .7-2.3 1.7-6.5-.4-.3-.6 .8-.7 3.5-1.1 1.5 .3 .5-.3 .5-.7-.5-1.4-5.5-.5 1-.2 2-.9 1-.1 1.5-1.1 2-2.7 2.8-1 .4-1 .1-15.5 5.8-3-.1-4.5-1-2-1-2-2-2.2-3 .2-.2 4 .9 2-1.1 1.7-1.6 1.3-3.2 1.7-6.3 1.1-2.5-.3-.3-.5 .2-6.5-.3-.5-.5-2 0-.5-.5-1.7-.1-10.4-13.4 4.1 .7 3.1-1.7 1.3-2 2.5-8.5 .9-1.5 1.7-1.3 6.5-2.7 2-1.5-.3-.5 .3-.5 1.5-1.2 1.5-3 5.6-20.3 1.9-2 6-2.4 1.1-.6zM73.2 31.2l1.5 0-.8 1-34 12.7-1 .1-1.5-.5-2 .8-1.9-2.6 .4-.9 2 .5 1.5 1 .5-.4 1 .5 1-.3 1 .4 3-1.5 1 .1 3-1.6 1 .1 3-1.6 1 .1 3-1.6 2.5-.5 1.5-1 2.5-.5 1.5-1 2.5-.5 1.5-1 2.5-.5 1.5-1 1 0zM61.3 74.6l.1-.2 .4 .2-.4 1.7z", light: "M33.4 6.2l3 .1 1.9 .9-.1 .5-1.8 2.5-3.4 3.5-4.5 17-3.6-.9-1 .4 0-1 4.4-16.5 0-1.5 2.1-3.1zM68.2 6.2l1.2 0zM14.9 37.7l3.5 .9 .4 .6-.3 1-5 5.5-1.1 4.6-2.5-.5-2 .1 0-1.7 1-4.5 1-2.5 2-2.1zM19.4 71.6l4 .7 1.8 .8-1.2 1-1.1 5.1-4.5-.5-.5-.6 1.4-5z", eyes: [[49.8, 55.5, 6.7, 17.7, -10], [61.6, 51.1, 6.7, 17.7, -10]] },
  gumdrop: { body: "M38.7 4.5l4.4-.5 4.6 .8 4.1 1.9 3.7 3.2 23.2 36.6 2.3 5 1.4 5.1 .7 6.4-.7 6.4-1.8 6.1-3.1 5.7-4.1 5.1-5.2 4.2-5.8 3.1-6 1.8-6.4 .6-6.4-.6-6-1.8-5.9-3.1-5.1-4.2-4.1-5.1-3-5.4-1.9-6.4-.7-6 .5-5.9 9-41.6 2-4.1 2.6-3.2 3.4-2.5z", shade: "M54.9 9.5l1.9 2.3 22.9 36.5 1.8 4.6 .9 3.7 .6 4.1-.1 5.9-1.4 6.4-2.3 5.5-3.7 5.4-4.1 4.2-4.5 3.3-7.3 3.2-6.4 1.2-6.4 0-5.1-.9-5.9-2.1-5.5-3.3-4.6-4.1 .5-.3 4.1 .8 5.5-1 6.4-2.6 7.3-4.5 7.2-5.7 6.5-6.4 5.5-6.9 3.5-5.9-18.1-37 1.1-3.7 .2-2.3z", light: "M37.1 4.9l2.5 0 .8 1.4-.5 2.1-1.8 2.9-3.2 3.2-3.2 2.1-2.3 .7-1.8-.1-.7-.9 .1-1.8 2.4-4.1 2.7-2.8z", eyes: [[52.1, 40.3, 9.7, 22.9, -15.2], [64.8, 35.6, 6.3, 23, -27]] },
  peanut: { body: "M43.5 4l6.6 .7 5.8 2.2 5.4 3.8 4.1 4.7 2 3.8 1.4 4.3 1.3 11.9 1 4.3 1.6 3.8 5.8 10.5 1.4 3.8 .8 4.3 .1 6.2-1 5.7-2.1 5.5-3.2 4.9-4.1 4.3-4.8 3.4-5.6 2.4-5.7 1.3-6.1 .1-5.8-1.1-5.7-2.2-4.7-3.1-4.3-4.1-3.3-4.8-2.5-5.7-1.2-5.7-.1-6.7 1.7-9 .4-4.3-.5-4.7-2.5-9.6-.6-3.8 .2-5.2 1.2-5.2 1.5-3.4 2.2-3.3 2.5-2.9 2.8-2.3 3.4-2.1 3.4-1.4 3.8-.9z", shade: "M62.7 12.6l2.6 2.8 2.8 5.8 1.1 4.2 1 11.9 1 3.4 2.3 4.7 4.2 6.7 1.9 4.7 .9 3.8 .2 2.9-.1 6.2-.5 3.3-1.9 5.3-3.4 5.7-3.4 3.8-4.2 3.3-5.7 2.9-4.8 1.4-5.7 .6-6.2-.6-3.8-1-5.2-2.3-4.8-3.4-2.9-2.8 3.9 .8 5.2-.7 6.2-2.5 5.7-3.3 6.7-5.1 6.2-5.9 5.1-6.2 3.5-5.7-1.1-2.8-2.4-2.4-3.2-1.7-11.5-4.1-2.7-1.8-1.6-2.4-.2-2.4 .8-2.9 7.8-8 4.9-7.7 1.6-5.2z", light: "M35.9 5.4l3.2-.2 1.3 .7 .5 1-.5 3.3-2.9 4.8-4.1 4.1-4.8 3.3-4.2 1.5-1.5 0-1.4-.6-.7-1.2 .2-2.4 1.9-3.8 2.4-3.3 4.3-3.9z", eyes: [[50.9, 31.5, 8.7, 20.5, -11.9], [64.2, 26.5, 5.7, 20.3, -16.3]] },
  saucer: { body: "M45 22.7l6.7 .1 6.7 1.9 4.3 2.5 3.5 3.1 2.8 3.5 2.5 4.5 6.8 .9 5.6 1.2 4.5 1.6 3.5 2.1 2.8 2.8 1.3 3.5-.5 3.5-2 3.5-2.6 2.8-3.5 2.8-4.5 2.8-5.1 2.6-12 4.4-13.6 3.1-13.6 1.5-12.6-.3-5.5-.7-5-1.2-4.1-1.6-3.5-2-2.8-3.1-1.1-3 .5-3.5 2-3.6 2.7-3 3.7-2.9 10.3-5.6 .7-5.1 1.5-4.5 2.6-4.5 3.1-3.5 3-2.4 3.5-2 3.5-1.4z", shade: "M66.5 31.3l.3-.2 .6 .7 1.9 2.5 2 4.5 1.6 1.5 .1 1.5-1.7 1.7-3 1.2-3.1 .5-3.1-.3 4-8.1 .7-3.5zM94.9 47.4l1.1 3-.5 3.5-2.1 3.5-4 4.1-5 3.5-6.1 3.1-7 2.9-6.6 2.1-8 2-9.1 1.5-6.5 .6-11.6 0-4.5-.2-8-1.4-4.6-1.5-3.6-2.1 4.1 1.2 5.1 .8 7 .3 6-.2 15.1-1.9 15.6-3.6 14.5-5.1 5.4-2.5 5.3-3.1 4-3 2.3-2.5 1.2-2.1zM7.3 71l.7 .5z", light: "M40.6 23.7l2.8 0 .8 .5 .7 1.5-.8 3.6-2.6 4-3.9 4-4.5 3.2-4.6 1.7-2.5-.4-1-1.4 0-1.6 .9-2.5 2.1-3.5 2.6-3 3-2.6 3.5-2.1zM22.4 47.4l.7 0-.5 .5 0 1.5 .4 .8 2 1.4 3 1.2 9.1 2 15.1 1.1-.2 1.5-2.2 3.6-3 2.5-4.9 2.5-6 2-7.9 1.5-6.5 .5-7.1-.4-4.9-1.1-3-1.5-1.6-1.7-.6-2.3 1.1-3.1 2.9-3.5 4.1-3.5 4.1-2.6z", eyes: [[53.6, 45, 7.8, 18.4, -14.5], [66.2, 40.3, 5, 18.3, -25.1]] },
  bunny: { body: "M49.3 4.4l1.5-.4 2 1.2 1.6 2.7 1.2 3.4 1.6 8.9 .2 6-.2 6.4 .6 3 2.4 2.5 5.4 3 3.4 2.4 5.1 5.5 2.4 3.9 1.7 4 1.1 4.4 .4 4.5-.5 5.9-1.6 5.5-2.8 5.4-3.6 4.5-4.6 3.8-4.9 2.7-5.5 1.7-5.9 .7-6-.5-5.4-1.7-4.9-2.5-4.7-3.7-3.8-4.5-2.7-4.9-1.8-5.5-.7-5.9 .6-6.5 1.9-5.9 3.1-5.4 4.6-5.5-.4-2-3.4-8.4-1.8-6.9-.6-6.9 .3-3 .6-2 1.3-1.4 2-.1 2.5 1.5 2.1 2.5 4 6.9 2.1 5.5 1.7 5.9 1.5 2.1 1.8-1.6 .7-2-.4-12.4 1-8.9 1.6-4.9z", shade: "M52.7 5.4l2.1 3.5 1.9 7.4 .7 7.9-.5 8.4 .8 3.6-4.4-2.5-2.1-2.6 1.4-17.3zM31.2 15.3l.3-.5 2 2.5 2.9 4.9 2.5 6 1.7 6.4 1.4 2.5 0 .5-1.1 .9-4.5 1.9-2.4 .2-1.2-.6zM71.5 46l3.6 4.4 2.9 6 1.5 6.4 .1 5.5-1.1 6.3-2 5-3.4 5.4-3.5 3.6-4 2.9-6.4 3-4 1-6.9 .5-5.9-1-5.5-2-5.4-3.5-3.6-3.4 2.6 .7 2.5 .1 2.9-.5 4-1.3 8.4-4.6 8.7-6.8 7.4-7.9 5.3-7.9 1.3-3 1-3.5 .2-2.9-.2-2z", light: "M49.3 4.4l.6 0-3.6 6.2 1-3.7zM26 13.3l.5-.4 .2 .4-1.7 2.2 0-.7zM44.8 34.6l.5-.1 1.2 1.1 .8 1 0 .7-.5 .3-4-.5zM45.1 42.5l.8 0-.3 1-2.4 4.5-3.8 4.4-4.1 3.5-3.8 2.4-4 1.6-2.9 .1-1.8-1.1-.4-2.5 1.1-3.5 3.5-5.4 3-3.1 .2 1.6 .8 .8 3 .1 4.4-1.2z", eyes: [[59.2, 69.2, 8.2, 19.3, -12], [72.9, 64, 5.6, 19.1, -15.4]] },
  kitty: { body: "M62.4 4.2l1.6-.1 1.5 1.2 7.4 21.3 3.7 6.4 6.2 7.4 3.1 5.9 1.5 4.8 .7 5.3-.2 5.4-1.1 5.3-3 7.4-4.4 6.4-5.3 5.4-6.9 4.6-7.5 3.1-8 1.7-8 .2-7.4-1.4-4.3-1.5-3.7-1.8-3.8-2.5-3.1-2.7-2.7-3-2.5-3.7-1.9-3.7-1.4-4.3-.9-5.3 .1-5.8 1.4-7 1.6-4.2 2-3.8 .8-3.2 .2-20.2 1.1-1.4 1.1-.3 1.1 .3 12.2 9.7 5.9-2.5 8-2.1 3.2-1.8 2.3-2.4 8.3-16z", shade: "M64.9 5.8l.1-.3 .7 .3 6.5 19.7 3.1 5.9 2.5 3.2-1.6-.8-2.6-2.4-5.1-8zM79.4 36.7l2.2 2.1 1.6 2.2 3.3 6.9 1.5 6.9-.1 6.4-1.6 7.5-3.1 6.9-3.8 5.3-5.3 5.4-6.4 4.3-7 3.1-6.3 1.6-4.3 .6-5.3 0-7.5-1.1-5.8-2-5.9-3.3-5.9-5.4 2.7 .7 3.2-.1 3.7-.8 5.2-1.9 10.3-5.5 11-7.8 10.7-9.6 7.8-9.1 3-4.6 1.6-3.4 .7-3.2z", light: "M62.4 4.2l.5-.1 0 .6-.8 1.1-4.5 14.4 .2 2.7-.3 1.6-1.1 1-2 .6-6.9-.5 2.6-1.3 3.1-3 8.1-16zM18.7 20.7l1.1-.5 0 .8-1.1 .9-.6-.1zM39.5 27.7l2.6-.3 1.9 .8 .4 1.6-.7 1.8-4.2-1.5-5.4 .2 0-.5zM16 47.4l.3 4.2 1.6 2.2 3 2.1-.6 .5-3.7 .6-1.1-.3-1.1-1.1-.4-1.8 .4-2.7z", eyes: [[59.6, 65.1, 9.4, 22.6, -11.9], [77.5, 58.4, 7, 22.5, -14]] },
  beacon: { body: "M40 4.1l2.7 0 2.5 .9 2 1.7 1.1 2.1 .5 2-.2 2.1-2.1 4.1-.4 1.6 1.5 7.7 9-3.1 4.1-.2 18.5 4 3.1 1.6 2.4 2.3 1.3 2.1 .9 2.6 5.8 33.4-.4 3.1-1.3 3.1-2 2.5-2.6 1.9-41.7 15.7-4.1 .7-19.6-4-3.5-1.9-2.5-2.5-1.2-2.1-.8-2.6-5.7-32.9 .4-3.1 1-2.7 1.7-2.5 2.4-1.9 28.4-10.9-1.5-9.3-.7-1-3.5-3.3-.9-1.9-.4-2 .5-2.6 1.1-2.1 1.7-1.5z", shade: "M47.1 7.2l.4 0 .8 1.6 .3 2-.2 2.6-2.5 4.7 1.5 8.2 0 2 .5 .6 .1 1.5 .5 1-1.2 .4-1.3-.4-.3-.5-1.9-10.3-4.1-1.5-3.2-2.6 3.1-.9 3.2-2.2 2.5-2.6zM84.2 30.9l1.2 1.1 1.5 3.6 5.7 32.4 0 2.6-1 3.6-1 1.5-3.1 3.2-4.2 1.9-40.6 15-4.2 0-16.4-3.6-3.6-1.4-2.6-2.2 .5 .4 17.5 3.4 3.8-1.2 5-3.4 1-1.3-5.4-30.3 .2-.6 3.1-3.4 40.2-15.1 2-3.6z", light: "M38.5 4.7l2 0-.1 1-.8 1.4-2.6 2.2-1 .4-1.1-.1-.1-.8 .7-1.6 1.5-1.6zM55 23.7l1.1 .1-1.6 .6-.9-.2 .9 0zM52.4 24.7l1 0-3 1.2-.9-.1 2.4-.6zM48.3 26.3l1 0-1.5 .6zM40 29.4l1.1 0-3.1 1.2-.9-.2 2.5-.5zM35.9 30.9l1 0-3 1.2-.9-.1 2.5-.6zM31.8 32.5l1 0-3 1.2-.9-.2 2.4-.5zM40.2 33l.4-.4 1-.1 1.6 .8 3 .7-1.5 .5-4.1 0-.9-1zM27.7 34l1 0-3 1.2-1-.2 2.5-.5zM23.6 35.6l1 0-3 1.1-1-.1 2.5-.5zM19.4 37.1l1 0-2.4 .8-.5 .7 15.4 3.3 .5 .3 .3 1.1-1.1 2.6-3.3 3.3-3.1 1.5-17.5-3.6-.6-1.2 .5-1.6 3.2-3.7 2.1-1.4 2.5-1.1 1 0 .6-.5 1 0z", eyes: [[55.5, 65.3, 8.4, 22.1, -10], [74.2, 58.3, 8.4, 22.1, -10]] },
  plus: { body: "M44.6 4.3l3.3-.1 11.9 2.5 2.5 1.3 1.3 1.4 .7 1.6 2.1 11.4 4.1-1.2 2.1 0 12.3 2.6 2.8 1.6 1.2 1.5 .7 1.5 3.8 21.6-.5 3.1-1 1.5-1.3 1.3-17 6.6 3.4 20.4-.4 2.5-1.2 2.1-2.3 1.6-19 6.9-2-.2-11.9-2.5-2.5-1.3-1.3-1.4-.7-1.6-2.1-11.4-4.1 1.2-2.1 0-12.3-2.6-2.8-1.6-1.2-1.5-.7-1.5-3.8-21.6 .5-3.1 1-1.5 1.3-1.3 17-6.6-3.4-20.4 .2-2 1.1-2.2 2.6-2z", shade: "M63.2 9.4l.7 .6 .5 1.5 2.1 13.3 .6 .6 0 2.5 .5 .5 .1 2.6 .5 .5 .1 2.1-.8 3.1 19-7.1 1-1.2 1-2.1 1.1 2.1 .4 2.6 3.2 18 0 3.1-1 2-2.2 2.1-15.9 5.8-.8 .8 3.6 19.5-.1 2.6-1.5 2.6-2.2 1.6-16.4 6.1-2.1 .6-2.5 0-12.4-2.7-2.2-1.5 12.5 2.5 2.4-1 2.7-2-3.9-22.1-3.8 3.5-1 .4-2.6 .5-1.5 1-2.6 .5-1.5 1-2.6 .4-1.5 1-4.6 1.5-2.5 0-11.9-2.6-2.7-1.6 12.4 2.3 2.6-.9 2.4-1.9-3.4-20.5 .3-.5 1.7-1.8 18.6-6.9 .3-.6-.7-1-3.8-22.1 2.1-2.1 16.4-6.1 .6-.5z", light: "M28.4 10.5l1.1 .5 10.2 2.1 .5 .4-.1 1.1-1.9 2.3-2.1 1-12.3-2.5-.1-1.3 1-1.6 1.2-1zM11.4 43.3l11.4 2.2 1 .6 0 .8-1.5 2.3-2.6 1.4-12.3-2.6-.2-1.1 .6-1 2.2-2.1z", eyes: [[54.5, 53.1, 6.1, 15.9, -10], [64.5, 49.4, 6.1, 15.9, -10]] },
  magnet: { body: "M71.9 4.2l1.2-.2 12.1 2.6 .5 .3 .6 1 6.2 35.6 .6 5.8-.1 5.7-.7 5.8-1.5 5.7-2.2 5.8-4.2 7.3-5.5 6.5-6.5 5-7.1 3.4-6.3 1.3-6.3 0-15.2-3.1-5.2-1.8-5.2-3-4.6-4.1-4-5.2-2.9-5.8-2.4-7.8-6.4-36.2 25-9.5 13.1 2.9 .5 .9 6.3 35.3 1.8-3.9 .5-4.7-6.3-36.1 .4-.6z", shade: "M86.2 9.5l.5 1 5.8 33 .6 4.7 0 5.2-.6 5.8-2.1 8.4-3.1 7.3-3.7 5.8-6.3 6.8-5.7 4.1-5.8 2.7-6.8 1.5-6.3 0-15.2-3.1-5.7-2-5.2-3.2-5.9-5.8 .1-.7 11.5 2.5 .3-3.4-1.9-13.6-5.7-32.4 1-.1 18.3-6.9 .9-.9 .4-1 6.1 35 1.6 2.1 .1 .6 4 4.7 3.2 1.1 3.6-.6 3.2-1.9 2.4-2.8 1.9-4.2 .6-3.7-6.4-36.6 19.3-7.1 .8-.8z", light: "M53.6 54.5l.7-.4 12 2.8 .6 1.8-.6 2.1-2.1 2.4-2.6 1-1.5 0-6.3-1.4-1.6-2.6-.2-2.1z", eyes: [[59.6, 82.1, 6.1, 15.9, -10], [72, 77.5, 6.1, 15.9, -10]] },
  acorn: { body: "M47.6 4l2.1 .6 1.3 1.5 .4 1.5-.4 5.2 .3 .3 8.8-.1 7.7 1 7.3 2.1 5.7 2.9 3.6 2.9 2.6 3 1.8 3.4 .9 3.7 0 4.1-1 3.6-1.7 2.2-3.9 3 2.9 8.3 .9 8.3-.9 8.3-2.7 7.7-4.2 6.8-2.9 3.1-3.2 2.6-6.7 3.8-3.7 1.2-4.1 .8-7.2 0-7.3-1.7-7-3.6-5.9-5.1-4.8-6.3-3.3-7.3-1.8-7.7-.1-8.3-4.5-1.5-2.6-1.7-2.6-4.1-1.1-4.1 0-4.2 1.2-4.1 2.2-4.1 2.8-3.7 5.2-4.6 6.3-3.8 7.2-3.2 8.3-2.3 .9-8.3 1.2-1.4z", shade: "M50.6 6.1l.1-.5 .6 2-.6 5.7 .2 2.1-1.2 .2-1.2-.7 .5-6.8zM85.8 23.7l1.7 2 1.6 3.7 .6 2.6-.1 4.1-.5 2.6-1.1 2.1-2.1 2-2.9 2.1 1.4 3.1 1.6 5.2 .9 8.8-.5 5.7-1.4 5.7-2.2 5.1-2.6 4.2-5.1 5.7-5.2 3.6-4.7 2.2-6.2 1.5-7.7 .1-5.7-1.2-6.8-3-4.6-3.2-4.2-4.2 2.1 1 2.1 .3 3.1-.3 3.1-.9 6.4-3.1 6.5-4.6 6.6-5.8 5.9-6.4 5.6-7.9 4-7.4-2.4 .4-.5 .5-1.1 0-.5 .5-1 0-.5 .5-1.1 0-.5 .5-1 0-.5 .6-1.6-.1-.5 .5-1.6 0-.5 .5-3.6 .5-.5 .5-2.1-.1-.5 .6-2.1-.1-.5 .7-3.1-.2-.5 .5-3.1 0-.5 .7-4.7-.2-.5 .7-15.6-.3 0-.3 8.3-.6 11.4-2.4 11.4-3.8 10.5-4.8 9.2-5.7 6-5.2 2.2-2.6 1.6-2.9 .5-1.7z", light: "M46 4.5l1.1-.1 0 .6-1.5 1.6-1.1 .2-.1-.7zM38.5 15.9l5 0 3.3 1.6 1.6 3.1 .1 3.1-.9 3.1-1.9 3.1-3.2 3.6-4 3.1-3.6 2.1-8.5 3.2-4.1 .7-4.2 .1-3.1-.5-2.6-1.5-1.1-2 .1-2.1 .5-1.5 2.1-3.7 4.1-4.6 3.7-3.1 5.1-3.2 6.3-3z", eyes: [[63.6, 63.3, 9.6, 22.7, -11.9], [79.5, 57.3, 6.5, 22.5, -15.5]] },
  pebbles: { body: "M47.3 4.5l2.7-.4 2.7 .1 13.7 3 4.3 2.1 3.3 3.4 1.3 2.2 1 2.8 2 12-.5 4.3-3.1 7.7 .2 .5 8.4 1.9 2.7 1 3.3 2.1 2.7 2.8 2.4 4.3 1.4 6.5 .1 4.4-.8 3.8-1.3 2.7-2 2.8-2.4 2.2-2.7 1.6-45.5 17-3.3 .6-3.2-.2-19.2-4.2-4.9-2.8-3.4-3.8-1.9-4.4-1.3-7.7 .2-3.2 .8-2.8 1.3-2.7 2-2.7 3.2-2.8 7.9-3.8 2.5-2.2-.4-1.6-5.4-6.1-1.8-3.8-2.3-12.5 .2-3.3 .7-2.7 2.6-4.4 2.2-2 2.2-1.4z", shade: "M73.2 12.2l.4 0 1.5 2.2 1.2 3.3 1.8 11.4-.2 4.4-3.3 7.6 0 1.1 .6 1.1-1.2 1.3-26.8 10.1-3.2 .5-5.8-.4-15.2-3.3-1.4-.5-3.5-3.8 .2-.3 1.6 .2 10.9 2.2 2.8-.5 4.4-2.2 5-3.8 .1-.6-1.5-8.7 4-4.5 24.2-9.2 2.4-3.8zM90.9 48.8l2.8 3.8 1 2.8 1.2 6 0 4.3-1.1 3.9-1.7 3.2-3.8 3.9-2.7 1.7-42.1 15.8-5.5 1.6-3.8 0-18-3.8-4.9-2.1-3.4-2.9 17.6 3.8 2.7-.2 3.3-1.2 4.3-2.6 4.4-3.6-.4-3.8 4.4-4.9 42.5-16 2.1-3.1 1.1-2.8 .5-3.3z", light: "M45.6 5.1l1.5 0-.4 .2-22.9 8.5 11.4 2.5 .6 .8 0 1.6-1.5 2.8-1.9 2.2-2.8 2.1-3.1 1.2-13.2-2.8-.1-2.2 1.2-2.2 1.7-2.2 2.7-2.2 2.2-1.1 2.2-.5 .5-.5 2.8-.6 1.6-1.1 2.7-.5 1.7-1.1 2.7-.6 1.6-1 2.8-.6 1.6-1.1 2.8-.5zM21.6 53.2l15.8 3.6 1.2 .7-.1 .9-.8 .8-3.1 1.6-1.3 3.8-3 3.8-3.3 2.5-3.3 1.4-18-3.6-.6-1.3 .6-2.2 1.6-2.7 1.7-1.8 3.8-2.8 5.5-2.2z", eyes: [[51.2, 34.1, 6.9, 18.1, -10], [66.4, 28.4, 6.9, 18.1, -10]] },
  cushion: { body: "M64.2 4.4l3.3-.4 2.8 .2 3.9 .8 2.8 1.1 2.7 1.7 2.4 2.1 1.9 2.4 1.5 2.8 1.2 3.9 7.1 40.6-.1 5-1.4 4.5-1.6 2.9-1.9 2.2-2.2 1.9-2.8 1.7-45.6 17.1-3.4 .9-3.4 .2-4.5-.7-3.4-1.2-3.3-2-2.9-2.7-2.3-3.4-1.5-3.9-7.3-41.7 .1-5 1.4-4.5 1.6-2.9 1.9-2.2 2.2-1.9 2.8-1.7z", shade: "M82.1 10l2.9 4 1.6 4.5 7.3 42.2-.5 5.1-1.1 3.3-1.7 2.9-4.6 4.5-3.3 1.7-46.8 17.4-5.6 .2-4-.7-3.3-1.2-3.4-2.2-1.7-1.8 .6 .4 3.3 .2 4.5-1.2 5.1-2.8 5.3-4.4-6.9-39.4 5-5.7 43.9-16.4 2.3-3.6 1.1-2.8 .5-3.6z", light: "M62.3 4.9l1.8 .1-43.4 16.1 1.1 .4 .8 .9 .1 1.7-1.6 3.4-2.6 3-3.4 2.7-3.4 1.5-3.4-.2-.8-.8-.2-1.2 .4-1.6 1.7-2.9 3.4-3.5 2.3-1.6 3.4-1.6 5.6-1.8 .6-.5 1.1 0 .5-.6 2.3-.5 .6-.6 1.1 0 .6-.6 2.2-.5 .6-.6 1.1 0 .6-.6 2.2-.5 .6-.6 1.1 0 .6-.5 2.2-.6 .6-.6 1.1 0 .6-.5 2.2-.6 .6-.5 1.1-.1 .6-.5 2.2-.6 .6-.5 1.1-.1 .6-.5 2.2-.6 .6-.5 1.1 0 .6-.6 2.2-.6 .6-.5 1.1 0z", eyes: [[51.1, 57.2, 8.4, 22.1, -10], [69.9, 50.1, 8.4, 22.1, -10]] },
  ring: { body: "M48.1 4.3l8-.1 7.8 1.8 7.3 3.5 6.7 5.4 5.2 6.7 4.1 8.3 2.3 8.9 .7 9-1 9.5-2.5 8.9-4.1 8.3-5.3 7.3-6.6 6.1-7.3 4.5-7.8 2.7-8.4 .9-7.2-.8-7.3-2.5-6.7-4.1-5.6-5.3-4.5-6.5-3.5-7.8-2-8.4-.6-8.4 .9-8.9 2.2-8.4 3.5-7.8 4.9-7.2 5.8-6.1 6.3-4.5 7.1-3.3zM50.5 33.8l2.3-.3 1.7 .4 1.6 1.1 2 2.2 1.3 2.8 .8 2.7 .4 3.4-.1 3.3-1.4 6.2-3 5.6-2.2 2.4-2.2 1.6-2.3 1-2.2 .3-1.7-.4-1.6-1.1-2.8-3.7-1.5-5.2-.1-5.5 1.2-5.6 2.4-5 3.6-4z", shade: "M76.2 14.9l1.1-.5 3.4 3.8 2.8 3.9 2.3 4.5 1.6 3.9 1.6 5.6 1.1 8.3-.4 10.1-1.3 6.1-2.6 7.8-4.6 8.3-4.4 5.6-6.2 5.7-6.1 3.8-7.2 2.9-6.2 1.1-7.8-.1-7.2-1.7-3.9-1.6-4-2.2-5.5-4.5-2.8-3.4 1.7-.6 2.4-2.1 2-2.8 1.2-2.8 1.2-5 1.1-13.4 1.4-7.8 2.5-7.8 3.8-7.3 3.3-4.5 3.4-3.4 3.9-3.1 4.4-2.6 3.9-1.5 4.5-1.1 12.3-.9zM50.5 33.8l.6-.3 2.8 0 1.6 .9 2.7 2.8 3 1.4 3.3 .5 6.1 .2 3.9 .9 1.7 1 1.7 1.6 2.1 4.4 .7 4.5-.3 5-1.2 5-1.9 4.5-2.8 4.2-3.3 3.6-3.9 2.8-3.9 1.7-3.4 .6-3.3-.1-3.4-1.1-2.5-1.7-2.5-3-3.6-7-2.9-3.4-2.1-5-.6-5.6 .6-4.4 1-3.4 2.3-4.4 1.4-2.1 2.3-2.2 2.7-1.7z", light: "M41.1 5.9l.5 .1 .2 .5-.3 .6-12.4 13.3-13.1 18.1-2.3 2.1-1.1 0-.2-1.2 .2-2.8 1.6-5 4.6-8.3 3.9-5.1 4.4-4.4 4.5-3.4 5-2.8zM60.5 53.3l1.2-.3 1.1 .6 1.1 1.3 .8 1.8-.2 3.3-1.5 2.8-2 1.7-2.6 1-7.3 .2 2.2-1.4 2.6-2.6z", eyes: [[56.2, 84.6, 5.3, 13.3, -6.8], [71.7, 78.8, 5.1, 13.4, -6.5]] },
  gem: { body: "M57 9.3l2.9-.4 14.9 3.5 19.6 14.1 1 1.4 .6 1.6-.5 2.6-27.1 56.5-1.6 1.8-2.1 .7-15.9-3.4-42.9-30.7-1.3-1.6-.6-1.6 .5-2.6 12-25.2 1.1-1.5 1.5-1z", shade: "M75.7 14.6l.1-.4 .6 .2 16.9 12.3 1.1 .7 .5-.2 .5 .7 .6 2.6-.5 1.6-26.4 55.1-1.2 2.1-1.1 1.1-1.6 .6-2.1 0-14.3-3.3-42.8-30.7 1.5-.2 11.6 2.5 2.2-.7 2.8-2.6 11.9-24.9 .6-.8 38.2-14.2z", light: "M19.1 23.6l1.1-.4 .5 .5 11.7 2.2 1 .9-.2 .5-1.8 2.7-11.7 24.4-1.6 .6-13.3-2.8-.5-.5 12.1-25.4 1.2-1.7z", eyes: [[51.4, 42.9, 6.7, 17.7, -10], [66.1, 37.4, 6.7, 17.7, -10]] }
};
var khLegacy = legacyAvatars(Object.keys(CHARACTERS));
var PICKER_SHAPES = avatarVariants.map((v) => v.id);
var DEFAULT_SHAPES = ["kh-sunny", "kh-star-honey", "kh-cloud-milk", "kh-mushroom-berry", "kh-flower-peach", "kh-cat-orange", "kh-dog-orange"];
var FALLBACK_SHAPE = "kh-sunny";
var MAIN_LOOK = Object.freeze({ shape: "kh-ocean", color: "deepseek" });
var CHARACTER_COLORS = ["black", "brown", "red", "orange", "yellow", "green", "cyan", "blue", "violet", "magenta", "gray", "aurora"];
var DEFAULT_COLORS = CHARACTER_COLORS.filter((color) => !["black", "gray", "brown"].includes(color) && !GRADIENTS[color]);
var isColor = (color) => isHex(color) || Object.hasOwn(INKS, color);
function fnv1a(text) {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  return value >>> 0;
}
function defaultColor(id) {
  const t = fnv1a(id) + 1831565813 | 0;
  let n = Math.imul(t ^ t >>> 15, 1 | t);
  n = n + Math.imul(n ^ n >>> 7, 61 | n) ^ n;
  return DEFAULT_COLORS[Math.floor(((n ^ n >>> 14) >>> 0) / 4294967296 * DEFAULT_COLORS.length)];
}
function defaultShape(id) {
  let value = fnv1a(id) | 0;
  value = Math.imul(value ^ value >>> 16, 73244475);
  value = Math.imul(value ^ value >>> 13, 3266489909);
  return DEFAULT_SHAPES[((value ^ value >>> 16) >>> 0) % DEFAULT_SHAPES.length];
}
var colorOf = (bot) => isColor(bot?.color) ? bot.color : bot?.id ? defaultColor(String(bot.id)) : "black";
function lookOf(bot) {
  const avatar = bot?.avatar ?? {};
  return {
    shape: hasShape(avatar.shape) ? shapeId(avatar.shape) : bot?.id ? defaultShape(String(bot.id)) : FALLBACK_SHAPE,
    image: avatar.image,
    color: colorOf(bot)
  };
}
var SHAPES = {};
for (const [id, character] of Object.entries(CHARACTERS)) {
  const layers = [
    ...(character.paints ?? []).map(([d, fill, opacity]) => `<path d="${d}" fill="${fill}" fill-opacity="${opacity}"/>`),
    `<path d="${character.shade}" fill="#000" fill-opacity=".07"/>`
  ].join("");
  SHAPES[id] = { label: character.label ?? id[0].toUpperCase() + id.slice(1), size: 100, path: character.body, layers, eyes: character.eyes };
}
registerAvatars(CHARACTERS, SHAPES);
for (const [oldId, newId] of Object.entries(khLegacy)) SHAPES[oldId] = SHAPES[newId];
var hasShape = (id) => typeof id === "string" && Object.hasOwn(SHAPES, id);
var shapeId = (id) => hasShape(id) ? khLegacy[id] || id : FALLBACK_SHAPE;
var shapeOf = (id) => SHAPES[shapeId(id)];
function bodyOf(def, paint, flat = false) {
  if (def.path) return `<g fill-rule="evenodd"><path d="${def.path}" fill="${paint}"/>${flat ? "" : def.layers}</g>`;
  try {
    return def.body(paint);
  } catch {
    return "";
  }
}
var eyeMarkup = ([cx, cy, w, h, tilt]) => `<g transform="translate(${cx} ${cy}) rotate(${tilt})"><rect class="bt-eye" x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${w / 2}"/></g>`;
var happyEyeMarkup = ([cx, cy, w, h, tilt]) => `<g transform="translate(${cx} ${cy}) rotate(${tilt})"><path class="bt-eye-happy" opacity="0" d="M${-w * 0.62} ${h * 0.14}Q0 ${-h * 0.42} ${w * 0.62} ${h * 0.14}" fill="none" stroke="#000" stroke-width="${w * 0.5}" stroke-linecap="round"/></g>`;
var maskBox = (size) => `maskUnits="userSpaceOnUse" x="${-size}" y="${-size}" width="${size * 3}" height="${size * 3}"`;
var holes = (def, eyes) => `<rect x="${-def.size}" y="${-def.size}" width="${def.size * 3}" height="${def.size * 3}" fill="#fff"/>${eyes}`;
var MASK_ID = "%MASK%";
var markupCache = /* @__PURE__ */ new Map();
function characterMarkup(shape, color) {
  const animated = avatarMarkup(shapeId(shape), color, INKS, MASK_ID);
  if (animated !== void 0) return animated;
  const key = `${shape}|${color}`;
  let markup = markupCache.get(key);
  if (markup === void 0) {
    const def = shapeOf(shape);
    const eyes = `<g class="bt-gaze"><g class="bt-eyes" fill="#000">${def.eyes.map(eyeMarkup).join("")}${def.eyes.map(happyEyeMarkup).join("")}</g></g>`;
    const stops = GRADIENTS[color];
    const gradient = stops ? `<linearGradient id="${MASK_ID}g" gradientUnits="userSpaceOnUse" x1="18" y1="10" x2="78" y2="92">${stops.map(([offset, value]) => `<stop offset="${offset}" stop-color="${value}"/>`).join("")}</linearGradient>` : "";
    const body = `<g mask="url(#${MASK_ID})">${bodyOf(def, stops ? `url(#${MASK_ID}g)` : inkFill(color))}</g>`;
    markup = `<defs>${gradient}<mask id="${MASK_ID}" ${maskBox(def.size)}>${holes(def, eyes)}</mask></defs><g class="bt-b">${def.wrap ? `<g transform="${def.wrap}">${body}</g>` : body}</g>`;
    markupCache.set(key, markup);
  }
  return markup;
}
var svgUrl = (inner, size) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">${inner}</svg>`)}")`;
var maskCache = /* @__PURE__ */ new Map();
function maskOf(shape) {
  let mask = maskCache.get(shape);
  if (mask === void 0) {
    const def = shapeOf(shape);
    const body = `<g mask="url(#e)">${bodyOf(def, "#000", true)}</g>`;
    mask = svgUrl(`<mask id="e" ${maskBox(def.size)}>${holes(def, def.eyes.map(eyeMarkup).join("").replaceAll('class="bt-eye"', 'fill="#000"'))}</mask>${def.wrap ? `<g transform="${def.wrap}">${body}</g>` : body}`, def.size);
    maskCache.set(shape, mask);
  }
  return mask;
}
var DEFAULT_MASK = maskOf(FALLBACK_SHAPE);
export {
  MASK_ID,
  avatarVariants,
  characterMarkup,
  lookOf
};
