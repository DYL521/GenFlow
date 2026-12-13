// Render the production hook with a synthetic image. No project data or sign-in.
const h = modules.react.createElement
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="700"><rect width="1000" height="700" fill="teal"/><circle cx="500" cy="350" r="30" fill="white"/></svg>'

function Fixture() {
  const { region, scale } = exports.useFigureZoom(0)
  const width = typeof scale === 'number' ? scale * 100 + '%' : '100%'
  return h('div', { id: 'plot', ref: region, className: 'zoomBody', 'data-fit': scale === 'fit' },
    h('div', { style: { width } }, h('div', null,
      h('img', { alt: 'Plot', src: 'data:image/svg+xml,' + encodeURIComponent(svg) }))))
}

modules.client.createRoot(document.getElementById('app')).render(h(Fixture))

let timer
let measuringTouch = false
function sample(event) {
  clearTimeout(timer)
  measuringTouch = event === 'touch'
  timer = setTimeout(() => {
    measuringTouch = false
    const el = document.getElementById('plot')
    const { scrollLeft: x, scrollTop: y, clientWidth: w, clientHeight: h, scrollWidth: width, scrollHeight: height } = el
    const body = JSON.stringify({
      event, angle: window.orientation, pageScale: visualViewport.scale,
      offset: [x, y], content: [width, height], viewport: [w, h],
      center: [(x + w / 2) / width, (y + h / 2) / height],
    })
    fetch('/sample', { method: 'POST', body })
  }, event === 'resize' ? 550 : 350)
}

window.addEventListener('resize', () => sample('resize'))
document.getElementById('app').addEventListener('touchend', e => { if (!e.touches.length) sample('touch') })

// Safari can keep scrolling after touchend. Measure the resting anchor.
document.addEventListener('scroll', () => {
  if (measuringTouch) sample('touch')
}, true)
