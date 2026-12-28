(() => {
  const state = {
    books: [],
    slug: null,
    phase: "ficha",
    ficha: {},
    revisiones: { ortotipografia: [], ortografia: [], referencias: [], estilo: [] },
    activeRevTab: "ortotipografia",
    notas: [],
    noteCat: "Viuda/Huérfana",
    pdfDoc: null,
    pdfPage: 1,
    pdfZoom: 1.0,
    pdfDouble: window.innerWidth > 900,
    pendingDeleteIdx: null,
  };

  const $ = (id) => document.getElementById(id);

  let confirmResolver = null;
  function askConfirm(title, body, okLabel = "Continuar") {
    return new Promise((resolve) => {
      confirmResolver = resolve;
      $("confirm-title").textContent = title;
      $("confirm-body").textContent = body;
      $("btn-confirm-ok").textContent = okLabel;
      $("modal-confirm").classList.remove("hidden");
    });
  }

  function showToast(msg, isError = false) {
    const el = $("toast");
    el.innerHTML = `<span class="toast-msg">${escapeHtml(msg)}</span><button type="button" class="toast-close" aria-label="Cerrar aviso" title="Cerrar">×</button>`;
    el.querySelector(".toast-close").addEventListener("click", () => {
      clearTimeout(el._t);
      el.classList.add("hidden");
    });
    el.classList.toggle("error", isError);
    el.classList.remove("hidden");
    clearTimeout(el._t);
    if (!isError) {
      el._t = setTimeout(() => el.classList.add("hidden"), 4200);
    }
  }

  const isTauri = () => Boolean(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke);
  const tauriInvoke = (cmd, args = {}) => window.__TAURI__.core.invoke(cmd, args);

  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToUint8Array(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  const imageBlobCache = new Map();
  async function resolveImageUrl(slug, nombre) {
    if (!isTauri()) return `/api/libros/${slug}/imagen/${encodeURIComponent(nombre)}?t=${Date.now()}`;
    const key = `${slug}/${nombre}`;
    try {
      const b64 = await tauriInvoke("read_book_binary", { slug, kind: "imagen", name: nombre });
      const ext = (nombre.split(".").pop() || "png").toLowerCase();
      const mime = ext === "svg" ? "image/svg+xml" : (ext === "jpg" || ext === "jpeg" ? "image/jpeg" : (ext === "webp" ? "image/webp" : "image/png"));
      const blob = new Blob([base64ToUint8Array(b64)], { type: mime });
      const url = URL.createObjectURL(blob);
      const prev = imageBlobCache.get(key);
      if (prev) URL.revokeObjectURL(prev);
      imageBlobCache.set(key, url);
      return url;
    } catch {
      return "";
    }
  }

  async function api(url, opts = {}) {
    if (isTauri()) {
      return tauriApiRouter(url, opts);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }

  async function tauriApiRouter(url, opts = {}) {
    const method = (opts.method || "GET").toUpperCase();
    const u = new URL(url, "http://localhost");
    const path = u.pathname;
    const parts = path.split("/").filter(Boolean);
    const jsonBody = () => (typeof opts.body === "string" ? JSON.parse(opts.body) : {});

    if (path === "/api/config" && method === "GET") return tauriInvoke("get_config");
    if (path === "/api/config" && method === "PUT") return tauriInvoke("save_config", { payload: jsonBody() });
    if (path === "/api/config/models" && method === "GET") return tauriInvoke("detect_gemini_models");
    if (path === "/api/config/test" && method === "POST") return tauriInvoke("test_ai_config");
    if (path === "/api/libros" && method === "GET") return tauriInvoke("list_books_cmd");
    if (path === "/api/libros" && method === "POST") {
      const b = jsonBody();
      return tauriInvoke("create_book_cmd", { titulo: b.titulo || "", slug: b.slug || null });
    }
    if (path === "/api/rutas" && method === "GET") {
      return tauriInvoke("get_rutas_cmd", { slug: u.searchParams.get("slug") || null });
    }
    if (path === "/api/data-dir" && method === "PUT") {
      return tauriInvoke("set_data_dir_cmd", { dataDir: jsonBody().data_dir || "" });
    }
    if (path === "/api/abrir-carpeta" && method === "POST") {
      return tauriInvoke("open_local_folder_cmd", { ruta: jsonBody().ruta || "" });
    }

    if (parts[0] === "api" && parts[1] === "libros" && parts.length >= 4) {
      const slug = decodeURIComponent(parts[2]);
      const sub = parts[3];
      if (sub === "ficha" && method === "GET") return tauriInvoke("get_ficha", { slug });
      if (sub === "ficha" && method === "PUT") return tauriInvoke("save_ficha", { slug, ficha: jsonBody().ficha || {} });
      if (sub === "ingesta" && method === "GET") return tauriInvoke("get_ingesta", { slug });
      if (sub === "manuscrito" && method === "PUT") return tauriInvoke("save_manuscrito_cmd", { slug, contenido: jsonBody().contenido || "" });
      if (sub === "subir-docx" && method === "POST") {
        const filename = u.searchParams.get("filename") || "manuscrito.docx";
        return tauriInvoke("upload_docx", { slug, filename, dataB64: arrayBufferToBase64(opts.body) });
      }
      if (sub === "importar" && method === "POST") return tauriInvoke("import_docx_cmd", { slug });
      if (sub === "importar-gdocs" && method === "POST") return tauriInvoke("import_gdocs_cmd", { slug, url: jsonBody().url || "" });
      if (sub === "revisiones" && parts.length === 4 && method === "GET") return tauriInvoke("get_revisiones_cmd", { slug });
      if (sub === "revisiones" && parts.length === 4 && method === "PUT") {
        const b = jsonBody();
        return tauriInvoke("save_revisiones_cmd", { slug, aprobados: b.aprobados || {}, descartadas: b.descartadas || null });
      }
      if (sub === "revisiones" && parts[4] === "aplicar" && method === "POST") return tauriInvoke("aplicar_revisiones_cmd", { slug });
      if (sub === "revisiones" && parts[5] === "generar" && method === "POST") return tauriInvoke("generar_revision_cmd", { slug, tipo: parts[4] });
      if (sub === "imagenes" && parts.length === 4 && method === "GET") return tauriInvoke("get_imagenes_cmd", { slug });
      if (sub === "imagenes" && parts[4] === "subir" && method === "POST") {
        const filename = u.searchParams.get("filename") || "imagen.png";
        return tauriInvoke("upload_image_cmd", { slug, filename, dataB64: arrayBufferToBase64(opts.body) });
      }
      if (sub === "imagenes" && parts[4] === "insertar" && method === "POST") {
        return tauriInvoke("insert_image_cmd", { slug, payload: jsonBody() });
      }
      if (sub === "imagenes" && parts.length === 5 && method === "DELETE") {
        return tauriInvoke("delete_image_cmd", { slug, nombre: decodeURIComponent(parts[4]) });
      }
      if (sub === "portada" && method === "POST") {
        const filename = u.searchParams.get("filename") || "portada.jpg";
        return tauriInvoke("upload_portada_cmd", { slug, filename, dataB64: arrayBufferToBase64(opts.body) });
      }
      if (sub === "main-typ" && method === "PUT") return tauriInvoke("save_main_typ_cmd", { slug, contenido: jsonBody().contenido || "" });
      if (sub === "regenerar-typ" && method === "POST") return tauriInvoke("regenerar_typ_cmd", { slug });
      if (sub === "compilar" && method === "POST") return tauriInvoke("compile_book_cmd", { slug });
      if (sub === "secciones" && method === "GET") return tauriInvoke("get_secciones_cmd", { slug });
      if (sub === "galeradas" && method === "GET") return tauriInvoke("get_galeradas_cmd", { slug });
      if (sub === "galeradas" && method === "PUT") return tauriInvoke("save_galeradas_cmd", { slug, notas: jsonBody().notas || [] });
      if (sub === "preflight" && method === "GET") return tauriInvoke("get_preflight_cmd", { slug });
      if (sub === "changelog" && method === "GET") return tauriInvoke("get_changelog_cmd", { slug });
    }
    throw new Error(`Comando no soportado: ${method} ${path}`);
  }

  // Mobile drawer
  function toggleRail(open) {
    $("left-rail").classList.toggle("open", open);
    $("rail-backdrop").classList.toggle("hidden", !open);
  }
  $("btn-menu").addEventListener("click", () => toggleRail(true));
  $("rail-backdrop").addEventListener("click", () => toggleRail(false));

  // Load books list
  async function loadBooks(selectSlug = null) {
    const data = await api("/api/libros");
    state.books = data.libros || [];
    const h = data.herramientas || {};
    const ver = data.version ? `v${data.version}` : "";
    const missing = [!h.pandoc ? "Falta Pandoc" : "", !h.typst ? "Falta Typst" : ""].filter(Boolean);
    $("tools-status").textContent = missing.length ? `${ver} · ${missing.join(" · ")}` : ver;

    const sel = $("book-select");
    sel.innerHTML = "";
    if (!state.books.length) {
      state.slug = null;
      $("edition-meta").textContent = "Sin libros";
      if ($("book-dropdown-label")) $("book-dropdown-label").textContent = "Sin libros";
      if ($("book-dropdown-list")) $("book-dropdown-list").innerHTML = "";
      showEmpty(true);
      return;
    }

    showEmpty(false);
    for (const b of state.books) {
      const opt = document.createElement("option");
      opt.value = b.slug;
      opt.textContent = b.titulo;
      sel.appendChild(opt);
    }

    const target = selectSlug && state.books.some((b) => b.slug === selectSlug)
      ? selectSlug
      : (state.slug && state.books.some((b) => b.slug === state.slug) ? state.slug : state.books[0].slug);

    state.slug = target;
    sel.value = target;
    renderBookDropdown();
    updateEditionSummary();
    await loadPhase(state.phase);
  }

  function renderBookDropdown() {
    const listEl = $("book-dropdown-list");
    const lblEl = $("book-dropdown-label");
    if (!listEl || !lblEl) return;
    const active = state.books.find((b) => b.slug === state.slug);
    lblEl.textContent = active ? active.titulo : "Selecciona un libro";
    listEl.innerHTML = state.books.map((b) => `
      <button type="button" class="dropdown-item ${b.slug === state.slug ? "selected" : ""}" data-slug="${escapeHtml(b.slug)}">
        <span>${escapeHtml(b.titulo)}</span>
        <span class="dropdown-item-sub">${b.slug === state.slug ? "✓" : escapeHtml(b.formato || "")}</span>
      </button>
    `).join("");

    listEl.querySelectorAll(".dropdown-item").forEach((btn) => {
      btn.addEventListener("click", async () => {
        $("book-dropdown-menu").classList.add("hidden");
        $("book-dropdown-btn").setAttribute("aria-expanded", "false");
        if (btn.dataset.slug === state.slug) return;
        state.slug = btn.dataset.slug;
        $("book-select").value = state.slug;
        renderBookDropdown();
        updateEditionSummary();
        await loadPhase(state.phase);
      });
    });
  }

  $("book-dropdown-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    const menu = $("book-dropdown-menu");
    const willOpen = menu.classList.contains("hidden");
    menu.classList.toggle("hidden", !willOpen);
    $("book-dropdown-btn").setAttribute("aria-expanded", String(willOpen));
  });
  document.addEventListener("click", (e) => {
    const dd = $("book-dropdown");
    if (dd && !dd.contains(e.target)) {
      $("book-dropdown-menu").classList.add("hidden");
      $("book-dropdown-btn").setAttribute("aria-expanded", "false");
    }
  });

  function showEmpty(isEmpty) {
    $("empty-state").classList.toggle("hidden", !isEmpty);
    document.querySelectorAll(".phase-view").forEach((v) => v.classList.add("hidden"));
  }

  const FMT_LABELS = {
    "5.5x8.5in": "14×21,6 CM (5.5×8.5 IN)",
    "6x9in": "15,2×22,9 CM (6×9 IN)",
    "15x23cm": "15×23 CM (5.9×9.1 IN)",
    "14x21cm": "14×21 CM (5.5×8.3 IN)",
  };
  const fmtLabel = (f) => FMT_LABELS[f] || (f || "6x9in").toUpperCase();

  function updateEditionSummary() {
    const book = state.books.find((b) => b.slug === state.slug);
    if (!book) return;
    $("edition-meta").textContent = `${fmtLabel(book.formato)} · ${(book.sangrado || "0mm").toUpperCase()} BLEED`;
    $("chk-ficha").textContent = "✓";
    $("chk-ingesta").textContent = book.tiene_manuscrito ? "✓" : "";
    renderRevRing(book.revisiones_completadas || 0);
    $("chk-maquetacion").textContent = book.tiene_pdf ? "✓" : "";
    $("chk-galeradas").textContent = book.tiene_pdf ? "✓" : "";
  }

  $("book-select").addEventListener("change", async (e) => {
    state.slug = e.target.value;
    updateEditionSummary();
    await loadPhase(state.phase);
  });

  const PHASE_TITLES = {
    ficha: "00 Diseño",
    ingesta: "01 Manuscrito",
    revision: "02 Revisión",
    maquetacion: "03 Maquetación",
    galeradas: "04 Galeradas",
    historial: "Historial",
  };

  function updateDocumentTitle() {
    const book = state.books.find((b) => b.slug === state.slug);
    const phaseName = PHASE_TITLES[state.phase] || "";
    document.title = book
      ? `Maquetia — ${book.titulo}${phaseName ? ` · ${phaseName}` : ""}`
      : "Maquetia — Tu taller de libros";
  }

  // Phase navigation (con aviso si hay cambios sin guardar)
  document.querySelectorAll(".phase-item").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.slug) return;
      const nextPhase = btn.dataset.phase;
      if (nextPhase !== state.phase) {
        if (state.phase === "ficha" && typeof fichaDirty !== "undefined" && fichaDirty) {
          const leave = await askConfirm("Cambios sin guardar en Diseño", "Has modificado el diseño sin guardar. ¿Salir sin guardar estos cambios?", "Salir sin guardar");
          if (!leave) return;
          setFichaDirty(false);
        } else if (state.phase === "ingesta" && typeof msDirty !== "undefined" && msDirty) {
          const leave = await askConfirm("Cambios sin guardar en Manuscrito", "Has editado el manuscrito sin guardar. ¿Salir sin guardar estos cambios?", "Salir sin guardar");
          if (!leave) return;
          setMsDirty(false);
        }
      }
      state.phase = nextPhase;
      document.querySelectorAll(".phase-item").forEach((b) => b.classList.toggle("active", b === btn));
      toggleRail(false);
      await loadPhase(state.phase);
    });
  });

  async function loadPhase(phase) {
    if (!state.slug) return;
    document.querySelectorAll(".phase-view").forEach((v) => v.classList.add("hidden"));
    $(`view-${phase}`).classList.remove("hidden");
    updateDocumentTitle();

    if (phase === "ficha") await loadFicha();
    else if (phase === "ingesta") await loadIngesta();
    else if (phase === "revision") await loadRevisiones();
    else if (phase === "maquetacion") await loadMaquetacion();
    else if (phase === "galeradas") await loadGaleradas();
    else if (phase === "historial") await loadHistorial();
  }

  // ---- FASE 00: Ficha técnica ----
  async function loadFicha() {
    const { ficha } = await api(`/api/libros/${state.slug}/ficha`);
    state.ficha = ficha;
    if ($("ficha-heading")) $("ficha-heading").textContent = ficha.titulo || state.slug;
    $("f-titulo").value = ficha.titulo || "";
    $("f-subtitulo").value = ficha.subtitulo || "";
    $("f-autor").value = ficha.autor || "Sandra Rein";
    $("f-idioma").value = ficha.idioma || "es";
    $("f-editorial").value = ficha.editorial || "";
    $("f-isbn-papel").value = ficha.isbn_papel || "";
    $("f-isbn-ebook").value = ficha.isbn_ebook || "";
    $("f-fecha").value = ficha.fecha_publicacion || "";
    $("f-paginas").value = ficha.paginas_estimadas || "";

    // Formato preset
    const fmt = ficha.formato || "6x9in";
    const fmtBtns = [...$("preset-formato").querySelectorAll(".preset-card")];
    const fmtMatch = fmtBtns.find((b) => b.dataset.formato === fmt && fmt !== "manual");
    fmtBtns.forEach((b) => b.classList.remove("selected"));
    if (fmtMatch) {
      fmtMatch.classList.add("selected");
      $("manual-formato").classList.add("hidden");
    } else {
      fmtBtns.find((b) => b.dataset.formato === "manual").classList.add("selected");
      $("manual-formato").classList.remove("hidden");
    }
    $("f-ancho").value = ficha.ancho || "6in";
    $("f-alto").value = ficha.alto || "9in";

    // Sangrado preset
    const sang = ficha.sangrado || "0.125in";
    const sBtns = [...$("preset-sangrado").querySelectorAll(".preset-card")];
    const sMatch = sBtns.find((b) => b.dataset.val === sang);
    sBtns.forEach((b) => b.classList.remove("selected"));
    if (sMatch) {
      sMatch.classList.add("selected");
      $("manual-sangrado").classList.add("hidden");
    } else {
      sBtns.find((b) => b.dataset.val === "manual").classList.add("selected");
      $("manual-sangrado").classList.remove("hidden");
    }
    $("f-sangrado").value = sang;

    // Márgenes preset
    const mStr = `${ficha.margen_interior || "2.2cm"},${ficha.margen_exterior || "1.8cm"},${ficha.margen_superior || "2.0cm"},${ficha.margen_inferior || "2.2cm"}`;
    const mBtns = [...$("preset-margenes").querySelectorAll(".preset-card")];
    const mMatch = mBtns.find((b) => b.dataset.m === mStr);
    mBtns.forEach((b) => b.classList.remove("selected"));
    if (mMatch) {
      mMatch.classList.add("selected");
      $("manual-margenes").classList.add("hidden");
    } else {
      mBtns.find((b) => b.dataset.m === "manual").classList.add("selected");
      $("manual-margenes").classList.remove("hidden");
    }
    $("f-m-int").value = ficha.margen_interior || "2.2cm";
    $("f-m-ext").value = ficha.margen_exterior || "1.8cm";
    $("f-m-sup").value = ficha.margen_superior || "2.0cm";
    $("f-m-inf").value = ficha.margen_inferior || "2.2cm";

    // Fuente preset
    const font = ficha.fuente_cuerpo || "EB Garamond";
    const fBtns = [...$("preset-fuente").querySelectorAll(".preset-card")];
    const fMatch = fBtns.find((b) => b.dataset.font === font);
    fBtns.forEach((b) => b.classList.remove("selected"));
    if (fMatch) {
      fMatch.classList.add("selected");
      $("manual-fuente").classList.add("hidden");
    } else {
      fBtns.find((b) => b.dataset.font === "manual").classList.add("selected");
      $("manual-fuente").classList.remove("hidden");
    }
    $("f-fuente").value = font;
    $("f-tamano").value = ficha.tamano_cuerpo || "11pt";
    $("f-interlineado").value = ficha.interlineado || "1.35em";

    // Estilo de capítulo, sangría, separador, cabecera, capitular y portada (v1.1)
    const temaVal = ficha.tema_editorial || "";
    $("preset-tema").querySelectorAll(".preset-card").forEach((b) => {
      b.classList.toggle("selected", b.dataset.tema === temaVal);
    });
    const estiloCap = ficha.estilo_capitulo || "clasico";
    $("preset-capitulo").querySelectorAll(".preset-card").forEach((b) => {
      b.classList.toggle("selected", b.dataset.cap === estiloCap);
    });
    const sangriaVal = ficha.sangria || "1.2em";
    $("preset-sangria").querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.sangria === sangriaVal);
    });
    const sepVal = ficha.separador_escena || "* * *";
    $("preset-escena").querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.sep === sepVal);
    });
    const cabVal = ficha.estilo_cabecera || "clasica";
    $("preset-cabecera").querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.cab === cabVal);
    });
    if ($("f-cab-izq")) $("f-cab-izq").value = ficha.cabecera_izq || "autor";
    if ($("f-cab-der")) $("f-cab-der").value = ficha.cabecera_der || "titulo";
    if ($("f-cab-txt-izq")) {
      $("f-cab-txt-izq").value = ficha.cabecera_texto_izq || "";
      $("f-cab-txt-izq").classList.toggle("hidden", $("f-cab-izq").value !== "personalizado");
    }
    if ($("f-cab-txt-der")) {
      $("f-cab-txt-der").value = ficha.cabecera_texto_der || "";
      $("f-cab-txt-der").classList.toggle("hidden", $("f-cab-der").value !== "personalizado");
    }
    if ($("cabeceras-custom-box")) $("cabeceras-custom-box").classList.toggle("hidden", cabVal !== "clasica");
    const cStyleVal = ficha.cabecera_estilo || "cursiva";
    $("preset-cab-estilo")?.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.cstyle === cStyleVal));
    const folioVal = ficha.posicion_folio || "centro";
    $("preset-folio")?.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.folio === folioVal));
    const saltoVal = ficha.salto_capitulo || "impar";
    $("preset-salto-cap")?.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.salto === saltoVal));
    const espParVal = ficha.espacio_parrafos || "clasico";
    $("preset-esp-par")?.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.esppar === espParVal));
    $("f-capitular").checked = String(ficha.capitular ?? "false").toLowerCase() === "true";

    // Portada EPUB
    if (ficha.portada) {
      $("f-portada-preview").classList.remove("hidden");
      $("f-portada-empty").classList.add("hidden");
      $("f-portada-name").textContent = ficha.portada;
      resolveImageUrl(state.slug, ficha.portada).then((u) => { if (u) $("f-portada-img").src = u; });
    } else {
      $("f-portada-preview").classList.add("hidden");
      $("f-portada-empty").classList.remove("hidden");
    }

    // Preliminares y finales (P2)
    $("f-mostrar-creditos").checked = String(ficha.mostrar_creditos ?? "true").toLowerCase() !== "false";
    $("f-dedicatoria").value = ficha.dedicatoria || "";
    $("f-epigrafe").value = ficha.epigrafe || "";
    $("f-agradecimientos").value = ficha.agradecimientos || "";
    if ($("f-otros-libros")) $("f-otros-libros").value = ficha.otros_libros || "";
    $("f-biografia").value = ficha.biografia_autor || "";

    updateTypeSample();
    updateKdpGutterHint();
    loadLivePreviewManuscript();
    setFichaDirty(false);
  }

  const DEMO_PREVIEW = {
    chapter: "Capítulo 1 — El faro de basalto",
    p1: "Cuando la niebla se retiraba de los acantilados de basalto, el archipiélago revelaba su verdadera geometría. No había en aquellas islas más cartografía que la memoria de los fareros ni otro compás que el silencio de la marea baja golpeando contra los muelles de piedra.",
    p2: "Elías subió los sesenta y cuatro peldaños de hierro forjado sosteniendo la lámpara de petróleo con la mano izquierda. Afuera, el viento del noroeste azotaba los cristales curvos de la linterna con una insistencia casi humana.",
    p3: "—Esta noche no volverá el correo —murmuró para sí mismo mientras comprobaba el nivel de aceite en el depósito de latón.",
  };

  async function loadLivePreviewManuscript() {
    const badge = $("sample-source-badge");
    try {
      const data = await api(`/api/libros/${state.slug}/ingesta`);
      const raw = (data && data.preview || "").trim();
      if (!raw) throw new Error("empty");
      const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const chLine = lines.find((l) => l.startsWith("# "));
      const paras = lines.filter((l) => !l.startsWith("#") && l !== "***" && l !== "---" && !l.startsWith("<img") && !l.startsWith("!["));
      $("live-chapter-title").textContent = chLine ? chLine.replace(/^#+\s*/, "") : DEMO_PREVIEW.chapter;
      $("sample-text").textContent = paras[0] || DEMO_PREVIEW.p1;
      $("sample-text-2").textContent = paras[1] || DEMO_PREVIEW.p2;
      $("sample-text-3").textContent = paras[2] || DEMO_PREVIEW.p3;
      if (badge) badge.textContent = "Capítulo 1 real";
    } catch {
      $("live-chapter-title").textContent = DEMO_PREVIEW.chapter;
      $("sample-text").textContent = DEMO_PREVIEW.p1;
      $("sample-text-2").textContent = DEMO_PREVIEW.p2;
      $("sample-text-3").textContent = DEMO_PREVIEW.p3;
      if (badge) badge.textContent = "Texto de demostración";
    }
  }

  const EDITORIAL_THEMES = {
    romantica: { font: "EB Garamond", size: "11pt", lead: "1.38em", cap: "romantica", sep: "~ ♥ ~", cab: "clasica", sangria: "1.2em", capitular: false },
    doble_pov: { font: "EB Garamond", size: "11pt", lead: "1.35em", cap: "doble_pov", sep: "• • •", cab: "minimalista", sangria: "1.2em", capitular: true },
    romantasy: { font: "EB Garamond", size: "11pt", lead: "1.35em", cap: "romantasy", sep: "✦ · ✦", cab: "clasica", sangria: "1.2em", capitular: true },
    intimo: { font: "EB Garamond", size: "11pt", lead: "1.42em", cap: "intimo", sep: "— ❧ —", cab: "ninguna", sangria: "1.2em", capitular: false },
    clasica: { font: "EB Garamond", size: "11pt", lead: "1.35em", cap: "clasico", sep: "* * *", cab: "clasica", sangria: "1.2em", capitular: false },
    fantasia: { font: "EB Garamond", size: "11pt", lead: "1.35em", cap: "ornamental", sep: "— ❖ —", cab: "clasica", sangria: "1.2em", capitular: true },
    contemporanea: { font: "Libertinus Serif", size: "10.5pt", lead: "1.35em", cap: "minimalista", sep: "linea", cab: "minimalista", sangria: "1.2em", capitular: false },
    thriller: { font: "Libertinus Serif", size: "10.5pt", lead: "1.3em", cap: "minimalista", sep: "✦", cab: "minimalista", sangria: "0em", capitular: false },
  };

  $("preset-tema").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (!btn) return;
    const t = EDITORIAL_THEMES[btn.dataset.tema];
    if (!t) return;
    $("preset-tema").querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b === btn));
    $("f-fuente").value = t.font;
    $("f-tamano").value = t.size;
    $("f-interlineado").value = t.lead;
    $("preset-fuente").querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b.dataset.font === t.font));
    $("manual-fuente").classList.add("hidden");
    $("preset-capitulo").querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b.dataset.cap === t.cap));
    $("preset-escena").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.sep === t.sep));
    $("preset-cabecera").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.cab === t.cab));
    $("preset-sangria").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.sangria === t.sangria));
    $("f-capitular").checked = t.capitular;
    updateTypeSample();
    setFichaDirty(true);
    showToast(`Tema aplicado: ${btn.querySelector("strong").textContent} (pulsa «Guardar diseño»)`);
  });

  $("preset-escena").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    $("preset-escena").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    updateTypeSample();
    setFichaDirty(true);
  });

  $("preset-cabecera").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    $("preset-cabecera").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    if ($("cabeceras-custom-box")) $("cabeceras-custom-box").classList.toggle("hidden", btn.dataset.cab !== "clasica");
    updateTypeSample();
    setFichaDirty(true);
  });

  ["f-cab-izq", "f-cab-der"].forEach((id) => {
    $(id)?.addEventListener("change", () => {
      const txtId = id === "f-cab-izq" ? "f-cab-txt-izq" : "f-cab-txt-der";
      $(txtId)?.classList.toggle("hidden", $(id).value !== "personalizado");
      updateTypeSample();
      setFichaDirty(true);
    });
  });
  ["f-cab-txt-izq", "f-cab-txt-der", "f-otros-libros"].forEach((id) => {
    $(id)?.addEventListener("input", () => { updateTypeSample(); setFichaDirty(true); });
  });
  ["preset-cab-estilo", "preset-folio", "preset-salto-cap", "preset-esp-par"].forEach((id) => {
    $(id)?.addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn");
      if (!btn) return;
      $(id).querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      updateTypeSample();
      setFichaDirty(true);
    });
  });

  $("f-capitular").addEventListener("change", () => { updateTypeSample(); setFichaDirty(true); });

  $("f-portada-input").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file || !state.slug) return;
    try {
      const buf = await file.arrayBuffer();
      const res = await api(`/api/libros/${state.slug}/portada?filename=${encodeURIComponent(file.name)}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: buf,
      });
      state.ficha.portada = res.portada;
      $("f-portada-preview").classList.remove("hidden");
      $("f-portada-empty").classList.add("hidden");
      $("f-portada-name").textContent = res.portada;
      resolveImageUrl(state.slug, res.portada).then((u) => { if (u) $("f-portada-img").src = u; });
      showToast(`Portada EPUB guardada: ${res.portada}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  let kdpRecommendedInterior = "2.2cm";
  function parseCm(val) {
    const s = String(val || "").trim().toLowerCase();
    const num = parseFloat(s);
    if (!Number.isFinite(num)) return null;
    if (s.endsWith("in")) return num * 2.54;
    if (s.endsWith("mm")) return num / 10;
    return num; // cm
  }

  function updateKdpGutterHint() {
    const pages = parseInt($("f-paginas").value, 10);
    const box = $("kdp-gutter-hint");
    if (!pages || pages < 24) {
      box.classList.add("hidden");
      return;
    }
    let minCm = 0.95, recCm = 1.8;
    if (pages > 700) { minCm = 2.22; recCm = 2.6; }
    else if (pages > 500) { minCm = 1.91; recCm = 2.4; }
    else if (pages > 300) { minCm = 1.59; recCm = 2.2; }
    else if (pages > 150) { minCm = 1.27; recCm = 2.0; }

    kdpRecommendedInterior = `${recCm.toFixed(1)}cm`;
    const spineCream = (pages * 0.0635).toFixed(1);
    const curCm = parseCm($("f-m-int").value);
    const tooSmall = curCm !== null && curCm < minCm;
    box.classList.remove("hidden");
    box.classList.toggle("warn", tooSmall);
    $("kdp-gutter-text").textContent = tooSmall
      ? `Aviso KDP (${pages} págs.): el margen interior actual es menor al mínimo (${minCm} cm). Lomo aprox. ${spineCream} mm · Recomendado: ${kdpRecommendedInterior}.`
      : `KDP (${pages} págs.): lomo aprox. ${spineCream} mm (papel crema) · margen interior mín. ${minCm} cm (recomendado ${kdpRecommendedInterior}).`;
    $("btn-apply-gutter").classList.toggle("hidden", !tooSmall && curCm !== null && Math.abs(curCm - recCm) < 0.05);
  }

  $("btn-apply-gutter").addEventListener("click", () => {
    $("f-m-int").value = kdpRecommendedInterior;
    $("preset-margenes").querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b.dataset.m === "manual"));
    $("manual-margenes").classList.remove("hidden");
    updateKdpGutterHint();
    setFichaDirty(true);
  });

  $("preset-capitulo").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (!btn) return;
    $("preset-capitulo").querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b === btn));
    updateTypeSample();
    setFichaDirty(true);
  });

  $("preset-sangria").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    $("preset-sangria").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    updateTypeSample();
    setFichaDirty(true);
  });

  let fichaDirty = false;
  function setFichaDirty(dirty) {
    fichaDirty = dirty;
    const hasTitle = Boolean($("f-titulo").value.trim());
    $("btn-save-ficha").disabled = !dirty || !hasTitle;
  }

  function updateTypeSample() {
    const font = $("f-fuente").value || "EB Garamond";
    const size = $("f-tamano").value || "11pt";
    const lead = $("f-interlineado").value || "1.35em";
    const cap = $("preset-capitulo").querySelector(".preset-card.selected")?.dataset.cap || "clasico";
    const sep = $("preset-escena").querySelector(".seg-btn.active")?.dataset.sep || "* * *";
    const cab = $("preset-cabecera").querySelector(".seg-btn.active")?.dataset.cab || "clasica";
    const sangria = $("preset-sangria").querySelector(".seg-btn.active")?.dataset.sangria || "1.2em";
    const capitular = $("f-capitular").checked;

    $("sample-label").textContent = `Vista previa en vivo · ${font} ${size} · ${lead}`;
    const page = $("live-book-page");
    if (page) {
      page.style.fontFamily = `'${font}', 'Newsreader', Georgia, serif`;
      const pt = parseFloat(size) || 11;
      const px = `${Math.max(13, Math.min(20, pt * 1.4))}px`;
      const lh = lead.endsWith("em") ? parseFloat(lead) : 1.45;
      const espPar = $("preset-esp-par")?.querySelector(".seg-btn.active")?.dataset.esppar || "clasico";
      ["sample-text", "sample-text-2", "sample-text-3"].forEach((id) => {
        const el = $(id);
        if (!el) return;
        el.style.fontSize = px;
        el.style.lineHeight = lh;
        el.style.marginBottom = espPar === "moderno" ? "14px" : "6px";
      });
      if ($("sample-text-2")) $("sample-text-2").style.textIndent = sangria;
      const head = $("live-page-header");
      if (head) {
        const cabDer = $("f-cab-der")?.value || "titulo";
        const cStyle = $("preset-cab-estilo")?.querySelector(".seg-btn.active")?.dataset.cstyle || "cursiva";
        let hTxt = "";
        if (cab === "clasica") {
          if (cabDer === "titulo") hTxt = $("f-titulo").value.trim() || "Título de la Novela";
          else if (cabDer === "autor") hTxt = $("f-autor").value.trim() || "Sandra Rein";
          else if (cabDer === "capitulo") hTxt = $("live-chapter-title")?.textContent || "Capítulo 1";
          else if (cabDer === "personalizado") hTxt = $("f-cab-txt-der")?.value.trim() || "Texto personalizado";
        }
        head.textContent = hTxt;
        head.style.fontStyle = cStyle === "versalitas" ? "normal" : "italic";
        head.style.fontVariant = cStyle === "versalitas" ? "small-caps" : "normal";
        head.style.borderBottom = (cStyle === "linea" && hTxt) ? "1px solid #D5CFC4" : "none";
        head.style.paddingBottom = (cStyle === "linea" && hTxt) ? "4px" : "0";
      }
      const chHead = $("live-chapter-head");
      if (chHead) chHead.className = `book-chapter-head ${cap}`;
      if ($("live-chapter-cap")) $("live-chapter-cap").classList.toggle("hidden", !capitular);
      const sepEl = $("live-scene-sep");
      if (sepEl) {
        sepEl.className = `book-scene-sep${sep === "linea" ? " linea" : ""}`;
        sepEl.textContent = sep === "linea" ? "" : sep;
      }
      const foot = $("live-page-footer");
      if (foot) {
        const folio = $("preset-folio")?.querySelector(".seg-btn.active")?.dataset.folio || "centro";
        foot.className = `book-page-footer${(folio === "exterior" || cab === "minimalista") ? " minimalista" : ""}`;
        foot.style.visibility = (cab === "ninguna" || folio === "ninguna" || folio === "cabecera") ? "hidden" : "visible";
      }
    }

    // Actualizar resúmenes de los 3 acordeones
    const fmt = $("preset-formato").querySelector(".preset-card.selected")?.dataset.formato || "manual";
    const fmtTxt = fmt === "manual" ? `${$("f-ancho").value} × ${$("f-alto").value}` : fmtLabel(fmt);
    if ($("acc-fmt-summary")) $("acc-fmt-summary").textContent = `${fmtTxt} · Sangrado ${$("f-sangrado").value || "0mm"} · Lomo ${$("f-m-int").value || "2.2cm"}`;
    if ($("acc-typ-summary")) $("acc-typ-summary").textContent = `${font} ${size} · Capítulo ${cap} · ${sep === "linea" ? "Línea" : sep}`;
    const extras = [$("f-mostrar-creditos").checked ? "Créditos" : "", $("f-dedicatoria").value.trim() ? "Dedicatoria" : "", $("f-epigrafe").value.trim() ? "Epígrafe" : "", $("f-isbn-papel").value.trim() ? "ISBN" : ""].filter(Boolean);
    if ($("acc-meta-summary")) $("acc-meta-summary").textContent = extras.length ? extras.join(" · ") : "Sin preliminares extra";
  }

  $("preset-formato").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (!btn) return;
    $("preset-formato").querySelectorAll(".preset-card").forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");
    if (btn.dataset.formato === "manual") {
      $("manual-formato").classList.remove("hidden");
    } else {
      $("manual-formato").classList.add("hidden");
      $("f-ancho").value = btn.dataset.ancho;
      $("f-alto").value = btn.dataset.alto;
    }
  });

  $("preset-sangrado").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (!btn) return;
    $("preset-sangrado").querySelectorAll(".preset-card").forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");
    if (btn.dataset.val === "manual") {
      $("manual-sangrado").classList.remove("hidden");
    } else {
      $("manual-sangrado").classList.add("hidden");
      $("f-sangrado").value = btn.dataset.val;
    }
  });

  $("preset-margenes").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (!btn) return;
    $("preset-margenes").querySelectorAll(".preset-card").forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");
    if (btn.dataset.m === "manual") {
      $("manual-margenes").classList.remove("hidden");
    } else {
      $("manual-margenes").classList.add("hidden");
      const [mi, me, ms, mf] = btn.dataset.m.split(",");
      $("f-m-int").value = mi;
      $("f-m-ext").value = me;
      $("f-m-sup").value = ms;
      $("f-m-inf").value = mf;
    }
  });

  $("preset-fuente").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (!btn) return;
    $("preset-fuente").querySelectorAll(".preset-card").forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");
    if (btn.dataset.font === "manual") {
      $("manual-fuente").classList.remove("hidden");
    } else {
      $("manual-fuente").classList.add("hidden");
      $("f-fuente").value = btn.dataset.font;
      $("f-tamano").value = btn.dataset.size;
      $("f-interlineado").value = btn.dataset.lead;
      updateTypeSample();
    }
  });

  ["f-fuente", "f-tamano", "f-interlineado"].forEach((id) => $(id).addEventListener("input", () => { updateTypeSample(); setFichaDirty(true); }));
  ["f-titulo", "f-subtitulo", "f-autor", "f-idioma", "f-editorial", "f-isbn-papel", "f-isbn-ebook", "f-fecha", "f-paginas", "f-ancho", "f-alto", "f-sangrado", "f-m-int", "f-m-ext", "f-m-sup", "f-m-inf", "f-dedicatoria", "f-epigrafe", "f-agradecimientos", "f-biografia"].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener("input", () => {
      if (id === "f-titulo" && $("ficha-heading")) $("ficha-heading").textContent = el.value || state.slug;
      if (id === "f-paginas" || id === "f-m-int") updateKdpGutterHint();
      setFichaDirty(true);
    });
  });
  $("f-mostrar-creditos").addEventListener("change", () => setFichaDirty(true));
  ["preset-formato", "preset-sangrado", "preset-margenes", "preset-fuente"].forEach((id) => {
    $(id).addEventListener("click", (e) => {
      if (e.target.closest(".preset-card")) {
        if (id === "preset-margenes") updateKdpGutterHint();
        setFichaDirty(true);
      }
    });
  });

  $("btn-save-ficha").addEventListener("click", async () => {
    const selFmt = $("preset-formato").querySelector(".preset-card.selected")?.dataset.formato || "manual";
    const ancho = $("f-ancho").value.trim() || "6in";
    const alto = $("f-alto").value.trim() || "9in";
    const ficha = {
      ...state.ficha,
      titulo: $("f-titulo").value.trim(),
      subtitulo: $("f-subtitulo").value.trim(),
      autor: $("f-autor").value.trim() || "Sandra Rein",
      idioma: $("f-idioma").value || "es",
      editorial: $("f-editorial").value.trim(),
      isbn_papel: $("f-isbn-papel").value.trim(),
      isbn_ebook: $("f-isbn-ebook").value.trim(),
      fecha_publicacion: $("f-fecha").value.trim(),
      paginas_estimadas: $("f-paginas").value.trim(),
      formato: selFmt === "manual" ? `${ancho}x${alto}` : selFmt,
      ancho,
      alto,
      sangrado: $("f-sangrado").value.trim() || "0mm",
      margen_interior: $("f-m-int").value.trim() || "2.2cm",
      margen_exterior: $("f-m-ext").value.trim() || "1.8cm",
      margen_superior: $("f-m-sup").value.trim() || "2.0cm",
      margen_inferior: $("f-m-inf").value.trim() || "2.2cm",
      fuente_cuerpo: $("f-fuente").value.trim() || "EB Garamond",
      tamano_cuerpo: $("f-tamano").value.trim() || "11pt",
      interlineado: $("f-interlineado").value.trim() || "1.35em",
      sangria: $("preset-sangria").querySelector(".seg-btn.active")?.dataset.sangria || "1.2em",
      estilo_capitulo: $("preset-capitulo").querySelector(".preset-card.selected")?.dataset.cap || "clasico",
      separador_escena: $("preset-escena").querySelector(".seg-btn.active")?.dataset.sep || "* * *",
      estilo_cabecera: $("preset-cabecera").querySelector(".seg-btn.active")?.dataset.cab || "clasica",
      cabecera_izq: $("f-cab-izq")?.value || "autor",
      cabecera_der: $("f-cab-der")?.value || "titulo",
      cabecera_texto_izq: $("f-cab-txt-izq")?.value.trim() || "",
      cabecera_texto_der: $("f-cab-txt-der")?.value.trim() || "",
      cabecera_estilo: $("preset-cab-estilo")?.querySelector(".seg-btn.active")?.dataset.cstyle || "cursiva",
      posicion_folio: $("preset-folio")?.querySelector(".seg-btn.active")?.dataset.folio || "centro",
      salto_capitulo: $("preset-salto-cap")?.querySelector(".seg-btn.active")?.dataset.salto || "impar",
      espacio_parrafos: $("preset-esp-par")?.querySelector(".seg-btn.active")?.dataset.esppar || "clasico",
      capitular: $("f-capitular").checked,
      tema_editorial: $("preset-tema").querySelector(".preset-card.selected")?.dataset.tema || "",
      fuente_titulos: $("f-fuente").value.trim() || "EB Garamond",
      mostrar_creditos: $("f-mostrar-creditos").checked,
      dedicatoria: $("f-dedicatoria").value.trim(),
      epigrafe: $("f-epigrafe").value.trim(),
      agradecimientos: $("f-agradecimientos").value.trim(),
      otros_libros: $("f-otros-libros")?.value.trim() || "",
      biografia_autor: $("f-biografia").value.trim(),
    };
    const saveBtn = $("btn-save-ficha");
    const prevTxt = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = "Guardando...";
    try {
      const res = await api(`/api/libros/${state.slug}/ficha`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ficha }),
      });
      if (res.main_typ_sincronizado && isTauri()) {
        saveBtn.textContent = "Actualizando PDF...";
        const comp = await tauriInvoke("compile_book_cmd", { slug: state.slug, target: "pdf" });
        if (comp && comp.pdf_ok === false) {
          showToast(`Diseño guardado, pero falló el PDF: ${(comp.logs || []).join(" · ")}`, true);
        } else {
          showToast("Diseño guardado y PDF actualizado ✓");
        }
      } else {
        showToast(res.main_typ_sincronizado ? "Diseño guardado y sincronizado con main.typ" : "Diseño guardado en libro.yaml");
      }
      await loadBooks(state.slug);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      saveBtn.textContent = prevTxt;
    }
  });

  // ---- FASE 01: Manuscrito y Capítulos ----
  let msDirty = false;
  function setMsDirty(dirty) {
    msDirty = dirty;
    const btn = $("btn-save-manuscrito");
    if (btn) btn.disabled = !dirty;
  }

  function renderManuscriptOutline(text) {
    const words = (text || "").trim() ? (text.trim().split(/\s+/).length) : 0;
    const pages = Math.max(0, Math.round(words / 280));
    const lines = (text || "").split(/\r?\n/);
    const chapters = [];
    let offset = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^#\s+/.test(line)) {
        chapters.push({ title: line.replace(/^#\s+/, "").trim() || "(Sin título)", lineIdx: i, offset, words: 0 });
      } else if (chapters.length > 0 && line.trim()) {
        chapters[chapters.length - 1].words += line.trim().split(/\s+/).length;
      }
      offset += line.length + 1;
    }

    if ($("ms-stat-words")) $("ms-stat-words").textContent = words.toLocaleString("es-ES");
    if ($("ms-stat-chapters")) $("ms-stat-chapters").textContent = String(chapters.length);
    if ($("ms-stat-pages")) $("ms-stat-pages").textContent = pages ? `~${pages}` : "0";

    const alerts = [];
    if (words > 0 && chapters.length === 0) {
      alerts.push("No se detectaron capítulos con «# ». Si en Word usaste negrita en vez de Título 1, añade «# » delante de cada capítulo.");
    } else {
      const shortCh = chapters.filter((c) => c.words > 0 && c.words < 250);
      if (shortCh.length) alerts.push(`${shortCh.length} capítulo(s) muy corto(s) (< 250 palabras): revisa si hay saltos sueltos.`);
      const longCh = chapters.filter((c) => c.words > 6500);
      if (longCh.length) alerts.push(`${longCh.length} capítulo(s) muy largo(s) (> 6.500 palabras).`);
    }
    const alertsBox = $("ms-alerts");
    if (alertsBox) {
      alertsBox.classList.toggle("hidden", alerts.length === 0);
      alertsBox.innerHTML = alerts.map((a) => `<div class="ms-alert-item">${escapeHtml(a)}</div>`).join("");
    }

    const list = $("ms-chapter-list");
    if (list) {
      if (!chapters.length) {
        list.innerHTML = `<div class="mono-meta" style="padding:12px">Sin capítulos detectados todavía.</div>`;
      } else {
        list.innerHTML = chapters.map((c, idx) => `
          <button type="button" class="ms-ch-btn" data-offset="${c.offset}" title="${escapeHtml(c.title)}">
            <span class="ms-ch-title">${idx + 1}. ${escapeHtml(c.title)}</span>
            <span class="ms-ch-meta">${c.words.toLocaleString("es-ES")} pal.</span>
          </button>
        `).join("");
        list.querySelectorAll(".ms-ch-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            const ed = $("manuscrito-editor");
            const pos = parseInt(btn.dataset.offset, 10) || 0;
            ed.focus();
            ed.setSelectionRange(pos, pos);
            const approxLines = ed.value.slice(0, pos).split("\n").length;
            ed.scrollTop = Math.max(0, (approxLines - 3) * 26);
          });
        });
      }
    }
  }

  async function loadIngesta() {
    const data = await api(`/api/libros/${state.slug}/ingesta`);
    const ul = $("docx-list");
    const hasDocx = data.docx_files.length > 0;
    ul.innerHTML = hasDocx
      ? data.docx_files.map((f) => `<li>${escapeHtml(f)}</li>`).join("")
      : `<li style="color:var(--muted)">Ningún original todavía</li>`;
    $("btn-import-docx").disabled = !hasDocx;

    const { ficha } = await api(`/api/libros/${state.slug}/ficha`);
    state.ficha = ficha;
    $("drive-url-input").value = ficha.drive_url || "";
    const hasUrl = Boolean($("drive-url-input").value.trim());
    $("btn-import-gdocs").disabled = !hasUrl;
    $("drive-help-box").classList.add("hidden");
    $("drive-status").textContent = ficha.drive_url
      ? "Enlace guardado. Pulsa «Traer desde Google Docs» para actualizar."
      : "";

    const content = data.contenido || "";
    const hasText = Boolean(content.trim());
    $("ms-empty-drop").classList.toggle("hidden", hasText);
    $("ms-workspace").classList.toggle("hidden", !hasText);
    $("manuscrito-editor").value = content;
    setMsDirty(false);
    $("ingesta-stats").textContent = data.imagenes.length ? `${data.imagenes.length} imágenes` : "";
    renderManuscriptOutline(content);
  }

  $("btn-toggle-gdocs").addEventListener("click", () => {
    $("gdocs-bar").classList.toggle("hidden");
    if (!$("gdocs-bar").classList.contains("hidden")) $("drive-url-input").focus();
  });

  $("manuscrito-editor").addEventListener("input", (e) => {
    setMsDirty(true);
    renderManuscriptOutline(e.target.value);
    if (!$("ms-find-bar").classList.contains("hidden")) computeMsFindMatches(false);
  });

  // Buscador en el editor limpio (Ctrl+F / Cmd+F)
  let msFindMatches = [];
  let msFindIdx = -1;

  function computeMsFindMatches(jumpToFirst = true) {
    const q = ($("ms-find-input").value || "").trim().toLowerCase();
    const hay = ($("manuscrito-editor").value || "").toLowerCase();
    msFindMatches = [];
    if (q) {
      let start = 0;
      while (true) {
        const idx = hay.indexOf(q, start);
        if (idx === -1) break;
        msFindMatches.push({ pos: idx, len: q.length });
        start = idx + Math.max(1, q.length);
      }
    }
    if (!msFindMatches.length) {
      msFindIdx = -1;
      $("ms-find-count").textContent = q ? "0 / 0" : "";
      return;
    }
    if (jumpToFirst || msFindIdx < 0 || msFindIdx >= msFindMatches.length) msFindIdx = 0;
    selectMsFindMatch(msFindIdx, false);
  }

  function selectMsFindMatch(idx, focusEditor = true) {
    if (!msFindMatches.length) return;
    msFindIdx = (idx + msFindMatches.length) % msFindMatches.length;
    const m = msFindMatches[msFindIdx];
    const ed = $("manuscrito-editor");
    $("ms-find-count").textContent = `${msFindIdx + 1} / ${msFindMatches.length}`;
    ed.setSelectionRange(m.pos, m.pos + m.len);
    const ratio = m.pos / Math.max(1, ed.value.length);
    ed.scrollTop = Math.max(0, Math.round(ratio * ed.scrollHeight - ed.clientHeight * 0.35));
    if (focusEditor) ed.focus();
  }

  function openMsFindBar() {
    $("ms-find-bar").classList.remove("hidden");
    const ed = $("manuscrito-editor");
    const sel = ed.value.slice(ed.selectionStart, ed.selectionEnd).trim();
    if (sel && sel.length < 80 && !sel.includes("\n")) $("ms-find-input").value = sel;
    $("ms-find-input").focus();
    $("ms-find-input").select();
    computeMsFindMatches(true);
  }

  $("btn-ms-find-open").addEventListener("click", openMsFindBar);
  $("btn-ms-find-close").addEventListener("click", () => {
    $("ms-find-bar").classList.add("hidden");
    $("manuscrito-editor").focus();
  });
  $("ms-find-input").addEventListener("input", () => computeMsFindMatches(true));
  $("btn-ms-find-next").addEventListener("click", () => selectMsFindMatch(msFindIdx + 1, true));
  $("btn-ms-find-prev").addEventListener("click", () => selectMsFindMatch(msFindIdx - 1, true));
  $("ms-find-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!msFindMatches.length) computeMsFindMatches(true);
      selectMsFindMatch(e.shiftKey ? msFindIdx - 1 : msFindIdx, true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      $("ms-find-bar").classList.add("hidden");
      $("manuscrito-editor").focus();
    }
  });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && state.phase === "ingesta") {
      e.preventDefault();
      openMsFindBar();
    }
  });

  $("btn-save-manuscrito").addEventListener("click", async () => {
    if (!state.slug) return;
    try {
      const res = await api(`/api/libros/${state.slug}/manuscrito`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contenido: $("manuscrito-editor").value }),
      });
      setMsDirty(false);
      showToast(`Manuscrito guardado (${res.capitulos} capítulos · ${res.palabras.toLocaleString("es-ES")} palabras)`);
      await loadBooks(state.slug);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $("drive-url-input").addEventListener("input", (e) => {
    const hasUrl = Boolean(e.target.value.trim());
    $("btn-import-gdocs").disabled = !hasUrl;
    $("drive-help-box").classList.add("hidden");
  });

  $("btn-import-gdocs").addEventListener("click", async () => {
    const url = $("drive-url-input").value.trim();
    if (!url || !state.slug) return;
    const btn = $("btn-import-gdocs");
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Descargando...";
    $("drive-help-box").classList.add("hidden");
    $("drive-status").textContent = "Descargando desde Google Docs e importando tu novela...";
    try {
      const data = await api(`/api/libros/${state.slug}/importar-gdocs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      if (data && data.ok === false) {
        if (data.needs_permission) {
          $("drive-status").textContent = data.error || "El documento es privado.";
          $("drive-open-link").href = data.doc_url || url;
          $("drive-help-box").classList.remove("hidden");
          return;
        }
        throw new Error(data.error || "No se pudo importar desde Google Docs.");
      }
      $("drive-status").textContent = `Importado ${data.filename}: ${data.capitulos} capítulos, ${data.imagenes.length} imágenes.`;
      showToast(`Traído de Google Docs: ${data.capitulos} capítulos`);
      await loadBooks(state.slug);
    } catch (err) {
      $("drive-status").textContent = err.message;
      showToast(err.message, true);
    } finally {
      btn.disabled = !$("drive-url-input").value.trim();
      btn.textContent = prev;
    }
  });

  const ALLOWED_MANUSCRIPT_EXTS = [".docx", ".odt", ".rtf", ".md", ".txt", ".epub"];
  async function uploadDocxFile(file) {
    const lower = (file?.name || "").toLowerCase();
    if (!file || !ALLOWED_MANUSCRIPT_EXTS.some((ext) => lower.endsWith(ext))) {
      showToast("Formato no soportado. Usa .docx, .odt, .rtf, .md, .txt o .epub", true);
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      await api(`/api/libros/${state.slug}/subir-docx?filename=${encodeURIComponent(file.name)}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: buf,
      });
      showToast(`Subido ${file.name} — importando y sincronizando maquetación...`);
      const res = await api(`/api/libros/${state.slug}/importar`, { method: "POST" });
      await api(`/api/libros/${state.slug}/regenerar-typ`, { method: "POST" }).catch(() => {});
      showToast(`Listo: ${res.capitulos} capítulos y ${res.imagenes.length} imágenes importadas (maquetación sincronizada)`);
      await loadBooks(state.slug);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  $("docx-input").addEventListener("change", (e) => uploadDocxFile(e.target.files[0]));
  const dz = $("dropzone");
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    uploadDocxFile(e.dataTransfer.files[0]);
  });

  $("btn-import-docx").addEventListener("click", async () => {
    try {
      const res = await api(`/api/libros/${state.slug}/importar`, { method: "POST" });
      await api(`/api/libros/${state.slug}/regenerar-typ`, { method: "POST" }).catch(() => {});
      showToast(`Reimportado y sincronizado: ${res.capitulos} capítulos, ${res.imagenes.length} imágenes`);
      await loadBooks(state.slug);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // ---- FASE 02: Revisión editorial ----
  const REV_PROMPTS = {
    ortotipografia: (slug) => `Haz la revisión ortotipográfica de "${slug}" y guárdala en libros/${slug}/03_revisiones/ortotipografia.md (rayas de diálogo —, comillas «», cursivas y saltos de escena), sin modificar 02_manuscrito/.`,
    ortografia: (slug) => `Haz la revisión de ortografía y erratas de "${slug}" y guárdala en libros/${slug}/03_revisiones/ortografia.md (tildes, concordancia y puntuación), sin modificar 02_manuscrito/.`,
    referencias: (slug) => `Revisa referencias y nombres propios en "${slug}" (personajes reales/famosos, lugares/topónimos y fechas) y guarda el informe en libros/${slug}/03_revisiones/referencias.md, sin modificar 02_manuscrito/.`,
    estilo: (slug) => `Haz una revisión de estilo de "${slug}" (ritmo, repeticiones y sugerencias de redacción) y guárdala en libros/${slug}/03_revisiones/estilo.md, sin modificar 02_manuscrito/.`,
  };
  let revFilter = "pending"; // "pending" | "all" | "approved" | "applied"

  function renderRevRing(doneCount) {
    const el = $("chk-revision");
    if (!el) return;
    const total = 4;
    const r = 6, cx = 8, cy = 8;
    const paths = [];
    for (let i = 0; i < total; i++) {
      const a0 = (i * 90 - 90 + 6) * Math.PI / 180;
      const a1 = ((i + 1) * 90 - 90 - 6) * Math.PI / 180;
      const x0 = (cx + r * Math.cos(a0)).toFixed(2);
      const y0 = (cy + r * Math.sin(a0)).toFixed(2);
      const x1 = (cx + r * Math.cos(a1)).toFixed(2);
      const y1 = (cy + r * Math.sin(a1)).toFixed(2);
      const stroke = i < doneCount ? "var(--accent)" : "var(--hairline)";
      paths.push(`<path d="M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="butt"/>`);
    }
    el.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">${paths.join("")}</svg>`;
    el.title = `${doneCount} de 4 revisiones generadas`;
  }

  function updateRevTabCounts() {
    let doneCount = 0;
    let readyToApply = 0;
    for (const k of Object.keys(state.revisiones)) {
      const list = state.revisiones[k] || [];
      const active = list.filter((i) => !i.descartada);
      const pending = active.filter((i) => !i.aplicada).length;
      readyToApply += active.filter((i) => i.aprobado && !i.aplicada).length;
      if (list.length > 0) doneCount++;
      $(`cnt-${k}`).textContent = list.length ? `${pending} pend.` : "0";
    }
    renderRevRing(doneCount);
    const applyBtn = $("btn-apply-rev");
    if (applyBtn) {
      applyBtn.disabled = readyToApply === 0;
      applyBtn.textContent = readyToApply > 5
        ? `Aplicar 5 siguientes (${readyToApply} pend.)`
        : (readyToApply > 0 ? `Aplicar aprobadas (${readyToApply})` : "Aplicar aprobadas");
    }
    const allBtn = $("btn-rev-all");
    if (allBtn) {
      const missing = Object.keys(state.revisiones).filter((k) => !(state.revisiones[k] || []).length).length;
      allBtn.querySelector("span").textContent = missing > 0
        ? `Analizar libro completo (${missing} ${missing === 1 ? "pendiente" : "pendientes"})`
        : "Reanalizar libro completo";
    }
  }

  async function autoSaveRevisiones() {
    const aprobados = {};
    const descartadas = [];
    for (const list of Object.values(state.revisiones)) {
      for (const it of list) {
        aprobados[it.id] = Boolean(it.aprobado);
        if (it.descartada) descartadas.push(it.id);
      }
    }
    await api(`/api/libros/${state.slug}/revisiones`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aprobados, descartadas }),
    });
  }

  async function loadRevisiones() {
    const { revisiones } = await api(`/api/libros/${state.slug}/revisiones`);
    state.revisiones = revisiones;
    updateRevTabCounts();
    renderRevisionTab();
  }

  $("rev-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".rev-cat-card");
    if (!btn) return;
    state.activeRevTab = btn.dataset.rev;
    $("rev-tabs").querySelectorAll(".rev-cat-card").forEach((b) => b.classList.toggle("active", b === btn));
    renderRevisionTab();
  });

  $("btn-rev-all").addEventListener("click", async () => {
    if (!state.slug) return;
    if (!hasActiveAiKey()) {
      showToast("Configura primero tu API key de Gemini o Claude en Ajustes → Inteligencia Artificial", true);
      openSettingsModal("ia");
      return;
    }
    const allTypes = ["ortotipografia", "ortografia", "referencias", "estilo"];
    const missing = allTypes.filter((t) => !(state.revisiones[t] || []).length);
    if (!missing.length) {
      const ok = await askConfirm(
        "Reanalizar libro completo",
        "Ya tienes las 4 revisiones generadas. ¿Quieres volver a analizar el libro completo con la IA y regenerar los 4 informes?",
        "Reanalizar"
      );
      if (!ok) return;
    }
    const toRun = missing.length ? missing : allTypes;
    const btn = $("btn-rev-all");
    btn.disabled = true;
    try {
      for (let i = 0; i < toRun.length; i++) {
        const tipo = toRun[i];
        btn.querySelector("span").textContent = `Analizando ${tipo} (${i + 1}/${toRun.length})...`;
        await api(`/api/libros/${state.slug}/revisiones/${tipo}/generar`, { method: "POST" });
        await loadRevisiones();
      }
      showToast("Análisis completo del libro finalizado ✓");
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      updateRevTabCounts();
    }
  });

  const REV_DESCRIPTIONS = {
    ortotipografia: "Revisa rayas de diálogo (—), incisos, comillas latinas («»), cursivas y saltos de escena.",
    ortografia: "Revisa tildes, concordancia, puntuación y posibles erratas o palabras repetidas.",
    referencias: "Comprueba coherencia de nombres propios, personajes reales, topónimos y fechas.",
    estilo: "Analiza ritmo narrativo, repeticiones léxicas cercanas, muletillas y fluidez.",
  };

  function renderRevisionTab() {
    const descEl = $("rev-tab-desc");
    if (descEl) descEl.textContent = REV_DESCRIPTIONS[state.activeRevTab] || "";
    const items = state.revisiones[state.activeRevTab] || [];
    const approved = items.filter((i) => i.aprobado).length;
    const pending = items.length - approved;
    $("rev-summary").textContent = `${pending} pendientes`;

    const container = $("rev-list");
    if (!items.length) {
      const canUseAi = hasActiveAiKey();
      const providerLabel = state.aiConfig?.provider === "claude" ? "Claude" : "Gemini";
      container.innerHTML = `
        <div class="rev-empty">
          <p>No existe todavía el informe <code>03_revisiones/${state.activeRevTab}.md</code>.</p>
          ${canUseAi
            ? `<p class="body-muted">Pulsa el botón para generar la revisión automática con <strong>${providerLabel}</strong> sin modificar <code>02_manuscrito/</code>.</p>
               <div style="margin-top:12px">
                 <button type="button" id="btn-gen-rev-ai" class="btn btn-vermilion btn-sm">Generar con ${providerLabel}</button>
               </div>`
            : `<div class="help-callout" style="margin-top:12px">
                 <div class="mono-label accent">API de IA no configurada</div>
                 <p class="body-muted" style="margin:6px 0 10px">Para generar revisiones editoriales necesitas configurar una API key de <strong>Gemini</strong> (gratuita) o <strong>Claude</strong> en Ajustes IA.</p>
                 <button type="button" id="btn-open-ai-from-rev" class="btn btn-ink btn-sm">Configurar API ahora</button>
               </div>`}
        </div>`;
      if (canUseAi) {
        $("btn-gen-rev-ai").addEventListener("click", async () => {
          const btn = $("btn-gen-rev-ai");
          btn.disabled = true;
          btn.textContent = "Generando informe...";
          try {
            await api(`/api/libros/${state.slug}/revisiones/${state.activeRevTab}/generar`, { method: "POST" });
            showToast(`Informe ${state.activeRevTab}.md generado`);
            await loadRevisiones();
          } catch (err) {
            showToast(err.message, true);
            btn.disabled = false;
            btn.textContent = `Generar con ${providerLabel}`;
          }
        });
      } else {
        $("btn-open-ai-from-rev").addEventListener("click", () => $("btn-open-ai").click());
      }
      return;
    }
    const appliedCount = items.filter((i) => i.aplicada).length;
    const dismissedCount = items.filter((i) => i.descartada).length;
    const approvedWaitCount = items.filter((i) => i.aprobado && !i.aplicada && !i.descartada).length;
    const pendingAllCount = items.filter((i) => !i.aplicada && !i.descartada).length;
    $("rev-summary").textContent = `${pendingAllCount} pendientes`;

    const filtered = items
      .map((it, idx) => ({ it, idx }))
      .filter(({ it }) => {
        if (revFilter === "all") return true;
        if (revFilter === "pending") return !it.aplicada && !it.descartada;
        if (revFilter === "approved") return it.aprobado && !it.aplicada && !it.descartada;
        if (revFilter === "applied") return it.aplicada;
        if (revFilter === "dismissed") return it.descartada;
        return true;
      });

    const filterBar = `
      <div class="rev-toolbar">
        <div class="seg-group">
          <button type="button" class="seg-btn ${revFilter === "pending" ? "active" : ""}" data-rf="pending">Pendientes (${pendingAllCount})</button>
          <button type="button" class="seg-btn ${revFilter === "approved" ? "active" : ""}" data-rf="approved">Aprobadas (${approvedWaitCount})</button>
          <button type="button" class="seg-btn ${revFilter === "applied" ? "active" : ""}" data-rf="applied">Aplicadas (${appliedCount})</button>
          <button type="button" class="seg-btn ${revFilter === "dismissed" ? "active" : ""}" data-rf="dismissed">Descartadas (${dismissedCount})</button>
          <button type="button" class="seg-btn ${revFilter === "all" ? "active" : ""}" data-rf="all">Todas (${items.length})</button>
        </div>
        ${revFilter === "pending" && filtered.length ? `<button type="button" id="btn-approve-visible" class="btn btn-outline btn-sm">Aprobar todas visibles</button>` : ""}
      </div>`;

    container.innerHTML = filterBar + (filtered.length ? filtered.map(({ it, idx }) => {
      const cardCls = it.aplicada ? "applied" : (it.descartada ? "dismissed" : (it.aprobado ? "approved" : ""));
      return `
      <div class="rev-card ${cardCls}" data-idx="${idx}">
        <div>
          <div class="rev-card-meta">
            <span class="rev-badge">${escapeHtml(it.ubicacion)}</span>
            ${it.aplicada ? `<span class="rev-badge ok">Aplicada</span>` : (it.descartada ? `<span class="rev-badge">Descartada</span>` : (it.aprobado ? `<span class="rev-badge pending">Lista para aplicar</span>` : ""))}
          </div>
          <div class="rev-diff">
            ${it.original ? `<span class="rev-old">${escapeHtml(it.original)}</span> → ` : ""}
            <span class="rev-new">${escapeHtml(it.sugerencia)}</span>
          </div>
          ${it.motivo ? `<div class="rev-rationale">${escapeHtml(it.motivo)}</div>` : ""}
        </div>
        <div class="rev-card-actions">
          ${it.aplicada ? "" : (it.descartada
            ? `<button type="button" class="btn btn-outline btn-sm btn-rev-restore">Restaurar</button>`
            : `<button type="button" class="btn ${it.aprobado ? "btn-vermilion" : "btn-outline"} btn-sm btn-rev-approve">${it.aprobado ? "Aprobada ✓" : "Aprobar"}</button>
               <button type="button" class="btn btn-outline btn-sm btn-rev-jump" title="Ir a este fragmento en 01 Manuscrito">Ir al texto</button>
               <button type="button" class="btn btn-outline btn-sm btn-rev-dismiss" title="Ocultar esta sugerencia">Descartar</button>`)}
        </div>
      </div>`;
    }).join("") : `<div class="rev-empty"><p class="body-muted">No hay sugerencias en este filtro.</p></div>`);

    container.querySelectorAll("[data-rf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        revFilter = btn.dataset.rf;
        renderRevisionTab();
      });
    });

    const appVis = $("btn-approve-visible");
    if (appVis) {
      appVis.addEventListener("click", async () => {
        for (const { it } of filtered) {
          if (!it.aplicada && !it.descartada) it.aprobado = true;
        }
        updateRevTabCounts();
        renderRevisionTab();
        try { await autoSaveRevisiones(); } catch (err) { showToast(err.message, true); }
      });
    }

    container.querySelectorAll(".rev-card").forEach((card) => {
      const idx = Number(card.dataset.idx);
      const btnApp = card.querySelector(".btn-rev-approve");
      if (btnApp) {
        btnApp.addEventListener("click", async () => {
          items[idx].aprobado = !items[idx].aprobado;
          updateRevTabCounts();
          renderRevisionTab();
          try { await autoSaveRevisiones(); } catch (err) { showToast(err.message, true); }
        });
      }
      const btnJump = card.querySelector(".btn-rev-jump");
      if (btnJump) {
        btnJump.addEventListener("click", async () => {
          const item = items[idx];
          state.phase = "ingesta";
          document.querySelectorAll(".phase-item").forEach((b) => b.classList.toggle("active", b.dataset.phase === "ingesta"));
          await loadPhase("ingesta");
          const ed = $("manuscrito-editor");
          if (!ed) return;
          const hay = ed.value || "";
          const rawNeedle = (item.original || "").trim().replace(/^[`"«'"]|[`"»'"]$/g, "").trim();

          const findFlex = (phrase) => {
            if (!phrase) return null;
            const exact = hay.indexOf(phrase);
            if (exact >= 0) return { pos: exact, len: phrase.length };
            const words = phrase.split(/\s+/).filter(Boolean);
            if (!words.length) return null;
            const pat = words
              .map((w) => {
                const esc = w.replace(/^[*_]+|[*_]+$/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                return `\\\\?[*_]*${esc.replace(/^(-|—)/, "\\\\?[-—–]\\s*")}[*_]*`;
              })
              .join("[\\s*_\\\\]+");
            try {
              const m = new RegExp(pat, "i").exec(hay);
              if (m) return { pos: m.index, len: m[0].length };
            } catch {}
            // Fallback por palabras limpias sin guiones ni puntuación inicial
            const coreWords = phrase.replace(/[^\p{L}\p{N}\s]+/gu, " ").trim().split(/\s+/).filter((w) => w.length >= 2);
            if (coreWords.length >= 2) {
              const corePat = coreWords
                .slice(0, 5)
                .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
                .join("[^\\p{L}\\p{N}]+");
              try {
                const m2 = new RegExp(corePat, "iu").exec(hay);
                if (m2) return { pos: m2.index, len: m2[0].length };
              } catch {}
            }
            return null;
          };

          let found = findFlex(rawNeedle);
          if (!found && rawNeedle) {
            const words = rawNeedle.split(/\s+/).filter(Boolean);
            if (words.length > 3) found = findFlex(words.slice(0, 4).join(" "));
            if (!found && words.length > 3) found = findFlex(words.slice(-4).join(" "));
          }

          let fellBackToChapter = false;
          if (!found && item.ubicacion) {
            const loc = item.ubicacion.replace(/^Cap\.?\s*/i, "").trim();
            const pos = hay.toLowerCase().indexOf(loc.toLowerCase());
            if (pos >= 0) {
              found = { pos, len: loc.length };
              fellBackToChapter = true;
            }
          }

          ed.focus();
          if (found) {
            ed.setSelectionRange(found.pos, found.pos + Math.max(found.len, 1));
            const ratio = found.pos / Math.max(1, hay.length);
            ed.scrollTop = Math.max(0, Math.round(ratio * ed.scrollHeight - ed.clientHeight * 0.35));
            showToast(fellBackToChapter
              ? "No coincidió la frase exacta; situado en el inicio del capítulo."
              : "Fragmento exacto seleccionado en 01 Manuscrito");
          } else {
            showToast("No se encontró el fragmento exacto; puedes buscarlo en el editor.", true);
          }
        });
      }
      const btnDis = card.querySelector(".btn-rev-dismiss");
      if (btnDis) {
        btnDis.addEventListener("click", async () => {
          items[idx].descartada = true;
          items[idx].aprobado = false;
          updateRevTabCounts();
          renderRevisionTab();
          try { await autoSaveRevisiones(); } catch (err) { showToast(err.message, true); }
        });
      }
      const btnRes = card.querySelector(".btn-rev-restore");
      if (btnRes) {
        btnRes.addEventListener("click", async () => {
          items[idx].descartada = false;
          updateRevTabCounts();
          renderRevisionTab();
          try { await autoSaveRevisiones(); } catch (err) { showToast(err.message, true); }
        });
      }
    });
  }

  $("btn-apply-rev").addEventListener("click", async () => {
    const btn = $("btn-apply-rev");
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Aplicando...";
    try {
      const res = await api(`/api/libros/${state.slug}/revisiones/aplicar`, { method: "POST" });
      if (res.aplicadas === 0 && res.manuales > 0) {
        showToast(res.motivo_pendientes || "No se pudo aplicar automáticamente porque el fragmento no coincide exactamente en manuscrito.md.", true);
      } else {
        showToast(`Aplicadas ${res.aplicadas} al manuscrito${res.manuales ? ` (${res.manuales} pendientes: ${res.motivo_pendientes || "requieren edición manual"})` : ""}.`);
      }
      await loadRevisiones();
    } catch (err) {
      showToast(err.message, true);
      btn.disabled = false;
      btn.textContent = prev;
    }
  });

  // ---- FASE 03: Maquetación ----
  state.imagenes = [];
  state.secciones = [];
  const insModal = {
    context: "editor", // "editor" | "galeradas"
    selectedName: "",
    posicion: "despues_pagina",
    modo: "lamina",
    ancho: "80%",
    pageNum: 1,
  };

  async function uploadImageFile(file) {
    if (!file || !state.slug) return null;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const fname = ["png", "jpg", "jpeg", "webp", "svg"].includes(ext) ? file.name : `captura-${Date.now()}.png`;
    const buf = await file.arrayBuffer();
    const res = await api(`/api/libros/${state.slug}/imagenes/subir?filename=${encodeURIComponent(fname)}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: buf,
    });
    showToast(`Imagen guardada: ${res.imagen.nombre}`);
    return res.imagen;
  }

  function renderImgGallery(imagenes) {
    state.imagenes = imagenes || [];
    const gal = $("img-gallery");
    if (!state.imagenes.length) {
      gal.innerHTML = `<p class="body-muted">No hay imágenes todavía en <code>02_manuscrito/imagenes/</code>.</p>`;
      return;
    }
    gal.innerHTML = state.imagenes.map((im) => `
      <div class="img-card" data-name="${escapeHtml(im.nombre)}">
        <img data-img-name="${escapeHtml(im.nombre)}" src="" alt="${escapeHtml(im.nombre)}" />
        <div>
          <strong>${escapeHtml(im.nombre)}</strong>
          <div class="mono-meta">${im.ancho_px ? `${im.ancho_px} × ${im.alto_px} px` : "Dimensiones n/d"} · ${(im.bytes / 1024).toFixed(1)} KB</div>
          <div class="mono-meta ${im.apta_300dpi ? "badge-ok" : "badge-warn"}">
            ${im.dpi_estimado == null ? "Formato SVG/otro" : (im.apta_300dpi ? `~${im.dpi_estimado} dpi · Apta para impresión` : `~${im.dpi_estimado} dpi · Revisar resolución (objetivo ≥ 300 dpi)`)}
          </div>
          <div class="img-card-actions">
            <button type="button" class="btn btn-ink btn-sm btn-img-insert">Insertar</button>
            <button type="button" class="btn btn-outline btn-sm btn-img-delete">Borrar</button>
          </div>
        </div>
      </div>
    `).join("");

    gal.querySelectorAll("img[data-img-name]").forEach((imgEl) => {
      resolveImageUrl(state.slug, imgEl.dataset.imgName).then((u) => { if (u) imgEl.src = u; });
    });

    gal.querySelectorAll(".img-card").forEach((card) => {
      const name = card.dataset.name;
      card.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        selectInspectorImage(name);
      });
      card.querySelector(".btn-img-insert").addEventListener("click", () => {
        selectInspectorImage(name);
        if (maqViewMode === "code") openInsertImageModal("editor", name);
        else openInsertImageModal("galeradas", name);
      });
      card.querySelector(".btn-img-delete").addEventListener("click", async () => {
        const ok = await askConfirm("Eliminar imagen", `¿Eliminar "${name}" de 02_manuscrito/imagenes/?`, "Eliminar");
        if (!ok) return;
        try {
          await api(`/api/libros/${state.slug}/imagenes/${encodeURIComponent(name)}`, { method: "DELETE" });
          showToast(`Imagen eliminada: ${name}`);
          await loadMaquetacion();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  let maqPdfDoc = null;
  let maqPdfPage = 1;
  let maqPdfTextCache = new Map();
  let maqViewMode = "preview"; // "preview" | "thumbs" | "code"

  let selectedMaqChapter = null; // { titulo, linea }
  let selectedMaqImage = null;   // nombre
  let inspImgMode = "bloque";
  let inspImgWidth = "85%";

  $("btn-toggle-inspector")?.addEventListener("click", () => {
    $("maq-grid")?.classList.toggle("inspector-closed");
  });

  function selectInspectorChapter(titulo, linea) {
    selectedMaqChapter = linea > 0 ? { titulo, linea } : null;
    if ($("insp-ch-name")) $("insp-ch-name").textContent = selectedMaqChapter ? titulo : "Haz clic en un capítulo a la izquierda";
    ["btn-insp-tighten", "btn-insp-ch-img", "btn-insp-ch-blk"].forEach((id) => {
      if ($(id)) $(id).disabled = !selectedMaqChapter;
    });
  }

  function selectInspectorImage(nombre) {
    selectedMaqImage = nombre || null;
    const box = $("insp-img-box");
    if (!box) return;
    box.classList.toggle("hidden", !selectedMaqImage);
    if (selectedMaqImage) {
      $("insp-img-name").textContent = selectedMaqImage;
      $("insp-img-pie").value = "";
    }
  }

  $("insp-img-size-group")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    inspImgMode = btn.dataset.imode;
    inspImgWidth = btn.dataset.iw;
    $("insp-img-size-group").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
  });

  $("btn-insp-img-apply")?.addEventListener("click", async () => {
    if (!state.slug || !selectedMaqImage || !isTauri()) return;
    const btn = $("btn-insp-img-apply");
    btn.disabled = true;
    try {
      const res = await tauriInvoke("update_image_in_typ_cmd", {
        slug: state.slug,
        nombre: selectedMaqImage,
        modo: inspImgMode === "sangre" ? "lamina" : inspImgMode,
        ancho: inspImgWidth,
        sangre: inspImgMode === "sangre",
        pie: $("insp-img-pie").value.trim(),
      });
      if (res?.compilacion?.pdf_ok === false) {
        showToast(`Error al actualizar imagen: ${(res.compilacion.logs || []).join(" · ")}`, true);
      } else {
        showToast("Imagen actualizada en el PDF ✓");
        await loadBooks(state.slug);
      }
    } catch (err) {
      showToast(String(err), true);
    } finally {
      btn.disabled = false;
    }
  });

  $("btn-insp-img-remove")?.addEventListener("click", async () => {
    if (!state.slug || !selectedMaqImage || !isTauri()) return;
    const ok = await askConfirm("Quitar imagen del libro", `¿Quitar "${selectedMaqImage}" de la maquetación del libro? (El archivo seguirá guardado en tu galería).`, "Quitar");
    if (!ok) return;
    const btn = $("btn-insp-img-remove");
    btn.disabled = true;
    try {
      await tauriInvoke("remove_line_from_typ_cmd", { slug: state.slug, linea: null, nombreImagen: selectedMaqImage });
      showToast("Imagen quitada del libro y PDF actualizado ✓");
      selectInspectorImage(null);
      await loadBooks(state.slug);
    } catch (err) {
      showToast(String(err), true);
    } finally {
      btn.disabled = false;
    }
  });

  $("btn-insp-tighten")?.addEventListener("click", async () => {
    if (!state.slug || !selectedMaqChapter || !isTauri()) return;
    const btn = $("btn-insp-tighten");
    btn.disabled = true;
    try {
      const res = await tauriInvoke("tighten_chapter_cmd", { slug: state.slug, lineaSeccion: selectedMaqChapter.linea });
      showToast(res.activado ? "Capítulo ajustado para absorber líneas sueltas ✓" : "Ajuste de capítulo restaurado a normal ✓");
      await loadBooks(state.slug);
    } catch (err) {
      showToast(String(err), true);
    } finally {
      btn.disabled = false;
    }
  });

  $("btn-insp-ch-img")?.addEventListener("click", async () => {
    if (!selectedMaqChapter) return;
    await openInsertImageModal("galeradas");
    insModal.posicion = "tras_seccion";
    $("ins-pos-grid").querySelectorAll(".preset-card").forEach((c) => c.classList.toggle("selected", c.dataset.pos === "tras_seccion"));
    $("ins-section-row").classList.remove("hidden");
    $("ins-section-select").value = String(selectedMaqChapter.linea);
  });

  $("btn-insp-ch-blk")?.addEventListener("click", async () => {
    await openBlockModal();
    if (selectedMaqChapter) $("blk-section-select").value = String(selectedMaqChapter.linea);
  });

  function populateInspectorParagraphs() {
    const sel = $("insp-para-select");
    if (!sel) return;
    const raw = ($("main-typ-editor")?.value || "");
    const lines = raw.split(/\r?\n/);
    let start = 0;
    let end = lines.length;
    if (selectedMaqChapter && selectedMaqChapter.linea > 0) {
      start = selectedMaqChapter.linea;
      for (let i = start; i < lines.length; i++) {
        if (lines[i].trimStart().startsWith("= ")) { end = i; break; }
      }
    }
    const paras = [];
    for (let i = start; i < end; i++) {
      const t = lines[i].trim();
      if (!t || t.startsWith("#") || t.startsWith("=") || t.startsWith("//") || t === "]") continue;
      if (t.length < 18) continue;
      const preview = t.length > 56 ? `${t.slice(0, 56)}…` : t;
      paras.push({ preview, anchor: t.slice(0, 120) });
      if (paras.length >= 40) break;
    }
    sel.innerHTML = paras.length
      ? paras.map((p, idx) => `<option value="${escapeHtml(p.anchor)}">${idx + 1}. ${escapeHtml(p.preview)}</option>`).join("")
      : `<option value="">(Selecciona un capítulo primero)</option>`;
  }

  $("insp-page-pos")?.addEventListener("change", () => {
    const isPara = $("insp-page-pos").value === "tras_parrafo";
    $("insp-para-select")?.classList.toggle("hidden", !isPara);
    if (isPara) populateInspectorParagraphs();
  });

  $("maq-inspector")?.addEventListener("click", async (e) => {
    const qBlk = e.target.closest("[data-quick-blk]");
    if (qBlk) {
      blkType = qBlk.dataset.quickBlk;
      await openBlockModal();
      if (selectedMaqChapter) $("blk-section-select").value = String(selectedMaqChapter.linea);
      return;
    }
    const qSnip = e.target.closest("[data-quick-snip]");
    if (qSnip && state.slug && isTauri()) {
      const snip = qSnip.dataset.quickSnip;
      let pos = $("insp-page-pos")?.value || "despues_pagina";
      let ancla = null;
      if (pos === "tras_parrafo") {
        ancla = $("insp-para-select")?.value || null;
        pos = "despues_pagina";
      } else if (pos === "despues_pagina" || pos === "antes_pagina") {
        ancla = await extractPdfPageText(maqPdfPage || 1);
      }
      try {
        await tauriInvoke("insert_block_cmd", {
          slug: state.slug,
          snippet: snip,
          lineaSeccion: selectedMaqChapter ? selectedMaqChapter.linea : null,
          epubSnippet: null,
          posicion: pos,
          anclaTexto: ancla,
        });
        showToast("Ajuste de página aplicado y PDF actualizado ✓");
        await loadBooks(state.slug);
      } catch (err) {
        showToast(String(err), true);
      }
    }
  });

  $("maq-side-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    const tab = btn.dataset.mside;
    $("maq-side-tabs").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    $("maq-panel-chapters").classList.toggle("hidden", tab !== "chapters");
    $("maq-panel-imgs").classList.toggle("hidden", tab !== "imgs");
  });

  function setMaqViewMode(mode) {
    maqViewMode = mode;
    $("maq-mode-tabs").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.maqTab === mode));
    const isCode = mode === "code";
    const isThumbs = mode === "thumbs";
    const isEpub = mode === "epub";
    $("maq-preview-pane").classList.toggle("hidden", isCode || isThumbs || isEpub);
    $("maq-thumbs-pane").classList.toggle("hidden", !isThumbs);
    $("maq-preview-nav").classList.toggle("hidden", isCode || isThumbs || isEpub);
    $("main-typ-editor").classList.toggle("hidden", !isCode);
    $("quick-typ-bar").classList.toggle("hidden", !isCode);
    $("btn-save-typ").classList.toggle("hidden", !isCode);
    if ($("maq-epub-pane")) $("maq-epub-pane").classList.toggle("hidden", !isEpub);
    if (isThumbs) renderMaqThumbnails();
    if (isEpub) loadEpubEditor();
  }

  async function loadEpubEditor() {
    if (!state.slug || !isTauri()) return;
    try {
      const data = await tauriInvoke("get_epub_md_cmd", { slug: state.slug });
      $("epub-md-editor").value = data.contenido || "";
      $("epub-mode-badge").textContent = data.personalizado
        ? "Edición independiente (04_maquetacion/epub.md)"
        : "Sincronizado con manuscrito.md (al guardar se personaliza solo el EPUB)";
      $("btn-reset-epub-md").classList.toggle("hidden", !data.personalizado);
    } catch (err) {
      showToast(String(err), true);
    }
  }

  $("btn-save-epub-md").addEventListener("click", async () => {
    if (!state.slug || !isTauri()) return;
    const btn = $("btn-save-epub-md");
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Compilando EPUB...";
    try {
      await tauriInvoke("save_epub_md_cmd", { slug: state.slug, contenido: $("epub-md-editor").value });
      const res = await tauriInvoke("compile_book_cmd", { slug: state.slug, target: "epub" });
      showToast(res.epub_ok ? "Edición digital guardada y EPUB compilado ✓" : (res.logs || []).join(" · "), !res.epub_ok);
      await loadEpubEditor();
    } catch (err) {
      showToast(String(err), true);
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  });

  $("btn-reset-epub-md").addEventListener("click", async () => {
    if (!state.slug || !isTauri()) return;
    const ok = await askConfirm(
      "Volver a sincronizar EPUB",
      "¿Descartar los cambios exclusivos del EPUB y volver a sincronizarlo con manuscrito.md?",
      "Sincronizar"
    );
    if (!ok) return;
    try {
      await tauriInvoke("reset_epub_md_cmd", { slug: state.slug });
      await tauriInvoke("compile_book_cmd", { slug: state.slug, target: "epub" });
      showToast("EPUB vuelto a sincronizar con manuscrito.md");
      await loadEpubEditor();
    } catch (err) {
      showToast(String(err), true);
    }
  });
  $("maq-mode-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (btn) setMaqViewMode(btn.dataset.maqTab);
  });

  async function renderMaqPreviewPage() {
    if (!maqPdfDoc) return;
    const total = maqPdfDoc.numPages;
    maqPdfPage = Math.max(1, Math.min(maqPdfPage, total));
    $("mprev-indicator").textContent = `Pág. ${maqPdfPage} de ${total}`;
    const page = await maqPdfDoc.getPage(maqPdfPage);
    const viewport = page.getViewport({ scale: 1.08 });
    const canvas = $("mprev-canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
  }

  async function renderMaqThumbnails() {
    const grid = $("maq-thumbs-grid");
    if (!grid) return;
    if (!maqPdfDoc) {
      grid.innerHTML = `<div class="body-muted" style="grid-column:1/-1;text-align:center;padding:32px">Pulsa <strong>«Generar PDF y EPUB»</strong> para ver las miniaturas de tus páginas.</div>`;
      return;
    }
    const total = maqPdfDoc.numPages;
    grid.innerHTML = "";
    for (let p = 1; p <= total; p++) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = `maq-thumb-card${p === maqPdfPage ? " active" : ""}`;
      card.innerHTML = `<canvas></canvas><span class="maq-thumb-num">Pág. ${p}</span>`;
      card.addEventListener("click", () => {
        maqPdfPage = p;
        setMaqViewMode("preview");
        renderMaqPreviewPage();
      });
      grid.appendChild(card);
      const canvas = card.querySelector("canvas");
      maqPdfDoc.getPage(p).then((page) => {
        const vp = page.getViewport({ scale: 0.32 });
        canvas.width = vp.width;
        canvas.height = vp.height;
        return page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
      }).catch(() => {});
    }
  }

  async function findPageForChapterTitle(title) {
    if (!maqPdfDoc || !title) return null;
    const needle = title.trim().toLowerCase().replace(/\s+/g, " ");
    const shortNeedle = needle.slice(0, 28);
    for (let p = 1; p <= maqPdfDoc.numPages; p++) {
      let txt = maqPdfTextCache.get(p);
      if (txt === undefined) {
        try {
          const page = await maqPdfDoc.getPage(p);
          const content = await page.getTextContent();
          txt = content.items.map((it) => it.str || "").join(" ").replace(/\s+/g, " ").toLowerCase();
        } catch {
          txt = "";
        }
        maqPdfTextCache.set(p, txt);
      }
      if (txt.includes(needle) || (shortNeedle.length >= 6 && txt.includes(shortNeedle))) {
        return p;
      }
    }
    return null;
  }

  $("btn-mprev-prev").addEventListener("click", () => { if (maqPdfDoc && maqPdfPage > 1) { maqPdfPage--; renderMaqPreviewPage(); } });
  $("btn-mprev-next").addEventListener("click", () => { if (maqPdfDoc && maqPdfPage < maqPdfDoc.numPages) { maqPdfPage++; renderMaqPreviewPage(); } });

  function renderBookStructure(items) {
    const el = $("book-structure-list");
    const chCount = (items || []).filter((i) => i.tipo === "capitulo").length;
    if ($("maq-cnt-chapters")) $("maq-cnt-chapters").textContent = String(chCount);
    if (!items || !items.length) {
      el.innerHTML = `<div class="mono-meta" style="padding:12px">Importa tu manuscrito para ver el índice del libro.</div>`;
      return;
    }
    el.innerHTML = items.map((it, idx) => {
      const cls = it.tipo === "subtitulo" ? "sub" : (it.tipo === "imagen" ? "img" : ((it.tipo === "preliminar" || it.tipo === "final") ? "meta" : ""));
      const action = (it.tipo === "capitulo" || it.tipo === "subtitulo") && it.linea
        ? `<button type="button" class="link-btn mono-label accent btn-struct-ins" data-linea="${it.linea}" title="Insertar imagen en este capítulo">+ Imagen</button>`
        : (it.tipo === "imagen" && it.linea
          ? `<button type="button" class="link-btn mono-label danger-text btn-struct-del" data-linea="${it.linea}" title="Quitar del libro">Quitar</button>`
          : "");
      return `<div class="struct-row ${cls}" data-idx="${idx}" data-linea="${it.linea || ""}" data-titulo="${escapeHtml(it.titulo)}"><span class="struct-row-title">${escapeHtml(it.titulo)}</span>${action}</div>`;
    }).join("");

    el.querySelectorAll(".struct-row").forEach((row) => {
      row.addEventListener("click", async (e) => {
        if (e.target.closest(".btn-struct-ins")) return;
        const titulo = row.dataset.titulo || "";
        const linea = parseInt(row.dataset.linea, 10) || 0;
        el.querySelectorAll(".struct-row").forEach((r) => r.classList.toggle("active", r === row));
        if (linea > 0) selectInspectorChapter(titulo, linea);

        if (maqViewMode === "code" && linea > 0) {
          const ta = $("main-typ-editor");
          const lines = ta.value.split("\n");
          let pos = 0;
          for (let i = 0; i < Math.min(linea - 1, lines.length); i++) pos += lines[i].length + 1;
          ta.focus();
          ta.setSelectionRange(pos, pos + (lines[linea - 1]?.length || 0));
          ta.scrollTop = Math.max(0, (linea - 4) * 20);
          return;
        }
        if (maqPdfDoc && titulo) {
          const foundPage = await findPageForChapterTitle(titulo);
          if (foundPage) {
            maqPdfPage = foundPage;
            setMaqViewMode("preview");
            await renderMaqPreviewPage();
          } else {
            showToast(`No se encontró "${titulo}" en el PDF actual. Pulsa «Generar PDF y EPUB» si acabas de editar.`, true);
          }
        }
      });
    });

    el.querySelectorAll(".btn-struct-del").forEach((b) => {
      b.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!state.slug || !isTauri()) return;
        const ok = await askConfirm("Quitar del libro", "¿Quitar este elemento de la maquetación y actualizar el PDF?", "Quitar");
        if (!ok) return;
        try {
          await tauriInvoke("remove_line_from_typ_cmd", { slug: state.slug, linea: Number(b.dataset.linea), nombreImagen: null });
          showToast("Elemento quitado y PDF actualizado ✓");
          await loadBooks(state.slug);
        } catch (err) {
          showToast(String(err), true);
        }
      });
    });

    el.querySelectorAll(".btn-struct-ins").forEach((b) => {
      b.addEventListener("click", async (e) => {
        e.stopPropagation();
        await openInsertImageModal("galeradas");
        insModal.posicion = "tras_seccion";
        $("ins-pos-grid").querySelectorAll(".preset-card").forEach((c) => c.classList.toggle("selected", c.dataset.pos === "tras_seccion"));
        $("ins-section-row").classList.remove("hidden");
        $("ins-section-select").value = b.dataset.linea;
      });
    });
  }

  async function loadMaquetacion() {
    const data = await api(`/api/libros/${state.slug}/imagenes`);
    if ($("maq-cnt-imgs")) $("maq-cnt-imgs").textContent = String((data.imagenes || []).length);
    renderImgGallery(data.imagenes);
    renderBookStructure(data.estructura || []);
    $("main-typ-editor").value = data.main_typ || "";
    $("btn-save-typ").disabled = true;
    $("typ-stale-banner").classList.toggle("hidden", !data.manuscrito_mas_reciente);
    setMaqViewMode(maqViewMode);

    const book = state.books.find((b) => b.slug === state.slug);
    maqPdfTextCache = new Map();
    if (book && book.tiene_pdf && window.pdfjsLib) {
      try {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
        const src = await getPdfSource(state.slug);
        maqPdfDoc = await window.pdfjsLib.getDocument(src).promise;
        $("mprev-empty").classList.add("hidden");
        $("mprev-canvas").classList.remove("hidden");
        await renderMaqPreviewPage();
        if (maqViewMode === "thumbs") await renderMaqThumbnails();
      } catch {
        maqPdfDoc = null;
        $("mprev-empty").classList.add("hidden");
        $("mprev-empty").classList.remove("hidden");
        $("mprev-canvas").classList.add("hidden");
      }
    } else {
      maqPdfDoc = null;
      $("mprev-empty").classList.remove("hidden");
      $("mprev-canvas").classList.add("hidden");
      $("mprev-indicator").textContent = "Sin PDF";
    }
  }

  async function syncFromManuscript() {
    if (!state.slug) return;
    const ok = await askConfirm(
      "Sincronizar desde manuscrito",
      "Se regenerará main.typ con el texto actual de manuscrito.md y tu diseño (se guarda copia en main.typ.bak) y se actualizará el PDF.",
      "Sincronizar y actualizar"
    );
    if (!ok) return;
    try {
      const res = await api(`/api/libros/${state.slug}/regenerar-typ`, { method: "POST" });
      $("main-typ-editor").value = res.main_typ || "";
      $("btn-save-typ").disabled = true;
      $("typ-stale-banner").classList.add("hidden");
      await handleCompile();
    } catch (err) {
      showToast(err.message, true);
    }
  }
  $("btn-sync-from-md").addEventListener("click", syncFromManuscript);
  $("btn-sync-from-md-top").addEventListener("click", syncFromManuscript);

  $("quick-typ-bar").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-ins]");
    if (!btn) return;
    const ta = $("main-typ-editor");
    const snippet = btn.dataset.ins.replace(/\\n/g, "\n");
    const pos = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? pos;
    ta.value = ta.value.slice(0, pos) + snippet + ta.value.slice(end);
    ta.selectionStart = ta.selectionEnd = pos + snippet.length;
    ta.focus();
    $("btn-save-typ").disabled = false;
  });

  // Subida en Fase 03 (input + drag&drop)
  $("img-upload-input").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      await uploadImageFile(file);
      const data = await api(`/api/libros/${state.slug}/imagenes`);
      renderImgGallery(data.imagenes);
    } catch (err) {
      showToast(err.message, true);
    }
  });
  const imgDz = $("img-dropzone");
  imgDz.addEventListener("dragover", (e) => { e.preventDefault(); imgDz.classList.add("dragover"); });
  imgDz.addEventListener("dragleave", () => imgDz.classList.remove("dragover"));
  imgDz.addEventListener("drop", async (e) => {
    e.preventDefault();
    imgDz.classList.remove("dragover");
    const file = e.dataTransfer.files[0];
    if (!file) return;
    try {
      await uploadImageFile(file);
      const data = await api(`/api/libros/${state.slug}/imagenes`);
      renderImgGallery(data.imagenes);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Pegado de imágenes desde portapapeles (Ctrl+V) en Maquetación o con el modal abierto
  document.addEventListener("paste", async (e) => {
    const modalOpen = !$("modal-insert-image").classList.contains("hidden");
    if (!modalOpen && state.phase !== "maquetacion") return;
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (!file) continue;
        e.preventDefault();
        try {
          const uploaded = await uploadImageFile(file);
          if (uploaded) {
            const data = await api(`/api/libros/${state.slug}/imagenes`);
            renderImgGallery(data.imagenes);
            if (modalOpen) {
              populateInsertImageSelect(uploaded.nombre);
            }
          }
        } catch (err) {
          showToast(err.message, true);
        }
        break;
      }
    }
  });

  function populateInsertImageSelect(selectName = "") {
    const sel = $("ins-img-select");
    if (!state.imagenes.length) {
      sel.innerHTML = `<option value="">— Sube una imagen abajo —</option>`;
      insModal.selectedName = "";
      updateInsertPreview();
      return;
    }
    sel.innerHTML = state.imagenes.map((im) => `<option value="${escapeHtml(im.nombre)}">${escapeHtml(im.nombre)}</option>`).join("");
    insModal.selectedName = selectName && state.imagenes.some((i) => i.nombre === selectName)
      ? selectName
      : state.imagenes[0].nombre;
    sel.value = insModal.selectedName;
    updateInsertPreview();
  }

  function updateInsertPreview() {
    const im = state.imagenes.find((i) => i.nombre === insModal.selectedName);
    const row = $("ins-img-preview-row");
    if (!im) {
      row.classList.add("hidden");
      return;
    }
    row.classList.remove("hidden");
    $("ins-img-thumb").src = "";
    resolveImageUrl(state.slug, im.nombre).then((u) => { if (u) $("ins-img-thumb").src = u; });
    $("ins-img-name").textContent = im.nombre;
    const dims = im.ancho_px ? `${im.ancho_px} × ${im.alto_px} px` : "SVG/n.d.";
    const dpiTxt = im.apta_300dpi === null ? "" : (im.apta_300dpi ? " · Apta 300 dpi" : " · Revisar resolución");
    $("ins-img-meta").textContent = `${dims} · ${(im.bytes / 1024).toFixed(1)} KB${dpiTxt}`;
  }

  async function openInsertImageModal(context, preselectedName = "") {
    insModal.context = context;
    insModal.pageNum = (state.phase === "maquetacion" ? maqPdfPage : state.pdfPage) || 1;
    $("ins-caption").value = "";
    $("ins-status").textContent = "";
    $("ins-sync-epub").checked = true;
    $("ins-full-bleed").checked = false;
    $("ins-bleed-row").classList.toggle("hidden", insModal.modo !== "lamina");

    const imgData = await api(`/api/libros/${state.slug}/imagenes`);
    state.imagenes = imgData.imagenes || [];
    populateInsertImageSelect(preselectedName);

    const isGal = context === "galeradas";
    $("modal-img-kicker").textContent = isGal ? `Galeradas · Página ${insModal.pageNum}` : "Maquetación · En cursor";
    $("modal-img-title").textContent = isGal ? "Insertar imagen en la maquetación" : "Insertar en posición del cursor";
    $("ins-position-wrap").classList.toggle("hidden", !isGal);
    $("ins-epub-wrap").classList.toggle("hidden", !isGal);
    $("btn-ins-submit").textContent = isGal ? "Insertar y compilar" : "Insertar en cursor";
    $("ins-pos-before-lbl").textContent = `Inicio de pág. ${insModal.pageNum}`;
    $("ins-pos-after-lbl").textContent = `Final de pág. ${insModal.pageNum}`;

    if (isGal) {
      const secData = await api(`/api/libros/${state.slug}/secciones`);
      state.secciones = secData.secciones || [];
      const secSel = $("ins-section-select");
      secSel.innerHTML = state.secciones.length
        ? state.secciones.map((s) => `<option value="${s.linea}">${s.nivel === 2 ? "↳ " : ""}${escapeHtml(s.titulo)} (línea ${s.linea})</option>`).join("")
        : `<option value="">No se detectaron capítulos en main.typ</option>`;
      // Reset posición a despues_pagina
      insModal.posicion = "despues_pagina";
      $("ins-pos-grid").querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b.dataset.pos === insModal.posicion));
      $("ins-section-row").classList.add("hidden");
    }

    $("modal-insert-image").classList.remove("hidden");
  }

  $("ins-img-select").addEventListener("change", (e) => {
    insModal.selectedName = e.target.value;
    updateInsertPreview();
  });

  $("ins-img-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const uploaded = await uploadImageFile(file);
      const data = await api(`/api/libros/${state.slug}/imagenes`);
      state.imagenes = data.imagenes || [];
      populateInsertImageSelect(uploaded.nombre);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  const insDrop = $("ins-img-drop");
  insDrop.addEventListener("dragover", (e) => { e.preventDefault(); insDrop.classList.add("dragover"); });
  insDrop.addEventListener("dragleave", () => insDrop.classList.remove("dragover"));
  insDrop.addEventListener("drop", async (e) => {
    e.preventDefault();
    insDrop.classList.remove("dragover");
    const file = e.dataTransfer.files[0];
    if (!file) return;
    try {
      const uploaded = await uploadImageFile(file);
      const data = await api(`/api/libros/${state.slug}/imagenes`);
      state.imagenes = data.imagenes || [];
      populateInsertImageSelect(uploaded.nombre);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $("ins-pos-grid").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (!btn) return;
    insModal.posicion = btn.dataset.pos;
    $("ins-pos-grid").querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b === btn));
    $("ins-section-row").classList.toggle("hidden", insModal.posicion !== "tras_seccion" && insModal.posicion !== "fin_seccion");
  });

  $("ins-mode-grid").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (!btn) return;
    insModal.modo = btn.dataset.mode;
    $("ins-mode-grid").querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b === btn));
    $("ins-width-row").classList.toggle("hidden", insModal.modo !== "bloque");
    $("ins-bleed-row").classList.toggle("hidden", insModal.modo !== "lamina");
  });

  $("ins-width-group").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    insModal.ancho = btn.dataset.w;
    $("ins-width-group").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
  });

  $("btn-ins-cancel").addEventListener("click", () => $("modal-insert-image").classList.add("hidden"));

  async function extractPdfPageText(pageNum) {
    const doc = state.phase === "maquetacion" ? maqPdfDoc : state.pdfDoc;
    if (!doc) return "";
    try {
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      return content.items.map((it) => it.str || "").join(" ").replace(/\s+/g, " ").trim();
    } catch {
      return "";
    }
  }

  $("btn-ins-submit").addEventListener("click", async () => {
    if (!insModal.selectedName) {
      showToast("Selecciona o sube una imagen primero", true);
      return;
    }
    const pie = $("ins-caption").value.trim();
    const sangre = insModal.modo === "lamina" && $("ins-full-bleed").checked;

    if (insModal.context === "editor") {
      const ta = $("main-typ-editor");
      const src = `/libros/${state.slug}/02_manuscrito/imagenes/${insModal.selectedName}`;
      const pieEsc = pie.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
      let snippet = "";
      if (insModal.modo === "bloque") {
        snippet = pie
          ? `#ilustracion("${src}", ancho: ${insModal.ancho}, pie: [${pieEsc}])`
          : `#ilustracion("${src}", ancho: ${insModal.ancho})`;
      } else if (sangre) {
        snippet = `#lamina("${src}", sangre: true)`;
      } else {
        snippet = pie ? `#lamina("${src}", pie: [${pieEsc}])` : `#lamina("${src}")`;
      }
      let val = ta.value;
      const pos = ta.selectionStart ?? val.length;
      const end = ta.selectionEnd ?? pos;
      let nextVal = val.slice(0, pos) + `\n\n${snippet}\n\n` + val.slice(end);
      if (insModal.modo === "bloque") {
        nextVal = nextVal.replace(/(#import\s+"[^"]*novela\.typ"\s*:\s*)([^\n]+)/, (m, pre, list) => {
          const items = list.split(",").map((s) => s.trim()).filter(Boolean);
          if (!items.includes("ilustracion")) items.push("ilustracion");
          return pre + items.join(", ");
        });
      }
      ta.value = nextVal;
      $("btn-save-typ").disabled = false;
      $("modal-insert-image").classList.add("hidden");
      ta.focus();
      showToast("Código insertado en main.typ — pulsa «Guardar cambios» y compila");
      return;
    }

    // Modo Galeradas: localizar en main.typ, insertar y recompilar
    const btn = $("btn-ins-submit");
    btn.disabled = true;
    btn.textContent = "Insertando y compilando...";
    $("ins-status").textContent = "Localizando página y recompilando PDF/EPUB...";
    try {
      const anchor = insModal.posicion === "tras_seccion" ? "" : await extractPdfPageText(insModal.pageNum);
      const secVal = $("ins-section-select").value;
      const data = await api(`/api/libros/${state.slug}/imagenes/insertar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre: insModal.selectedName,
          modo: insModal.modo,
          ancho: insModal.ancho,
          pie,
          sangre,
          posicion: insModal.posicion,
          ancla_texto: anchor,
          linea_seccion: secVal ? Number(secVal) : null,
          sincronizar_epub: $("ins-sync-epub").checked,
          recompilar: true,
        }),
      });
      if (data && data.ok === false) {
        if (data.needs_section) {
          insModal.posicion = "tras_seccion";
          $("ins-pos-grid").querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b.dataset.pos === "tras_seccion"));
          $("ins-section-row").classList.remove("hidden");
          $("ins-status").textContent = data.error;
        } else {
          throw new Error(data.error || "No se pudo insertar la imagen.");
        }
        return;
      }
      $("modal-insert-image").classList.add("hidden");
      showToast(`Imagen insertada (línea ${data.linea})${data.epub_sincronizado ? " + EPUB" : ""} y compilada`);
      await loadBooks(state.slug);
    } catch (err) {
      $("ins-status").textContent = err.message;
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Insertar y compilar";
    }
  });

  $("btn-galeradas-insert-img").addEventListener("click", () => openInsertImageModal("galeradas"));

  $("main-typ-editor").addEventListener("input", () => {
    $("btn-save-typ").disabled = !$("main-typ-editor").value.trim();
  });

  $("btn-save-typ").addEventListener("click", async () => {
    const btn = $("btn-save-typ");
    btn.disabled = true;
    try {
      await api(`/api/libros/${state.slug}/main-typ`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contenido: $("main-typ-editor").value }),
      });
      await handleCompile();
    } catch (err) {
      showToast(err.message, true);
      btn.disabled = false;
    }
  });

  // ---- FASE 04: Galeradas PDF / EPUB ----
  let notesDirty = false;
  function setNotesDirty(dirty) {
    notesDirty = dirty;
    $("btn-save-notes").disabled = !dirty;
  }

  async function loadPreflight() {
    if (!state.slug) return;
    try {
      const data = await api(`/api/libros/${state.slug}/preflight`);
      const checksEl = $("preflight-checks");
      const icons = { ok: "✓", warn: "!", error: "✕" };
      checksEl.innerHTML = (data.checks || []).map((c) => `
        <div class="pf-item ${c.nivel}">
          <div class="pf-title">${icons[c.nivel] || "•"} ${escapeHtml(c.titulo)}</div>
          <div class="pf-detail">${escapeHtml(c.detalle)}</div>
        </div>
      `).join("");

      const covEl = $("preflight-cover");
      if (data.cubierta) {
        const cv = data.cubierta;
        covEl.classList.remove("hidden");
        covEl.innerHTML = `
          <div class="mono-label accent">Calculadora de cubierta KDP</div>
          <div class="body-muted" style="font-size:11.5px;margin:4px 0 0">Base: <strong>${cv.paginas} páginas</strong> (${cv.es_real ? "PDF real" : "estimadas"}) + 3,2 mm sangrado exterior.</div>
          <div class="cover-calc-grid">
            <div>Lomo papel crema:</div><div><strong>${cv.lomo_crema_mm} mm</strong></div>
            <div>Lomo papel blanco:</div><div><strong>${cv.lomo_blanco_mm} mm</strong></div>
            <div>Cubierta crema:</div><div><strong>${cv.ancho_crema_mm} × ${cv.alto_mm} mm</strong></div>
            <div>Cubierta blanco:</div><div><strong>${cv.ancho_blanco_mm} × ${cv.alto_mm} mm</strong></div>
            <div>En pulgadas (crema):</div><div><strong>${cv.ancho_crema_in} × ${cv.alto_in} in</strong></div>
          </div>
        `;
      } else {
        covEl.classList.add("hidden");
      }
    } catch {}
  }

  $("gal-side-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    const tab = btn.dataset.gtab;
    $("gal-side-tabs").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    $("gal-tab-notas").classList.toggle("hidden", tab !== "notas");
    $("gal-tab-preflight").classList.toggle("hidden", tab !== "preflight");
    if (tab === "preflight") loadPreflight();
  });

  async function loadGaleradas() {
    const book = state.books.find((b) => b.slug === state.slug);
    const { notas } = await api(`/api/libros/${state.slug}/galeradas`);
    state.notas = notas;
    setNotesDirty(false);
    renderNotes();
    loadPreflight();

    const compInfo = book && book.ultima_compilacion_pdf ? ` · PDF ${book.ultima_compilacion_pdf}` : "";
    $("pdf-meta-bar").textContent = book
      ? `${fmtLabel(book.formato)} · ${(book.fuente_cuerpo || "EB Garamond").toUpperCase()} ${(book.tamano_cuerpo || "11pt").toUpperCase()}${compInfo}`
      : "—";

    const hasPdf = Boolean(book && book.tiene_pdf);
    const hasEpub = Boolean(book && book.tiene_epub);
    $("btn-export-pdf").classList.toggle("hidden", !hasPdf);
    $("btn-open-pdf-ext").classList.toggle("hidden", !hasPdf);
    $("btn-export-epub").classList.toggle("hidden", !hasEpub);

    if (hasPdf) {
      await loadPdfDocument(state.slug);
    } else {
      state.pdfDoc = null;
      $("pdf-empty").classList.remove("hidden");
      $("pdf-spread").classList.add("hidden");
      $("pdf-fallback").classList.add("hidden");
      $("page-indicator").textContent = "Sin PDF";
    }
  }

  async function getPdfSource(slug) {
    if (isTauri()) {
      const b64 = await tauriInvoke("read_book_binary", { slug, kind: "pdf", name: null });
      return { data: base64ToUint8Array(b64) };
    }
    return `/api/libros/${slug}/pdf?t=${Date.now()}`;
  }

  async function loadPdfDocument(slug) {
    $("pdf-empty").classList.add("hidden");
    if (window.pdfjsLib) {
      try {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
        const src = await getPdfSource(slug);
        state.pdfDoc = await window.pdfjsLib.getDocument(src).promise;
        state.pdfPage = Math.min(state.pdfPage, state.pdfDoc.numPages);
        $("pdf-fallback").classList.add("hidden");
        $("pdf-spread").classList.remove("hidden");
        await renderPdfSpread();
        return;
      } catch (e) {
        // Fallback
      }
    }
    $("pdf-spread").classList.add("hidden");
    if (!isTauri()) {
      $("pdf-fallback").src = `/api/libros/${slug}/pdf?t=${Date.now()}`;
      $("pdf-fallback").classList.remove("hidden");
    }
    $("page-indicator").textContent = "Visor nativo";
  }

  async function exportOutputFile(kind) {
    if (!state.slug || !isTauri()) return;
    try {
      const ext = kind === "pdf" ? "pdf" : "epub";
      const dest = await window.__TAURI__.dialog.save({
        defaultPath: `${state.slug}.${ext}`,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      });
      if (!dest) return;
      await tauriInvoke("export_book_file_cmd", { slug: state.slug, kind, destPath: dest });
      showToast(`Guardado ${ext.toUpperCase()} en ${dest}`);
    } catch (err) {
      showToast(String(err), true);
    }
  }
  $("btn-gal-export-menu")?.addEventListener("click", (e) => {
    e.stopPropagation();
    $("gal-export-menu")?.classList.toggle("hidden");
  });
  document.addEventListener("click", (e) => {
    const dd = $("gal-export-dropdown");
    if (dd && !dd.contains(e.target)) $("gal-export-menu")?.classList.add("hidden");
  });
  $("btn-export-pdf").addEventListener("click", () => { $("gal-export-menu")?.classList.add("hidden"); exportOutputFile("pdf"); });
  $("btn-export-epub").addEventListener("click", () => { $("gal-export-menu")?.classList.add("hidden"); exportOutputFile("epub"); });
  $("btn-open-pdf-ext").addEventListener("click", async () => {
    $("gal-export-menu")?.classList.add("hidden");
    if (!state.slug || !isTauri()) return;
    try {
      await tauriInvoke("open_output_file_cmd", { slug: state.slug, kind: "pdf" });
    } catch (err) {
      showToast(String(err), true);
    }
  });

  async function renderPdfPage(num, canvas) {
    const page = await state.pdfDoc.getPage(num);
    const viewport = page.getViewport({ scale: state.pdfZoom * 1.15 });
    const ctx = canvas.getContext("2d");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: ctx, viewport }).promise;
  }

  async function renderPdfSpread() {
    if (!state.pdfDoc) return;
    const total = state.pdfDoc.numPages;
    $("zoom-indicator").textContent = `${Math.round(state.pdfZoom * 100)}%`;
    $("btn-mode-single").classList.toggle("active", !state.pdfDouble);
    $("btn-mode-double").classList.toggle("active", state.pdfDouble);

    $("page-jump-input").max = total;
    if (!state.pdfDouble || state.pdfPage === 1) {
      $("wrap-left").classList.remove("hidden");
      $("wrap-right").classList.add("hidden");
      await renderPdfPage(state.pdfPage, $("canvas-left"));
      $("page-jump-input").value = state.pdfPage;
      $("page-indicator").textContent = `de ${total}`;
      $("note-page").placeholder = `Pág. ${state.pdfPage}`;
    } else {
      const left = state.pdfPage % 2 === 0 ? state.pdfPage : state.pdfPage - 1;
      const right = left + 1 <= total ? left + 1 : null;
      $("wrap-left").classList.remove("hidden");
      await renderPdfPage(left, $("canvas-left"));
      $("page-jump-input").value = left;
      if (right) {
        $("wrap-right").classList.remove("hidden");
        await renderPdfPage(right, $("canvas-right"));
        $("page-indicator").textContent = `y ${right} de ${total}`;
      } else {
        $("wrap-right").classList.add("hidden");
        $("page-indicator").textContent = `de ${total}`;
      }
    }
  }

  $("page-jump-input").addEventListener("change", (e) => {
    if (!state.pdfDoc) return;
    const p = parseInt(e.target.value, 10);
    if (!Number.isFinite(p)) return;
    state.pdfPage = Math.max(1, Math.min(state.pdfDoc.numPages, p));
    renderPdfSpread();
  });

  document.addEventListener("keydown", (e) => {
    if (state.phase !== "galeradas" || !state.pdfDoc) return;
    const tag = (e.target && e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      $("btn-prev-page").click();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      $("btn-next-page").click();
    }
  });

  $("btn-prev-page").addEventListener("click", () => {
    if (!state.pdfDoc) return;
    const step = state.pdfDouble && state.pdfPage > 2 ? 2 : 1;
    state.pdfPage = Math.max(1, state.pdfPage - step);
    renderPdfSpread();
  });
  $("btn-next-page").addEventListener("click", () => {
    if (!state.pdfDoc) return;
    const step = state.pdfDouble && state.pdfPage > 1 ? 2 : 1;
    state.pdfPage = Math.min(state.pdfDoc.numPages, state.pdfPage + step);
    renderPdfSpread();
  });
  $("btn-zoom-out").addEventListener("click", () => {
    state.pdfZoom = Math.max(0.6, +(state.pdfZoom - 0.15).toFixed(2));
    renderPdfSpread();
  });
  $("btn-zoom-in").addEventListener("click", () => {
    state.pdfZoom = Math.min(2.0, +(state.pdfZoom + 0.15).toFixed(2));
    renderPdfSpread();
  });
  $("btn-mode-single").addEventListener("click", () => { state.pdfDouble = false; renderPdfSpread(); });
  $("btn-mode-double").addEventListener("click", () => { state.pdfDouble = true; renderPdfSpread(); });

  // Notes panel
  $("note-cats").addEventListener("click", (e) => {
    const btn = e.target.closest(".cat-btn");
    if (!btn) return;
    state.noteCat = btn.dataset.cat;
    $("note-cats").querySelectorAll(".cat-btn").forEach((b) => b.classList.toggle("active", b === btn));
  });

  $("note-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const pag = $("note-page").value.trim();
    const txt = $("note-text").value.trim();
    if (!pag || !txt) return;
    state.notas.push({ id: `n-${Date.now()}`, pagina: pag, categoria: state.noteCat, texto: txt, hecho: false });
    $("note-text").value = "";
    setNotesDirty(true);
    renderNotes();
  });

  function renderNotes() {
    const activeCount = state.notas.filter((n) => !n.hecho).length;
    $("notes-count").textContent = `${activeCount} ACTIVAS`;
    const list = $("notes-list");
    if (!state.notas.length) {
      list.innerHTML = `<p class="body-muted" style="padding:14px 0">Sin notas todavía. Apunta ajustes por página y guarda <code>galeradas.md</code>.</p>`;
      return;
    }
    list.innerHTML = state.notas.map((n, idx) => `
      <div class="note-item ${n.hecho ? "done" : ""}" data-idx="${idx}">
        <div class="note-item-head">
          <span class="note-item-title">Pág. ${escapeHtml(n.pagina)} · ${escapeHtml(n.categoria)}</span>
          <div class="note-item-actions">
            <input type="checkbox" class="rev-check note-done" ${n.hecho ? "checked" : ""} title="Marcar como aplicada" />
            <button type="button" class="note-del" title="Eliminar nota">Borrar</button>
          </div>
        </div>
        <p class="note-item-text">${escapeHtml(n.texto)}</p>
      </div>
    `).join("");

    list.querySelectorAll(".note-item").forEach((el) => {
      const idx = Number(el.dataset.idx);
      el.querySelector(".note-done").addEventListener("change", (e) => {
        state.notas[idx].hecho = e.target.checked;
        setNotesDirty(true);
        renderNotes();
      });
      el.querySelector(".note-del").addEventListener("click", async () => {
        const ok = await askConfirm("¿Eliminar esta nota?", "Esta acción no se puede deshacer.", "Eliminar");
        if (!ok) return;
        state.notas.splice(idx, 1);
        setNotesDirty(true);
        renderNotes();
      });
    });
  }

  $("btn-confirm-cancel").addEventListener("click", () => {
    $("modal-confirm").classList.add("hidden");
    if (confirmResolver) { const r = confirmResolver; confirmResolver = null; r(false); }
  });
  $("btn-confirm-ok").addEventListener("click", () => {
    $("modal-confirm").classList.add("hidden");
    if (confirmResolver) { const r = confirmResolver; confirmResolver = null; r(true); }
  });

  $("btn-save-notes").addEventListener("click", async () => {
    try {
      await api(`/api/libros/${state.slug}/galeradas`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notas: state.notas }),
      });
      setNotesDirty(false);
      showToast("Notas de galeradas guardadas");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Compile button (desktop + mobile)
  async function handleCompile() {
    if (!state.slug) return;
    const inlineBtn = $("btn-compile-inline");
    if (inlineBtn) { inlineBtn.disabled = true; inlineBtn.textContent = "Compilando..."; }
    showToast("Compilando PDF y EPUB...");
    try {
      const res = await api(`/api/libros/${state.slug}/compilar`, { method: "POST" });
      const ok = res.pdf_ok && res.epub_ok;
      const anyOk = res.pdf_ok || res.epub_ok;
      showToast(anyOk ? `Listo: ${res.logs.join(" · ")}` : res.logs.join(" · "), !ok);
      if (!res.pdf_ok || !res.epub_ok) {
        const errLogs = (res.logs || []).filter((l) => l.toLowerCase().includes("error") || l.toLowerCase().includes("omitido"));
        if (errLogs.length) openErrorReportModal("compile_book", errLogs.join("\n"));
      }
      await loadBooks(state.slug);
      if (inlineBtn) {
        inlineBtn.disabled = false;
        inlineBtn.textContent = ok ? "PDF y EPUB listos ✓" : "Generar PDF y EPUB";
      }
    } catch (err) {
      showToast(err.message, true);
      openErrorReportModal("compile_book", String(err.message || err));
      if (inlineBtn) { inlineBtn.disabled = false; inlineBtn.textContent = "Generar PDF y EPUB"; }
    }
  }
  $("btn-mobile-compile").addEventListener("click", handleCompile);
  $("btn-compile-inline").addEventListener("click", handleCompile);
  $("btn-compile-galeradas").addEventListener("click", handleCompile);

  // Historial de revisiones (CHANGELOG.md)
  async function loadHistorial() {
    $("history-content").textContent = "Cargando...";
    try {
      const { contenido } = await api(`/api/libros/${state.slug}/changelog`);
      $("history-content").textContent = contenido.trim() || "Todavía no hay entradas en CHANGELOG.md.";
    } catch (err) {
      $("history-content").textContent = err.message;
    }
  }
  $("btn-open-history").addEventListener("click", async () => {
    if (!state.slug) return;
    $("modal-files").classList.add("hidden");
    state.phase = "historial";
    document.querySelectorAll(".phase-item").forEach((b) => b.classList.remove("active"));
    toggleRail(false);
    await loadPhase("historial");
  });
  $("btn-refresh-history").addEventListener("click", loadHistorial);

  // New book modal (con subida opcional de manuscrito o Google Docs)
  let pendingNewBookFile = null;
  function openNewBookModal() {
    $("book-dropdown-menu").classList.add("hidden");
    $("new-book-title").value = "";
    $("new-book-gdocs").value = "";
    $("new-book-file").value = "";
    pendingNewBookFile = null;
    $("new-book-file-label").textContent = "Elegir o arrastrar archivo (.docx, .odt, .rtf, .md, .epub)";
    $("modal-new-book").classList.remove("hidden");
    $("new-book-title").focus();
  }
  $("btn-new-book").addEventListener("click", openNewBookModal);
  $("btn-empty-create").addEventListener("click", openNewBookModal);
  $("btn-cancel-new").addEventListener("click", () => $("modal-new-book").classList.add("hidden"));

  $("new-book-file").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (f) {
      pendingNewBookFile = f;
      $("new-book-file-label").textContent = `Listo para importar: ${f.name}`;
    }
  });
  const newDrop = $("new-book-drop");
  if (newDrop) {
    newDrop.addEventListener("dragover", (e) => { e.preventDefault(); newDrop.classList.add("dragover"); });
    newDrop.addEventListener("dragleave", () => newDrop.classList.remove("dragover"));
    newDrop.addEventListener("drop", (e) => {
      e.preventDefault();
      newDrop.classList.remove("dragover");
      const f = e.dataTransfer.files[0];
      if (f) {
        pendingNewBookFile = f;
        $("new-book-file-label").textContent = `Listo para importar: ${f.name}`;
      }
    });
  }

  $("form-new-book").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("btn-submit-new-book");
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Creando...";
    try {
      const created = await api("/api/libros", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titulo: $("new-book-title").value.trim(),
          slug: null,
        }),
      });
      const gdocsUrl = $("new-book-gdocs").value.trim();
      if (pendingNewBookFile) {
        btn.textContent = "Importando manuscrito...";
        const buf = await pendingNewBookFile.arrayBuffer();
        await api(`/api/libros/${created.slug}/subir-docx?filename=${encodeURIComponent(pendingNewBookFile.name)}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: buf,
        });
        await api(`/api/libros/${created.slug}/importar`, { method: "POST" });
      } else if (gdocsUrl) {
        btn.textContent = "Trayendo de Google Docs...";
        await api(`/api/libros/${created.slug}/importar-gdocs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: gdocsUrl }),
        });
      }
      $("modal-new-book").classList.add("hidden");
      showToast(pendingNewBookFile || gdocsUrl ? `Libro creado y manuscrito importado` : `Libro creado: ${created.slug}`);
      state.phase = "ficha";
      document.querySelectorAll(".phase-item").forEach((b) => b.classList.toggle("active", b.dataset.phase === "ficha"));
      await loadBooks(created.slug);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  });

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ---- Ajustes IA + Tema visual ----
  state.aiConfig = { provider: "gemini", gemini_model: "gemini-3.5-flash-lite", claude_model: "claude-3-5-sonnet-latest", has_gemini_key: false, has_claude_key: false, ui_theme: "suizo" };
  const AI_LABELS = { gemini: "Gemini API", claude: "Claude API" };

  function applyUiTheme(theme) {
    const valid = ["suizo", "clasico", "nocturno"].includes(theme) ? theme : "suizo";
    document.documentElement.setAttribute("data-theme", valid);
    const grid = $("ui-theme-grid");
    if (grid) {
      grid.querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b.dataset.uiTheme === valid));
    }
  }

  function hasActiveAiKey() {
    if (!state.aiConfig) return false;
    if (state.aiConfig.provider === "gemini") return Boolean(state.aiConfig.has_gemini_key);
    if (state.aiConfig.provider === "claude") return Boolean(state.aiConfig.has_claude_key);
    return false;
  }

  function updateAiBadge() {
    const badge = $("ai-mode-badge");
    if (!badge) return;
    if (!hasActiveAiKey()) {
      badge.textContent = "Sin configurar";
      return;
    }
    badge.textContent = AI_LABELS[state.aiConfig.provider] || "Configurada";
  }

  async function loadAiConfig() {
    try {
      const { config } = await api("/api/config");
      state.aiConfig = config;
      applyUiTheme(config.ui_theme || "suizo");
      updateAiBadge();
    } catch {}
  }

  function syncAiModalFields(provider) {
    $("ai-provider-grid").querySelectorAll(".preset-card").forEach((b) => {
      b.classList.toggle("selected", b.dataset.provider === provider);
    });
    $("ai-gemini-fields").classList.toggle("hidden", provider !== "gemini");
    $("ai-claude-fields").classList.toggle("hidden", provider !== "claude");
  }

  function setGeminiSelectOptions(models, selectedVal) {
    const sel = $("ai-gemini-model");
    const list = [...new Set([...(selectedVal ? [selectedVal] : []), ...models])];
    // Priorizar modelos flash-lite / flash / pro recientes
    list.sort((a, b) => {
      const score = (m) => (m.includes("3.5-flash-lite") ? 0 : m.includes("flash-lite") ? 1 : m.includes("flash") ? 2 : m.includes("pro") ? 3 : 4);
      return score(a) - score(b) || b.localeCompare(a);
    });
    sel.innerHTML = list.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
    if (selectedVal && list.includes(selectedVal)) sel.value = selectedVal;
  }

  function switchSettingsTab(tab) {
    $("settings-nav").querySelectorAll(".settings-nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.stab === tab);
    });
    ["apariencia", "ia", "archivos", "sistema"].forEach((t) => {
      const p = $(`stab-${t}`);
      if (p) p.classList.toggle("hidden", t !== tab);
    });
  }
  $("settings-nav").addEventListener("click", (e) => {
    const btn = e.target.closest(".settings-nav-btn");
    if (btn) switchSettingsTab(btn.dataset.stab);
  });

  async function populateAiSettingsFields() {
    await loadAiConfig();
    syncAiModalFields(state.aiConfig.provider);
    setGeminiSelectOptions([state.aiConfig.gemini_model || "gemini-3.5-flash-lite"], state.aiConfig.gemini_model || "gemini-3.5-flash-lite");
    $("ai-claude-model").value = state.aiConfig.claude_model || "claude-3-5-sonnet-latest";
    $("ai-gemini-key").value = "";
    $("ai-gemini-key").placeholder = state.aiConfig.has_gemini_key ? "•••••••• (guardada)" : "AIza...";
    $("ai-claude-key").value = "";
    $("ai-claude-key").placeholder = state.aiConfig.has_claude_key ? "•••••••• (guardada)" : "sk-ant-...";
    $("ai-test-result").textContent = "";
  }

  async function openSettingsModal(tab = "apariencia") {
    switchSettingsTab(tab);
    $("modal-files").classList.remove("hidden");
    await populateAiSettingsFields();
    if (typeof loadFilesModalData === "function") await loadFilesModalData();
  }

  $("ai-provider-grid").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (btn) syncAiModalFields(btn.dataset.provider);
  });

  $("btn-ai-save").addEventListener("click", async () => {
    const provider = $("ai-provider-grid").querySelector(".preset-card.selected")?.dataset.provider || "gemini";
    try {
      const { config } = await api("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          gemini_api_key: $("ai-gemini-key").value.trim(),
          gemini_model: $("ai-gemini-model").value.trim(),
          claude_api_key: $("ai-claude-key").value.trim(),
          claude_model: $("ai-claude-model").value.trim(),
        }),
      });
      state.aiConfig = config;
      updateAiBadge();
      $("ai-test-result").textContent = "Ajustes guardados en config.local.json.";
      showToast("Ajustes de IA guardados");
      if (state.phase === "revision") renderRevisionTab();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $("btn-ai-test").addEventListener("click", async () => {
    $("ai-test-result").textContent = "Probando conexión...";
    try {
      const res = await api("/api/config/test", { method: "POST" });
      $("ai-test-result").textContent = `OK (${res.provider}): ${res.respuesta}`;
    } catch (err) {
      $("ai-test-result").textContent = err.message;
    }
  });

  $("btn-detect-models").addEventListener("click", async () => {
    $("ai-test-result").textContent = "Consultando modelos disponibles en Gemini...";
    try {
      const { models } = await api("/api/config/models");
      const current = $("ai-gemini-model").value.trim();
      setGeminiSelectOptions(models, models.includes(current) ? current : models[0]);
      $("ai-test-result").textContent = `${models.length} modelos cargados en el desplegable. Elige uno y pulsa Guardar ajustes.`;
    } catch (err) {
      $("ai-test-result").textContent = err.message;
    }
  });

  // ---- Panel: Archivos y configuración + Abrir carpetas ----
  async function openLocalFolder(ruta) {
    try {
      await api("/api/abrir-carpeta", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ruta }),
      });
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function openBookSubfolder(rel) {
    if (!state.slug) return;
    try {
      const info = await api(`/api/rutas?slug=${encodeURIComponent(state.slug)}`);
      const folder = info.libro?.carpetas?.find((c) => c.clave === rel);
      if (folder) await openLocalFolder(folder.ruta);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  $("btn-open-orig-folder").addEventListener("click", () => openBookSubfolder("01_original"));
  $("btn-open-img-folder").addEventListener("click", () => openBookSubfolder("02_manuscrito/imagenes"));
  $("btn-open-out-folder").addEventListener("click", () => openBookSubfolder("05_salida"));

  function renderPathRow(title, desc, pathStr, openTarget = pathStr) {
    return `
      <div class="file-path-row">
        <div>
          <div class="file-path-title">${escapeHtml(title)}</div>
          <div class="file-path-desc">${escapeHtml(desc)}</div>
          <div class="file-path-code">${escapeHtml(pathStr)}</div>
        </div>
        <div class="file-path-actions">
          <button type="button" class="btn btn-outline btn-sm btn-copy-path" data-path="${escapeHtml(pathStr)}">Copiar</button>
          <button type="button" class="btn btn-ink btn-sm btn-open-path" data-path="${escapeHtml(openTarget)}">Abrir</button>
        </div>
      </div>
    `;
  }

  function wirePathButtons(container) {
    container.querySelectorAll(".btn-copy-path").forEach((b) => {
      b.addEventListener("click", async () => {
        await navigator.clipboard.writeText(b.dataset.path).catch(() => {});
        showToast("Ruta copiada al portapapeles");
      });
    });
    container.querySelectorAll(".btn-open-path").forEach((b) => {
      b.addEventListener("click", () => openLocalFolder(b.dataset.path));
    });
  }

  async function loadFilesModalData() {
    $("files-update-status").textContent = "Comprueba si hay una versión más reciente de Maquetia.";
    try {
      const q = state.slug ? `?slug=${encodeURIComponent(state.slug)}` : "";
      const info = await api(`/api/rutas${q}`);
      const gen = $("files-general-list");
      gen.innerHTML = [
        renderPathRow("Biblioteca de libros", `Versión v${info.version} (${info.modo}) · Carpeta principal de tus libros`, info.libros_dir),
        renderPathRow("Configuración de IA y app", `Proveedor: ${AI_LABELS[state.aiConfig.provider] || "Sin configurar"}`, info.config_path, info.data_dir),
        renderPathRow("Registro técnico (log)", "Útil si necesitas diagnosticar algún error", info.log_path, info.data_dir),
      ].join("");
      wirePathButtons(gen);
      $("custom-data-dir-input").value = info.data_dir || "";
      applyUiTheme(state.aiConfig?.ui_theme || "suizo");

      const bookSec = $("files-book-section");
      if (info.libro) {
        bookSec.classList.remove("hidden");
        $("files-book-heading").textContent = `Libro activo · ${info.libro.slug}`;
        $("btn-open-book-root").onclick = () => openLocalFolder(info.libro.ruta);
        const blist = $("files-book-list");
        blist.innerHTML = info.libro.carpetas
          .map((c) => renderPathRow(`${c.titulo} (${c.archivos} archivos)`, c.descripcion, c.ruta))
          .join("");
        wirePathButtons(blist);
      } else {
        bookSec.classList.add("hidden");
      }
      $("modal-files").classList.remove("hidden");
    } catch (err) {
      showToast(err.message, true);
    }
  }

  $("btn-open-files").addEventListener("click", () => {
    toggleRail(false);
    openSettingsModal("apariencia");
  });
  $("btn-files-close").addEventListener("click", () => $("modal-files").classList.add("hidden"));

  $("btn-pick-data-dir").addEventListener("click", async () => {
    if (!isTauri() || !window.__TAURI__.dialog) {
      showToast("Pega la ruta manualmente en el campo de texto", true);
      return;
    }
    try {
      const selected = await window.__TAURI__.dialog.open({
        directory: true,
        multiple: false,
        title: "Elegir carpeta de biblioteca de Maquetia",
      });
      if (selected && typeof selected === "string") {
        $("custom-data-dir-input").value = selected;
        $("btn-save-data-dir").click();
      }
    } catch (err) {
      showToast(String(err), true);
    }
  });

  $("btn-save-data-dir").addEventListener("click", async () => {
    const val = $("custom-data-dir-input").value.trim();
    if (!val) return;
    try {
      const res = await api("/api/data-dir", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data_dir: val }),
      });
      showToast(`Biblioteca cambiada a ${res.data_dir}`);
      $("modal-files").classList.add("hidden");
      await loadBooks();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $("btn-reset-data-dir").addEventListener("click", async () => {
    try {
      const res = await api("/api/data-dir", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data_dir: "" }),
      });
      showToast(`Biblioteca restaurada a ${res.data_dir}`);
      $("modal-files").classList.add("hidden");
      await loadBooks();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $("btn-check-updates-manual").addEventListener("click", async () => {
    const el = $("files-update-status");
    el.textContent = "Comprobando última versión en GitHub...";
    try {
      if (isTauri() && window.__TAURI__.updater) {
        const update = await window.__TAURI__.updater.check();
        if (update) {
          pendingTauriUpdate = update;
          el.textContent = `Nueva versión disponible: v${update.version}. Pulsa el botón de actualizar en el menú izquierdo.`;
          showTauriUpdateButton(update);
        } else {
          el.textContent = "Ya tienes la última versión de Maquetia instalada.";
        }
        return;
      }
      el.textContent = "Comprobación automática disponible en la app instalada.";
    } catch (err) {
      el.textContent = `No se pudo comprobar: ${err.message || err}`;
    }
  });

  // Actualizador nativo firmado de Tauri v2
  let pendingTauriUpdate = null;

  function showTauriUpdateButton(update) {
    const btn = $("btn-update-app");
    btn.textContent = `Actualizar a v${update.version}`;
    btn.classList.remove("hidden");
    btn.onclick = () => {
      $("upd-version-line").textContent = `Nueva versión disponible: v${update.version}`;
      $("upd-notes-box").textContent = update.body || "Mejoras generales y correcciones.";
      $("upd-status").textContent = "";
      $("btn-upd-install").disabled = false;
      $("btn-upd-install").textContent = "Descargar y actualizar";
      $("modal-update").classList.remove("hidden");
    };
  }

  $("btn-upd-cancel").addEventListener("click", () => $("modal-update").classList.add("hidden"));
  $("btn-upd-install").addEventListener("click", async () => {
    if (!pendingTauriUpdate) return;
    const btn = $("btn-upd-install");
    btn.disabled = true;
    btn.textContent = "Actualizando...";
    $("upd-status").textContent = "Creando copia de seguridad automática y descargando actualización firmada...";
    try {
      await tauriInvoke("backup_before_update_cmd").catch(() => {});
      await pendingTauriUpdate.downloadAndInstall();
      $("upd-status").textContent = "Actualización instalada. Reiniciando Maquetia...";
      await window.__TAURI__.process.relaunch();
    } catch (err) {
      $("upd-status").textContent = String(err.message || err);
      showToast(String(err.message || err), true);
      btn.disabled = false;
      btn.textContent = "Descargar y actualizar";
    }
  });

  async function checkUpdates() {
    if (!isTauri() || !window.__TAURI__.updater) return;
    try {
      const update = await window.__TAURI__.updater.check();
      if (update) {
        pendingTauriUpdate = update;
        showTauriUpdateButton(update);
      }
    } catch {}
  }

  // ---- Selector de tema visual en Ajustes ----
  $("ui-theme-grid").addEventListener("click", async (e) => {
    const btn = e.target.closest(".preset-card");
    if (!btn) return;
    const theme = btn.dataset.uiTheme;
    applyUiTheme(theme);
    try {
      const { config } = await api("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ui_theme: theme }),
      });
      state.aiConfig = config;
      showToast(`Estilo cambiado a ${btn.querySelector("strong").textContent}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // ---- Modal + Bloque (Bocadillo, Post-it, Carta, Recorte, Cita) ----
  let blkType = "bocadillo";
  let blkLado = "izq";

  function syncBlockModalFields() {
    $("blk-type-grid").querySelectorAll(".preset-card").forEach((b) => b.classList.toggle("selected", b.dataset.btype === blkType));
    $("blk-lado-wrap").classList.toggle("hidden", blkType !== "bocadillo");
    $("blk-meta2-wrap").classList.toggle("hidden", blkType === "postit" || blkType === "cita");
    const labels = {
      bocadillo: ["Emisor (nombre)", "Ej. Clara", "Hora", "Ej. 21:14"],
      postit: ["Título del post-it (opcional)", "Ej. NO OLVIDAR", "", ""],
      carta: ["Fecha (opcional)", "Ej. 12 de octubre", "Firma (opcional)", "Ej. Tu padre"],
      recorte: ["Cabecera / Titular", "Ej. LA GACETA", "Fuente / Año", "Ej. 1894"],
      cita: ["Autor (opcional)", "Ej. Anónimo", "", ""],
      parte: ["Número de Parte", "Ej. PARTE I", "Subtítulo (opcional)", "Ej. La llegada"],
      pagina_centrada: ["", "", "", ""],
      email: ["De / Remitente", "Ej. clara@correo.es", "Asunto", "Ej. Lo que encontramos"],
      diario: ["Fecha de la entrada", "Ej. 14 de noviembre", "", ""],
    };
    const [l1, p1, l2, p2] = labels[blkType] || labels.bocadillo;
    $("blk-meta1-lbl").textContent = l1;
    $("blk-meta1").placeholder = p1;
    $("blk-meta2-lbl").textContent = l2;
    $("blk-meta2").placeholder = p2;
  }

  async function openBlockModal() {
    if (!state.slug) return;
    $("blk-meta1").value = "";
    $("blk-meta2").value = "";
    $("blk-body").value = "";
    syncBlockModalFields();
    try {
      const secData = await api(`/api/libros/${state.slug}/secciones`);
      const secs = secData.secciones || [];
      $("blk-section-select").innerHTML = secs.length
        ? secs.map((s) => `<option value="${s.linea}">${s.nivel === 2 ? "↳ " : ""}${escapeHtml(s.titulo)}</option>`).join("") + `<option value="">Al final del libro</option>`
        : `<option value="">Al final del libro</option>`;
    } catch {
      $("blk-section-select").innerHTML = `<option value="">Al final del libro</option>`;
    }
    $("modal-insert-block").classList.remove("hidden");
    $("blk-body").focus();
  }

  $("btn-open-block-maq").addEventListener("click", openBlockModal);
  $("btn-open-block-gal").addEventListener("click", openBlockModal);
  $("btn-blk-cancel").addEventListener("click", () => $("modal-insert-block").classList.add("hidden"));

  $("blk-type-grid").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (!btn) return;
    blkType = btn.dataset.btype;
    syncBlockModalFields();
  });
  $("blk-lado-group").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    blkLado = btn.dataset.lado;
    $("blk-lado-group").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
  });

  let blkDest = "papel";
  $("blk-dest-group").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    blkDest = btn.dataset.dest;
    $("blk-dest-group").querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
  });

  $("btn-blk-submit").addEventListener("click", async () => {
    const bodyTxt = $("blk-body").value.trim();
    if (!bodyTxt) {
      showToast("Escribe el texto del bloque", true);
      return;
    }
    const m1 = $("blk-meta1").value.trim().replace(/"/g, '\\"');
    const m2 = $("blk-meta2").value.trim().replace(/"/g, '\\"');
    const bodyEsc = bodyTxt.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
    let snippet = "";
    if (blkType === "bocadillo") {
      const args = [`lado: "${blkLado}"`];
      if (m1) args.unshift(`emisor: "${m1}"`);
      if (m2) args.push(`hora: "${m2}"`);
      snippet = `#bocadillo(${args.join(", ")})[${bodyEsc}]`;
    } else if (blkType === "postit") {
      snippet = m1 ? `#postit(titulo: "${m1}")[${bodyEsc}]` : `#postit[${bodyEsc}]`;
    } else if (blkType === "carta") {
      const args = [];
      if (m1) args.push(`fecha: "${m1}"`);
      if (m2) args.push(`firma: "${m2}"`);
      snippet = args.length ? `#carta(${args.join(", ")})[${bodyEsc}]` : `#carta[${bodyEsc}]`;
    } else if (blkType === "recorte") {
      const args = [];
      if (m1) args.push(`titulo: "${m1}"`);
      if (m2) args.push(`fuente: "${m2}"`);
      snippet = args.length ? `#recorte(${args.join(", ")})[${bodyEsc}]` : `#recorte[${bodyEsc}]`;
    } else if (blkType === "parte") {
      const num = m1 || "PARTE I";
      const tit = bodyTxt.replace(/"/g, '\\"');
      snippet = `#parte(numero: "${num}", titulo: "${tit}")`;
    } else if (blkType === "pagina_centrada") {
      snippet = `#pagina-centrada[${bodyEsc}]`;
    } else if (blkType === "email") {
      const args = [];
      if (m1) args.push(`de: "${m1}"`);
      if (m2) args.push(`asunto: "${m2}"`);
      snippet = args.length ? `#email(${args.join(", ")})[${bodyEsc}]` : `#email[${bodyEsc}]`;
    } else if (blkType === "diario") {
      snippet = m1 ? `#diario(fecha: "${m1}")[${bodyEsc}]` : `#diario[${bodyEsc}]`;
    } else {
      snippet = m1 ? `#cita(autor: "${m1}")[${bodyEsc}]` : `#cita[${bodyEsc}]`;
    }

    const btn = $("btn-blk-submit");
    btn.disabled = true;
    btn.textContent = "Insertando...";
    try {
      const secVal = $("blk-section-select").value;
      let epubSnippet = null;
      if (blkDest === "ambos") {
        const metaTxt = [m1, m2].filter(Boolean).join(" · ");
        const metaHtml = metaTxt ? `<p class="kindle-meta">${escapeHtml(metaTxt)}</p>` : "";
        epubSnippet = `<div class="kindle-box">${metaHtml}<p>${escapeHtml(bodyTxt).replace(/\n+/g, "</p><p>")}</p></div>`;
      }
      let compRes = null;
      if (isTauri()) {
        compRes = await tauriInvoke("insert_block_cmd", {
          slug: state.slug,
          snippet,
          lineaSeccion: secVal ? Number(secVal) : null,
          epubSnippet,
        });
      }
      $("modal-insert-block").classList.add("hidden");
      if (compRes?.compilacion?.pdf_ok === false) {
        showToast(`Bloque insertado, pero falló al compilar el PDF: ${(compRes.compilacion.logs || []).join(" · ")}`, true);
      } else {
        showToast(blkDest === "ambos" ? "Bloque insertado en Papel y Digital (Kindle) ✓" : "Bloque insertado (Solo papel) y PDF actualizado ✓");
      }
      await loadBooks(state.slug);
    } catch (err) {
      showToast(String(err.message || err), true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Insertar y actualizar PDF";
    }
  });

  // ---- Asistente IA de Maquetación (Chat lateral) ----
  function appendChatMsg(role, text) {
    const box = $("chat-messages");
    const div = document.createElement("div");
    div.className = `chat-msg ${role}`;
    const promptMatch = role === "bot" ? text.match(/«([^»]{15,})»/) : null;
    const cleanText = promptMatch ? text.replace(promptMatch[0], "").trim() : text;
    const safe = escapeHtml(cleanText).replace(
      /(https?:\/\/[^\s<]+)/g,
      '<a href="$1" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline">$1</a>'
    );
    const roleLabel = role === "bot" ? `<span class="chat-msg-role">Asistente editorial</span>` : "";
    div.innerHTML = roleLabel + safe;
    if (promptMatch) {
      const card = document.createElement("div");
      card.className = "chat-prompt-card";
      card.innerHTML = `<div class="chat-prompt-text">${escapeHtml(promptMatch[1])}</div><div class="chat-prompt-actions"><button type="button" class="btn btn-vermilion btn-sm btn-copy-prompt">Copiar prompt</button><a href="https://gemini.google.com/app" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Abrir Gemini ↗</a></div>`;
      const copyBtn = card.querySelector(".btn-copy-prompt");
      copyBtn.addEventListener("click", async () => {
        await navigator.clipboard.writeText(promptMatch[1]).catch(() => {});
        copyBtn.textContent = "Prompt copiado ✓";
        setTimeout(() => { copyBtn.textContent = "Copiar prompt"; }, 2000);
      });
      div.appendChild(card);
    }
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  function openChatDrawer() {
    if (!state.slug) {
      showToast("Crea o selecciona un libro primero para usar el Asistente IA", true);
      return;
    }
    $("chat-drawer").classList.remove("hidden");
    $("chat-input").focus();
  }
  $("btn-open-chat-top").addEventListener("click", openChatDrawer);
  $("btn-chat-close").addEventListener("click", () => $("chat-drawer").classList.add("hidden"));

  $("chat-chips").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip-btn");
    if (!chip) return;
    $("chat-input").value = chip.dataset.prompt || "";
    $("chat-input").focus();
  });

  let chatBusy = false;
  $("chat-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!chatBusy && $("chat-input").value.trim()) {
        $("chat-form").requestSubmit();
      }
    }
  });

  $("chat-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (chatBusy) return;
    const txt = $("chat-input").value.trim();
    if (!txt || !state.slug) return;
    if (!isTauri()) {
      showToast("El asistente de maquetación funciona en la app instalada", true);
      return;
    }
    chatBusy = true;
    appendChatMsg("user", txt);
    $("chat-input").value = "";
    $("chat-input").disabled = true;
    $("chat-chips").querySelectorAll(".chip-btn").forEach((c) => { c.disabled = true; });
    const btn = $("btn-chat-send");
    btn.disabled = true;
    btn.textContent = "Pensando…";

    const box = $("chat-messages");
    const thinkingEl = document.createElement("div");
    thinkingEl.className = "chat-msg bot thinking";
    thinkingEl.innerHTML = `<span class="chat-dots"><span></span><span></span><span></span></span><span>Analizando tu petición y actualizando el PDF…</span>`;
    box.appendChild(thinkingEl);
    box.scrollTop = box.scrollHeight;

    try {
      const res = await tauriInvoke("chat_maquetacion_cmd", { slug: state.slug, mensaje: txt });
      thinkingEl.remove();
      const pdfFailed = res.cambios_aplicados > 0 && res.compilacion && res.compilacion.pdf_ok === false;
      const suffix = res.cambios_aplicados > 0
        ? (pdfFailed
            ? `\n\n⚠ No pude aplicar bien este cambio en la maquetación del libro. Pulsa «Deshacer» arriba y prueba a pedírmelo de otra forma.`
            : `\n\n✓ Cambio aplicado y libro actualizado.`)
        : "";
      appendChatMsg("bot", (res.respuesta || "Listo.") + suffix);
      if (res.puede_deshacer) $("btn-chat-undo").classList.remove("hidden");
      if (pdfFailed) {
        showToast("No se pudo aplicar el cambio en el libro. Pulsa «Deshacer» en el chat para volver atrás.", true);
      } else if (res.cambios_aplicados > 0) {
        await loadBooks(state.slug);
      }
    } catch (err) {
      thinkingEl.remove();
      appendChatMsg("bot", "No pude completar tu petición en este momento. Comprueba tu conexión o vuelve a intentarlo.");
      showToast("No se pudo conectar con el asistente IA.", true);
    } finally {
      chatBusy = false;
      $("chat-input").disabled = false;
      $("chat-chips").querySelectorAll(".chip-btn").forEach((c) => { c.disabled = false; });
      btn.disabled = false;
      btn.textContent = "Enviar";
      $("chat-input").focus();
    }
  });

  $("btn-chat-undo").addEventListener("click", async () => {
    if (!state.slug || !isTauri()) return;
    const btn = $("btn-chat-undo");
    btn.disabled = true;
    try {
      await tauriInvoke("undo_chat_maquetacion_cmd", { slug: state.slug });
      btn.classList.add("hidden");
      appendChatMsg("bot", "↩ Último cambio deshecho y PDF restaurado.");
      showToast("Cambio deshecho");
      await loadBooks(state.slug);
    } catch (err) {
      showToast(String(err.message || err), true);
    } finally {
      btn.disabled = false;
    }
  });

  // ---- Modal de diagnóstico / envío de errores ----
  let currentErrContext = { action: "diagnostico", error: "" };

  function openErrorReportModal(action, errorText) {
    currentErrContext = { action, error: errorText || "Sin errores recientes registrados." };
    $("err-detail-box").textContent = currentErrContext.error;
    $("err-send-status").textContent = "";
    $("btn-err-send").disabled = false;
    $("btn-err-send").textContent = "Enviar informe de error";
    $("modal-error-report").classList.remove("hidden");
  }

  $("btn-err-close").addEventListener("click", () => $("modal-error-report").classList.add("hidden"));
  $("btn-err-copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText($("err-detail-box").textContent || "").catch(() => {});
    showToast("Detalle copiado al portapapeles");
  });
  $("btn-err-send").addEventListener("click", async () => {
    if (!isTauri()) {
      showToast("El envío automático de errores funciona en la app instalada", true);
      return;
    }
    const btn = $("btn-err-send");
    btn.disabled = true;
    btn.textContent = "Enviando...";
    $("err-send-status").textContent = "Enviando informe técnico...";
    try {
      const res = await tauriInvoke("send_error_report_cmd", {
        action: currentErrContext.action,
        error: currentErrContext.error,
      });
      $("err-send-status").textContent = `Informe enviado correctamente${res?.id ? ` (ID: ${res.id})` : ""}. ¡Gracias!`;
      btn.textContent = "Enviado ✓";
    } catch (err) {
      $("err-send-status").textContent = String(err.message || err);
      btn.disabled = false;
      btn.textContent = "Reintentar envío";
    }
  });

  $("btn-open-error-diag").addEventListener("click", async () => {
    $("modal-files").classList.add("hidden");
    let logText = "Sin errores registrados en maquetia.log.";
    if (isTauri()) {
      try {
        const res = await tauriInvoke("get_app_log_cmd");
        if (res && res.log && res.log.trim()) logText = res.log.trim();
      } catch {}
    }
    openErrorReportModal("diagnostico_manual", logText);
  });

  async function toggleFullscreen() {
    if (isTauri()) {
      try { await tauriInvoke("toggle_fullscreen_cmd"); } catch {}
      return;
    }
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  }
  $("btn-fullscreen-app")?.addEventListener("click", toggleFullscreen);

  $("btn-quit-app").addEventListener("click", async () => {
    if (isTauri() && window.__TAURI__.process) {
      await window.__TAURI__.process.exit(0);
      return;
    }
    window.close();
  });

  // Atajos de teclado nativos de escritorio (F11, Esc, Ctrl+S, Ctrl+G, Ctrl+N, Ctrl++ / Ctrl+-)
  document.addEventListener("keydown", (e) => {
    if (e.key === "F11") {
      e.preventDefault();
      toggleFullscreen();
      return;
    }
    if (e.key === "Escape") {
      const openModal = ["modal-confirm", "modal-insert-block", "modal-insert-image", "modal-new-book", "modal-files", "modal-error-report", "modal-update"]
        .map((id) => $(id))
        .find((el) => el && !el.classList.contains("hidden"));
      if (openModal) {
        if (openModal.id === "modal-confirm" && confirmResolver) {
          const r = confirmResolver; confirmResolver = null; r(false);
        }
        openModal.classList.add("hidden");
        return;
      }
      if ($("chat-drawer") && !$("chat-drawer").classList.contains("hidden")) {
        $("chat-drawer").classList.add("hidden");
        return;
      }
    }
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === "s") {
      e.preventDefault();
      if (state.phase === "ficha" && !$("btn-save-ficha").disabled) $("btn-save-ficha").click();
      else if (state.phase === "maquetacion" && !$("btn-save-typ").disabled) $("btn-save-typ").click();
      else if (state.phase === "galeradas" && !$("btn-save-notes").disabled) $("btn-save-notes").click();
    } else if (k === "g") {
      e.preventDefault();
      handleCompile();
    } else if (k === "n") {
      e.preventDefault();
      openNewBookModal();
    } else if (state.phase === "galeradas" && (k === "+" || k === "=")) {
      e.preventDefault();
      $("btn-zoom-in").click();
    } else if (state.phase === "galeradas" && k === "-") {
      e.preventDefault();
      $("btn-zoom-out").click();
    }
  });

  // Aviso de cambios sin guardar al cerrar ventana
  window.addEventListener("beforeunload", (e) => {
    const typDirty = !$("btn-save-typ").disabled && !$("btn-save-typ").classList.contains("hidden");
    if (fichaDirty || notesDirty || typDirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  loadAiConfig();
  checkUpdates();
  loadBooks().catch((err) => showToast(err.message, true));
})();
