// Plantilla base Typst para novela con mapas e ilustraciones (KDP e imprenta)
// Retrocompatible: todos los parámetros nuevos tienen valor por defecto.

#let _escena-state = state("maquetador-escena", "* * *")

#let novela(
  titulo: "Título",
  subtitulo: "",
  autor: "Autor",
  editorial: "",
  isbn-papel: "",
  fecha-publicacion: "",
  ancho: 15cm,
  alto: 23cm,
  sangrado: 0mm,
  margen-interior: 2.2cm,
  margen-exterior: 1.8cm,
  margen-superior: 2.0cm,
  margen-inferior: 2.2cm,
  fuente-cuerpo: "Libertinus Serif",
  tamano-cuerpo: 10.5pt,
  interlineado: 1.35em,
  sangria: 1.2em,
  estilo-capitulo: "clasico",
  separador-escena: "* * *",
  estilo-cabecera: "clasica",
  cabecera-izq: "autor",
  cabecera-der: "titulo",
  cabecera-texto-izq: "",
  cabecera-texto-der: "",
  cabecera-estilo: "cursiva",
  salto-capitulo: "impar",
  posicion-folio: "centro",
  espacio-parrafos: "clasico",
  capitular: false,
  mostrar-creditos: true,
  dedicatoria: "",
  epigrafe: "",
  agradecimientos: "",
  otros-libros: "",
  biografia-autor: "",
  body,
) = {
  _escena-state.update(separador-escena)

  let _cap-actual() = {
    let hs = query(selector(heading.where(level: 1)).before(here()))
    if hs.len() > 0 { hs.last().body } else { [] }
  }
  let _resolver-cab(modo, custom) = {
    if modo == "autor" { [#autor] }
    else if modo == "titulo" { [#titulo] }
    else if modo == "capitulo" { _cap-actual() }
    else if modo == "personalizado" { [#custom] }
    else { none }
  }
  let _formatear-cab(contenido) = {
    if cabecera-estilo == "versalitas" {
      text(size: 8pt, tracking: 0.08em, fill: luma(85))[#smallcaps(contenido)]
    } else {
      text(size: 8.5pt, style: "italic", fill: luma(90))[#contenido]
    }
  }

  set document(title: titulo, author: autor)
  set text(
    font: fuente-cuerpo,
    size: tamano-cuerpo,
    lang: "es",
    hyphenate: true,
  )

  // En KDP/imprenta el sangrado (bleed) se añade a los 3 bordes exteriores (ext, sup, inf)
  set page(
    width: ancho + sangrado,
    height: alto + 2 * sangrado,
    margin: (
      inside: margen-interior,
      outside: margen-exterior + sangrado,
      top: margen-superior + sangrado,
      bottom: margen-inferior + sangrado,
    ),
    header: context {
      if estilo-cabecera == "ninguna" and posicion-folio != "cabecera" { return }
      let p = counter(page).get().first()
      let headings = query(heading.where(level: 1)).filter(h => h.location().page() == here().page())
      if p > 0 and headings.len() == 0 {
        let es-par = calc.even(p)
        let txt-cab = if estilo-cabecera == "clasica" {
          if es-par { _resolver-cab(cabecera-izq, cabecera-texto-izq) }
          else { _resolver-cab(cabecera-der, cabecera-texto-der) }
        } else { none }
        let num = if posicion-folio == "cabecera" { text(size: 8.5pt, fill: luma(80))[#counter(page).display()] } else { none }
        if txt-cab != none or num != none {
          let row = if es-par {
            if num != none and txt-cab != none { [#num #h(1fr) #_formatear-cab(txt-cab)] }
            else if num != none { align(left)[#num] }
            else { align(left)[#_formatear-cab(txt-cab)] }
          } else {
            if num != none and txt-cab != none { [#_formatear-cab(txt-cab) #h(1fr) #num] }
            else if num != none { align(right)[#num] }
            else { align(right)[#_formatear-cab(txt-cab)] }
          }
          if cabecera-estilo == "linea" and txt-cab != none {
            stack(spacing: 4pt, row, line(length: 100%, stroke: 0.35pt + luma(185)))
          } else {
            row
          }
        }
      }
    },
    footer: context {
      if estilo-cabecera == "ninguna" or posicion-folio == "ninguna" or posicion-folio == "cabecera" { return }
      let p = counter(page).get().first()
      let headings = query(heading.where(level: 1)).filter(h => h.location().page() == here().page())
      if p > 0 and headings.len() == 0 {
        set text(size: 9pt, fill: luma(80))
        if posicion-folio == "exterior" or estilo-cabecera == "minimalista" {
          if calc.even(p) {
            align(left)[#counter(page).display()]
          } else {
            align(right)[#counter(page).display()]
          }
        } else {
          align(center)[#counter(page).display()]
        }
      }
    },
  )

  // En Typst, first-line-indent sin all: true no sangra el 1er párrafo tras títulos ni bloques (#escena)
  set par(
    justify: true,
    leading: interlineado,
    spacing: if espacio-parrafos == "moderno" { interlineado + 0.45em } else { interlineado },
    first-line-indent: sangria,
  )

  show heading.where(level: 1): it => {
    if salto-capitulo == "siguiente" {
      pagebreak(weak: true)
    } else {
      pagebreak(to: "odd", weak: true)
    }
    if estilo-capitulo == "minimalista" {
      v(2.6cm)
      align(left)[
        #text(size: 16pt, weight: "medium", tracking: 0.04em)[#it.body]
        #v(0.25cm)
        #line(length: 2.2cm, stroke: 0.5pt + luma(130))
      ]
      v(1.4cm)
    } else if estilo-capitulo == "ornamental" {
      v(3.2cm)
      align(center)[
        #text(size: 10pt, fill: luma(110))[✦]
        #v(0.35cm)
        #text(size: 19pt, weight: "semibold")[#it.body]
        #v(0.35cm)
        #line(length: 3.4cm, stroke: 0.5pt + luma(140))
      ]
      v(1.6cm)
    } else if estilo-capitulo == "romantica" {
      v(3.0cm)
      align(center)[
        #text(size: 10pt, fill: luma(125))[♥]
        #v(0.28cm)
        #text(size: 19pt, style: "italic", weight: "regular")[#it.body]
        #v(0.35cm)
        #line(length: 2.6cm, stroke: 0.45pt + luma(150))
      ]
      v(1.6cm)
    } else if estilo-capitulo == "doble_pov" {
      v(2.6cm)
      align(left)[
        #text(size: 17pt, weight: "semibold", tracking: 0.05em)[#it.body]
        #v(0.28cm)
        #line(length: 3.8cm, stroke: 0.5pt + luma(120))
      ]
      v(1.5cm)
    } else if estilo-capitulo == "romantasy" {
      v(3.2cm)
      align(center)[
        #text(size: 9.5pt, fill: luma(110), tracking: 0.25em)[✧ ─── ✦ ─── ✧]
        #v(0.4cm)
        #text(size: 19pt, weight: "semibold", tracking: 0.04em)[#it.body]
        #v(0.4cm)
        #line(length: 4.2cm, stroke: 0.5pt + luma(140))
      ]
      v(1.6cm)
    } else if estilo-capitulo == "intimo" {
      v(3.0cm)
      align(center)[
        #text(size: 11pt, fill: luma(110))[❧]
        #v(0.3cm)
        #text(size: 18pt, style: "italic", weight: "regular")[#it.body]
      ]
      v(1.6cm)
    } else {
      v(3.5cm)
      align(center)[
        #text(size: 18pt, weight: "semibold")[#it.body]
      ]
      v(1.8cm)
    }
    if capitular {
      // Pequeño ornamento de apertura de capítulo cuando el modo capitular/destacado está activo
      align(center)[#text(size: 8.5pt, tracking: 0.25em, fill: luma(130))[• • •]]
      v(0.5cm)
    }
  }

  // Portadilla interior (sin numeración ni cabecera)
  page(header: none, footer: none)[
    #align(center + horizon)[
      #text(size: 24pt, weight: "bold")[#titulo]
      #if subtitulo != "" [
        #v(0.5cm)
        #text(size: 13pt, style: "italic")[#subtitulo]
      ]
      #v(2cm)
      #text(size: 13pt)[#autor]
    ]
  ]

  // Página de créditos / copyright (verso de portadilla)
  if mostrar-creditos {
    page(header: none, footer: none)[
      #align(bottom + left)[
        #set par(justify: false, first-line-indent: 0pt, leading: 0.7em)
        #set text(size: 8.5pt, fill: luma(70))
        *#titulo* \
        #if subtitulo != "" [#subtitulo \ ]
        © #if fecha-publicacion != "" [#fecha-publicacion ] #autor \
        #if editorial != "" [#editorial \ ]
        #if isbn-papel != "" [ISBN: #isbn-papel \ ]
        #v(0.5em)
        Todos los derechos reservados. Queda prohibida la reproducción total o parcial de esta obra sin autorización escrita del titular de los derechos.
      ]
    ]
  }

  // Dedicatoria opcional (página impar)
  if dedicatoria != "" {
    pagebreak(to: "odd", weak: true)
    page(header: none, footer: none)[
      #v(35%)
      #align(right)[
        #set text(size: 10.5pt, style: "italic")
        #dedicatoria
      ]
    ]
  }

  // Epígrafe opcional (página impar)
  if epigrafe != "" {
    pagebreak(to: "odd", weak: true)
    page(header: none, footer: none)[
      #v(35%)
      #align(right)[
        #block(width: 72%)[
          #set par(justify: false, first-line-indent: 0pt)
          #set text(size: 10pt, style: "italic", fill: luma(55))
          #epigrafe
        ]
      ]
    ]
  }

  pagebreak(to: "odd", weak: true)
  counter(page).update(1)
  body

  // Agradecimientos opcionales al final
  if agradecimientos != "" {
    heading(level: 1, outlined: false)[Agradecimientos]
    agradecimientos
  }

  // Otros libros de la autora / Orden de la saga (opcional)
  if otros-libros != "" {
    pagebreak(to: "odd", weak: true)
    page(header: none, footer: none)[
      #v(22%)
      #align(center)[
        #text(size: 13pt, weight: "semibold", tracking: 0.06em)[Otros libros de #autor]
        #v(0.5cm)
        #line(length: 2.8cm, stroke: 0.45pt + luma(145))
        #v(0.8cm)
        #set par(justify: false, first-line-indent: 0pt, leading: 1.1em)
        #set text(size: 10.5pt)
        #otros-libros
      ]
    ]
  }

  // Biografía opcional al final
  if biografia-autor != "" {
    heading(level: 1, outlined: false)[Biografía]
    biografia-autor
  }
}

// Portadilla de Parte / Acto (página dedicada centrada)
#let parte(numero: "PARTE I", titulo: "") = {
  pagebreak(to: "odd", weak: true)
  page(header: none, footer: none)[
    #align(center + horizon)[
      #text(size: 10pt, tracking: 0.22em, fill: luma(100))[#upper(numero)]
      #if titulo != "" [
        #v(0.6cm)
        #text(size: 22pt, style: "italic", weight: "regular")[#titulo]
      ]
      #v(0.7cm)
      #line(length: 3.2cm, stroke: 0.5pt + luma(140))
    ]
  ]
}

// Página especial centrada verticalmente (sin cabecera ni folio por defecto)
#let pagina-centrada(sin-cabecera: true, body) = {
  pagebreak(weak: true)
  if sin-cabecera {
    page(header: none, footer: none)[
      #align(center + horizon)[
        #block(width: 82%)[
          #set par(justify: false, first-line-indent: 0pt)
          #body
        ]
      ]
    ]
  } else {
    align(center + horizon)[
      #block(width: 82%)[
        #set par(justify: false, first-line-indent: 0pt)
        #body
      ]
    ]
    pagebreak(weak: true)
  }
}

// Página en blanco intencionada (cortesía)
#let pagina-blanca() = {
  pagebreak(weak: true)
  page(header: none, footer: none)[]
}

// Espaciador vertical rápido (+ Aire)
#let espacio(tamano: "mediano") = {
  if tamano == "pequeno" { v(0.8cm) }
  else if tamano == "grande" { v(3.2cm) }
  else { v(1.8cm) }
}

// Bloque de Correo electrónico / Pantalla
#let email(de: "", para: "", asunto: "", fecha: "", body) = {
  v(0.6em)
  block(
    width: 100%,
    inset: (x: 11pt, y: 9pt),
    stroke: 0.5pt + luma(175),
    fill: luma(249),
    radius: 3pt,
    breakable: true,
  )[
    #set par(justify: false, first-line-indent: 0pt, leading: 0.65em)
    #if de != "" or para != "" or asunto != "" or fecha != "" [
      #set text(size: 8.5pt, fill: luma(75))
      #if de != "" [*De:* #de \ ]
      #if para != "" [*Para:* #para \ ]
      #if asunto != "" [*Asunto:* #asunto \ ]
      #if fecha != "" [*Fecha:* #fecha \ ]
      #v(0.25em)
      #line(length: 100%, stroke: 0.35pt + luma(200))
      #v(0.35em)
    ]
    #set text(size: 9.5pt)
    #body
  ]
  v(0.6em)
}

// Bloque de Diario personal
#let diario(fecha: "", body) = {
  v(0.6em)
  block(
    width: 96%,
    inset: (left: 11pt, right: 6pt, y: 4pt),
    stroke: (left: 1.2pt + luma(145)),
    breakable: true,
  )[
    #set par(justify: true, first-line-indent: 0pt, leading: 0.72em)
    #if fecha != "" [
      #text(size: 9pt, weight: "semibold", tracking: 0.04em, fill: luma(90))[#fecha]
      #v(0.3em)
    ]
    #set text(style: "italic", size: 10pt)
    #body
  ]
  v(0.6em)
}

// Ajuste fino para absorber 2-3 líneas sueltas al final de un capítulo
#let encajar-capitulo(body) = {
  set text(tracking: -0.014em)
  set par(leading: 0.62em)
  body
}

// Helper para mapas o ilustraciones a página completa (con opción a sangre completa)
#let lamina(ruta, pie: none, sangre: false) = {
  if sangre {
    page(margin: 0pt, header: none, footer: none)[
      #image(ruta, width: 100%, height: 100%, fit: "cover")
    ]
  } else {
    pagebreak(weak: true)
    align(center + horizon)[
      #image(ruta, width: 100%, height: if pie == none { 100% } else { 90% }, fit: "contain")
      #if pie != none [
        #v(0.4cm)
        #text(size: 8.5pt, style: "italic", fill: luma(90))[#pie]
      ]
    ]
    pagebreak(weak: true)
  }
}

// Helper para ilustraciones en bloque dentro del flujo de texto
#let ilustracion(ruta, ancho: 80%, pie: none) = {
  v(0.7em)
  block(breakable: false, width: 100%)[
    #align(center)[
      #image(ruta, width: ancho)
      #if pie != none [
        #v(0.3cm)
        #text(size: 8.5pt, style: "italic", fill: luma(90))[#pie]
      ]
    ]
  ]
  v(0.7em)
}

