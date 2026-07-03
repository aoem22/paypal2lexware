/*
 * Bank2Lexware cookie consent — opt-in gate for Google Analytics.
 *
 * GA (G-P6FESMHBQ1) is NOT loaded until the visitor explicitly accepts.
 * Declining (or making no choice) means no gtag.js, no GA cookies, no pings.
 * The choice is stored in localStorage and can be withdrawn any time via the
 * small "Cookies" link this script adds. Loaded on every page as
 * <script src="/shared/consent.js" defer></script>.
 *
 * Tool-usage tracking (trackTool) is guarded by `typeof gtag !== 'function'`,
 * so before consent every trackTool() call is a harmless no-op.
 */
(function () {
    'use strict';

    var GA_ID = 'G-P6FESMHBQ1';
    var KEY = 'b2l_consent'; // 'granted' | 'denied'

    function read() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
    function write(v) { try { localStorage.setItem(KEY, v); } catch (e) {} }

    // Inject GA only after consent. Idempotent.
    function loadGA() {
        if (window.__b2lGaLoaded) return;
        window.__b2lGaLoaded = true;
        window.dataLayer = window.dataLayer || [];
        window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
        window.gtag('js', new Date());
        window.gtag('config', GA_ID);
        var s = document.createElement('script');
        s.async = true;
        s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_ID;
        document.head.appendChild(s);
    }

    var bannerEl = null;
    var linkEl = null;

    function removeBanner() { if (bannerEl) { bannerEl.remove(); bannerEl = null; } }
    function removeLink() { if (linkEl) { linkEl.remove(); linkEl = null; } }

    function decide(v) {
        write(v);
        removeBanner();
        if (v === 'granted') loadGA();
        ensureLink();
    }

    function buildBanner() {
        if (bannerEl) return;
        var bar = document.createElement('div');
        bar.id = 'b2l-consent';
        bar.setAttribute('role', 'dialog');
        bar.setAttribute('aria-live', 'polite');
        bar.setAttribute('aria-label', 'Cookie-Einwilligung');
        bar.innerHTML =
            '<div class="b2l-consent__inner">' +
                '<p class="b2l-consent__text">Wir nutzen <strong>Google Analytics</strong>, um zu verstehen, welche Konverter genutzt werden. Das geschieht nur mit Ihrer Einwilligung &mdash; Sie k&ouml;nnen sie jederzeit widerrufen.</p>' +
                '<div class="b2l-consent__actions">' +
                    '<button type="button" class="b2l-consent__btn b2l-consent__btn--ghost" data-b2l="deny">Ablehnen</button>' +
                    '<button type="button" class="b2l-consent__btn b2l-consent__btn--accept" data-b2l="accept">Akzeptieren</button>' +
                '</div>' +
            '</div>';
        bar.querySelector('[data-b2l="accept"]').addEventListener('click', function () { decide('granted'); });
        bar.querySelector('[data-b2l="deny"]').addEventListener('click', function () { decide('denied'); });
        (document.body || document.documentElement).appendChild(bar);
        bannerEl = bar;
    }

    function ensureLink() {
        if (linkEl) return;
        var btn = document.createElement('button');
        btn.id = 'b2l-consent-reopen';
        btn.type = 'button';
        btn.textContent = 'Cookies';
        btn.setAttribute('aria-label', 'Cookie-Einstellungen öffnen');
        btn.addEventListener('click', function () { removeLink(); buildBanner(); });
        (document.body || document.documentElement).appendChild(btn);
        linkEl = btn;
    }

    function injectStyles() {
        if (document.getElementById('b2l-consent-styles')) return;
        var css = [
            '#b2l-consent{position:fixed;left:0;right:0;bottom:0;z-index:2147483000;background:#0f172a;color:#e2e8f0;box-shadow:0 -4px 24px rgba(0,0,0,.25);font-family:inherit;animation:b2lSlideUp .25s ease-out}',
            '@keyframes b2lSlideUp{from{transform:translateY(100%)}to{transform:translateY(0)}}',
            '#b2l-consent .b2l-consent__inner{max-width:1024px;margin:0 auto;padding:14px 18px;display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap}',
            '#b2l-consent .b2l-consent__text{margin:0;font-size:13px;line-height:1.5;flex:1 1 320px;color:#cbd5e1}',
            '#b2l-consent .b2l-consent__text strong{color:#fff;font-weight:700}',
            '#b2l-consent .b2l-consent__actions{display:flex;gap:10px;flex:0 0 auto}',
            '#b2l-consent .b2l-consent__btn{cursor:pointer;border-radius:10px;padding:9px 18px;font-size:13px;font-weight:600;border:1px solid transparent;font-family:inherit;transition:background .15s,border-color .15s}',
            '#b2l-consent .b2l-consent__btn--ghost{background:transparent;border-color:#334155;color:#cbd5e1}',
            '#b2l-consent .b2l-consent__btn--ghost:hover{background:#1e293b}',
            '#b2l-consent .b2l-consent__btn--accept{background:#2563eb;color:#fff}',
            '#b2l-consent .b2l-consent__btn--accept:hover{background:#1d4ed8}',
            '#b2l-consent-reopen{position:fixed;left:12px;bottom:12px;z-index:2147482000;background:rgba(15,23,42,.78);color:#fff;border:none;border-radius:9999px;padding:7px 13px;font-size:12px;line-height:1;cursor:pointer;font-family:inherit;opacity:.55;transition:opacity .15s}',
            '#b2l-consent-reopen:hover{opacity:1}',
            '@media (max-width:520px){#b2l-consent .b2l-consent__inner{padding:12px}#b2l-consent .b2l-consent__actions{width:100%}#b2l-consent .b2l-consent__btn{flex:1}}'
        ].join('');
        var st = document.createElement('style');
        st.id = 'b2l-consent-styles';
        st.textContent = css;
        document.head.appendChild(st);
    }

    function init() {
        injectStyles();
        var d = read();
        if (d === 'granted') { loadGA(); ensureLink(); }
        else if (d === 'denied') { ensureLink(); }
        else { buildBanner(); }
    }

    // Allow other code / a footer link to reopen the banner.
    window.b2lOpenConsent = function () { removeLink(); buildBanner(); };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
