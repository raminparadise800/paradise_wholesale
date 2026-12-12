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
     اروپا، ارسال رویدادهای dataLayer هنگام پذیرش/رد و حفظ انتخاب کاربر.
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

  function applyUserConsentChoice(grantAll) {
    ensureGtagQueue();
    const status = grantAll ? "granted" : "denied";
    const record = {
      ad_storage: status,
      analytics_storage: status,
      ad_user_data: status,
      ad_personalization: status,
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

    if (grantAll) {
      window.dataLayer.push({ event: "consent_accepted_analytics" });
      window.dataLayer.push({ event: "consent_accepted_advertising" });
    } else {
      window.dataLayer.push({ event: "consent_rejected_advertising" });
    }

    hideConsentBanner();
    return getConsentState();
  }
  /* === پایان [MODULE-03: GOOGLE CONSENT MODE V2 ENGINE (EEA + GB + CH)] === */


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
