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

// Original microcopy in the style of the municipal "legenda histórica".
const notes: Record<string, string> = {
  'Avenida Nossa Senhora de Copacabana': 'Invocação da Virgem Maria que deu nome à antiga capela e ao bairro.',
  'Avenida Atlântica': 'Avenida à beira do oceano Atlântico, inaugurada em 1906.',
  'Avenida Vieira Souto': 'Luís Rafael Vieira Souto (1849–1922), engenheiro e economista brasileiro.',
  'Avenida Delfim Moreira': 'Delfim Moreira (1868–1920), presidente da República de 1918 a 1919.',
  'Rua Barata Ribeiro': 'Cândido Barata Ribeiro (1843–1910), médico e prefeito do Distrito Federal.',
  'Avenida Princesa Isabel': 'Princesa imperial do Brasil (1846–1921), assinou a Lei Áurea em 1888.',
  'Rua Vinícius de Moraes': 'Poeta, diplomata e compositor carioca (1913–1980), parceiro de Tom Jobim.',
  'Rua Hilário de Gouveia': 'Médico brasileiro (1843–1923), pioneiro da oftalmologia no país.',
  'Rua República do Peru': 'País da América do Sul, banhado pelo oceano Pacífico. Capital: Lima.',
  'Rua Francisco Sá': 'Francisco Sá (1862–1936), engenheiro, senador e ministro da Viação.',
  'Rua Siqueira Campos': 'Antônio de Siqueira Campos (1898–1930), um dos 18 do Forte de Copacabana.',
  'Rua Figueiredo de Magalhães': 'Médico que instalou uma casa de saúde em Copacabana no século XIX.',
  'Rua Santa Clara': 'Santa Clara de Assis, fundadora da Ordem das Clarissas.',
  'Avenida Rio Branco': 'Barão do Rio Branco (1845–1912), diplomata e ministro das Relações Exteriores.',
  'Avenida Presidente Vargas': 'Getúlio Dornelles Vargas (1882–1954), presidente da República.',
  'Rua Dias Ferreira': 'José Dias Ferreira (1837–1909), jurista e político português.',
  'Avenida das Américas': 'Via de ligação entre a Barra da Tijuca e a Zona Oeste carioca.',
  'Rua Jardim Botânico': 'Referência ao Jardim Botânico do Rio de Janeiro, criado em 1808.',
  'Avenida Oswaldo Cruz': 'Médico sanitarista (1872–1917), pioneiro da saúde pública brasileira.',
  'Avenida Brasil': 'Inaugurada em 1946, liga a região portuária à Zona Oeste.',
}

function lines(c: CanvasRenderingContext2D, text: string, width: number) {
  if (c.measureText(text).width <= width) return [text]
  let best = Infinity, result = [text]
  for (let i = 1; i < text.length; i++) {
    if (text[i] !== ' ') continue
    const a = text.slice(0, i), b = text.slice(i + 1)
    const score = Math.max(c.measureText(a).width, c.measureText(b).width) + (/\s(d[ao]s?|de|e)$/i.test(a) ? 40 : 0)
    if (score < best) {
      best = score
      result = [a, b]
    }
  }
  return result
}

