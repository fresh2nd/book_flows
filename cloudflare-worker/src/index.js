export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === "/report" && request.method === "POST") {
      try {
        const text = await request.text();
        if (text.length > 32_768) {
          return Response.json({ error: "Payload too large" }, { status: 413, headers: cors });
        }
        const data = JSON.parse(text);
        const now = new Date().toISOString();
        const id = `${now.replace(/[:.]/g, "-")}_${crypto.randomUUID().slice(0, 8)}`;
        const record = {
          id,
          received_at: now,
          app: String(data.app || "Maquetia").slice(0, 40),
          version: String(data.version || "unknown").slice(0, 32),
          os: String(data.os || "unknown").slice(0, 32),
          arch: String(data.arch || "unknown").slice(0, 32),
          action: String(data.action || "").slice(0, 120),
          error: String(data.error || "").slice(0, 4000),
          log_tail: String(data.log_tail || "").slice(0, 6000),
        };
        // Guardar 90 días en KV
        await env.MAQUETIA_LOGS.put(`err:${id}`, JSON.stringify(record), {
          expirationTtl: 60 * 60 * 24 * 90,
        });
        return Response.json({ ok: true, id }, { status: 200, headers: cors });
      } catch (err) {
        return Response.json({ error: "Invalid JSON" }, { status: 400, headers: cors });
      }
    }

    if (url.pathname === "/reports" && request.method === "GET") {
      const auth = request.headers.get("Authorization") || "";
      if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) {
        return Response.json({ error: "Unauthorized" }, { status: 401, headers: cors });
      }
      const list = await env.MAQUETIA_LOGS.list({ prefix: "err:", limit: 50 });
      const items = [];
      for (const k of list.keys.reverse()) {
        const raw = await env.MAQUETIA_LOGS.get(k.name);
        if (raw) items.push(JSON.parse(raw));
      }
      return Response.json({ count: items.length, reports: items }, { status: 200, headers: cors });
    }

    return Response.json({ service: "maquetia-logs", status: "ok" }, { status: 200, headers: cors });
  },
};
