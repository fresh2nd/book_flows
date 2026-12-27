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

  function showToast(msg, isError = false) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.toggle("error", isError);
    el.classList.remove("hidden");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add("hidden"), 3400);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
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
    $("tools-status").textContent = `Pandoc ${h.pandoc ? "OK" : "Falta"} · Typst ${h.typst ? "OK" : "Falta"}`;

    const sel = $("book-select");
    sel.innerHTML = "";
    if (!state.books.length) {
      state.slug = null;
      $("edition-meta").textContent = "Sin libros";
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
    updateEditionSummary();
    await loadPhase(state.phase);
  }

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

  // Phase navigation
  document.querySelectorAll(".phase-item").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.slug) return;
      state.phase = btn.dataset.phase;
      document.querySelectorAll(".phase-item").forEach((b) => b.classList.toggle("active", b === btn));
      toggleRail(false);
      await loadPhase(state.phase);
    });
  });

  async function loadPhase(phase) {
    if (!state.slug) return;
    document.querySelectorAll(".phase-view").forEach((v) => v.classList.add("hidden"));
    $(`view-${phase}`).classList.remove("hidden");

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
    $("ficha-heading").textContent = ficha.titulo || state.slug;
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
    updateTypeSample();
    setFichaDirty(false);
  }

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
    $("sample-label").textContent = `Muestra tipográfica en vivo · ${font} ${size} · ${lead}`;
    const p = $("sample-text");
    p.style.fontFamily = `'${font}', 'EB Garamond', Georgia, serif`;
    const pt = parseFloat(size) || 11;
    p.style.fontSize = `${Math.max(13, Math.min(22, pt * 1.45))}px`;
    p.style.lineHeight = lead.endsWith("em") ? parseFloat(lead) : 1.45;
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
  ["f-titulo", "f-subtitulo", "f-autor", "f-idioma", "f-editorial", "f-isbn-papel", "f-isbn-ebook", "f-fecha", "f-paginas", "f-ancho", "f-alto", "f-sangrado", "f-m-int", "f-m-ext", "f-m-sup", "f-m-inf"].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener("input", () => {
      if (id === "f-titulo") $("ficha-heading").textContent = el.value || state.slug;
      setFichaDirty(true);
    });
  });
  ["preset-formato", "preset-sangrado", "preset-margenes", "preset-fuente"].forEach((id) => {
    $(id).addEventListener("click", (e) => {
      if (e.target.closest(".preset-card")) setFichaDirty(true);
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
      fuente_titulos: $("f-fuente").value.trim() || "EB Garamond",
    };
    try {
      await api(`/api/libros/${state.slug}/ficha`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ficha }),
      });
      showToast("Guardado en libro.yaml");
      await loadBooks(state.slug);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // ---- FASE 01: Ingesta ----
  async function loadIngesta() {
    const data = await api(`/api/libros/${state.slug}/ingesta`);
    const ul = $("docx-list");
    const hasDocx = data.docx_files.length > 0;
    ul.innerHTML = hasDocx
      ? data.docx_files.map((f) => `<li>${escapeHtml(f)}</li>`).join("")
      : `<li style="color:var(--muted)">Ningún .docx todavía</li>`;
    $("btn-import-docx").disabled = !hasDocx;

    const dz = $("dropzone");
    if (hasDocx) {
      dz.classList.add("loaded");
      $("dropzone-title").textContent = `Archivo listo: ${data.docx_files[0]}`;
      $("dropzone-sub").textContent = "Haz clic o arrastra otro .docx para sustituirlo en 01_original/.";
    } else {
      dz.classList.remove("loaded");
      $("dropzone-title").textContent = "Arrastra aquí tu archivo .docx";
      $("dropzone-sub").innerHTML = "O haz clic para seleccionarlo. Se guarda intacto en <code>01_original/</code>.";
    }

    const { ficha } = await api(`/api/libros/${state.slug}/ficha`);
    state.ficha = ficha;
    $("drive-url-input").value = ficha.drive_url || "";
    $("btn-save-drive").disabled = !$("drive-url-input").value.trim();
    $("drive-status").textContent = ficha.drive_url
      ? "Enlace guardado en libro.yaml (descarga automática requiere configurar permisos de Drive)."
      : "";

    $("ingesta-stats").textContent = data.preview
      ? `${data.capitulos} capítulos · ${data.imagenes.length} imágenes`
      : "Sin importar";
    $("manuscrito-preview").textContent = data.preview || "Aún no se ha convertido ningún manuscrito.";
  }

  $("drive-url-input").addEventListener("input", (e) => {
    $("btn-save-drive").disabled = !e.target.value.trim();
  });
  $("btn-save-drive").addEventListener("click", async () => {
    const url = $("drive-url-input").value.trim();
    if (!url) return;
    try {
      const ficha = { ...state.ficha, drive_url: url };
      await api(`/api/libros/${state.slug}/ficha`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ficha }),
      });
      state.ficha = ficha;
      $("drive-status").textContent = "Enlace guardado en libro.yaml (descarga automática requiere configurar permisos de Drive).";
      showToast("Enlace de Google Drive guardado");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  async function uploadDocxFile(file) {
    if (!file || !file.name.toLowerCase().endsWith(".docx")) {
      showToast("Selecciona un archivo .docx válido", true);
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      await api(`/api/libros/${state.slug}/subir-docx?filename=${encodeURIComponent(file.name)}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: buf,
      });
      showToast(`Guardado ${file.name} en 01_original/`);
      await loadIngesta();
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
      showToast(`Importado: ${res.capitulos} capítulos, ${res.imagenes.length} imágenes`);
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
      const ok = list.filter((i) => i.aprobado).length;
      readyToApply += list.filter((i) => i.aprobado && !i.aplicada).length;
      if (list.length > 0) doneCount++;
      $(`cnt-${k}`).textContent = list.length ? `${ok}/${list.length}` : "0";
    }
    renderRevRing(doneCount);
    const applyBtn = $("btn-apply-rev");
    if (applyBtn) {
      applyBtn.disabled = readyToApply === 0;
      applyBtn.textContent = readyToApply > 5
        ? `Aplicar 5 siguientes (${readyToApply} pendientes)`
        : (readyToApply > 0 ? `Aplicar aprobadas (${readyToApply})` : "Aplicar aprobadas");
    }
  }

  async function autoSaveRevisiones() {
    const aprobados = {};
    for (const list of Object.values(state.revisiones)) {
      for (const it of list) aprobados[it.id] = Boolean(it.aprobado);
    }
    await api(`/api/libros/${state.slug}/revisiones`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aprobados }),
    });
  }

  async function loadRevisiones() {
    const { revisiones } = await api(`/api/libros/${state.slug}/revisiones`);
    state.revisiones = revisiones;
    updateRevTabCounts();
    renderRevisionTab();
  }

  $("rev-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;
    state.activeRevTab = btn.dataset.rev;
    $("rev-tabs").querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    renderRevisionTab();
  });

  function renderRevisionTab() {
    const items = state.revisiones[state.activeRevTab] || [];
    const approved = items.filter((i) => i.aprobado).length;
    const pending = items.length - approved;
    $("rev-summary").textContent = `${pending} pendientes`;

    const container = $("rev-list");
    if (!items.length) {
      const promptText = REV_PROMPTS[state.activeRevTab](state.slug);
      const canUseAi = state.aiConfig && state.aiConfig.provider !== "prompt";
      container.innerHTML = `
        <div class="rev-empty">
          <p>No existe todavía el informe <code>03_revisiones/${state.activeRevTab}.md</code>.</p>
          <p class="body-muted">Puedes generarlo directamente con IA (si configuraste Gemini/Claude en <strong>Ajustes IA</strong>) o copiar este prompt para usarlo en tu suscripción:</p>
          <pre class="code-preview" style="margin:12px 0;font-size:12px">${escapeHtml(promptText)}</pre>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" id="btn-gen-rev-ai" class="btn btn-vermilion btn-sm" ${canUseAi ? "" : "disabled"}>Generar con IA (${canUseAi ? state.aiConfig.provider : "sin configurar"})</button>
            <button type="button" id="btn-copy-rev-prompt" class="btn btn-outline btn-sm">Copiar prompt</button>
          </div>
        </div>`;
      $("btn-copy-rev-prompt").addEventListener("click", async () => {
        await navigator.clipboard.writeText(promptText).catch(() => {});
        showToast("Prompt copiado al portapapeles");
      });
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
            btn.textContent = `Generar con IA (${state.aiConfig.provider})`;
          }
        });
      }
      return;
    }
    const appliedCount = items.filter((i) => i.aplicada).length;
    const approvedWaitCount = items.filter((i) => i.aprobado && !i.aplicada).length;
    const pendingAllCount = items.filter((i) => !i.aplicada).length;
    const filtered = items
      .map((it, idx) => ({ it, idx }))
      .filter(({ it }) => {
        if (revFilter === "all") return true;
        if (revFilter === "pending") return !it.aplicada;
        if (revFilter === "approved") return it.aprobado && !it.aplicada;
        if (revFilter === "applied") return it.aplicada;
        return true;
      });

    const filterBar = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-bottom:1px solid var(--hairline)">
        <div class="seg-group">
          <button type="button" class="seg-btn ${revFilter === "pending" ? "active" : ""}" data-rf="pending">Pendientes (${pendingAllCount})</button>
          <button type="button" class="seg-btn ${revFilter === "all" ? "active" : ""}" data-rf="all">Todas (${items.length})</button>
          <button type="button" class="seg-btn ${revFilter === "approved" ? "active" : ""}" data-rf="approved">Aprobadas (${approvedWaitCount})</button>
          <button type="button" class="seg-btn ${revFilter === "applied" ? "active" : ""}" data-rf="applied">Aplicadas (${appliedCount})</button>
        </div>
      </div>`;

    container.innerHTML = filterBar + (filtered.length ? filtered.map(({ it, idx }) => `
      <div class="rev-row" data-idx="${idx}" style="grid-template-columns:28px 1fr;${it.aplicada ? "opacity:0.65" : ""}">
        <input type="checkbox" class="rev-check" ${it.aprobado ? "checked" : ""} ${it.aplicada ? "disabled title='Ya aplicada en el manuscrito'" : ""} />
        <div>
          <div>
            <span class="rev-badge">${escapeHtml(it.ubicacion)}</span>
            ${it.aplicada ? `<span class="rev-badge" style="color:#166534;border-color:#166534">APLICADA</span>` : (it.aprobado ? `<span class="rev-badge" style="color:var(--accent);border-color:var(--accent);background:#FAF3EE;font-weight:500">PENDIENTE DE APLICAR</span>` : "")}
            <span class="rev-diff">
              ${it.original ? `<span class="rev-old">${escapeHtml(it.original)}</span> → ` : ""}
              <span class="rev-new">${escapeHtml(it.sugerencia)}</span>
            </span>
          </div>
          ${it.motivo ? `<div class="rev-rationale">${escapeHtml(it.motivo)}</div>` : ""}
        </div>
      </div>
    `).join("") : `<div class="rev-empty"><p class="body-muted">No hay elementos en este filtro.</p></div>`);

    container.querySelectorAll("[data-rf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        revFilter = btn.dataset.rf;
        renderRevisionTab();
      });
    });

    container.querySelectorAll(".rev-row").forEach((row) => {
      const idx = Number(row.dataset.idx);
      const chk = row.querySelector(".rev-check");
      if (chk && !chk.disabled) {
        chk.addEventListener("change", async (e) => {
          items[idx].aprobado = e.target.checked;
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
      showToast(`Aplicadas ${res.aplicadas} al manuscrito${res.manuales ? ` (${res.manuales} siguen pendientes)` : ""}.`);
      await loadRevisiones();
    } catch (err) {
      showToast(err.message, true);
      btn.disabled = false;
      btn.textContent = prev;
    }
  });

  // ---- FASE 03: Maquetación ----
  async function loadMaquetacion() {
    const data = await api(`/api/libros/${state.slug}/imagenes`);
    const gal = $("img-gallery");
    if (!data.imagenes.length) {
      gal.innerHTML = `<p class="body-muted">No hay imágenes todavía en <code>02_manuscrito/imagenes/</code>.</p>`;
    } else {
      gal.innerHTML = data.imagenes.map((im) => `
        <div class="img-card">
          <img src="${im.url}" alt="${escapeHtml(im.nombre)}" />
          <div>
            <strong>${escapeHtml(im.nombre)}</strong>
            <div class="mono-meta">${im.ancho_px ? `${im.ancho_px} × ${im.alto_px} px` : "Dimensiones n/d"} · ${(im.bytes / 1024).toFixed(1)} KB</div>
            <div class="mono-meta ${im.apta_300dpi ? "badge-ok" : "badge-warn"}">
              ${im.apta_300dpi === null ? "Formato no PNG/JPG" : (im.apta_300dpi ? "Resolución apta para impresión" : "Revisar resolución (objetivo ≥ 300 dpi)")}
            </div>
          </div>
        </div>
      `).join("");
    }
    $("main-typ-editor").value = data.main_typ || "";
    $("btn-save-typ").disabled = true;
  }

  $("main-typ-editor").addEventListener("input", () => {
    $("btn-save-typ").disabled = !$("main-typ-editor").value.trim();
  });

  $("btn-save-typ").addEventListener("click", async () => {
    try {
      await api(`/api/libros/${state.slug}/main-typ`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contenido: $("main-typ-editor").value }),
      });
      $("btn-save-typ").disabled = true;
      showToast("Guardado 04_maquetacion/main.typ");
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // ---- FASE 04: Galeradas PDF / EPUB ----
  let notesDirty = false;
  function setNotesDirty(dirty) {
    notesDirty = dirty;
    $("btn-save-notes").disabled = !dirty;
  }

  async function loadGaleradas() {
    const book = state.books.find((b) => b.slug === state.slug);
    const { notas } = await api(`/api/libros/${state.slug}/galeradas`);
    state.notas = notas;
    setNotesDirty(false);
    renderNotes();

    const compInfo = book && book.ultima_compilacion_pdf ? ` · PDF ${book.ultima_compilacion_pdf}` : "";
    $("pdf-meta-bar").textContent = book
      ? `${fmtLabel(book.formato)} · ${(book.fuente_cuerpo || "EB Garamond").toUpperCase()} ${(book.tamano_cuerpo || "11pt").toUpperCase()}${compInfo}`
      : "—";

    const epubLink = $("link-epub");
    if (book && book.tiene_epub) {
      epubLink.href = `/api/libros/${state.slug}/epub`;
      epubLink.classList.remove("hidden");
    } else {
      epubLink.classList.add("hidden");
    }

    if (book && book.tiene_pdf) {
      await loadPdfDocument(`/api/libros/${state.slug}/pdf?t=${Date.now()}`);
    } else {
      state.pdfDoc = null;
      $("pdf-empty").classList.remove("hidden");
      $("pdf-spread").classList.add("hidden");
      $("pdf-fallback").classList.add("hidden");
      $("page-indicator").textContent = "Sin PDF";
    }
  }

  async function loadPdfDocument(url) {
    $("pdf-empty").classList.add("hidden");
    if (window.pdfjsLib) {
      try {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc =
          "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
        state.pdfDoc = await window.pdfjsLib.getDocument(url).promise;
        state.pdfPage = Math.min(state.pdfPage, state.pdfDoc.numPages);
        $("pdf-fallback").classList.add("hidden");
        $("pdf-spread").classList.remove("hidden");
        await renderPdfSpread();
        return;
      } catch (e) {
        // Fallback to native browser PDF viewer
      }
    }
    $("pdf-spread").classList.add("hidden");
    $("pdf-fallback").src = url;
    $("pdf-fallback").classList.remove("hidden");
    $("page-indicator").textContent = "Visor nativo";
  }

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

    if (!state.pdfDouble || state.pdfPage === 1) {
      $("wrap-left").classList.remove("hidden");
      $("wrap-right").classList.add("hidden");
      await renderPdfPage(state.pdfPage, $("canvas-left"));
      $("page-indicator").textContent = `Pág. ${state.pdfPage} / ${total}`;
      $("note-page").placeholder = `Pág. ${state.pdfPage}`;
    } else {
      const left = state.pdfPage % 2 === 0 ? state.pdfPage : state.pdfPage - 1;
      const right = left + 1 <= total ? left + 1 : null;
      $("wrap-left").classList.remove("hidden");
      await renderPdfPage(left, $("canvas-left"));
      if (right) {
        $("wrap-right").classList.remove("hidden");
        await renderPdfPage(right, $("canvas-right"));
        $("page-indicator").textContent = `Págs. ${left}–${right} / ${total}`;
      } else {
        $("wrap-right").classList.add("hidden");
        $("page-indicator").textContent = `Pág. ${left} / ${total}`;
      }
    }
  }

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
      el.querySelector(".note-del").addEventListener("click", () => {
        state.pendingDeleteIdx = idx;
        $("modal-confirm").classList.remove("hidden");
      });
    });
  }

  $("btn-confirm-cancel").addEventListener("click", () => {
    state.pendingDeleteIdx = null;
    $("modal-confirm").classList.add("hidden");
  });
  $("btn-confirm-ok").addEventListener("click", () => {
    if (state.pendingDeleteIdx !== null) {
      state.notas.splice(state.pendingDeleteIdx, 1);
      state.pendingDeleteIdx = null;
      setNotesDirty(true);
      renderNotes();
    }
    $("modal-confirm").classList.add("hidden");
  });

  $("btn-save-notes").addEventListener("click", async () => {
    try {
      await api(`/api/libros/${state.slug}/galeradas`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notas: state.notas }),
      });
      setNotesDirty(false);
      showToast("Guardado 03_revisiones/galeradas.md — ya puedes decir «go» en el chat");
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
      const ok = res.pdf_ok || res.epub_ok;
      showToast(ok ? `Listo: ${res.logs.join(" · ")}` : res.logs.join(" · "), !ok);
      await loadBooks(state.slug);
      if (state.phase === "galeradas") await loadGaleradas();
      if (inlineBtn) {
        inlineBtn.disabled = false;
        inlineBtn.textContent = ok ? "PDF y EPUB compilados ✓" : "Compilar PDF + EPUB";
      }
    } catch (err) {
      showToast(err.message, true);
      if (inlineBtn) { inlineBtn.disabled = false; inlineBtn.textContent = "Compilar PDF + EPUB"; }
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
    state.phase = "historial";
    document.querySelectorAll(".phase-item").forEach((b) => b.classList.remove("active"));
    toggleRail(false);
    await loadPhase("historial");
  });
  $("btn-refresh-history").addEventListener("click", loadHistorial);

  // New book modal
  function openNewBookModal() {
    $("new-book-title").value = "";
    $("new-book-slug").value = "";
    $("modal-new-book").classList.remove("hidden");
    $("new-book-title").focus();
  }
  $("btn-new-book").addEventListener("click", openNewBookModal);
  $("btn-empty-create").addEventListener("click", openNewBookModal);
  $("btn-cancel-new").addEventListener("click", () => $("modal-new-book").classList.add("hidden"));

  $("form-new-book").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const created = await api("/api/libros", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titulo: $("new-book-title").value.trim(),
          slug: $("new-book-slug").value.trim() || null,
        }),
      });
      $("modal-new-book").classList.add("hidden");
      showToast(`Libro creado: ${created.slug}`);
      state.phase = "ficha";
      document.querySelectorAll(".phase-item").forEach((b) => b.classList.toggle("active", b.dataset.phase === "ficha"));
      await loadBooks(created.slug);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ---- Ajustes IA ----
  state.aiConfig = { provider: "prompt", gemini_model: "gemini-3.5-flash-lite", claude_model: "claude-3-5-sonnet-latest", has_gemini_key: false, has_claude_key: false };
  const AI_LABELS = { prompt: "Copiar prompt", gemini: "Gemini API", claude: "Claude API" };

  async function loadAiConfig() {
    try {
      const { config } = await api("/api/config");
      state.aiConfig = config;
      $("ai-mode-badge").textContent = AI_LABELS[config.provider] || "Copiar prompt";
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

  $("btn-open-ai").addEventListener("click", async () => {
    await loadAiConfig();
    syncAiModalFields(state.aiConfig.provider);
    setGeminiSelectOptions([state.aiConfig.gemini_model || "gemini-3.5-flash-lite"], state.aiConfig.gemini_model || "gemini-3.5-flash-lite");
    $("ai-claude-model").value = state.aiConfig.claude_model || "claude-3-5-sonnet-latest";
    $("ai-gemini-key").value = "";
    $("ai-gemini-key").placeholder = state.aiConfig.has_gemini_key ? "•••••••• (guardada)" : "AIza...";
    $("ai-claude-key").value = "";
    $("ai-claude-key").placeholder = state.aiConfig.has_claude_key ? "•••••••• (guardada)" : "sk-ant-...";
    $("ai-test-result").textContent = "";
    $("modal-ai").classList.remove("hidden");
  });

  $("ai-provider-grid").addEventListener("click", (e) => {
    const btn = e.target.closest(".preset-card");
    if (btn) syncAiModalFields(btn.dataset.provider);
  });

  $("btn-ai-cancel").addEventListener("click", () => $("modal-ai").classList.add("hidden"));

  $("btn-ai-save").addEventListener("click", async () => {
    const provider = $("ai-provider-grid").querySelector(".preset-card.selected")?.dataset.provider || "prompt";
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
      $("ai-mode-badge").textContent = AI_LABELS[config.provider] || "Copiar prompt";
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

  loadAiConfig();
  loadBooks().catch((err) => showToast(err.message, true));
})();
