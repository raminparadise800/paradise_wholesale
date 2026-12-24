/**
 * ============================================================================
 * PARADISE WHOLESALE ISTANBUL — STATIC SITE GENERATOR (SSG) & SITEMAP ENGINE
 * Zero-dependency Node 20 script (reads Firestore public REST API directly)
 * Builds SEO-rich, non-duplicate, brand-safe static HTML pages in dist/
 * ============================================================================
 */

import fs from "node:fs";
import path from "node:path";

const SITE_DOMAIN = "https://paradisewholesaler.com";
const FIREBASE_PROJECT_ID = "paradise-wholesale";
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;
const LANGS = ["en", "it", "es"];
const REMOVED_ROOT_DEPT_IDS = new Set(["shoes", "bags-accessories", "bags", "footwear", "accessories"]);

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, "dist");
const BUILD_DATE_ISO = new Date().toISOString();
const BUILD_DATE_SHORT = BUILD_DATE_ISO.slice(0, 10);

/* ----------------------------------------------------------------------------
   1. HELPERS, SLUG DEDUP & FIRESTORE REST PARSER
   ---------------------------------------------------------------------------- */

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function slugify(text, fallback = "item") {
  const s = String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  return s || fallback;
}

function makeUniqueSlug(usedSet, rawSlug, fallbackId = "item", contextLabel = "") {
  const base = slugify(rawSlug, slugify(fallbackId, "item"));
  if (!usedSet.has(base)) {
    usedSet.add(base);
    return base;
  }

  const idSuffix = slugify(fallbackId, "");
  if (idSuffix && !base.endsWith(`-${idSuffix}`)) {
    const withId = `${base}-${idSuffix}`;
    if (!usedSet.has(withId)) {
      usedSet.add(withId);
      console.warn(`[SSG] Duplicate slug "${base}" resolved to "${withId}" (${contextLabel})`);
      return withId;
    }
  }

  let n = 2;
  while (usedSet.has(`${base}-${n}`)) n++;
  const finalSlug = `${base}-${n}`;
  usedSet.add(finalSlug);
  console.warn(`[SSG] Duplicate slug "${base}" resolved to "${finalSlug}" (${contextLabel})`);
  return finalSlug;
}

