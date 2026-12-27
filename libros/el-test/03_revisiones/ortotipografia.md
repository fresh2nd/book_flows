# Revisión ortotipográfica — el-test

> Informe generado sin modificar `02_manuscrito/manuscrito.md`. Aprueba en la interfaz los cambios que quieras aplicar.

- [ ] [TODO EL MANUSCRITO] Saltos de escena perdidos (0 detectados) -> Reponer `***` entre bloques de escena en los 10 capítulos | Al convertir el `.docx` con `pandoc --to=gfm`, los separadores `***` se omiten; conviene revisarlos y reponerlos (o usar `#escena` en Typst).
- [ ] [CAP. 1–10 · 679 RAYAS] Rayas de diálogo (`—`) -> Revisar cierre de incisos con verbo de dicción (247 ocurrencias `palabra —palabra`) | Las rayas de apertura son correctas (`—`, no `-` ni `–`); se recomienda verificar puntualmente los incisos en formato *«—dijo Mateo—.»*.
- [ ] [CAP. 5 · LÁMINA] `<img src="imagenes/..." style="..." />` -> Convertir a `![Mapa de la Costa del Archipiélago](imagenes/...)` | La imagen del mapa se importó como etiqueta HTML con atributos de tamaño fijos; al maquetar en Typst es preferible usar `#lamina(...)` a página completa.
- [ ] [CAP. 1–10 · 62 CURSIVAS] Cursivas (`*solo visible cuando retrocede la marea viva*`) -> Mantener cursiva tipográfica y evitar comillas rectas | Se conservaron 62 bloques en cursiva correctamente. Las 6 comillas rectas (`"`) corresponden únicamente a atributos HTML de la etiqueta `<img>`.
