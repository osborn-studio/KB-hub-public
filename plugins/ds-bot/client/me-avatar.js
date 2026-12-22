// Knowhub's Me character. The original avatar picker still controls its colors.
export function meMarkup(color) {
  const palettes = {
    black:['#100b16','#100b16','#fff'], charcoal:['#100b16','#100b16','#fff'],
    magenta:['#ff006e','#ff006e','#fff'], rose:['#ff006e','#ff006e','#fff'],
    green:['#d9ff9c','#89ffbb','#16362b'], cyan:['#c6f8ff','#84e7ee','#18343a'],
    violet:['#edcfff','#bb9bff','#29203e'], blue:['#b5dfff','#78baff','#16324b'],
  }
  const [back,front,face]=palettes[color]||['#ff006e','#ffb632','#271a15']
  return `<g class="bt-b kh-me-character"><circle cx="50" cy="50" r="44" fill="${back}"/><path d="M46 6C24 22 13 37 17 48C20 57 46 76 67 90A44 44 0 0 0 46 6Z" fill="${front}"/><g fill="${face}"><circle cx="43" cy="35" r="2.1"/><circle cx="68" cy="40" r="2.1"/></g><path d="M48 49Q55 54 62 51" fill="none" stroke="${face}" stroke-width="2.1" stroke-linecap="round"/></g>`
}
