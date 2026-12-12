/**
 * ============================================================================
 * PARADISE WHOLESALE CLOTHING ISTANBUL
 * File: ads-tracking.js (Phase 1 — 90-Day Attribution, Cookie Sync & Consent v2)
 * ============================================================================
 */

(function () {
  "use strict";

  /* ==========================================================================
     === شروع [MODULE-01: CONFIG, SAFE STORAGE, COOKIE & ISTANBUL TIME] ===
     راهنما: تنظیمات کلیدهای حافظه، کوکی اختصاصی دامنه (۹۰ روزه)، منطقه زمانی
     رسمی ترکیه (+03:00) و فهرست کشورهای اروپایی برای استاندارد رضایت گوگل.
     ========================================================================== */
  const ATTRIBUTION_STORAGE_KEY = "paradise_ads_attribution_v1";
  const ATTRIBUTION_COOKIE_NAME = "pw_ads_attr_v1";
  const CONSENT_STORAGE_KEY = "paradise_consent_mode_v2";
  const RETENTION_DAYS = 90;
  const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000;

  const EEA_UK_CH_REGIONS = [
    "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR",
    "DE", "GR", "HU", "IS", "IE", "IT", "LV", "LI", "LT", "LU",
    "MT", "NL", "NO", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
    "GB", "CH"
  ];

  const TRACKED_PARAMS = [
    "gclid",
    "gbraid",
    "wbraid",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term"
  ];

  function safeStorageGet(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function safeStorageRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
  }

  function writeFirstPartyCookie(name, valueObj, days) {
    try {
      const expires = new Date(Date.now() + days * 86400000).toUTCString();
      const secureFlag = window.location.protocol === "https:" ? "; Secure" : "";
      document.cookie =
        name +
        "=" +
        encodeURIComponent(JSON.stringify(valueObj)) +
        "; expires=" +
        expires +
        "; path=/; SameSite=Lax" +
        secureFlag;
    } catch (e) {}
  }

  function readFirstPartyCookie(name) {
    try {
      const prefix = name + "=";
      const parts = String(document.cookie || "").split(";");
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i].trim();
        if (part.indexOf(prefix) === 0) {
          return JSON.parse(decodeURIComponent(part.slice(prefix.length)));
        }
      }
    } catch (e) {}
    return null;
  }

  function deleteFirstPartyCookie(name) {
    try {
      document.cookie = name + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax";
    } catch (e) {}
  }

  /**
   * خروجی استاندارد دقیق برای اکانت گوگل ادز با منطقه زمانی ترکیه:
   * yyyy-MM-dd HH:mm:ss+03:00
   */
  function formatIstanbulTime(inputDate) {
    const d = inputDate instanceof Date ? inputDate : new Date(inputDate || Date.now());
    if (isNaN(d.getTime())) return "";
    const shifted = new Date(d.getTime() + ISTANBUL_OFFSET_MS);
    const pad = (n) => String(n).padStart(2, "0");
    return (
      shifted.getUTCFullYear() +
      "-" + pad(shifted.getUTCMonth() + 1) +
      "-" + pad(shifted.getUTCDate()) +
      " " + pad(shifted.getUTCHours()) +
      ":" + pad(shifted.getUTCMinutes()) +
      ":" + pad(shifted.getUTCSeconds()) +
      "+03:00"
    );
  }

  function getActiveSiteLang() {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlLang = (params.get("lang") || "").trim().toLowerCase();
      if (urlLang === "en" || urlLang === "it" || urlLang === "es") return urlLang;

      const path = String(window.location.pathname || "").toLowerCase();
      const pathMatch = path.match(/(?:^|\/)(en|it|es)(?:\/|$)/);
      if (pathMatch) return pathMatch[1];

      const htmlLang = String(document.documentElement.lang || "").trim().toLowerCase().slice(0, 2);
      if (htmlLang === "it" || htmlLang === "es") return htmlLang;

      const saved = (localStorage.getItem("paradise_lang") || "").trim().toLowerCase();
      if (saved === "en" || saved === "it" || saved === "es") return saved;
    } catch (e) {}
    return "en";
  }

  function getCleanLandingPath() {
    try {
      const path = String(window.location.pathname || "/").trim();
      return path || "/";
    } catch (e) {
      return "/";
    }
  }
  /* === پایان [MODULE-01: CONFIG, SAFE STORAGE, COOKIE & ISTANBUL TIME] === */


  /* ==========================================================================
     === شروع [MODULE-02: ATTRIBUTION CAPTURE & 90-DAY RETENTION ENGINE] ===
     راهنما: خواندن پارامترهای تبلیغاتی از آدرس مرورگر، نگهداری همزمان در
     حافظه مرورگر و کوکی دامنه تا ۹۰ روز و حفظ اطلاعات در بازدیدهای مستقیم.
     ========================================================================== */
  function readValidStoredAttribution() {
    let stored = safeStorageGet(ATTRIBUTION_STORAGE_KEY);
    if (!stored || typeof stored !== "object") {
      stored = readFirstPartyCookie(ATTRIBUTION_COOKIE_NAME);
      if (stored && typeof stored === "object") {
        safeStorageSet(ATTRIBUTION_STORAGE_KEY, stored);
      }
    }
    if (!stored || typeof stored !== "object") return null;

    const nowMs = Date.now();
    const expiresMs = Number(stored.expires_at_ms) || 0;
    if (expiresMs > 0 && nowMs > expiresMs) {
      safeStorageRemove(ATTRIBUTION_STORAGE_KEY);
      deleteFirstPartyCookie(ATTRIBUTION_COOKIE_NAME);
      return null;
    }
    return stored;
  }

  function isSameSignalPayload(existing, incoming) {
    if (!existing) return false;
    for (let i = 0; i < TRACKED_PARAMS.length; i++) {
      const key = TRACKED_PARAMS[i];
      const oldVal = String(existing[key] || "");
      const newVal = String(incoming[key] || "");
      if (oldVal !== newVal) return false;
    }
    return true;
  }

  function captureAttributionFromUrl() {
    const existing = readValidStoredAttribution();
    let params;
    try {
      params = new URLSearchParams(window.location.search);
    } catch (e) {
      return existing;
    }

    const incoming = {};
    let hasNewSignal = false;

    for (let i = 0; i < TRACKED_PARAMS.length; i++) {
      const key = TRACKED_PARAMS[i];
      const val = (params.get(key) || "").trim();
      incoming[key] = val;
      if (val) hasNewSignal = true;
    }

    // اگر کاربر بدون شناسه کلیک یا منبع تبلیغاتی وارد شد، داده قبلی دست‌نخورده می‌ماند
    if (!hasNewSignal) {
      return existing;
    }

    // اگر کاربر دقیقاً همان آدرس تبلیغاتی قبلی را رفرش کرد، زمان اولیه حفظ شود
    if (existing && isSameSignalPayload(existing, incoming)) {
      return existing;
    }

    const nowMs = Date.now();
    const expiresMs = nowMs + RETENTION_MS;

    const record = {
      gclid: incoming.gclid,
      gbraid: incoming.gbraid,
      wbraid: incoming.wbraid,
      utm_source: incoming.utm_source,
      utm_medium: incoming.utm_medium,
      utm_campaign: incoming.utm_campaign,
      utm_term: incoming.utm_term,
      landing_page: getCleanLandingPath(),
      site_lang: getActiveSiteLang(),
      captured_at: formatIstanbulTime(nowMs),
      captured_at_ms: nowMs,
      expires_at: formatIstanbulTime(expiresMs),
      expires_at_ms: expiresMs
    };

    safeStorageSet(ATTRIBUTION_STORAGE_KEY, record);
    writeFirstPartyCookie(ATTRIBUTION_COOKIE_NAME, record, RETENTION_DAYS);
    return record;
  }

  /**
   * نسخه فشرده فقط شامل فیلدهای غیرخالی (مناسب برای سند سفارش و پل انتقال کوتاه)
   */
  function getCompactAttribution() {
    const full = readValidStoredAttribution();
    if (!full) return null;

    const compact = {};
    const fields = [
      "gclid",
      "gbraid",
      "wbraid",
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "landing_page",
      "site_lang",
      "captured_at"
    ];

    for (let i = 0; i < fields.length; i++) {
      const k = fields[i];
      if (full[k]) compact[k] = full[k];
    }

    if (full.captured_at_ms) compact.captured_at_ms = full.captured_at_ms;
    return Object.keys(compact).length > 0 ? compact : null;
  }
  /* === پایان [MODULE-02: ATTRIBUTION CAPTURE & 90-DAY RETENTION ENGINE] === */


 /* ==========================================================================
     === شروع [MODULE-03: GOOGLE CONSENT MODE V2 ENGINE (EEA + GB + CH)] ===
     راهنما: تنظیم پیش‌فرض رضایت کاربر قبل از لود تگ گوگل/GTM با محدوده
     اروپا، پشتیبانی از انتخاب جداگانه آمار و تبلیغات و ارسال رویدادهای dataLayer.
     ========================================================================== */
  function ensureGtagQueue() {
    window.dataLayer = window.dataLayer || [];
    if (typeof window.gtag !== "function") {
      window.gtag = function () {
        window.dataLayer.push(arguments);
      };
    }
  }

  function normalizeConsentValue(val) {
    return String(val || "").toLowerCase() === "granted" ? "granted" : "denied";
  }

  function getStoredConsentRecord() {
    const raw = safeStorageGet(CONSENT_STORAGE_KEY);
    if (!raw || typeof raw !== "object" || !raw.decided) return null;
    return {
      ad_storage: normalizeConsentValue(raw.ad_storage),
      analytics_storage: normalizeConsentValue(raw.analytics_storage),
      ad_user_data: normalizeConsentValue(raw.ad_user_data),
      ad_personalization: normalizeConsentValue(raw.ad_personalization),
      decided: true,
      updated_at: raw.updated_at || formatIstanbulTime(Date.now())
    };
  }

  function getConsentState() {
    const stored = getStoredConsentRecord();
    const base = stored || {
      ad_storage: "denied",
      analytics_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      decided: false,
      updated_at: ""
    };

    return {
      ad_storage: base.ad_storage,
      analytics_storage: base.analytics_storage,
      ad_user_data: base.ad_user_data,
      ad_personalization: base.ad_personalization,
      ad_user_data_upper: base.ad_user_data === "granted" ? "GRANTED" : "DENIED",
      ad_personalization_upper: base.ad_personalization === "granted" ? "GRANTED" : "DENIED",
      decided: base.decided,
      updated_at: base.updated_at
    };
  }

  function initConsentModeV2Default() {
    ensureGtagQueue();

    // پیش‌فرض عمومی برای کاربران خارج از اروپا
    window.gtag("consent", "default", {
      ad_storage: "granted",
      analytics_storage: "granted",
      ad_user_data: "granted",
      ad_personalization: "granted"
    });

    // پیش‌فرض سخت‌گیرانه GDPR برای کشورهای اروپا، بریتانیا و سوئیس
    window.gtag("consent", "default", {
      ad_storage: "denied",
      analytics_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      wait_for_update: 500,
      region: EEA_UK_CH_REGIONS
    });

    window.gtag("set", "url_passthrough", true);
    window.gtag("set", "ads_data_redaction", true);

    const saved = getStoredConsentRecord();
    if (saved) {
      window.gtag("consent", "update", {
        ad_storage: saved.ad_storage,
        analytics_storage: saved.analytics_storage,
        ad_user_data: saved.ad_user_data,
        ad_personalization: saved.ad_personalization
      });
    }
  }

  function applyGranularConsentChoice(analyticsAllowed, advertisingAllowed) {
    ensureGtagQueue();
    const analyticsStatus = analyticsAllowed ? "granted" : "denied";
    const adsStatus = advertisingAllowed ? "granted" : "denied";

    const record = {
      ad_storage: adsStatus,
      analytics_storage: analyticsStatus,
      ad_user_data: adsStatus,
      ad_personalization: adsStatus,
      decided: true,
      updated_at: formatIstanbulTime(Date.now())
    };

    safeStorageSet(CONSENT_STORAGE_KEY, record);

    window.gtag("consent", "update", {
      ad_storage: record.ad_storage,
      analytics_storage: record.analytics_storage,
      ad_user_data: record.ad_user_data,
      ad_personalization: record.ad_personalization
    });

    if (analyticsAllowed) {
      window.dataLayer.push({ event: "consent_accepted_analytics" });
    }
    if (advertisingAllowed) {
      window.dataLayer.push({ event: "consent_accepted_advertising" });
    } else {
      window.dataLayer.push({ event: "consent_rejected_advertising" });
    }

    hideConsentBanner();
    return getConsentState();
  }

  function applyUserConsentChoice(grantAll) {
    return applyGranularConsentChoice(Boolean(grantAll), Boolean(grantAll));
  }
  /* === پایان [MODULE-03: GOOGLE CONSENT MODE V2 ENGINE (EEA + GB + CH)] === */


  /* ==========================================================================
     === شروع [MODULE-04: TWO-LAYER HIGH-CONVERSION 3-LANG CONSENT BANNER] ===
     راهنما: بنر دو مرحله‌ای با دکمه برجسته «پذیرش همه» و لینک ظریف «گزینه‌های انتخابی»
     دارای data-nosnippet، بدون پس‌زمینه مات و بدون پرش صفحه در موبایل.
     ========================================================================== */
  const CONSENT_TEXTS = {
    en: {
      title: "Privacy & Cookies",
      desc: "We use cookies to show accurate wholesale prices, keep your cart saved, and improve our catalog.",
      acceptAll: "Accept All",
      manage: "Manage Options",
      essentialTitle: "Essential Cookies",
      essentialDesc: "Required for cart, currency & site functions",
      alwaysOn: "Always On",
      analyticsTitle: "Analytics",
      analyticsDesc: "Helps us improve catalog speed and products",
      adsTitle: "Advertising",
      adsDesc: "Measures ad effectiveness and relevant offers",
      saveChoices: "Save Preferences"
    },
    it: {
      title: "Privacy e Cookie",
      desc: "Utilizziamo i cookie per salvare il tuo carrello all'ingrosso, mostrare i prezzi corretti e migliorare il catalogo.",
      acceptAll: "Accetta Tutti",
      manage: "Gestisci Opzioni",
      essentialTitle: "Cookie Essenziali",
      essentialDesc: "Necessari per carrello, valuta e funzioni base",
      alwaysOn: "Sempre Attivi",
      analyticsTitle: "Statistiche",
      analyticsDesc: "Ci aiuta a migliorare velocità e catalogo",
      adsTitle: "Pubblicità",
      adsDesc: "Misura l'efficacia degli annunci e delle offerte",
      saveChoices: "Salva Preferenze"
    },
    es: {
      title: "Privacidad y Cookies",
      desc: "Usamos cookies para guardar tu carrito mayorista, mostrar precios exactos y mejorar nuestro catálogo.",
      acceptAll: "Aceptar Todo",
      manage: "Gestionar Opciones",
      essentialTitle: "Cookies Esenciales",
      essentialDesc: "Necesarias para carrito, moneda y funciones básicas",
      alwaysOn: "Siempre Activas",
      analyticsTitle: "Analítica",
      analyticsDesc: "Nos ayuda a mejorar la velocidad y el catálogo",
      adsTitle: "Publicidad",
      adsDesc: "Mide el rendimiento de anuncios y ofertas",
      saveChoices: "Guardar Preferencias"
    }
  };

  function injectConsentBannerStyles() {
    if (document.getElementById("paradise-consent-banner-css")) return;
    const style = document.createElement("style");
    style.id = "paradise-consent-banner-css";
    style.textContent = `
      .paradise-consent-banner {
        position: fixed;
        left: 50%;
        bottom: 12px;
        transform: translateX(-50%);
        width: calc(100% - 24px);
        max-width: 440px;
        z-index: 5600;
        background: #0f172a;
        color: #f8fafc;
        border: 1.5px solid #d4af37;
        border-radius: 16px;
        padding: 14px 16px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);
        font-family: 'Plus Jakarta Sans', sans-serif;
        display: flex;
        flex-direction: column;
        gap: 10px;
        box-sizing: border-box;
      }
      .paradise-consent-title {
        font-size: 0.88rem;
        font-weight: 800;
        color: #facc15;
      }
      .paradise-consent-desc {
        font-size: 0.77rem;
        line-height: 1.48;
        color: #e2e8f0;
      }
      .paradise-consent-primary-actions {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        margin-top: 2px;
      }
      .paradise-consent-btn-accept {
        width: 100%;
        padding: 11px 14px;
        border-radius: 10px;
        border: none;
        background: linear-gradient(135deg, #e5c158 0%, #d4af37 100%);
        color: #090d16;
        font-size: 0.84rem;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 4px 14px rgba(212, 175, 55, 0.32);
      }
      .paradise-consent-btn-manage {
        background: transparent;
        border: none;
        color: #94a3b8;
        font-size: 0.74rem;
        font-weight: 600;
        text-decoration: underline;
        cursor: pointer;
        padding: 3px 8px;
      }
      .paradise-consent-prefs {
        display: none;
        flex-direction: column;
        gap: 8px;
        margin-top: 2px;
        padding-top: 10px;
        border-top: 1px solid rgba(148, 163, 184, 0.22);
      }
      .paradise-consent-prefs.open {
        display: flex;
      }
      .paradise-consent-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        background: #1e293b;
        border-radius: 10px;
        padding: 8px 10px;
      }
      .paradise-consent-row-text {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .paradise-consent-row-title {
        font-size: 0.77rem;
        font-weight: 700;
        color: #f8fafc;
      }
      .paradise-consent-row-desc {
        font-size: 0.69rem;
        color: #94a3b8;
      }
      .paradise-consent-always {
        font-size: 0.68rem;
        font-weight: 700;
        color: #4ade80;
        white-space: nowrap;
      }
      .paradise-consent-switch {
        width: 18px;
        height: 18px;
        accent-color: #d4af37;
        cursor: pointer;
        flex-shrink: 0;
      }
      .paradise-consent-prefs-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 4px;
      }
      .paradise-consent-btn-save {
        flex: 1;
        padding: 9px 10px;
        border-radius: 9px;
        border: 1px solid #64748b;
        background: #1e293b;
        color: #e2e8f0;
        font-size: 0.75rem;
        font-weight: 700;
        cursor: pointer;
      }
      .paradise-consent-btn-accept-small {
        flex: 1;
        padding: 9px 10px;
        border-radius: 9px;
        border: none;
        background: #d4af37;
        color: #090d16;
        font-size: 0.77rem;
        font-weight: 800;
        cursor: pointer;
      }
    `;
    document.head.appendChild(style);
  }

  function hideConsentBanner() {
    const el = document.getElementById("paradise-consent-banner");
    if (el) el.remove();
  }

  function renderConsentBanner(forceShow) {
    const existingRecord = getStoredConsentRecord();
    if (!forceShow && existingRecord) return;
    if (!document.body) return;

    injectConsentBannerStyles();
    hideConsentBanner();

    const lang = getActiveSiteLang();
    const txt = CONSENT_TEXTS[lang] || CONSENT_TEXTS.en;

    const banner = document.createElement("div");
    banner.id = "paradise-consent-banner";
    banner.className = "paradise-consent-banner";
    banner.setAttribute("data-nosnippet", "");
    banner.setAttribute("role", "region");
    banner.setAttribute("aria-label", txt.title);

    banner.innerHTML = `
      <div class="paradise-consent-title" id="paradise-consent-title"></div>
      <div class="paradise-consent-desc" id="paradise-consent-desc"></div>

      <div class="paradise-consent-primary-actions" id="paradise-consent-primary">
        <button type="button" class="paradise-consent-btn-accept" id="btn-consent-accept"></button>
        <button type="button" class="paradise-consent-btn-manage" id="btn-consent-manage"></button>
      </div>

      <div class="paradise-consent-prefs" id="paradise-consent-prefs">
        <div class="paradise-consent-row">
          <div class="paradise-consent-row-text">
            <span class="paradise-consent-row-title" id="lbl-consent-ess-title"></span>
            <span class="paradise-consent-row-desc" id="lbl-consent-ess-desc"></span>
          </div>
          <span class="paradise-consent-always" id="lbl-consent-always"></span>
        </div>

        <label class="paradise-consent-row">
          <div class="paradise-consent-row-text">
            <span class="paradise-consent-row-title" id="lbl-consent-ana-title"></span>
            <span class="paradise-consent-row-desc" id="lbl-consent-ana-desc"></span>
          </div>
          <input type="checkbox" class="paradise-consent-switch" id="chk-consent-analytics" />
        </label>

        <label class="paradise-consent-row">
          <div class="paradise-consent-row-text">
            <span class="paradise-consent-row-title" id="lbl-consent-ads-title"></span>
            <span class="paradise-consent-row-desc" id="lbl-consent-ads-desc"></span>
          </div>
          <input type="checkbox" class="paradise-consent-switch" id="chk-consent-ads" />
        </label>

        <div class="paradise-consent-prefs-actions">
          <button type="button" class="paradise-consent-btn-save" id="btn-consent-save"></button>
          <button type="button" class="paradise-consent-btn-accept-small" id="btn-consent-accept-prefs"></button>
        </div>
      </div>
    `;

    document.body.appendChild(banner);
    updateBannerTexts(lang);

    const chkAna = document.getElementById("chk-consent-analytics");
    const chkAds = document.getElementById("chk-consent-ads");
    if (existingRecord) {
      if (chkAna) chkAna.checked = existingRecord.analytics_storage === "granted";
      if (chkAds) chkAds.checked = existingRecord.ad_storage === "granted";
    } else {
      if (chkAna) chkAna.checked = false;
      if (chkAds) chkAds.checked = false;
    }

    document.getElementById("btn-consent-accept")?.addEventListener("click", function () {
      applyUserConsentChoice(true);
    });

    document.getElementById("btn-consent-accept-prefs")?.addEventListener("click", function () {
      applyUserConsentChoice(true);
    });

    document.getElementById("btn-consent-manage")?.addEventListener("click", function () {
      const primary = document.getElementById("paradise-consent-primary");
      const prefs = document.getElementById("paradise-consent-prefs");
      if (primary) primary.style.display = "none";
      if (prefs) prefs.classList.add("open");
    });

    document.getElementById("btn-consent-save")?.addEventListener("click", function () {
      const allowAna = Boolean(chkAna && chkAna.checked);
      const allowAds = Boolean(chkAds && chkAds.checked);
      applyGranularConsentChoice(allowAna, allowAds);
    });
  }

  function updateBannerTexts(langCode) {
    const banner = document.getElementById("paradise-consent-banner");
    if (!banner) return;
    const lang = (langCode || getActiveSiteLang() || "en").toLowerCase();
    const txt = CONSENT_TEXTS[lang] || CONSENT_TEXTS.en;
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    set("paradise-consent-title", txt.title);
    set("paradise-consent-desc", txt.desc);
    set("btn-consent-accept", txt.acceptAll);
    set("btn-consent-manage", txt.manage);
    set("lbl-consent-ess-title", txt.essentialTitle);
    set("lbl-consent-ess-desc", txt.essentialDesc);
    set("lbl-consent-always", txt.alwaysOn);
    set("lbl-consent-ana-title", txt.analyticsTitle);
    set("lbl-consent-ana-desc", txt.analyticsDesc);
    set("lbl-consent-ads-title", txt.adsTitle);
    set("lbl-consent-ads-desc", txt.adsDesc);
    set("btn-consent-save", txt.saveChoices);
    set("btn-consent-accept-prefs", txt.acceptAll);
  }

  function bindLanguageSwitchSync() {
    document.addEventListener("click", function (e) {
      const langBtn = e.target && e.target.closest ? e.target.closest("#lang-dropdown-menu [data-lang]") : null;
      if (!langBtn) return;
      const newLang = langBtn.getAttribute("data-lang") || "en";
      updateBannerTexts(newLang);
    });
  }
  /* === پایان [MODULE-04: TWO-LAYER HIGH-CONVERSION 3-LANG CONSENT BANNER] === */

  /* ==========================================================================
     === شروع [MODULE-04: SEO-SAFE 3-LANG CONSENT BANNER (NO BLUR, NO JUMP)] ===
     راهنما: بنر پایین‌وسط با data-nosnippet، بدون پس‌زمینه مات و بدون فوکوس
     خودکار تا اسکرین‌شات تست زنده گوگل شفاف بماند و صفحه به پایین نپرد.
     ========================================================================== */
  const CONSENT_TEXTS = {
    en: {
      title: "Privacy & Cookies",
      desc: "We use cookies to improve your wholesale catalog experience and measure ad performance.",
      accept: "Accept All",
      reject: "Essential Only"
    },
    it: {
      title: "Privacy e Cookie",
      desc: "Utilizziamo i cookie per migliorare il catalogo all'ingrosso e misurare l'efficacia degli annunci.",
      accept: "Accetta Tutti",
      reject: "Solo Essenziali"
    },
    es: {
      title: "Privacidad y Cookies",
      desc: "Usamos cookies para mejorar tu experiencia en el catálogo mayorista y medir nuestros anuncios.",
      accept: "Aceptar Todo",
      reject: "Solo Esenciales"
    }
  };

  function injectConsentBannerStyles() {
    if (document.getElementById("paradise-consent-banner-css")) return;
    const style = document.createElement("style");
    style.id = "paradise-consent-banner-css";
    style.textContent = `
      .paradise-consent-banner {
        position: fixed;
        left: 50%;
        bottom: 12px;
        transform: translateX(-50%);
        width: calc(100% - 24px);
        max-width: 440px;
        z-index: 5600;
        background: #0f172a;
        color: #f8fafc;
        border: 1.5px solid #d4af37;
        border-radius: 14px;
        padding: 12px 14px;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
        font-family: 'Plus Jakarta Sans', sans-serif;
        display: flex;
        flex-direction: column;
        gap: 8px;
        box-sizing: border-box;
      }
      .paradise-consent-title {
        font-size: 0.84rem;
        font-weight: 800;
        color: #facc15;
      }
      .paradise-consent-desc {
        font-size: 0.75rem;
        line-height: 1.45;
        color: #e2e8f0;
      }
      .paradise-consent-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 2px;
      }
      .paradise-consent-btn-accept {
        flex: 1;
        padding: 9px 12px;
        border-radius: 9px;
        border: none;
        background: #d4af37;
        color: #090d16;
        font-size: 0.78rem;
        font-weight: 800;
        cursor: pointer;
      }
      .paradise-consent-btn-reject {
        flex: 1;
        padding: 9px 12px;
        border-radius: 9px;
        border: 1px solid #64748b;
        background: #1e293b;
        color: #f8fafc;
        font-size: 0.76rem;
        font-weight: 700;
        cursor: pointer;
      }
    `;
    document.head.appendChild(style);
  }

  function hideConsentBanner() {
    const el = document.getElementById("paradise-consent-banner");
    if (el) el.remove();
  }

  function renderConsentBanner(forceShow) {
    if (!forceShow && getStoredConsentRecord()) return;
    if (!document.body) return;

    injectConsentBannerStyles();
    hideConsentBanner();

    const lang = getActiveSiteLang();
    const txt = CONSENT_TEXTS[lang] || CONSENT_TEXTS.en;

    const banner = document.createElement("div");
    banner.id = "paradise-consent-banner";
    banner.className = "paradise-consent-banner";
    banner.setAttribute("data-nosnippet", "");
    banner.setAttribute("role", "region");
    banner.setAttribute("aria-label", txt.title);

    banner.innerHTML = `
      <div class="paradise-consent-title" id="paradise-consent-title"></div>
      <div class="paradise-consent-desc" id="paradise-consent-desc"></div>
      <div class="paradise-consent-actions">
        <button type="button" class="paradise-consent-btn-reject" id="btn-consent-reject"></button>
        <button type="button" class="paradise-consent-btn-accept" id="btn-consent-accept"></button>
      </div>
    `;

    document.body.appendChild(banner);
    updateBannerTexts(lang);

    document.getElementById("btn-consent-accept")?.addEventListener("click", function () {
      applyUserConsentChoice(true);
    });

    document.getElementById("btn-consent-reject")?.addEventListener("click", function () {
      applyUserConsentChoice(false);
    });
  }

  function updateBannerTexts(langCode) {
    const banner = document.getElementById("paradise-consent-banner");
    if (!banner) return;
    const lang = (langCode || getActiveSiteLang() || "en").toLowerCase();
    const txt = CONSENT_TEXTS[lang] || CONSENT_TEXTS.en;
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    set("paradise-consent-title", txt.title);
    set("paradise-consent-desc", txt.desc);
    set("btn-consent-accept", txt.accept);
    set("btn-consent-reject", txt.reject);
  }

  function bindLanguageSwitchSync() {
    document.addEventListener("click", function (e) {
      const langBtn = e.target && e.target.closest ? e.target.closest("#lang-dropdown-menu [data-lang]") : null;
      if (!langBtn) return;
      const newLang = langBtn.getAttribute("data-lang") || "en";
      updateBannerTexts(newLang);
    });
  }
  /* === پایان [MODULE-04: SEO-SAFE 3-LANG CONSENT BANNER (NO BLUR, NO JUMP)] === */


  /* ==========================================================================
     === شروع [MODULE-05: PUBLIC API & IMMEDIATE EXECUTION] ===
     راهنما: اجرای فوری در بالای صفحه + توابع تمیز قابل استفاده در فاز ۲.
     ========================================================================== */
  initConsentModeV2Default();
  captureAttributionFromUrl();

  window.ParadiseAdsTracking = {
    getAttribution: readValidStoredAttribution,
    getCompactAttribution: getCompactAttribution,
    getConsentState: getConsentState,
    formatIstanbulTime: formatIstanbulTime,
    syncLanguage: updateBannerTexts,
    openConsentPreferences: function () {
      renderConsentBanner(true);
    }
  };

  function onDomReady() {
    bindLanguageSwitchSync();
    renderConsentBanner(false);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", onDomReady);
  } else {
    onDomReady();
  }
  /* === پایان [MODULE-05: PUBLIC API & IMMEDIATE EXECUTION] === */
})();
