# Maquetia — Guía de Estilo y Buenas Prácticas UX/UI (`DESIGN_SYSTEM.md`)

Esta guía define el lenguaje visual, los tokens de diseño y las reglas de usabilidad de **Maquetia** para que cualquier pantalla, modal o componente nuevo mantenga cohesión total en los **3 temas visuales** (*Galería Suiza*, *Taller Clásico* y *Estudio Nocturno*).

---

## 1. Principios de Diseño Editorial
1. **Calma y claridad para autoras no técnicas:** la interfaz nunca debe exponer nombres de archivos internos (`main.typ`, `libro.yaml`), código ni errores crudos de compilación salvo en el *Editor Papel* avanzado o en el modal de diagnóstico.
2. **El libro es el protagonista:** la vista previa de página / PDF siempre ocupa el mayor espacio visual, sobre un fondo neutro (`--desk`) con sombra editorial (`--shadow-book`).
3. **Cero bloqueos de interfaz:** cualquier operación de red, IA, importación o compilación en Rust debe ser `async fn` con `tauri::async_runtime::spawn_blocking`, y mostrar feedback inmediato en la UI.
4. **Cero diálogos nativos del SO:** nunca usar `window.alert()`, `window.confirm()` ni `window.prompt()`. Usar siempre `askConfirm(...)` (`#modal-confirm`) y `showToast(msg, isError)`.

---

## 2. Tokens de Color (Obligatorio)

**Regla estricta:** nunca escribir colores hexadecimales fijos (`#FFF`, `#FAF3EE`, `#FEFCE8`, etc.) en componentes de UI. Usar siempre las variables CSS de `:root` / `[data-theme="..."]` en [ui/styles.css](file:///home/fresh2nd/workspace/book_flows/ui/styles.css):

| Token | Uso |
| :--- | :--- |
| `--canvas` | Fondo general de la aplicación y áreas de contenido |
| `--surface` | Barras secundarias, navegación lateral de Ajustes, cabeceras de tarjeta |
| `--surface-high` | Hover sutil o separadores elevados |
| `--desk` | Mesa de trabajo detrás de vistas previas de página y visor PDF |
| `--paper` | Tarjetas elevadas, modales, inputs activos y burbujas del asistente |
| `--ink` | Texto principal |
| `--muted` | Metadatos, etiquetas secundarias y textos de apoyo |
| `--hairline` / `--hairline-strong` | Bordes finos de tarjetas, divisores y controles |
| `--accent` / `--accent-hover` | Acción principal del tema (Verde bosque en *Suizo*, Bermellón en *Clásico*, Ámbar en *Nocturno*) |
| `--accent-soft` | Fondos teñidos suaves (tarjetas activas, burbujas del usuario en chat, zonas de arrastre) |
| `--danger` / `--danger-hover` | Acciones destructivas y estados de error |

> **Modo oscuro (*Estudio Nocturno*):** para fondos de alerta o estado (`warn`, `error`, `ok`), usar `color-mix(in srgb, <color> 10%, var(--paper))` para evitar cajas brillantes que rompan la vista nocturna.

---

## 3. Tipografía (100% Offline)
- **`--font-sans` (`Inter`):** toda la interfaz (botones, menús, etiquetas, controles, metadatos, modales y chat).
- **`--font-display` / `--font-serif` (`Newsreader`):** títulos principales de pantalla (`.display-lg`, `.display-md`), vista previa de página y editor limpio de manuscrito.
- **`--font-mono`:** **exclusivamente** para `.code-editor` (`main.typ`) y `.code-preview` (logs/CHANGELOG). Prohibido en botones, badges o navegación.

---

## 4. Geometría, Sombras y Espaciado
- **Radios:**
  - `--radius-sm` (`6px`): inputs, botones pequeños, filas seleccionables, alertas, badges, tarjetas internas.
  - `--radius-md` (`10px`): tarjetas principales, modales, paneles de editor, toasts, burbujas de chat.
  - `999px`: chips rápidos, switches, barras flotantes (`pdf-float-bar`) y botones píldora.
- **Sombras:** `--shadow-sm` para tarjetas/controles activos, `--shadow-md` para modales/toasts/menús desplegables, `--shadow-book` para hojas de libro y páginas PDF.
- **Altura de vistas sin scroll sobrante:** las pantallas tipo estudio (*03 Maquetación*, *04 Galeradas*) deben calcular su altura con `calc(100vh - ...)` y `min-height: 0` en contenedores flex/grid para que las barras de herramientas y controles se vean siempre de serie sin scroll externo innecesario.

---

## 5. Patrones de Componentes

| Componente | Regla de uso |
| :--- | :--- |
| **Botones** | Máximo **1 botón primario** (`.btn-vermilion` — color de acento) por cabecera o modal. Acciones secundarias en `.btn-outline` o `.btn-ink`. |
| **Selectores segmentados (`.seg-group`)** | Cápsula sobre `--surface`; opción activa elevada en `--paper` con `--shadow-sm` (nunca fondo negro sólido plano). |
| **Switches (`.checkbox-row`)** | Interruptor tipo píldora con transición suave a `--accent` cuando está activo. |
| **Toasts (`#toast`)** | Tarjeta flotante con `backdrop-filter`, acento lateral y botón `×`. Los toasts informativos se cierran solos (4,2 s); los de **error permanecen fijos** hasta que la usuaria pulsa `×`. |
| **Modales** | Siempre cerrables con **`Esc`** y botón explícito *Cerrar / Cancelar*. Usar layout con navegación lateral (`.settings-layout`) cuando haya 3 o más secciones. |
| **Chat IA (`#chat-drawer`)** | `465px` de ancho, `Enter` envía (`Shift+Enter` salto), bloqueo de entrada + burbuja animada mientras responde, burbujas del usuario en `--accent-soft` con texto `--ink`, y tarjeta dedicada con *Copiar prompt* + enlace clicable cuando corresponda. |

---

## 6. Checklist UX antes de cualquier cambio nuevo
- [ ] ¿Se ve igual de bien en *Galería Suiza*, *Taller Clásico* y *Estudio Nocturno*?
- [ ] ¿Respeta el tono cercano sin mencionar archivos ni errores técnicos a la autora?
- [ ] ¿Se cierra con `Esc` si es un modal o panel lateral?
- [ ] ¿Evita bloquear el hilo principal (comandos pesados en `spawn_blocking`)?
- [ ] ¿Avisa antes de descartar cambios sin guardar o sobreescribir trabajo previo?
- [ ] ¿Pasan `node --check ui/app.js` y `cargo test --manifest-path src-tauri/Cargo.toml`?
