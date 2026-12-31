// api/vitrine-redirect.js — Vercel Edge Function
// Route : /vitrine/:slug  (voir vercel.json)
// Renvoie la MÊME page à tous (visiteurs et robots) : index.html du site, enrichi avec
// le titre, la description, les balises de partage, les données structurées Schema.org
// et le contenu texte de la vitrine, directement dans le HTML initial (SEO).
// Le site React se charge ensuite par-dessus normalement.

export const config = { runtime: "edge" };

const SUPABASE_URL  = "https://mvkcgrextvxlzkqsyscm.supabase.co";
const SUPABASE_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12a2NncmV4dHZ4bHprcXN5c2NtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzMyMjIwNDcsImV4cCI6MjA4ODc5ODA0N30.dvVbB0E5F-vhZMYlzIl4r-N1jOrRgrNZsp4xbDI_Nho";
const DOMAIN        = "https://marcheduroi.com";
const DEFAULT_IMAGE = `${DOMAIN}/icons/icon-512x512.png`;

const FIELDS = "name,type,slogan,description,ville,quartier,address,von,phone,phone2,whatsapp,email,hours,services,faq,custom_fields,news,logo_url,cover_url,photos,documents,gps_lat,gps_lng,facebook,website,instagram,active";

// ── Utilitaires ──────────────────────────────────────────────────
const esc = (v) => String(v ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const nl   = (v) => esc(v).replace(/\r?\n/g, "<br>");
const clip = (v, n) => { const t = String(v ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
const jsonForScript = (o) => JSON.stringify(o).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
const photoUrl = (p) => (typeof p === "string" ? p : (p && p.url) || "");
const photoCaption = (p) => (p && typeof p === "object" && p.caption) || "";
const telHref = (p) => "tel:" + String(p || "").replace(/[^\d+]/g, "");
const asList = (v) => (Array.isArray(v) ? v : []);

// Type Schema.org adapté à l'activité
const schemaType = (t) => {
  const x = String(t || "").toLowerCase();
  if (/pharmac/.test(x)) return "Pharmacy";
  if (/dentaire|dentiste/.test(x)) return "Dentist";
  if (/clinique|cabinet m|maternit|laboratoire|ophtalm|kin[eé]s/.test(x)) return "MedicalClinic";
  if (/restaurant/.test(x)) return "Restaurant";
  if (/maquis|buvette|fast|bar|lounge|p[aâ]tisserie|boulanger/.test(x)) return "FoodEstablishment";
  if (/h[oô]tel|auberge/.test(x)) return "LodgingBusiness";
  if (/[eé]cole|coll[eè]ge|lyc[eé]e|universit|complexe scolaire|cr[eè]che|formation/.test(x)) return "EducationalOrganization";
  return "LocalBusiness";
};

// Remplace (ou ajoute) une balise <meta>, supprime les doublons
function setMeta(html, attr, key, content) {
  const re  = new RegExp(`<meta\\s+${attr}=["']${key}["'][^>]*>`, "gi");
  const tag = `<meta ${attr}="${key}" content="${esc(content)}" />`;
  if (!new RegExp(`<meta\\s+${attr}=["']${key}["']`, "i").test(html)) {
    return html.replace("</head>", () => tag + "\n</head>");
  }
  let first = true;
  return html.replace(re, () => (first ? ((first = false), tag) : ""));
}

export default async function handler(req) {
  const url      = new URL(req.url);
  const segments = url.pathname.split("/").filter(Boolean);
  const slug     = segments[1];

  if (!slug) {
    return new Response(null, { status: 302, headers: { Location: DOMAIN, "Cache-Control": "no-store" } });
  }

  // Page de base du site (même fichier pour tout le monde)
  let indexHtml;
  try {
    const r = await fetch(`${url.origin}/index.html`);
    if (!r.ok) throw new Error("index.html introuvable");
    indexHtml = await r.text();
  } catch (e) {
    return new Response("Service momentanément indisponible. Réessayez dans un instant.", {
      status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const htmlHeaders = { "Content-Type": "text/html; charset=utf-8" };

  // Données de la vitrine
  let s = null, lookupOk = false;
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/structures?slug=eq.${encodeURIComponent(slug)}&active=is.true&select=${FIELDS}&limit=1`,
      { headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}` } }
    );
    if (res.ok) { const data = await res.json(); s = (Array.isArray(data) && data[0]) || null; lookupOk = true; }
  } catch (e) { /* on sert la page de base */ }

  // Base indisponible : page de base sans enrichissement, jamais mise en cache
  if (!lookupOk) {
    return new Response(indexHtml, { status: 200, headers: { ...htmlHeaders, "Cache-Control": "no-store" } });
  }
  // Vitrine absente ou inactive : vraie réponse 404 (le site affiche "Vitrine introuvable")
  if (!s) {
    return new Response(indexHtml, {
      status: 404,
      headers: { ...htmlHeaders, "Cache-Control": "public, max-age=0, s-maxage=60", "X-Robots-Tag": "noindex" },
    });
  }

  // ── Textes SEO ─────────────────────────────────────────────────
  const pageUrl = `${DOMAIN}/vitrine/${encodeURIComponent(decodeURIComponent(slug))}`;
  const place   = [s.quartier, s.ville].filter(Boolean).join(", ");
  const title   = `${s.name} — ${s.type}${place ? " à " + place : ""} | MarchéduRoi`;
  const desc    = clip(
    [`${s.name}, ${s.type}${place ? " à " + place : ""}.`, s.slogan, s.description || s.services].filter(Boolean).join(" "),
    158
  );
  const photos  = asList(s.photos);
  const image   = s.cover_url || s.logo_url || photoUrl(photos[0]) || DEFAULT_IMAGE;
  const shareTitle = `${s.name} | MarchéduRoi`;

  // ── Données structurées Schema.org ────────────────────────────
  const images = [s.cover_url, s.logo_url, ...photos.map(photoUrl)].filter(Boolean).slice(0, 6);
  const ld = {
    "@context": "https://schema.org",
    "@type": schemaType(s.type),
    name: s.name,
    url: pageUrl,
    description: clip(s.description || s.slogan || "", 300) || undefined,
    image: images.length ? images : undefined,
    telephone: s.phone || undefined,
    email: s.email || undefined,
    address: {
      "@type": "PostalAddress",
      streetAddress: [s.address, s.quartier].filter(Boolean).join(", ") || undefined,
      addressLocality: s.ville || undefined,
      addressCountry: "BJ",
    },
    geo: (s.gps_lat && s.gps_lng)
      ? { "@type": "GeoCoordinates", latitude: Number(s.gps_lat), longitude: Number(s.gps_lng) }
      : undefined,
    sameAs: [s.facebook, s.website, s.instagram].filter(Boolean).length
      ? [s.facebook, s.website, s.instagram].filter(Boolean) : undefined,
  };

  // ── Contenu texte visible (remplacé par le site au chargement) ─
  const faq    = asList(s.faq).filter((q) => q && q.question);
  const custom = asList(s.custom_fields).filter((f) => f && f.label && f.value);
  const news   = asList(s.news).filter((n) => n && n.title).slice(0, 10);
  const docs   = asList(s.documents).filter((d) => d && d.url).slice(0, 10);
  const caps   = photos.map(photoCaption).filter(Boolean);
  const addressLines = [s.address, s.quartier, s.ville].filter(Boolean).map(esc).join(", ");

  const body = `<main id="seo-vitrine" style="max-width:750px;margin:0 auto;padding:24px;color:#E8E8F0;font-family:Sora,Arial,sans-serif;line-height:1.7">
<header>
<p style="color:#10B981;font-weight:700;margin:0 0 6px">${esc(s.type)}</p>
<h1 style="margin:0 0 8px">${esc(s.name)}</h1>
${s.slogan ? `<p style="font-style:italic;color:#9A9AB0;margin:0 0 16px">${esc(s.slogan)}</p>` : ""}
</header>
${s.description ? `<section><h2>Présentation de ${esc(s.name)}</h2><p>${nl(s.description)}</p></section>` : ""}
${s.services ? `<section><h2>Services proposés</h2><p>${nl(s.services)}</p></section>` : ""}
<section><h2>Adresse et contact</h2>
<address style="font-style:normal">
${addressLines ? `<p>📍 ${addressLines}</p>` : ""}
${s.von ? `<p>Repère : ${esc(s.von)}</p>` : ""}
${s.phone ? `<p>📞 <a href="${esc(telHref(s.phone))}" style="color:#10B981">${esc(s.phone)}</a></p>` : ""}
${s.phone2 ? `<p>📞 <a href="${esc(telHref(s.phone2))}" style="color:#10B981">${esc(s.phone2)}</a></p>` : ""}
${s.whatsapp ? `<p>WhatsApp : ${esc(s.whatsapp)}</p>` : ""}
${s.email ? `<p>Email : ${esc(s.email)}</p>` : ""}
</address>
</section>
${s.hours ? `<section><h2>Horaires d'ouverture</h2><p>${nl(s.hours)}</p></section>` : ""}
${faq.length ? `<section><h2>Questions fréquentes</h2>${faq.map((q) => `<h3>${esc(q.question)}</h3><p>${nl(q.reponse || "")}</p>`).join("")}</section>` : ""}
${custom.map((f) => `<section><h2>${esc(f.label)}</h2><p>${nl(f.value)}</p></section>`).join("")}
${docs.length ? `<section><h2>Documents à télécharger</h2><ul>${docs.map((d) => `<li><a href="${esc(d.url)}">${esc(d.name || "Document")} (PDF)</a></li>`).join("")}</ul></section>` : ""}
${news.length ? `<section><h2>Actualités et promotions</h2>${news.map((n) => `<h3>${esc(n.title)}</h3>${n.content ? `<p>${nl(n.content)}</p>` : ""}`).join("")}</section>` : ""}
${caps.length ? `<section><h2>Galerie photos</h2><ul>${caps.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></section>` : ""}
<p><a href="/" style="color:#10B981">MarchéduRoi — annonces, boutiques et vitrines au Bénin</a></p>
</main>`;

  // ── Assemblage ─────────────────────────────────────────────────
  let html = indexHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${esc(title)}</title>`);
  html = setMeta(html, "name", "description", desc);
  html = setMeta(html, "property", "og:title", shareTitle);
  html = setMeta(html, "property", "og:description", desc);
  html = setMeta(html, "property", "og:image", image);
  html = setMeta(html, "property", "og:url", pageUrl);
  html = setMeta(html, "property", "og:type", "website");
  html = setMeta(html, "name", "twitter:title", shareTitle);
  html = setMeta(html, "name", "twitter:description", desc);
  html = setMeta(html, "name", "twitter:image", image);
  html = html.replace(/<meta\s+property=["']og:image:(width|height|alt)["'][^>]*>\s*/gi, "");

  const canonical = `<link rel="canonical" href="${esc(pageUrl)}" />`;
  html = /<link\s+rel=["']canonical["']/i.test(html)
    ? html.replace(/<link\s+rel=["']canonical["'][^>]*>/i, () => canonical)
    : html.replace("</head>", () => canonical + "\n</head>");

  html = html.replace("</head>", () => `<script type="application/ld+json">${jsonForScript(ld)}</script>\n</head>`);
  html = html.replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${body}</div>`);

  return new Response(html, {
    status: 200,
    headers: { ...htmlHeaders, "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600" },
  });
}
