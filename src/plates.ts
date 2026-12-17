// Brazilian regulatory and warning signs. Each symbol is drawn once, in the lower atlas row.
export function paintPlates(c: CanvasRenderingContext2D) {
  const red = '#cc201a',
    white = '#fffdf5',
    ink = '#191b1c',
    yellow = '#ffcb18'
  c.clearRect(0, 1792, 1024, 256)
  c.save()
  c.translate(0, 1792)
  c.scale(1, 2 / 3)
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
  for (let i = 0; i < 24; i++) {
    c.save()
    c.translate(64 + (i % 8) * 128, 64 + 128 * Math.floor(i / 8))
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
    } else if (i === 23) {
      // Elongated road stencil, sampled by the asphalt shader.
      c.fillStyle = white
      c.font = '900 125px Arial, sans-serif'
      c.fillText('PARE', 0, 6, 117)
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
    } else if ([14, 15, 16, 17, 19, 20, 21].includes(i)) {
      if (i === 14) {
        disc(0, 0, 54, red)
        disc(0, 0, 43, white)
        line(9, ink, 0, 28, 0, -28)
        line(8, ink, -15, -10, 0, -29, 15, -10)
        line(10, red, -32, -32, 32, 32)
      } else if (i === 20 || i === 21) {
        disc(0, 0, 54, red)
        disc(0, 0, 43, white)
        if (i === 20) c.scale(-1, 1)
        line(9, ink, -27, 0, 27, 0)
        line(9, ink, 9, -16, 27, 0, 9, 16)
      } else {
        c.fillStyle = '#104c87'
        c.fillRect(-48, -56, 96, 112)
        c.strokeStyle = white
        c.lineWidth = 3
        c.strokeRect(-43, -51, 86, 102)
        c.fillStyle = white
        if (i === 19) {
          c.fillRect(-7, -23, 14, 56)
          c.fillRect(-31, -35, 62, 21)
          c.fillStyle = red
          c.fillRect(-28, -32, 56, 15)
        } else if (i === 17) {
          c.fillRect(-28, -33, 56, 60)
          for (const d of [-18, 18]) c.fillRect(d - 5, 24, 10, 12)
          c.fillStyle = '#104c87'
          c.fillRect(-23, -23, 46, 26)
          for (const d of [-18, 18]) disc(d, 16, 5, '#104c87')
        } else {
          c.font = '900 80px Arial'
          c.fillText(i === 15 ? 'E' : 'H', 0, 3)
        }
      }
    } else {
      polygon(4, 62, 0, yellow)
      polygon(4, 58, 0, ink)
      polygon(4, 53, 0, yellow)
      if (i === 12) {
        for (const f of [-1, 1]) {
          c.save()
          c.translate(f * 9, 1)
          if (f === 1) c.scale(0.72, 0.72)
          disc(0, -18, 5)
          line(6, ink, 0, -10, -3, 2, -14, 15)
          line(4, ink, -2, 1, 7, 7, 9, 16)
          line(4, ink, -13, -4, -7, -10, 0, -9, 10, -3)
          c.restore()
        }
        line(3, ink, -15, 22, 15, 22)
      } else if (i === 13) {
        c.fillStyle = ink
        c.fillRect(-24, -7, 42, 18)
        c.fillRect(-17, -18, 9, 14)
        c.fillRect(6, -20, 17, 29)
        for (const d of [-16, 0, 16]) disc(d, 15, 5)
        c.fillStyle = yellow
        c.fillRect(10, -16, 8, 8)
        disc(-19, -24, 3)
        disc(-10, -30, 4)
      } else if (i === 18) {
        for (const d of [-17, 17]) {
          disc(d, 7, 12)
          disc(d, 7, 8, yellow)
        }
        line(3, ink, -17, 7, -7, -8, 2, 7, -17, 7)
        line(3, ink, 2, 7, 11, -9, -8, -9)
        line(3, ink, 17, 7, 9, -17, 3, -17)
      } else if (i === 22) {
        for (const sign of [-1, 1]) line(5, ink, sign * 17, 18, sign * 17, 6, sign * 9, -6, sign * 9, -22)
      } else if (i === 2) {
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