// Four columns of 256 × 128, including a navy gutter for mip filtering.
export function paintNames(c: CanvasRenderingContext2D, names: string[], captions: (import('./frontages').Caption | undefined)[]) {
  const navy = '#102554', white = '#fffef4'
  c.save()
  c.fillStyle = navy
  c.fillRect(0, 0, 1024, 1536)
  names.forEach((name, i) => {
    c.save()
    c.translate((i % 4) * 256, Math.floor(i / 4) * 128)
    c.textBaseline = 'alphabetic'
    c.fillStyle = white
    c.strokeStyle = white
    c.lineWidth = 1
    c.strokeRect(5.5, 5.5, 245, 117)
    if (name.startsWith('@')) {
      const [title, site, base, accent] = name.slice(1).split('|')
      const paint = (n: string) => '#' + Number(n).toString(16).padStart(6, '0')
      c.fillStyle = paint(base)
      c.fillRect(0, 0, 256, 128)
      c.fillStyle = paint(accent)
      c.fillRect(0, 112, 256, 16)
      c.fillStyle = Number(base) >= 0xf00000 ? '#123862' : '#fff'
      c.textAlign = 'center'
      if(title==='tarifa'){
        for(const [i,[fuel,value,tone]] of [['ETANOL','4,39','#18784a'],['GASOLINA','6,29','#b8231b'],['DIESEL','6,09','#12518c']].entries()){
          c.fillStyle='#132231'
          c.fillRect(i*85,0,86,128)
          c.fillStyle=tone
          c.fillRect(i*85+2,2,82,42)
          c.font='bold 24px Arial'
          c.fillStyle='#fff'
          c.fillText(fuel,i*85+43,33,77)
          c.font='bold 75px monospace'
          c.fillStyle='#fff9de'
          c.fillText(value,i*85+43,110,77)
        }
        c.restore()
        return
      }
      if(title==='bay'){
        c.font='bold 102px Arial'
        c.fillText(site,128,93,202)
        c.restore()
        return
      }
      if(title==='brand'){
        c.fillStyle=Number(base)>=0xf00000?paint(accent):'#fff'
        c.font='italic 900 108px Arial'
        c.fillText(site.toUpperCase(),site==='Shell'?158:128,98,site==='Shell'?174:217)
        if(site==='Shell'){
          c.fillStyle='#c9291c'
          c.beginPath()
          c.arc(37,55,30,Math.PI,Math.PI*2)
          c.lineTo(53,89); c.lineTo(21,89);c.closePath();c.fill()
          c.fillStyle='#ffe348'
          for(let j=-3;j<=3;j++){
            c.beginPath(); c.moveTo(37+j*3,82)
            c.arc(37,55,25,-Math.PI/2+j*.425-.18,-Math.PI/2+j*.425+.18)
            c.fill()
          }
          c.fillStyle='#c9291c'
          c.fillRect(0,108,256,20)
        }
        c.restore()
        return
      }
      if(title==='price'){
        const rows=[['ETANOL','4,39','#159446'],['GASOLINA','6,29','#c52c22'],['DIESEL S10','6,09','#11518b']]
        for(const [j,[fuel,value,tone]] of rows.entries()){
          c.fillStyle=tone
          c.fillRect(0,j*42,256,42)
          c.fillStyle='#fff'
          c.font='bold 10px Arial'
          c.fillText(fuel,128,10+j*42,225)
          c.fillStyle='#161c20'
          c.fillRect(9,12+j*42,238,28)
          c.fillStyle='#f6ffde'
          c.font='bold 28px monospace'
          c.save()
          c.translate(128,36+j*42)
          c.scale(3,1)
          c.fillText(value,0,0)
          c.restore()
        }
        c.restore()
        return
      }
      if(title==='pump'){
        c.fillStyle='#1f303b'
        c.fillRect(0,0,256,128)
        for(const [i,value] of ['R$    85,36','L    13,571','R$/L   6,29'].entries()){
          c.fillStyle='#b5cdba'
          c.fillRect(12,6+i*29,166,25)
          c.fillStyle='#192833'
          c.font='bold 22px monospace'
          c.fillText(value,95,26+i*29,155)
        }
        for(let j=0;j<12;j++){
          c.fillStyle=j===11?'#51bb73':'#cfd5d6'
          c.fillRect(190+(j%3)*19,7+Math.floor(j/3)*21,15,17)
        }
        for(const [j,t] of ['GASOLINA','ETANOL'].entries()){
          c.fillStyle=j?'#149e49':'#ca3a1e'
          c.fillRect(j*128,96,128,32)
          c.fillStyle='#fff'
          c.font='bold 20px Arial'
          c.fillText(t,64+128*j,119,117)
        }
        c.restore()
        return
      }
      c.font = 'bold 66px Arial'
      c.fillText(title, 128, 68, 236)
      c.font = 'bold 25px Arial'
      c.fillText(site, 128, 101, 235)
      c.restore()
      return
    }
    if (/^(POSTO |Metrô )/.test(name)) {
      c.textAlign = 'center'
      c.font = 'bold 68px Arial, sans-serif'
      c.fillText(name, 128, 87, 224)
      c.restore()
      return
    }
    const info = captions[i]
    const note = Object.hasOwn(notes, name) && notes[name]
    const type = /^(Avenida|Rua|Praça|Estrada|Ladeira|Travessa|Alameda|Largo|Praia|Beco|Via|Caminho|Acesso|Rodovia|Boulevard|Viela) /i.exec(name)?.[0] ?? ''
    c.textAlign = 'left'
    c.font = '28px Arial, sans-serif'
    const body = lines(c, name.slice(type.length), 229)
    const count = body.length + (type ? 1 : 0)
    const step = count === 3 ? (note ? 22 : 27) : (note ? 29 : 34)
    let baseline = (note ? 40 : 51) + Math.round(step * (.8 - count / 2))
    if (type) {
      c.font = '23px Arial, sans-serif'
      c.fillText(type, 14, baseline, 230)
      baseline += step
    }
    c.font = Math.min(36, step + 4) + 'px Arial, sans-serif'
    for (const line of body) {
      c.fillText(line, 13, baseline, 230)
      baseline += step
    }
    if (note) {
      c.font = 'italic 10.5px Arial, sans-serif'
      lines(c, note, 227).forEach((line, j) => c.fillText(line, 14, 81 + 11 * j, 226))
    }
    c.fillRect(6, 96, 244, 1)
    c.fillRect(6, 99, 244, 23)
    c.fillStyle = '#0c172b'
    if (info?.first) {
      c.font = '22px Arial, sans-serif'
      c.fillText(String(info.first), 10, 118, 46)
      c.textAlign = 'right'
      c.fillText(String(info.last), 246, 118, 46)
    }
    c.textAlign = 'center'
    c.font = info?.cep ? '12px Arial, sans-serif' : '15px Arial, sans-serif'
    c.fillText([info?.cep, info?.bairro || 'Rio de Janeiro'].filter(Boolean).join('   '), 128, 115, info?.first ? 139 : 221)
    c.restore()
  })
  c.restore()
}
