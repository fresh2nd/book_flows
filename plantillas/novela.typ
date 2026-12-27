// Plantilla base Typst para novela con mapas e ilustraciones

#let novela(
  titulo: "Título",
  subtitulo: "",
  autor: "Autor",
  ancho: 15cm,
  alto: 23cm,
  margen-interior: 2.2cm,
  margen-exterior: 1.8cm,
  margen-superior: 2.0cm,
  margen-inferior: 2.2cm,
  fuente-cuerpo: "Libertinus Serif",
  tamano-cuerpo: 10.5pt,
  interlineado: 1.35em,
  body,
) = {
  set document(title: titulo, author: autor)
  set text(
    font: fuente-cuerpo,
    size: tamano-cuerpo,
    lang: "es",
    hyphenate: true,
  )

  set page(
    width: ancho,
    height: alto,
    margin: (
      inside: margen-interior,
      outside: margen-exterior,
      top: margen-superior,
      bottom: margen-inferior,
    ),
    header: context {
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
      let p = counter(page).get().first()
      let headings = query(heading.where(level: 1)).filter(h => h.location().page() == here().page())
      if p > 0 and headings.len() == 0 {
        set text(size: 9pt, fill: luma(80))
        align(center)[#counter(page).display()]
      }
    },
  )

  set par(
    justify: true,
    leading: interlineado,
    first-line-indent: 1.2em,
  )

  show heading.where(level: 1): it => {
    pagebreak(to: "odd", weak: true)
    v(3.5cm)
    align(center)[
      #text(size: 18pt, weight: "semibold")[#it.body]
    ]
    v(1.8cm)
  }

  // Portadilla interior
  align(center + horizon)[
    #text(size: 24pt, weight: "bold")[#titulo]
    #if subtitulo != "" [
      #v(0.5cm)
      #text(size: 13pt, style: "italic")[#subtitulo]
    ]
    #v(2cm)
    #text(size: 13pt)[#autor]
  ]
  pagebreak(to: "odd")

  counter(page).update(1)
  body
}

// Helper para mapas o ilustraciones a página completa
#let lamina(ruta, pie: none) = {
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

// Helper para separador de escenas
#let escena = align(center)[#v(0.8em)#text(size: 11pt)[\* \* \*]#v(0.8em)]
