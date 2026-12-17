// Brazilian regulatory and warning signs. Each symbol is drawn once, in the lower atlas row.
export function paintPlates(c: CanvasRenderingContext2D) {
  const red = '#cc201a',
    white = '#fffdf5',
    ink = '#191b1c',
    yellow = '#ffcb18'
  c.clearRect(0, 1920, 1024, 128)
  c.save()
  c.scale(2 / 3, 1)
  c.lineCap = 'round'
  c.lineJoin = 'round'
  const polygon = (count: number, r: number, start: number, color: string) => {
    c.fillStyle = color
    c.beginPath()
    for (let i = 0; i < count; i++) {
      const a = start + (i * Math.PI * 2) / count
      c.lineTo(Math.cos(a) * r, Math.sin(a) * r)
    }
    c.closePath()
    c.fill()
  }
  function disc(x: number, y: number, r: number, tone = ink) {
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.fillStyle = tone
    c.fill()
  }
  function line(w: number, tone: string, ...pts: number[]) {
    c.strokeStyle = tone
    c.lineWidth = w
    c.beginPath()
    for (let i = 0; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1])
    c.stroke()
  }
  for (let i = 0; i < 12; i++) {
    c.save()
    c.translate(64 + i * 128, 1984)
    if (i === 0) {
      for (const [r, tone] of [
        [62, red],
        [58, white],
        [54, red],
      ] as const)
        polygon(8, r, Math.PI / 8, tone)
      c.fillStyle = white
      c.font = '900 35px Arial, sans-serif'
      c.fillText('PARE', 0, 2, 94)
    } else if (i === 1) {
      c.translate(0, -14)
      polygon(3, 67, Math.PI / 2, red)
      polygon(3, 46, Math.PI / 2, white)
    } else if (i === 4 || i === 7) {
      disc(0, 0, 52, red)
      disc(0, 0, 42, white)
      if (i === 4) {
        c.font = 'bold 76px Arial, sans-serif'
        c.fillStyle = ink
        c.fillText('E', 0, 4)
        line(9, red, -32, 32, 32, -32)
      } else {
        c.fillStyle = ink
        c.fillRect(-26, -16, 52, 34)
        c.fillRect(-10, -22, 21, 9)
        disc(0, 1, 14, white)
        disc(0, 1, 10)
      }
    } else {
      polygon(4, 62, 0, yellow)
      polygon(4, 58, 0, ink)
      polygon(4, 53, 0, yellow)
      if (i === 2) {
        c.fillStyle = ink
        c.beginPath()
        c.moveTo(-30, 10)
        c.bezierCurveTo(-12, 10, -22, -12, 0, -12)
        c.bezierCurveTo(22, -12, 12, 10, 30, 10)
        c.closePath()
        c.fill()
        line(4, ink, -29, 10, 29, 10)
      } else if (i === 3) {
        for (let n = 0; n < 3; n++) {
          c.rotate((Math.PI * 2) / 3)
          c.beginPath()
          c.arc(0, 0, 21, -1.49, -0.22)
          c.lineWidth = 6
          c.strokeStyle = ink
          c.stroke()
          line(5, ink, 12, -9, 22, -2, 27, -14)
        }
      } else if (i === 5) {
        disc(2, -23, 5)
        line(6, ink, 3, -14, -4, 1, -14, 14)
        line(5, ink, -2, -1, 8, 4, 11, 15)
        line(4, ink, -17, -5, -9, -12, 1, -14, 8, -5, 15, -5)
        for (let n = -1; n <= 1; n++) line(4, ink, n * 11 - 3, 21, n * 11 + 3, 21)
      } else if (i === 8 || i === 9) {
        if (i === 9) c.scale(-1, 1)
        c.fillStyle = ink
        c.beginPath()
        c.moveTo(-29, 14)
        c.lineTo(25, -8)
        c.lineTo(25, 14)
        c.closePath()
        c.fill()
        c.rotate(-0.39)
        c.fillRect(-15, -11, 30, 8)
        c.fillRect(-10, -17, 15, 7)
        disc(-9, -2, 3)
        disc(9, -2, 3)
      } else if (i === 10 || i === 11) {
        if (i === 11) c.scale(-1, 1)
        c.beginPath()
        c.lineWidth = 8
        c.strokeStyle = ink
        c.moveTo(-9, 21)
        c.lineTo(-9, 0)
        c.quadraticCurveTo(-9, -15, 6, -15)
        c.lineTo(17, -15)
        c.stroke()
        line(6, ink, 7, -25, 18, -15, 7, -5)
      } else {
        c.fillStyle = ink
        c.fillRect(-12, -28, 24, 56)
        disc(0, -17, 6, red)
        disc(0, 0, 6, yellow)
        disc(0, 17, 6, '#57995a')
      }
    }
    c.restore()
  }
  c.restore()
}