function parseFirestoreValue(val) {
  if (!val || typeof val !== "object") return null;
  if ("stringValue" in val) return val.stringValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("nullValue" in val) return null;
  if ("timestampValue" in val) return val.timestampValue;
  if ("arrayValue" in val) {
    return (val.arrayValue.values || []).map(parseFirestoreValue);
  }
  if ("mapValue" in val) {
    const out = {};
    const fields = val.mapValue.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = parseFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function parseFirestoreDocument(docJson) {
  if (!docJson || !docJson.fields) return null;
  const out = {};
  if (docJson.name) {
    out.id = docJson.name.split("/").pop();
  }
  for (const [k, v] of Object.entries(docJson.fields)) {
    out[k] = parseFirestoreValue(v);
  }
  return out;
}

async function fetchFirestoreDoc(docPath) {
  try {
    const res = await fetch(`${FIRESTORE_BASE}/${docPath}`);
    if (!res.ok) return null;
    const json = await res.json();
    return parseFirestoreDocument(json);
  } catch (err) {
    console.warn(`[SSG] Warning fetching ${docPath}:`, err.message);
    return null;
  }
}

async function fetchFirestoreCollection(colPath, pageSize = 100) {
  try {
    const res = await fetch(`${FIRESTORE_BASE}/${colPath}?pageSize=${pageSize}`);
    if (!res.ok) return [];
    const json = await res.json();
    return (json.documents || []).map(parseFirestoreDocument).filter(Boolean);
  } catch (err) {
    console.warn(`[SSG] Warning fetching collection ${colPath}:`, err.message);
    return [];
  }
}

function getLocalizedLabel(obj, lang) {
  if (!obj) return "";
  if (typeof obj === "string") return obj;
  if (lang === "it") return obj.labelIt || obj.it || obj.labelEn || obj.en || obj.label || obj.id || "";
  if (lang === "es") return obj.labelEs || obj.es || obj.labelEn || obj.en || obj.label || obj.id || "";
  return obj.labelEn || obj.en || obj.label || obj.id || "";
}

function getLocalizedText(field, lang, fallback = "") {
  if (!field) return fallback;
  if (typeof field === "string") return field;
  if (typeof field === "object") {
    return field[lang] || field.en || field.it || field.es || fallback;
  }
  return String(field);
}

function getStrictLocalizedText(field, lang, fallback = "") {
  if (!field) return fallback;
  if (typeof field === "string") return field;
  if (typeof field === "object") {
    return String(field[lang] || "").trim() || fallback;
  }
  return String(field);
}

function getRawSlugCandidate(obj, lang) {
  if (!obj) return "item";
  const fromSlugs = obj.slugs && typeof obj.slugs === "object" ? obj.slugs[lang] || obj.slugs.en : "";
  if (fromSlugs) return fromSlugs;
  if (obj.slug && lang === "en") return obj.slug;
  const localizedLabel = getLocalizedLabel(obj, lang);
  return localizedLabel || obj.slug || obj.id || "item";
}

function getAvailableArticleLangs(article) {
  if (!article) return ["en"];
  const titleObj = article.title;
  const contentObj = article.content ?? article.body;
  const excerptObj = article.excerpt;

  if (typeof titleObj === "string") {
    const explicit = String(article.lang || "en").toLowerCase();
    return LANGS.includes(explicit) ? [explicit] : ["en"];
  }

  const contentIsMap = Boolean(contentObj && typeof contentObj === "object");
  const available = [];

  for (const l of LANGS) {
    const hasTitle = Boolean(titleObj && typeof titleObj === "object" && String(titleObj[l] || "").trim());
    const hasBody = contentIsMap
      ? Boolean(String(contentObj[l] || "").trim())
      : typeof contentObj === "string"
        ? Boolean(contentObj.trim()) && l === "en"
        : false;
    const hasExcerpt =
      excerptObj && typeof excerptObj === "object"
        ? Boolean(String(excerptObj[l] || "").trim())
        : false;

    if (hasTitle && (hasBody || (!contentIsMap && hasExcerpt))) {
      available.push(l);
    }
  }

  return available.length > 0 ? available : ["en"];
}

function extractYoutubeId(input) {
  const raw = String(input || "").trim();
  if (!raw || raw === "dQw4w9WgXcQ") return "";
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  const m = raw.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|shorts\/|watch\?v=|watch\?.+&v=))([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : "";
}

function safeReplace(str, pattern, replacement) {
  return str.replace(pattern, () => replacement);
}

function writePageFile(relFilePath, html) {
  const fullPath = path.join(DIST_DIR, relFilePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, html, "utf8");
}

/* ----------------------------------------------------------------------------
   2. FETCH LIVE DATA FROM FIRESTORE
   ---------------------------------------------------------------------------- */

async function loadAllLiveData() {
  console.log("[SSG] Fetching public_config and blog_index from Firestore...");
  const [publicConfig, blogIndex] = await Promise.all([
    fetchFirestoreDoc("settings/public_config"),
    fetchFirestoreDoc("settings/blog_index")
  ]);

  const cfg = publicConfig || {};
  const rawTaxonomy = Array.isArray(cfg.taxonomy) ? cfg.taxonomy : [];
  const taxonomy = rawTaxonomy.filter(
    (d) => d && !d.hidden && !REMOVED_ROOT_DEPT_IDS.has(String(d.id || "").toLowerCase())
  );

  // Load products from shards (same logic as core.js)
  const productsMap = new Map();
  const shardIds = Array.from(new Set(["master_catalog", ...taxonomy.map((d) => d.id)]));
  const shardDocs = await Promise.all(shardIds.map((sid) => fetchFirestoreDoc(`catalog_shards/${sid}`)));

  const extraPages = [];
  for (const sData of shardDocs) {
    if (!sData) continue;
    for (const item of sData.items || []) {
      if (item && (item.id || item.sku) && item.stockStatus !== "out_of_stock") {
        productsMap.set(item.id || item.sku, item);
      }
    }
    const totalPages = Number(sData.totalPages) || 1;
    if (sData.department && totalPages > 1) {
      for (let p = 2; p <= totalPages; p++) {
        extraPages.push(fetchFirestoreDoc(`catalog_shards/${sData.department}_p${p}`));
      }
    }
  }

  if (extraPages.length > 0) {
    const extraDocs = await Promise.all(extraPages);
    for (const sData of extraDocs) {
      if (!sData) continue;
      for (const item of sData.items || []) {
        if (item && (item.id || item.sku) && item.stockStatus !== "out_of_stock") {
          productsMap.set(item.id || item.sku, item);
        }
      }
    }
  }

  const allProducts = Array.from(productsMap.values()).sort(
    (a, b) => (Number(b.createdAtMillis) || 0) - (Number(a.createdAtMillis) || 0)
  );

  // Load blog articles (hydrate full content if blog_index only stores summaries)
  let rawBlogs = Array.isArray(blogIndex?.articles) ? blogIndex.articles : [];
  if (rawBlogs.length === 0) {
    rawBlogs = await fetchFirestoreCollection("blogs", 100);
  }

  const blogs = [];
  for (const art of rawBlogs) {
    if (!art || art.hidden === true || art.status === "draft") continue;
    let fullArt = art;
    if (!art.content && !art.body && art.id) {
      const fetched = await fetchFirestoreDoc(`blogs/${art.id}`);
      if (fetched) fullArt = { ...art, ...fetched };
    }
    blogs.push(fullArt);
  }

  // Load videos
  const cVids = Array.isArray(cfg.cargoVideos) ? cfg.cargoVideos : [];
  const sVids = Array.isArray(cfg.showroomVideos) ? cfg.showroomVideos : [];
  const videos = [...cVids, ...sVids]
    .filter((v) => v && typeof v === "object")
    .map((v, i) => {
      const rawLink = v.ytId || v.url || v.videoUrl || v.link || "";
      const ytId = extractYoutubeId(rawLink);
      return {
        id: v.id || `vid_${i}`,
        category: String(v.category || "reviews").toLowerCase(),
        countryLabel: v.countryLabel || v.badge || "🌍 INTERNATIONAL",
        ytId,
        url: !ytId ? v.url || v.videoUrl || rawLink : "",
        thumb: v.thumb || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : `${SITE_DOMAIN}/og-cover.jpg`),
        title: v.title || { en: `Verified Client Review #${i + 1}` }
      };
    })
    .filter((v) => Boolean(v.ytId || v.url));

  console.log(`[SSG] Loaded: ${taxonomy.length} depts, ${allProducts.length} active products, ${blogs.length} articles, ${videos.length} videos.`);
  return { publicConfig: cfg, taxonomy, allProducts, blogs, videos };
}

/* ----------------------------------------------------------------------------
   3. RELATIVE ASSET REWRITER & SEO HEAD BUILDER
   ---------------------------------------------------------------------------- */

function rewriteRelativeAssets(html, depth, lang) {
  const prefix = depth > 0 ? "../".repeat(depth) : "";
  let out = html;

  if (depth > 0) {
    out = out.replace(
      /(src|href)=(["'])(ads-tracking\.js(?:\?[^"']*)?|core\.js(?:\?[^"']*)?|style\.css(?:\?[^"']*)?|og-cover\.jpg|favicon\.ico)\2/gi,
      (_, attr, quote, file) => `${attr}=${quote}${prefix}${file}${quote}`
    );
    out = out.replace(/href=(["'])index\.html(\?[^"']*|#[^"']*)?\1/gi, (_, quote, rest = "") => {
      if (rest && rest.startsWith("?")) return `href=${quote}${prefix}index.html${rest}${quote}`;
      if (rest && rest.startsWith("#")) return `href=${quote}${prefix}${lang === "en" ? "" : `${lang}/`}${rest}${quote}`;
      return `href=${quote}${prefix}${lang === "en" ? "" : `${lang}/`}${quote}`;
    });
    out = out.replace(/href=(["'])reviews\.html(?:\?[^"']*)?\1/gi, (_, quote) => `href=${quote}${prefix}${lang}/reviews/${quote}`);
    out = out.replace(/href=(["'])blog\.html(?:\?[^"']*)?\1/gi, (_, quote) => `href=${quote}${prefix}${lang}/blog/${quote}`);
     out = out.replace(/href=(["'])\.\/\1/gi, (_, quote) => `href=${quote}${prefix}${lang === "en" ? "" : `${lang}/`}${quote}`);
  }

  out = safeReplace(out, /<html\s+lang="[^"]*"/i, `<html lang="${lang}"`);
  return out;
}

function buildSeoHeadBlock({ title, description, canonicalUrl, alternates, ogType = "website", ogImage }) {
  const safeImg = ogImage || `${SITE_DOMAIN}/og-cover.jpg`;
  const validLangs = LANGS.filter((l) => alternates && alternates[l]);
  const defaultHref = (alternates && alternates.en) || (validLangs.length ? alternates[validLangs[0]] : canonicalUrl);

  const altLinks = [
    ...validLangs.map((l) => `<link rel="alternate" hreflang="${l}" id="hreflang-${l}" href="${escapeHtml(alternates[l])}" />`),
    `<link rel="alternate" hreflang="x-default" id="hreflang-default" href="${escapeHtml(defaultHref)}" />`
  ].join("\n  ");

  return `<!-- [SSG-SEO-START] -->
  <title id="seo-page-title">${escapeHtml(title)}</title>
  <meta name="description" id="seo-desc" content="${escapeHtml(description)}" />
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
  <link rel="canonical" id="seo-canonical" href="${escapeHtml(canonicalUrl)}" />
  ${altLinks}
  <meta property="og:type" id="og-type" content="${escapeHtml(ogType)}" />
  <meta property="og:site_name" content="Paradise Wholesale Istanbul" />
  <meta property="og:title" id="og-title" content="${escapeHtml(title)}" />
  <meta property="og:description" id="og-desc" content="${escapeHtml(description)}" />
  <meta property="og:url" id="og-url" content="${escapeHtml(canonicalUrl)}" />
  <meta property="og:image" id="og-image" content="${escapeHtml(safeImg)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${escapeHtml(safeImg)}" />
  <!-- [SSG-SEO-END] -->`;
}

function injectSeoHead(html, seoData) {
  const block = buildSeoHeadBlock(seoData);
  if (/<!--\s*\[SSG-SEO-START\]\s*-->[\s\S]*?<!--\s*\[SSG-SEO-END\]\s*-->/i.test(html)) {
    return safeReplace(html, /<!--\s*\[SSG-SEO-START\]\s*-->[\s\S]*?<!--\s*\[SSG-SEO-END\]\s*-->/i, block);
  }

  let out = html;
  const alts = seoData.alternates || {};
  const defaultHref = alts.en || Object.values(alts)[0] || seoData.canonicalUrl;

  out = safeReplace(out, /<title[^>]*>[\s\S]*?<\/title>/i, `<title>${escapeHtml(seoData.title)}</title>`);
  out = safeReplace(out, /<meta\s+name="description"[^>]*>/i, `<meta name="description" id="seo-desc" content="${escapeHtml(seoData.description)}" />`);
  if (/<link\s+rel="canonical"[^>]*>/i.test(out)) {
    out = safeReplace(out, /<link\s+rel="canonical"[^>]*>/i, `<link rel="canonical" id="seo-canonical" href="${escapeHtml(seoData.canonicalUrl)}" />`);
  }
  for (const l of LANGS) {
    const re = new RegExp(`<link\\s+rel="alternate"\\s+hreflang="${l}"[^>]*>`, "i");
    if (alts[l]) {
      out = safeReplace(out, re, `<link rel="alternate" hreflang="${l}" id="hreflang-${l}" href="${escapeHtml(alts[l])}" />`);
    } else {
      out = safeReplace(out, re, "");
    }
  }
  out = safeReplace(out, /<link\s+rel="alternate"\s+hreflang="x-default"[^>]*>/i, `<link rel="alternate" hreflang="x-default" id="hreflang-default" href="${escapeHtml(defaultHref)}" />`);
  out = safeReplace(out, /<meta\s+property="og:title"[^>]*>/i, `<meta property="og:title" id="og-title" content="${escapeHtml(seoData.title)}" />`);
  out = safeReplace(out, /<meta\s+property="og:description"[^>]*>/i, `<meta property="og:description" id="og-desc" content="${escapeHtml(seoData.description)}" />`);
  out = safeReplace(out, /<meta\s+property="og:url"[^>]*>/i, `<meta property="og:url" id="og-url" content="${escapeHtml(seoData.canonicalUrl)}" />`);
  if (seoData.ogImage) {
    out = safeReplace(out, /<meta\s+property="og:image"[^>]*>/i, `<meta property="og:image" id="og-image" content="${escapeHtml(seoData.ogImage)}" />`);
  }
  return out;
}

function injectJsonLd(html, scriptId, schemaObj) {
  const jsonStr = JSON.stringify(schemaObj);
  const re = new RegExp(`(<script[^>]*id=["']${scriptId}["'][^>]*>)[\\s\\S]*?(<\\/script>)`, "i");
  if (re.test(html)) {
    return safeReplace(html, re, `<script type="application/ld+json" id="${scriptId}">${jsonStr}</script>`);
  }
  return safeReplace(html, /<\/head>/i, `  <script type="application/ld+json" id="${scriptId}">${jsonStr}</script>\n</head>`);
}

function injectSsgContext(html, ctxObj) {
  return safeReplace(
    html,
    /<\/head>/i,
    `  <script>window.__SSG_CONTEXT__ = ${JSON.stringify(ctxObj)};</script>\n</head>`
  );
}

/* ----------------------------------------------------------------------------
   4. UNIQUE ANTI-DUPLICATE SEO COPY ENGINE (EN / IT / ES)
   ---------------------------------------------------------------------------- */

function analyzeProductStats(products) {
  const prices = products.map((p) => Number(p.unitPrice)).filter((n) => n > 0);
  const packs = products.map((p) => parseInt(p.pcsPerPack, 10)).filter((n) => n > 0);
  const sizesSet = new Set();
  for (const p of products) {
    if (p.sizeRange) sizesSet.add(String(p.sizeRange).trim());
  }
  return {
    count: products.length,
    minPrice: prices.length ? Math.min(...prices) : 0,
    maxPrice: prices.length ? Math.max(...prices) : 0,
    minPack: packs.length ? Math.min(...packs) : 4,
    maxPack: packs.length ? Math.max(...packs) : 6,
    topSizes: Array.from(sizesSet).slice(0, 3)
  };
}

function buildCatalogPageSeo({ lang, level, dept, sub, leaf, products, childItems }) {
  const stats = analyzeProductStats(products);
  const deptName = dept ? getLocalizedLabel(dept, lang) : "";
  const subName = sub ? getLocalizedLabel(sub, lang) : "";
  const leafName = leaf ? getLocalizedLabel(leaf, lang) : "";

  const parts = [];
  if (deptName) parts.push(deptName);
  if (subName && !subName.toLowerCase().includes(deptName.toLowerCase())) parts.push(subName);
  else if (subName && !deptName) parts.push(subName);
  if (leafName) parts.push(leafName);
  const fullLabel = parts.join(" ") || "Wholesale Clothing";

  const customObj = leaf || sub || dept || {};
  const customTitle = getLocalizedText(customObj.seoTitle, lang, "");
  const customDesc = getLocalizedText(customObj.seoDescription || customObj.description, lang, "");

  const pricePhrase = {
    en: stats.minPrice > 0 ? `from $${stats.minPrice}/pc` : "at direct wholesale rates",
    it: stats.minPrice > 0 ? `da $${stats.minPrice}/pz` : "a tariffe dirette all'ingrosso",
    es: stats.minPrice > 0 ? `desde $${stats.minPrice}/ud` : "a precios mayoristas directos"
  }[lang];

  const countPhrase = {
    en: stats.count > 0 ? `${stats.count} in-stock models` : "latest seasonal models",
    it: stats.count > 0 ? `${stats.count} modelli disponibili` : "ultimi modelli di stagione",
    es: stats.count > 0 ? `${stats.count} modelos en stock` : "últimos modelos de temporada"
  }[lang];

  const sizeInfo = stats.topSizes.length ? stats.topSizes.join(", ") : "S–XXL";
  const packInfo = stats.minPack === stats.maxPack ? `${stats.minPack}` : `${stats.minPack}–${stats.maxPack}`;
  const childNames = (childItems || []).slice(0, 8).map((c) => getLocalizedLabel(c, lang)).filter(Boolean);

  if (level === "home") {
    const homeSeo = {
      en: {
        title: "Turkey Wholesale Clothing Supplier Istanbul | Paradise Wholesale",
        description: `Direct Laleli & Merter Istanbul wholesale clothing supplier (${countPhrase}). Order from 1 serie pack, unlock best bulk wholesale rates at 25+ pcs, and receive 3–5 day Door-to-Door customs-cleared air cargo worldwide.`,
        h1: "Turkey Wholesale Clothing Supplier — Paradise Istanbul",
        subtitle: "Direct Istanbul Luxury & Premium Apparel Supplier • Serie Packs • 3–5 Days Worldwide Air Cargo",
        seoCopyHtml: ""
      },
      it: {
        title: "Ingrosso Abbigliamento Turchia Istanbul | Fornitore Diretto Paradise",
        description: `Fornitore diretto di abbigliamento all'ingrosso da Laleli e Merter Istanbul (${countPhrase}). Ordina da 1 pacco serie, miglior prezzo ingrosso da 25+ pz e cargo aereo Door-to-Door sdoganato in 3–5 giorni per l'Italia.`,
        h1: "Fornitore Ingrosso Abbigliamento Turchia — Paradise Istanbul",
        subtitle: "Fornitore Diretto di Abbigliamento Premium a Istanbul • Pacchi Serie • Cargo Aereo 3–5 Giorni",
        seoCopyHtml: ""
      },
      es: {
        title: "Ropa al por Mayor Turquía Estambul | Proveedor Directo Paradise",
        description: `Proveedor directo de ropa al por mayor desde Laleli y Merter Estambul (${countPhrase}). Pide desde 1 paquete serie, mejor tarifa mayorista desde 25+ uds y carga aérea Door-to-Door con aduana en 3–5 días a España y Europa.`,
        h1: "Proveedor Ropa al por Mayor Turquía — Paradise Estambul",
        subtitle: "Proveedor Mayorista Directo en Estambul • Paquetes Serie • Carga Aérea 3–5 Días",
        seoCopyHtml: ""
      }
    };
    return homeSeo[lang];
  }

  const templates = {
    en: {
      title: customTitle || `Wholesale ${fullLabel} from Turkey (${countPhrase}) | Paradise Istanbul`,
      description:
        customDesc ||
        `Buy wholesale ${fullLabel} directly from Laleli & Merter, Istanbul ${pricePhrase}. Browse ${countPhrase} in serie packs (${packInfo} pcs/pack, sizes ${sizeInfo}). MOQ from 1 pack, best bulk rate at 25+ pcs & 3–5 day Door-to-Door air cargo.`,
      h1: `Wholesale ${fullLabel} — Direct Istanbul Supplier`,
      subtitle: `${countPhrase} • ${pricePhrase} • Serie packs (${packInfo} pcs) • 3–5 Days Express Air Cargo`,
      seoCopyHeading: `About Our Wholesale ${fullLabel} Collection from Istanbul`,
      seoParagraph1: `Paradise Wholesale supplies boutiques, retail stores, and online fashion distributors with direct Turkish wholesale ${fullLabel} sourced from Istanbul's Merter and Laleli textile hubs. Currently featuring ${countPhrase}${stats.minPrice > 0 ? ` starting ${pricePhrase} up to $${stats.maxPrice}/pc` : ""}, each model is packed in complete size-run serie packs (${packInfo} pcs per pack, common runs: ${sizeInfo}).`,
      seoParagraph2: childNames.length > 0
        ? `Available wholesale ${fullLabel} lines include: ${childNames.join(", ")}. You can start testing fabric and stitching quality from just 1 serie pack, or mix 25+ pieces across any departments to unlock our best wholesale bulk tier with 3–5 business day Door-to-Door customs-cleared air cargo to Europe, UK, USA, and worldwide.`
        : `Every ${fullLabel} wholesale order is inspected before packing at our Istanbul showroom. Order from just 1 serie pack or combine 25+ units across our catalog for the lowest bulk wholesale rate, shipped via 3–5 day Door-to-Door customs-cleared express air cargo.`
    },
    it: {
      title: customTitle || `Ingrosso ${fullLabel} Turchia (${countPhrase}) | Paradise Istanbul`,
      description:
        customDesc ||
        `Acquista ${fullLabel} all'ingrosso direttamente da Istanbul ${pricePhrase}. Scopri ${countPhrase} in pacchi serie completi (${packInfo} pz/pacco, taglie ${sizeInfo}). Ordine minimo 1 pacco, miglior tariffa da 25+ pz e cargo Door-to-Door in Italia in 3–5 giorni.`,
      h1: `Ingrosso ${fullLabel} — Fornitore Diretto Istanbul`,
      subtitle: `${countPhrase} • ${pricePhrase} • Pacchi serie (${packInfo} pz) • Cargo Aereo 3–5 Giorni`,
      seoCopyHeading: `Collezione Ingrosso ${fullLabel} Diretta da Istanbul`,
      seoParagraph1: `Paradise Wholesale rifornisce boutique e negozi in Italia ed Europa con ${fullLabel} all'ingrosso provenienti direttamente dai distretti tessili di Laleli e Merter a Istanbul. Questa selezione include ${countPhrase}${stats.minPrice > 0 ? ` con prezzi ${pricePhrase} fino a $${stats.maxPrice}/pz` : ""}, venduti in pacchi serie assortiti (${packInfo} pezzi per pacco, taglie principali: ${sizeInfo}).`,
      seoParagraph2: childNames.length > 0
        ? `Le linee disponibili in ${fullLabel} comprendono: ${childNames.join(", ")}. Puoi iniziare anche con 1 solo pacco serie per valutare i tessuti oppure combinare 25+ pezzi da tutto il catalogo per sbloccare il miglior prezzo all'ingrosso con consegna cargo aereo Door-to-Door sdoganata in 3–5 giorni lavorativi.`
        : `Ogni ordine all'ingrosso di ${fullLabel} viene controllato nel nostro showroom di Istanbul prima della spedizione. Ordina da 1 pacco serie o raggiungi 25+ pezzi misti per la migliore tariffa ingrosso con consegna porta a porta in 3–5 giorni.`
    },
    es: {
      title: customTitle || `Mayorista ${fullLabel} Turquía (${countPhrase}) | Paradise Estambul`,
      description:
        customDesc ||
        `Compra ${fullLabel} al por mayor directo desde Estambul ${pricePhrase}. Explora ${countPhrase} en paquetes serie completos (${packInfo} uds/paquete, tallas ${sizeInfo}). Pedido mínimo desde 1 paquete, mejor precio desde 25+ uds y carga aérea Door-to-Door en 3–5 días.`,
      h1: `Mayorista ${fullLabel} — Proveedor Directo Estambul`,
      subtitle: `${countPhrase} • ${pricePhrase} • Paquetes serie (${packInfo} uds) • Carga Aérea 3–5 Días`,
      seoCopyHeading: `Colección al por Mayor de ${fullLabel} desde Estambul`,
      seoParagraph1: `Paradise Wholesale abastece a boutiques y tiendas en España, Europa y América con ${fullLabel} al por mayor directamente desde los centros textiles de Laleli y Merter en Estambul. Actualmente ofrecemos ${countPhrase}${stats.minPrice > 0 ? ` ${pricePhrase} hasta $${stats.maxPrice}/ud` : ""}, en paquetes serie con curva completa de tallas (${packInfo} unidades por paquete, tallas habituales: ${sizeInfo}).`,
      seoParagraph2: childNames.length > 0
        ? `Las líneas disponibles en ${fullLabel} incluyen: ${childNames.join(", ")}. Puedes probar nuestra calidad desde 1 solo paquete serie o combinar 25+ unidades entre categorías para activar el mejor precio mayorista con carga aérea Door-to-Door con aduana incluida en 3–5 días hábiles.`
        : `Cada pedido mayorista de ${fullLabel} pasa por control de calidad en nuestro showroom de Estambul. Empieza desde 1 paquete serie o mezcla 25+ piezas para obtener el mejor precio mayorista con envío puerta a puerta en 3–5 días.`
    }
  };

  const t = templates[lang];
  const seoCopyHtml = `
    <section id="ssg-category-seo-copy" style="max-width:1200px; margin:22px auto 0; padding:0 12px;">
      <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:16px; padding:18px 20px; box-shadow:0 2px 10px rgba(15,23,42,0.04);">
        <h2 style="font-size:1.05rem; font-weight:800; color:#0f172a; margin-bottom:8px;">${escapeHtml(t.seoCopyHeading)}</h2>
        <p style="font-size:0.84rem; color:#475569; line-height:1.7; margin-bottom:10px;">${escapeHtml(t.seoParagraph1)}</p>
        <p style="font-size:0.84rem; color:#475569; line-height:1.7;">${escapeHtml(t.seoParagraph2)}</p>
      </div>
    </section>`;

  return { ...t, seoCopyHtml };
}

/* ----------------------------------------------------------------------------
   5. HTML PRE-RENDER BUILDERS (CATALOG, REVIEWS, BLOG)
   ---------------------------------------------------------------------------- */

function renderStaticCategoryCardsHtml(items, lang, urlBuilder) {
  if (!items || items.length === 0) return "";
  return items
    .map((item, idx) => {
      const label = escapeHtml(getLocalizedLabel(item, lang));
      const href = escapeHtml(urlBuilder(item));
      const img = escapeHtml(
        item.image || "https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=500&q=75"
      );
      const priorityAttrs =
        idx < 4
          ? 'loading="eager" fetchpriority="high" decoding="async"'
          : 'loading="lazy" decoding="async"';
      return `
        <a href="${href}" class="visual-cat-card">
          <img src="${img}" alt="${label}" width="400" height="500" ${priorityAttrs} />
          <div class="visual-cat-overlay">
            <div class="visual-cat-name">${label}</div>
            <div class="visual-cat-meta"><span>➔</span></div>
          </div>
        </a>`;
    })
    .join("\n");
}
function renderStaticProductCardsHtml(products, lang) {
  if (!products || products.length === 0) return "";
  const unitTxt = lang === "it" ? "/ pz" : lang === "es" ? "/ ud" : "/ pc";
  const pcsTxt = lang === "it" ? "pz" : lang === "es" ? "uds" : "pcs";

  return products
    .slice(0, 16)
    .map((p) => {
      const sku = escapeHtml(p.sku || p.id || "PRD");
      const title = escapeHtml(getLocalizedText(p.publicTitle, lang, `Wholesale Apparel ${sku}`));
      const price = Number(p.unitPrice || 0);
      const pcs = Math.max(1, parseInt(p.pcsPerPack, 10) || 6);
      const img = escapeHtml(p.thumbUrl || p.imageUrl || (Array.isArray(p.images) && p.images[0]) || "");
      const sizes = escapeHtml(p.sizeRange || "S - M - L - XL");

      return `
        <article class="prod-card" data-prod-card="${sku}">
          <div class="prod-media-box">
            ${img ? `<img src="${img}" alt="${title}" loading="lazy" decoding="async" />` : ""}
          </div>
          <div class="prod-info-body">
            <div class="prod-price-pack-row">
              <span class="prod-unit-price">$${price} <small>${unitTxt}</small></span>
              <span class="prod-pack-badge">${pcs} ${pcsTxt} ($${(price * pcs).toFixed(0)})</span>
            </div>
            <div class="prod-title-line">${title}</div>
            <div class="prod-size-line">${sizes} • <strong>${sku}</strong></div>
          </div>
        </article>`;
    })
    .join("\n");
}

function buildCatalogSchema({ canonicalUrl, title, description, lang, breadcrumbs, products }) {
  const graph = [
    {
      "@type": "CollectionPage",
      "@id": `${canonicalUrl}#collection`,
      url: canonicalUrl,
      name: title,
      description,
      inLanguage: lang
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: breadcrumbs.map((b, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: b.name,
        item: b.url
      }))
    }
  ];

  if (products && products.length > 0) {
    graph.push({
      "@type": "ItemList",
      numberOfItems: products.length,
      itemListElement: products.slice(0, 20).map((p, i) => {
        const sku = p.sku || p.id || `PRD-${i + 1}`;
        const name = getLocalizedText(p.publicTitle, lang, `Wholesale Apparel ${sku}`);
        const img = p.imageUrl || p.thumbUrl || (Array.isArray(p.images) && p.images[0]) || `${SITE_DOMAIN}/og-cover.jpg`;
        return {
          "@type": "ListItem",
          position: i + 1,
          item: {
            "@type": "Product",
            sku,
            name,
            image: img,
            brand: { "@type": "Brand", name: "Paradise Wholesale Istanbul" },
            offers: {
              "@type": "Offer",
              priceCurrency: "USD",
              price: Number(p.unitPrice || 0),
              availability: "https://schema.org/InStock",
              url: `${SITE_DOMAIN}/?product=${encodeURIComponent(sku)}`
            }
          }
        };
      })
    });
  }

  return { "@context": "https://schema.org", "@graph": graph };
}

function renderCatalogHtml({
  templateHtml,
  lang,
  depth,
  seo,
  canonicalUrl,
  alternates,
  ogImage,
  breadcrumbs,
  categoryCardsHtml,
  productCardsHtml,
  products,
  isHome,
  ssgContext
}) {
  let html = rewriteRelativeAssets(templateHtml, depth, lang);
  html = injectSeoHead(html, {
    title: seo.title,
    description: seo.description,
    canonicalUrl,
    alternates,
    ogType: "website",
    ogImage
  });

  html = injectSsgContext(html, {
    ...ssgContext,
    lang,
    canonicalUrl,
    alternates
  });

html = safeReplace(
    html,
    /(<h1[^>]*id=["']view-context-heading["'][^>]*>)[\s\S]*?(<\/h1>)/i,
    `<h1 class="view-context-title" id="view-context-heading">${escapeHtml(seo.h1)}</h1>`
  );
  html = safeReplace(
    html,
    /(<(?:span|p)[^>]*id=["']view-context-subtitle["'][^>]*>)[\s\S]*?(<\/(?:span|p)>)/i,
    `<span class="view-context-subtitle" id="view-context-subtitle" data-i18n="homeSubtitle">${escapeHtml(seo.subtitle)}</span>`
  );

  if (categoryCardsHtml) {
    html = safeReplace(
      html,
      /(<div[^>]*id=["']visual-categories-grid["'][^>]*>)[\s\S]*?(<\/div>)/i,
      `<div class="visual-cards-grid" id="visual-categories-grid">\n${categoryCardsHtml}\n</div>`
    );
  } else {
    html = safeReplace(
      html,
      /<section\s+id=["']visual-categories-section["'][^>]*>/i,
      `<section id="visual-categories-section" style="display:none;">`
    );
  }

  if (productCardsHtml) {
    html = safeReplace(
      html,
      /<section\s+id=["']products-catalog-section["'][^>]*>/i,
      `<section id="products-catalog-section" style="display:block;">`
    );
    html = safeReplace(
      html,
      /(<div[^>]*id=["']products-catalog-grid["'][^>]*>)[\s\S]*?(<\/div>)/i,
      `<div class="products-catalog-grid" id="products-catalog-grid">\n${productCardsHtml}\n</div>`
    );
  }
  if (!isHome && seo.seoCopyHtml) {
    html = safeReplace(html, /(<footer\b)/i, `${seo.seoCopyHtml}\n<footer`);
  }

  const schema = buildCatalogSchema({
    canonicalUrl,
    title: seo.title,
    description: seo.description,
    lang,
    breadcrumbs,
    products: isHome ? [] : products
  });
  html = injectJsonLd(html, "seo-json-ld", schema);

  return html;
}

function renderReviewsPageHtml({ templateHtml, lang, depth, canonicalUrl, alternates, videos }) {
  const metaByLang = {
    en: {
      title: "Verified Customer Reviews, Air Cargo & Quality | Paradise Wholesale Istanbul",
      desc: `Watch ${videos.length || "verified"} wholesale client reviews from Europe, UK & USA, live order packing & 3–5 day air cargo dispatches, and close-up Turkish fabric quality checks from Paradise Wholesale Istanbul.`
    },
    it: {
      title: "Recensioni Verificate, Cargo Aereo e Qualità | Paradise Wholesale Istanbul",
      desc: `Guarda ${videos.length || "le"} recensioni reali dei clienti boutique in Italia ed Europa, imballaggio ordini cargo espresso e controllo qualità tessuti da Paradise Wholesale Istanbul.`
    },
    es: {
      title: "Reseñas Verificadas, Carga Aérea y Calidad | Paradise Wholesale Estambul",
      desc: `Mira ${videos.length || "las"} reseñas reales de clientes mayoristas en España y Europa, embalaje diario de carga aérea exprés y control de calidad desde Paradise Wholesale Estambul.`
    }
  };

  let html = rewriteRelativeAssets(templateHtml, depth, lang);
  html = injectSeoHead(html, {
    title: metaByLang[lang].title,
    description: metaByLang[lang].desc,
    canonicalUrl,
    alternates,
    ogType: "website",
    ogImage: `${SITE_DOMAIN}/og-cover.jpg`
  });

  html = injectSsgContext(html, { lang, page: "reviews", canonicalUrl, alternates });
  html = safeReplace(
    html,
    /const urlLang = \(params\.get\("lang"\) \|\| ""\)\.toLowerCase\(\);/,
    `const urlLang = (params.get("lang") || (window.__SSG_CONTEXT__ && window.__SSG_CONTEXT__.lang) || "").toLowerCase();`
  );

  const videoSchema = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: metaByLang[lang].title,
    description: metaByLang[lang].desc,
    url: canonicalUrl,
    inLanguage: lang,
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: videos.length,
      itemListElement: videos.slice(0, 30).map((v, idx) => ({
        "@type": "VideoObject",
        position: idx + 1,
        name: getLocalizedText(v.title, lang, `Paradise Wholesale Review #${idx + 1}`),
        description: `${getLocalizedText(v.title, lang, "Client Review")} — ${v.countryLabel} | Paradise Wholesale Istanbul`,
        thumbnailUrl: [v.thumb],
        uploadDate: "2026-01-01T00:00:00+03:00",
        embedUrl: v.ytId ? `https://www.youtube.com/embed/${v.ytId}` : v.url || canonicalUrl,
        publisher: {
          "@type": "Organization",
          name: "Paradise Wholesale Clothing Istanbul",
          url: SITE_DOMAIN
        }
      }))
    }
  };
  html = injectJsonLd(html, "seo-reviews-video-schema", videoSchema);
  return html;
}

function renderBlogListHtml({ templateHtml, lang, depth, canonicalUrl, alternates, blogRecords }) {
  const metaByLang = {
    en: {
      title: "Wholesale Fashion & Textile Export Blog | Paradise Wholesale Istanbul",
      desc: "Official B2B wholesale fashion magazine by Paradise Wholesale Clothing Istanbul. Expert guides on importing clothing from Laleli & Merter, flexible MOQ from 1 pack, and Door-to-Door air cargo."
    },
    it: {
      title: "Blog Ingrosso Abbigliamento & Export Turchia | Paradise Wholesale Istanbul",
      desc: "Rivista B2B ufficiale di Paradise Wholesale Istanbul. Guide pratiche su importazione abbigliamento da Laleli e Merter in Italia, MOQ da 1 pacco serie e cargo aereo Door-to-Door."
    },
    es: {
      title: "Blog de Ropa al por Mayor y Exportación Turquía | Paradise Wholesale Estambul",
      desc: "Revista B2B oficial de Paradise Wholesale Estambul. Guías expertas para importar ropa desde Laleli y Merter a España y Europa, pedido mínimo desde 1 paquete y carga aérea puerta a puerta."
    }
  };

  let html = rewriteRelativeAssets(templateHtml, depth, lang);
  html = injectSeoHead(html, {
    title: metaByLang[lang].title,
    description: metaByLang[lang].desc,
    canonicalUrl,
    alternates,
    ogType: "website",
    ogImage: `${SITE_DOMAIN}/og-cover.jpg`
  });

  html = injectSsgContext(html, { lang, page: "blog_list", canonicalUrl, alternates });
  html = safeReplace(
    html,
    /const urlLang = \(params\.get\("lang"\) \|\| ""\)\.toLowerCase\(\);/,
    `const urlLang = (params.get("lang") || (window.__SSG_CONTEXT__ && window.__SSG_CONTEXT__.lang) || "").toLowerCase();`
  );

  const langBlogs = blogRecords.filter((rec) => rec.availableLangs.includes(lang));
  if (langBlogs.length > 0) {
    const readLabel = lang === "it" ? "Leggi l'Articolo →" : lang === "es" ? "Leer Artículo →" : "Read Full Article →";
    const cardsHtml = `
      <div class="blog-grid">
        ${langBlogs
          .map((rec) => {
            const art = rec.article;
            const slug = rec.slugs[lang];
            const href = `${SITE_DOMAIN}/${lang}/blog/${slug}/`;
            const title = getStrictLocalizedText(art.title, lang, getLocalizedText(art.title, lang, "Wholesale Guide"));
            const excerpt = getStrictLocalizedText(art.excerpt, lang, "");
            const img = art.coverImage || art.imageUrl || `${SITE_DOMAIN}/og-cover.jpg`;
            return `
              <article class="blog-card">
                <a href="${escapeHtml(href)}" class="blog-media">
                  <img src="${escapeHtml(img)}" alt="${escapeHtml(title)}" loading="lazy" width="800" height="500" />
                </a>
                <div class="blog-content">
                  <span class="blog-tag">${escapeHtml(String(art.category || "B2B GUIDE").toUpperCase())}</span>
                  <h2 class="blog-title"><a href="${escapeHtml(href)}">${escapeHtml(title)}</a></h2>
                  <p class="blog-excerpt">${escapeHtml(excerpt)}</p>
                  <a href="${escapeHtml(href)}" style="margin-top:auto; font-size:0.84rem; font-weight:800; color:var(--gold-dark);">${escapeHtml(readLabel)}</a>
                </div>
              </article>`;
          })
          .join("\n")}
      </div>`;
    html = safeReplace(
      html,
      /<div id="blog-list-container"[^>]*>[\s\S]*?<\/div>/i,
      `<div id="blog-list-container" aria-live="polite">${cardsHtml}</div>`
    );
  }

  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Blog",
        "@id": `${canonicalUrl}#blog`,
        name: metaByLang[lang].title,
        description: metaByLang[lang].desc,
        url: canonicalUrl,
        inLanguage: lang,
        publisher: { "@type": "Organization", name: "Paradise Wholesale Clothing", url: `${SITE_DOMAIN}/` }
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_DOMAIN}/${lang === "en" ? "" : `${lang}/`}` },
          { "@type": "ListItem", position: 2, name: "B2B Blog", item: canonicalUrl }
        ]
      }
    ]
  };
  html = injectJsonLd(html, "dynamic-blog-schema", schema);
  return html;
}

function renderSingleBlogArticleHtml({ templateHtml, lang, depth, canonicalUrl, alternates, article, slug }) {
  const title = getStrictLocalizedText(article.title, lang, getLocalizedText(article.title, lang, "Wholesale Buying Guide"));
  const desc = getStrictLocalizedText(
    article.metaDescription,
    lang,
    getStrictLocalizedText(article.excerpt, lang, title)
  );
  const rawBody = getStrictLocalizedText(
    article.content,
    lang,
    getStrictLocalizedText(article.body, lang, `<p>${escapeHtml(desc)}</p>`)
  );
  const coverImg = article.coverImage || article.imageUrl || `${SITE_DOMAIN}/og-cover.jpg`;

  let html = rewriteRelativeAssets(templateHtml, depth, lang);
  html = injectSeoHead(html, {
    title: `${title} | Paradise Wholesale Istanbul`,
    description: desc,
    canonicalUrl,
    alternates,
    ogType: "article",
    ogImage: coverImg
  });

  html = injectSsgContext(html, {
    lang,
    page: "blog_article",
    slug: article.id || slug,
    canonicalUrl,
    alternates
  });
  html = safeReplace(
    html,
    /const urlLang = \(params\.get\("lang"\) \|\| ""\)\.toLowerCase\(\);/,
    `const urlLang = (params.get("lang") || (window.__SSG_CONTEXT__ && window.__SSG_CONTEXT__.lang) || "").toLowerCase();`
  );
  html = safeReplace(
    html,
    /const slugOrId = params\.get\("slug"\) \|\| params\.get\("id"\) \|\| window\.location\.hash\.replace\(\/\^#\/, ""\);/,
    `const slugOrId = params.get("slug") || params.get("id") || (window.__SSG_CONTEXT__ && window.__SSG_CONTEXT__.slug) || window.location.hash.replace(/^#/, "");`
  );

  html = safeReplace(html, /<div id="blog-list-view">/i, `<div id="blog-list-view" style="display: none;">`);
  html = safeReplace(html, /<div id="blog-article-view" style="display: none;">/i, `<div id="blog-article-view" style="display: block;">`);
  html = safeReplace(html, /<h1 id="article-main-title"[^>]*>[\s\S]*?<\/h1>/i, `<h1 id="article-main-title" class="section-title" style="color:#ffffff; font-size:clamp(1.7rem, 3.4vw, 2.6rem); max-width:920px;">${escapeHtml(title)}</h1>`);
  html = safeReplace(html, /<span id="article-breadcrumb-title"[^>]*>[\s\S]*?<\/span>/i, `<span id="article-breadcrumb-title" style="color:#ffffff;">${escapeHtml(title)}</span>`);
  html = safeReplace(html, /<div class="article-prose" id="article-content-body">[\s\S]*?<\/div>/i, `<div class="article-prose" id="article-content-body">${rawBody}</div>`);

  const graph = [
    {
      "@type": "BlogPosting",
      "@id": `${canonicalUrl}#post`,
      mainEntityOfPage: canonicalUrl,
      headline: title,
      description: desc,
      image: [coverImg],
      datePublished: article.createdAtIso || BUILD_DATE_ISO,
      dateModified: article.updatedAtIso || article.createdAtIso || BUILD_DATE_ISO,
      inLanguage: lang,
      author: { "@type": "Organization", name: "Paradise Wholesale Clothing Istanbul", url: `${SITE_DOMAIN}/` },
      publisher: { "@type": "Organization", name: "Paradise Wholesale Clothing", url: `${SITE_DOMAIN}/` }
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_DOMAIN}/${lang === "en" ? "" : `${lang}/`}` },
        { "@type": "ListItem", position: 2, name: "B2B Blog", item: `${SITE_DOMAIN}/${lang}/blog/` },
        { "@type": "ListItem", position: 3, name: title, item: canonicalUrl }
      ]
    }
  ];

  const rawFaqs = Array.isArray(article.faqs) ? article.faqs : article.faqs?.[lang] || [];
  const validFaqs = (Array.isArray(rawFaqs) ? rawFaqs : [])
    .map((f) => ({ q: getStrictLocalizedText(f.question || f.q, lang), a: getStrictLocalizedText(f.answer || f.a, lang) }))
    .filter((f) => f.q && f.a);
  if (validFaqs.length > 0) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: validFaqs.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a }
      }))
    });
  }

  html = injectJsonLd(html, "dynamic-blog-schema", { "@context": "https://schema.org", "@graph": graph });
  return html;
}

/* ----------------------------------------------------------------------------
   6. SITEMAP.XML GENERATOR (DYNAMIC HREFLANG ONLY FOR REAL LANGUAGES)
   ---------------------------------------------------------------------------- */

function generateSitemapXml(entries) {
  const urlsXml = entries
    .map((entry) => {
      let altTags = "";
      if (entry.alternates) {
        const validLangs = LANGS.filter((l) => entry.alternates[l]);
        const defaultHref = entry.alternates.en || (validLangs.length ? entry.alternates[validLangs[0]] : entry.loc);
        altTags = [
          ...validLangs.map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${escapeXml(entry.alternates[l])}" />`),
          `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(defaultHref)}" />`
        ].join("\n");
      }
      return `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    <lastmod>${escapeXml(entry.lastmod || BUILD_DATE_SHORT)}</lastmod>
    <changefreq>${entry.changefreq || "weekly"}</changefreq>
    <priority>${entry.priority || "0.8"}</priority>
${altTags}
  </url>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urlsXml}
</urlset>
`;
}

/* ----------------------------------------------------------------------------
   7. COPY STATIC ASSETS & PATCH CORE.JS NESTED LINKS IN DIST/
   ---------------------------------------------------------------------------- */

function copyRootStaticAssets() {
  const excludeDirs = new Set([".git", ".github", "node_modules", "dist", "scripts"]);
  const entries = fs.readdirSync(ROOT_DIR, { withFileTypes: true });

  for (const entry of entries) {
    if (excludeDirs.has(entry.name)) continue;
    const srcPath = path.join(ROOT_DIR, entry.name);
    const dstPath = path.join(DIST_DIR, entry.name);

    if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    } else if (entry.isDirectory()) {
      fs.cpSync(srcPath, dstPath, { recursive: true });
    }
  }

  const distCorePath = path.join(DIST_DIR, "core.js");
  if (fs.existsSync(distCorePath)) {
    let coreCode = fs.readFileSync(distCorePath, "utf8");
    coreCode = safeReplace(
      coreCode,
      /a\.href = `reviews\.html\$\{langSuffix\}`;/g,
      "a.href = `${getBaseRootUrl()}${coreState.lang || 'en'}/reviews/`;"
    );
    coreCode = safeReplace(
      coreCode,
      /a\.href = `blog\.html\$\{langSuffix\}`;/g,
      "a.href = `${getBaseRootUrl()}${coreState.lang || 'en'}/blog/`;"
    );
    fs.writeFileSync(distCorePath, coreCode, "utf8");
  }
}

/* ----------------------------------------------------------------------------
   8. PRE-COMPUTE GUARANTEED-UNIQUE SLUGS (ANTI-COLLISION)
   ---------------------------------------------------------------------------- */

function buildUniqueTaxonomyPlan(taxonomy, allProducts) {
  const usedDeptSlugs = {
    en: new Set(["reviews", "blog", "en", "it", "es"]),
    it: new Set(["reviews", "blog", "en", "it", "es"]),
    es: new Set(["reviews", "blog", "en", "it", "es"])
  };

  return taxonomy.map((dept) => {
    const deptProducts = allProducts.filter((p) => p.department === dept.id);
    const deptSlugs = {};
    for (const l of LANGS) {
      deptSlugs[l] = makeUniqueSlug(usedDeptSlugs[l], getRawSlugCandidate(dept, l), dept.id, `dept:${l}`);
    }

    const usedSubSlugs = { en: new Set(), it: new Set(), es: new Set() };
    const activeSubs = (dept.subcategories || [])
      .filter((sc) => sc && !sc.hidden)
      .map((sub) => {
        const subProducts = deptProducts.filter((p) => p.subcategory === sub.id);
        const subSlugs = {};
        for (const l of LANGS) {
          subSlugs[l] = makeUniqueSlug(usedSubSlugs[l], getRawSlugCandidate(sub, l), sub.id, `sub:${dept.id}:${l}`);
        }

        const usedLeafSlugs = { en: new Set(), it: new Set(), es: new Set() };
        const activeLeaves = (sub.leaves || [])
          .filter((lf) => {
            if (!lf || lf.hidden) return false;
            const lfId = String(lf.id || "").toLowerCase();
            const lfEn = String(lf.labelEn || "").toLowerCase();
            const count = subProducts.filter((p) => {
              const pLeaf = String(p.leafSub || "").toLowerCase();
              return pLeaf === lfId || (lfEn && pLeaf === lfEn);
            }).length;
            return count > 0;
          })
          .map((leaf) => {
            const lfId = String(leaf.id || "").toLowerCase();
            const lfEn = String(leaf.labelEn || "").toLowerCase();
            const leafProducts = subProducts.filter((p) => {
              const pLeaf = String(p.leafSub || "").toLowerCase();
              return pLeaf === lfId || (lfEn && pLeaf === lfEn);
            });
            const leafSlugs = {};
            for (const l of LANGS) {
              leafSlugs[l] = makeUniqueSlug(
                usedLeafSlugs[l],
                getRawSlugCandidate(leaf, l),
                leaf.id,
                `leaf:${dept.id}/${sub.id}:${l}`
              );
            }
            return { leaf, leafSlugs, leafProducts };
          });

        return { sub, subSlugs, subProducts, activeLeaves };
      });

    return { dept, deptSlugs, deptProducts, activeSubs };
  });
}

function buildUniqueBlogPlan(blogs) {
  const usedBlogSlugs = { en: new Set(), it: new Set(), es: new Set() };

  return blogs.map((article) => {
    const availableLangs = getAvailableArticleLangs(article);
    const slugs = {};
    for (const l of availableLangs) {
      slugs[l] = makeUniqueSlug(
        usedBlogSlugs[l],
        getRawSlugCandidate(article, l),
        article.id || "guide",
        `blog:${l}`
      );
    }
    return { article, availableLangs, slugs };
  });
}

/* ----------------------------------------------------------------------------
   9. MAIN BUILD ORCHESTRATOR
   ---------------------------------------------------------------------------- */

async function main() {
  console.log("[SSG] Starting clean build into dist/ ...");
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DIST_DIR, { recursive: true });

  copyRootStaticAssets();

  const indexTemplate = fs.readFileSync(path.join(ROOT_DIR, "index.html"), "utf8");
  const reviewsTemplate = fs.readFileSync(path.join(ROOT_DIR, "reviews.html"), "utf8");
  const blogTemplate = fs.readFileSync(path.join(ROOT_DIR, "blog.html"), "utf8");

  const { taxonomy, allProducts, blogs, videos } = await loadAllLiveData();
  const taxonomyPlan = buildUniqueTaxonomyPlan(taxonomy, allProducts);
  const blogPlan = buildUniqueBlogPlan(blogs);

  const sitemapEntries = [];
  let pagesBuilt = 0;

  // --- A. HOME PAGES (/, /en/, /it/, /es/) ---
  const homeAlternates = {
    en: `${SITE_DOMAIN}/`,
    it: `${SITE_DOMAIN}/it/`,
    es: `${SITE_DOMAIN}/es/`
  };

  for (const lang of LANGS) {
    const seo = buildCatalogPageSeo({
      lang,
      level: "home",
      products: allProducts,
      childItems: taxonomy
    });
    const deptCardsHtml = renderStaticCategoryCardsHtml(
      taxonomyPlan.map((d) => d.dept),
      lang,
      (d) => {
        const plan = taxonomyPlan.find((x) => x.dept.id === d.id);
        return `${SITE_DOMAIN}/${lang}/${plan.deptSlugs[lang]}/`;
      }
    );

    const homeHtml = renderCatalogHtml({
      templateHtml: indexTemplate,
      lang,
      depth: lang === "en" ? 0 : 1,
      seo,
      canonicalUrl: homeAlternates[lang],
      alternates: homeAlternates,
      ogImage: `${SITE_DOMAIN}/og-cover.jpg`,
      breadcrumbs: [{ name: "Home", url: homeAlternates[lang] }],
      categoryCardsHtml: deptCardsHtml,
      productCardsHtml: "",
      products: allProducts,
      isHome: true,
      ssgContext: { page: "home" }
    });

    if (lang === "en") {
      writePageFile("index.html", homeHtml);
      pagesBuilt++;
      const enSubHtml = renderCatalogHtml({
        templateHtml: indexTemplate,
        lang: "en",
        depth: 1,
        seo,
        canonicalUrl: homeAlternates.en,
        alternates: homeAlternates,
        ogImage: `${SITE_DOMAIN}/og-cover.jpg`,
        breadcrumbs: [{ name: "Home", url: homeAlternates.en }],
        categoryCardsHtml: deptCardsHtml,
        productCardsHtml: "",
        products: allProducts,
        isHome: true,
        ssgContext: { page: "home" }
      });
      writePageFile("en/index.html", enSubHtml);
      pagesBuilt++;
    } else {
      writePageFile(`${lang}/index.html`, homeHtml);
      pagesBuilt++;
    }

    sitemapEntries.push({
      loc: homeAlternates[lang],
      alternates: homeAlternates,
      changefreq: "daily",
      priority: "1.0"
    });
  }

  // --- B. DEPARTMENT, CATEGORY & LEAF PAGES ---
  for (const { dept, deptSlugs, deptProducts, activeSubs } of taxonomyPlan) {
    const deptAlternates = {
      en: `${SITE_DOMAIN}/en/${deptSlugs.en}/`,
      it: `${SITE_DOMAIN}/it/${deptSlugs.it}/`,
      es: `${SITE_DOMAIN}/es/${deptSlugs.es}/`
    };

    for (const lang of LANGS) {
      const seo = buildCatalogPageSeo({
        lang,
        level: "dept",
        dept,
        products: deptProducts,
        childItems: activeSubs.map((s) => s.sub)
      });

      const subCardsHtml = renderStaticCategoryCardsHtml(
        activeSubs.map((s) => s.sub),
        lang,
        (sc) => {
          const sPlan = activeSubs.find((x) => x.sub.id === sc.id);
          return `${SITE_DOMAIN}/${lang}/${deptSlugs[lang]}/${sPlan.subSlugs[lang]}/`;
        }
      );

      const deptHtml = renderCatalogHtml({
        templateHtml: indexTemplate,
        lang,
        depth: 2,
        seo,
        canonicalUrl: deptAlternates[lang],
        alternates: deptAlternates,
        ogImage: dept.image || `${SITE_DOMAIN}/og-cover.jpg`,
        breadcrumbs: [
          { name: "Home", url: homeAlternates[lang] },
          { name: getLocalizedLabel(dept, lang), url: deptAlternates[lang] }
        ],
        categoryCardsHtml: subCardsHtml,
        productCardsHtml: activeSubs.length === 0 ? renderStaticProductCardsHtml(deptProducts, lang) : "",
        products: deptProducts,
        isHome: false,
        ssgContext: { page: "dept", deptId: dept.id }
      });

      writePageFile(`${lang}/${deptSlugs[lang]}/index.html`, deptHtml);
      pagesBuilt++;

      sitemapEntries.push({
        loc: deptAlternates[lang],
        alternates: deptAlternates,
        changefreq: "daily",
        priority: "0.9"
      });
    }

    for (const { sub, subSlugs, subProducts, activeLeaves } of activeSubs) {
      const subAlternates = {
        en: `${SITE_DOMAIN}/en/${deptSlugs.en}/${subSlugs.en}/`,
        it: `${SITE_DOMAIN}/it/${deptSlugs.it}/${subSlugs.it}/`,
        es: `${SITE_DOMAIN}/es/${deptSlugs.es}/${subSlugs.es}/`
      };

      for (const lang of LANGS) {
        const seo = buildCatalogPageSeo({
          lang,
          level: "sub",
          dept,
          sub,
          products: subProducts,
          childItems: activeLeaves.map((l) => l.leaf)
        });

        const subHtml = renderCatalogHtml({
          templateHtml: indexTemplate,
          lang,
          depth: 3,
          seo,
          canonicalUrl: subAlternates[lang],
          alternates: subAlternates,
          ogImage: sub.image || dept.image || `${SITE_DOMAIN}/og-cover.jpg`,
          breadcrumbs: [
            { name: "Home", url: homeAlternates[lang] },
            { name: getLocalizedLabel(dept, lang), url: deptAlternates[lang] },
            { name: getLocalizedLabel(sub, lang), url: subAlternates[lang] }
          ],
          categoryCardsHtml: "",
          productCardsHtml: renderStaticProductCardsHtml(subProducts, lang),
          products: subProducts,
          isHome: false,
          ssgContext: { page: "sub", deptId: dept.id, subId: sub.id }
        });

        writePageFile(`${lang}/${deptSlugs[lang]}/${subSlugs[lang]}/index.html`, subHtml);
        pagesBuilt++;

        sitemapEntries.push({
          loc: subAlternates[lang],
          alternates: subAlternates,
          changefreq: "daily",
          priority: "0.85"
        });
      }

      for (const { leaf, leafSlugs, leafProducts } of activeLeaves) {
        const leafAlternates = {
          en: `${SITE_DOMAIN}/en/${deptSlugs.en}/${subSlugs.en}/${leafSlugs.en}/`,
          it: `${SITE_DOMAIN}/it/${deptSlugs.it}/${subSlugs.it}/${leafSlugs.it}/`,
          es: `${SITE_DOMAIN}/es/${deptSlugs.es}/${subSlugs.es}/${leafSlugs.es}/`
        };

        for (const lang of LANGS) {
          const seo = buildCatalogPageSeo({
            lang,
            level: "leaf",
            dept,
            sub,
            leaf,
            products: leafProducts,
            childItems: []
          });

          const leafHtml = renderCatalogHtml({
            templateHtml: indexTemplate,
            lang,
            depth: 4,
            seo,
            canonicalUrl: leafAlternates[lang],
            alternates: leafAlternates,
            ogImage: leaf.image || sub.image || dept.image || `${SITE_DOMAIN}/og-cover.jpg`,
            breadcrumbs: [
              { name: "Home", url: homeAlternates[lang] },
              { name: getLocalizedLabel(dept, lang), url: deptAlternates[lang] },
              { name: getLocalizedLabel(sub, lang), url: subAlternates[lang] },
              { name: getLocalizedLabel(leaf, lang), url: leafAlternates[lang] }
            ],
            categoryCardsHtml: "",
            productCardsHtml: renderStaticProductCardsHtml(leafProducts, lang),
            products: leafProducts,
            isHome: false,
            ssgContext: { page: "leaf", deptId: dept.id, subId: sub.id, leafId: leaf.id }
          });

          writePageFile(`${lang}/${deptSlugs[lang]}/${subSlugs[lang]}/${leafSlugs[lang]}/index.html`, leafHtml);
          pagesBuilt++;

          sitemapEntries.push({
            loc: leafAlternates[lang],
            alternates: leafAlternates,
            changefreq: "weekly",
            priority: "0.75"
          });
        }
      }
    }
  }

  // --- C. REVIEWS PAGES (/en/reviews/, /it/reviews/, /es/reviews/) ---
  const reviewsAlternates = {
    en: `${SITE_DOMAIN}/en/reviews/`,
    it: `${SITE_DOMAIN}/it/reviews/`,
    es: `${SITE_DOMAIN}/es/reviews/`
  };

  for (const lang of LANGS) {
    const revHtml = renderReviewsPageHtml({
      templateHtml: reviewsTemplate,
      lang,
      depth: 2,
      canonicalUrl: reviewsAlternates[lang],
      alternates: reviewsAlternates,
      videos
    });
    writePageFile(`${lang}/reviews/index.html`, revHtml);
    pagesBuilt++;

    sitemapEntries.push({
      loc: reviewsAlternates[lang],
      alternates: reviewsAlternates,
      changefreq: "weekly",
      priority: "0.8"
    });
  }
  writePageFile(
    "reviews.html",
    renderReviewsPageHtml({
      templateHtml: reviewsTemplate,
      lang: "en",
      depth: 0,
      canonicalUrl: reviewsAlternates.en,
      alternates: reviewsAlternates,
      videos
    })
  );

  // --- D. BLOG LIST & SINGLE ARTICLES (ONLY REAL TRANSLATED LANGUAGES) ---
  const blogAlternates = {
    en: `${SITE_DOMAIN}/en/blog/`,
    it: `${SITE_DOMAIN}/it/blog/`,
    es: `${SITE_DOMAIN}/es/blog/`
  };

  for (const lang of LANGS) {
    const bListHtml = renderBlogListHtml({
      templateHtml: blogTemplate,
      lang,
      depth: 2,
      canonicalUrl: blogAlternates[lang],
      alternates: blogAlternates,
      blogRecords: blogPlan
    });
    writePageFile(`${lang}/blog/index.html`, bListHtml);
    pagesBuilt++;

    sitemapEntries.push({
      loc: blogAlternates[lang],
      alternates: blogAlternates,
      changefreq: "weekly",
      priority: "0.8"
    });
  }
  writePageFile(
    "blog.html",
    renderBlogListHtml({
      templateHtml: blogTemplate,
      lang: "en",
      depth: 0,
      canonicalUrl: blogAlternates.en,
      alternates: blogAlternates,
      blogRecords: blogPlan
    })
  );

  for (const { article, availableLangs, slugs } of blogPlan) {
    const artAlternates = {};
    for (const l of availableLangs) {
      artAlternates[l] = `${SITE_DOMAIN}/${l}/blog/${slugs[l]}/`;
    }

    for (const l of availableLangs) {
      const artHtml = renderSingleBlogArticleHtml({
        templateHtml: blogTemplate,
        lang: l,
        depth: 3,
        canonicalUrl: artAlternates[l],
        alternates: artAlternates,
        article,
        slug: slugs[l]
      });
      writePageFile(`${l}/blog/${slugs[l]}/index.html`, artHtml);
      pagesBuilt++;

      sitemapEntries.push({
        loc: artAlternates[l],
        alternates: artAlternates,
        lastmod: (article.updatedAtIso || article.createdAtIso || BUILD_DATE_ISO).slice(0, 10),
        changefreq: "monthly",
        priority: "0.75"
      });
    }
  }

  // --- E. WRITE SITEMAP.XML ---
  const sitemapXml = generateSitemapXml(sitemapEntries);
  writePageFile("sitemap.xml", sitemapXml);

  console.log(`[SSG] Done! Generated ${pagesBuilt} static HTML pages and ${sitemapEntries.length} URLs in dist/sitemap.xml.`);
}

main().catch((err) => {
  console.error("[SSG] Build failed:", err);
  process.exit(1);
});
