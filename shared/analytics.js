/*
 * Bank2Lexware Reichweitenmessung — Umami (cookieless, selbst gehostet).
 *
 * Loaded on EVERY page as <script src="/shared/analytics.js" defer></script>,
 * unconditionally and deliberately WITHOUT the consent gate in shared/consent.js.
 *
 * Why no gate: § 25 TDDDG governs *storing or reading* information on the
 * visitor's device. Umami sets no cookie and writes nothing to localStorage or
 * sessionStorage, so § 25 does not attach. The remaining processing — a
 * daily-rotating hash of IP + user agent + domain, never the raw IP, computed
 * on our own server — rests on Art. 6 Abs. 1 lit. f DSGVO. See /datenschutz/ § 4.
 *
 * Google Analytics stays strictly opt-in in shared/consent.js. The two coexist:
 * Umami measures every visitor, GA only the ones who accepted the banner.
 */
(function () {
    'use strict';

    var HOST = 'https://stats.adlerlicht.de';
    var WEBSITE_ID = '85669d07-865d-48d7-8fe1-f7c746567193';

    // Only report from the live domain. This repo is public and GitHub Pages
    // also answers on the *.github.io URL, so without this a fork or the raw
    // Pages hostname would silently pollute the dashboard.
    var DOMAINS = 'www.bank2lexware.de,bank2lexware.de';

    // Events can be fired before the cross-origin tracker finishes loading —
    // trackTool(x, 'open') runs on the first interaction, which easily beats a
    // deferred third-party script. Queue those and flush once umami is ready,
    // otherwise the most interesting events are exactly the ones we lose.
    var queue = [];
    var ready = false;

    function send(name, data) {
        try {
            if (window.umami && typeof window.umami.track === 'function') {
                if (data) window.umami.track(name, data);
                else window.umami.track(name);
            }
        } catch (e) {
            // Analytics must never take a converter down with it.
        }
    }

    function flush() {
        ready = true;
        while (queue.length) {
            var ev = queue.shift();
            send(ev[0], ev[1]);
        }
    }

    /*
     * b2lTrack(name, data) — the one entry point the pages use.
     * Safe to call at any time; before the tracker loads the call is queued,
     * and if the tracker never loads at all (ad blocker, offline, our server
     * down) it degrades to a silent no-op.
     */
    window.b2lTrack = function (name, data) {
        if (!name) return;
        if (ready) send(name, data);
        else queue.push([name, data]);
    };

    // Events a page fired before this deferred script ran (the hub reports the
    // tool opened by a direct /#tool landing while it is still parsing).
    if (window.__b2lQueue && window.__b2lQueue.length) {
        for (var i = 0; i < window.__b2lQueue.length; i++) {
            window.b2lTrack(window.__b2lQueue[i][0], window.__b2lQueue[i][1]);
        }
        window.__b2lQueue.length = 0;
    }

    /*
     * b2lTrackTool(converter, action, params) — tool usage from pages that do
     * not carry the hub's inline trackTool(): the standalone converter pages.
     * Same event names as the hub ("<converter>_lexware_<action>") so both show
     * up as one series. Google Analytics only receives it after consent, i.e.
     * when consent.js has defined gtag.
     */
    window.b2lTrackTool = function (converter, action, params) {
        if (!converter || !action) return;
        var key = String(converter).replace(/-/g, '_');
        var data = { event_category: 'tool_usage', converter: key };
        if (params) {
            for (var k in params) {
                if (Object.prototype.hasOwnProperty.call(params, k)) data[k] = params[k];
            }
        }
        var name = key + '_lexware_' + action;
        window.b2lTrack(name, data);
        if (typeof window.gtag === 'function') window.gtag('event', name, data);
    };

    /*
     * Interaction tracking shared by every page, delegated from document so no
     * page needs its own wiring:
     *   <tool>_lexware_upload    a file was chosen or dropped in a converter
     *   <tool>_lexware_download  the finished file was clicked
     *   file_download            any other download link (sample files)
     *   cta_click                landing page → converter on the hub
     *   outbound_click           link to another site
     * Only the file extension is reported, never a file name or any content.
     */
    function toolOf(node) {
        if (window.B2L_CONVERTER) return window.B2L_CONVERTER;
        var view = node && node.closest ? node.closest('[id$="-view"]') : null;
        if (!view || view.id === 'home-view') return null;
        return view.id.replace(/-view$/, '');
    }

    function extOf(file) {
        var m = /\.([a-z0-9]{1,6})$/i.exec((file && file.name) || '');
        return m ? m[1].toLowerCase() : 'none';
    }

    function reportUpload(node, files) {
        var tool = toolOf(node);
        if (!tool || !files || !files.length) return;
        window.b2lTrackTool(tool, 'upload', { ext: extOf(files[0]), files: files.length });
    }

    function onClick(e) {
        var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (!a) return;
        var from = location.pathname;

        if (a.hasAttribute('download')) {
            var tool = toolOf(a);
            if (tool) window.b2lTrackTool(tool, 'download');
            else if (a.href.indexOf('blob:') !== 0) {
                window.b2lTrack('file_download', { from: from, file: a.pathname.split('/').pop().slice(0, 60) });
            }
            return;
        }

        var url;
        try { url = new URL(a.href, location.href); } catch (err) { return; }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

        if (url.host !== location.host) {
            window.b2lTrack('outbound_click', { from: from, to: (url.host + url.pathname).slice(0, 80) });
        } else if (url.hash.length > 1 && url.pathname.replace(/index\.html$/, '') === '/' && from !== '/') {
            window.b2lTrack('cta_click', { from: from, to: url.hash.slice(1) });
        }
    }

    try {
        document.addEventListener('change', function (e) {
            var t = e.target;
            if (t && t.type === 'file') reportUpload(t, t.files);
        }, true);
        document.addEventListener('drop', function (e) {
            if (e.dataTransfer) reportUpload(e.target, e.dataTransfer.files);
        }, true);
        document.addEventListener('click', onClick, true);
    } catch (e) {
        // Analytics must never take a page down with it.
    }

    var s = document.createElement('script');
    s.async = true;
    s.defer = true;
    s.src = HOST + '/script.js';
    s.setAttribute('data-website-id', WEBSITE_ID);
    s.setAttribute('data-domains', DOMAINS);
    s.onload = flush;
    s.onerror = function () {
        // Blocked or unreachable: drop the backlog so it cannot grow unbounded
        // on a long-lived tab, and make every later call a cheap no-op.
        queue.length = 0;
        ready = true;
    };
    (document.head || document.documentElement).appendChild(s);
}());