// Helper para separador de escenas (lee el separador elegido en la ficha técnica)
#let escena = block(width: 100%, above: 1em, below: 1em)[
  #context {
    let sep = _escena-state.get()
    if sep == "linea" {
      align(center)[#line(length: 2.6cm, stroke: 0.5pt + luma(140))]
    } else {
      align(center)[#text(size: 11pt, tracking: 0.15em)[#sep]]
    }
  }
]

// ---- Componentes editoriales modernos (aptos para impresión B/N y color) ----

// Bocadillo de mensaje de chat / WhatsApp / SMS
#let bocadillo(emisor: none, hora: none, lado: "izq", body) = {
  let is-right = lado == "der"
  let bg = if is-right { luma(232) } else { luma(245) }
  let stroke-col = if is-right { luma(165) } else { luma(195) }
  block(width: 100%, above: 0.45em, below: 0.45em, breakable: false)[
    #align(if is-right { right } else { left })[
      #box(
        width: 78%,
        fill: bg,
        stroke: 0.5pt + stroke-col,
        radius: (
          top-left: 8pt,
          top-right: 8pt,
          bottom-left: if is-right { 8pt } else { 2pt },
          bottom-right: if is-right { 2pt } else { 8pt },
        ),
        inset: (x: 10pt, y: 7pt),
      )[
        #set par(justify: false, first-line-indent: 0pt, leading: 0.55em)
        #if emisor != none [
          #text(size: 8.5pt, weight: "semibold", fill: luma(55))[#emisor]
          #v(0.2em)
        ]
        #text(size: 9.5pt)[#body]
        #if hora != none [
          #v(0.2em)
          #align(right)[#text(size: 7.5pt, fill: luma(110))[#hora]]
        ]
      ]
    ]
  ]
}

