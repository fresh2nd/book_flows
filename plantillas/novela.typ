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
  capitular: false,
  mostrar-creditos: true,
  dedicatoria: "",
  epigrafe: "",
  agradecimientos: "",
  biografia-autor: "",
  body,
) = {
  _escena-state.update(separador-escena)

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
      if estilo-cabecera != "clasica" { return }
      let p = counter(page).get().first()
      let headings = query(heading.where(level: 1)).filter(h => h.location().page() == here().page())
      if p > 1 and headings.len() == 0 {
        set text(size: 8.5pt, style: "italic", fill: luma(90))
        if calc.even(p) {
          align(left)[#autor]
        } else {
          align(right)[#titulo]
        }
      }
    },
    footer: context {
      if estilo-cabecera == "ninguna" { return }
      let p = counter(page).get().first()
      let headings = query(heading.where(level: 1)).filter(h => h.location().page() == here().page())
      if p > 0 and headings.len() == 0 {
        set text(size: 9pt, fill: luma(80))
        if estilo-cabecera == "minimalista" {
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
    first-line-indent: sangria,
  )

  show heading.where(level: 1): it => {
    pagebreak(to: "odd", weak: true)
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

  // Biografía de la autora opcional al final
  if biografia-autor != "" {
    heading(level: 1, outlined: false)[Sobre el autor]
    biografia-autor
  }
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