// Nota adhesiva / Post-it
#let postit(titulo: none, body) = {
  block(width: 100%, above: 0.9em, below: 0.9em, breakable: false)[
    #align(center)[
      #box(
        width: 74%,
        fill: rgb("#FDF8E1"),
        stroke: (top: 3pt + luma(150), rest: 0.5pt + luma(190)),
        inset: (x: 14pt, y: 11pt),
      )[
        #set par(justify: false, first-line-indent: 0pt, leading: 0.6em)
        #if titulo != none [
          #text(size: 9pt, weight: "semibold", tracking: 0.04em)[#titulo]
          #v(0.35em)
        ]
        #text(size: 9.8pt, style: "italic")[#body]
      ]
    ]
  ]
}

// Carta o nota epistolar
#let carta(fecha: none, firma: none, body) = {
  block(
    width: 100%,
    above: 1em,
    below: 1em,
    inset: (left: 14pt, right: 10pt, top: 8pt, bottom: 8pt),
    stroke: (left: 1.5pt + luma(150)),
    fill: luma(248),
  )[
    #set par(justify: true, first-line-indent: 0pt, leading: 0.65em)
    #if fecha != none [
      #align(right)[#text(size: 8.5pt, style: "italic", fill: luma(85))[#fecha]]
      #v(0.4em)
    ]
    #text(size: 9.8pt, style: "italic")[#body]
    #if firma != none [
      #v(0.5em)
      #align(right)[#text(size: 9.5pt, weight: "semibold", style: "italic")[#firma]]
    ]
  ]
}

// Recorte de prensa, diario o informe
#let recorte(titulo: none, fuente: none, body) = {
  block(
    width: 100%,
    above: 1em,
    below: 1em,
    fill: luma(244),
    stroke: 0.7pt + luma(140),
    inset: (x: 12pt, y: 10pt),
  )[
    #set par(justify: true, first-line-indent: 0pt, leading: 0.58em)
    #if titulo != none [
      #align(center)[#text(size: 10pt, weight: "bold", tracking: 0.05em)[#titulo]]
      #v(0.25em)
      #line(length: 100%, stroke: 0.4pt + luma(170))
      #v(0.35em)
    ]
    #text(size: 9.2pt)[#body]
    #if fuente != none [
      #v(0.35em)
      #align(right)[#text(size: 8pt, style: "italic", fill: luma(95))[— #fuente]]
    ]
  ]
}

// Cita destacada
#let cita(autor: none, body) = {
  block(width: 100%, above: 0.9em, below: 0.9em, inset: (x: 18pt, y: 4pt))[
    #set par(justify: false, first-line-indent: 0pt, leading: 0.65em)
    #align(center)[
      #text(size: 10.5pt, style: "italic", fill: luma(55))[«#body»]
      #if autor != none [
        #v(0.3em)
        #text(size: 8.5pt, fill: luma(100))[— #autor]
      ]
    ]
  ]
}
