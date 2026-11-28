/*
 * Bank2Lexware — shared parsing helpers.
 *
 * Pure functions, no DOM: the same file runs in the browser (window.B2LCore)
 * and under Node for the tests in /tests. Nothing here touches the network.
 */
(function (root, factory) {
    var api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.B2LCore = api;
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // ── Bytes → text ────────────────────────────────────────────────────
    // Bank exports are a mix of UTF-8 (with or without BOM), Windows-1252
    // (most German banks) and occasionally UTF-16 (Excel "Unicode text").
    // Strict UTF-8 first: a Windows-1252 file with umlauts is never valid
    // UTF-8, so the failure is a reliable signal to fall back.
    function decodeBytes(buf) {
        var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
            return new TextDecoder('utf-16le').decode(bytes).replace(/^﻿/, '');
        }
        if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
            return new TextDecoder('utf-16be').decode(bytes).replace(/^﻿/, '');
        }
        try {
            return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
        } catch (e) {
            return new TextDecoder('windows-1252').decode(bytes);
        }
    }

    // What kind of file did the user actually drop? Used for a precise error
    // message and for the (content-free) error statistic.
    function fileKind(buf, name) {
        var b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        if (b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf';
        if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4B && (b[2] === 0x03 || b[2] === 0x05)) {
            return /\.(xlsx|xlsm)$/i.test(name || '') ? 'xlsx' : (/\.(ods|numbers)$/i.test(name || '') ? 'sheet' : 'zip');
        }
        if (b.length >= 4 && b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0) return 'xls';
        var head = '';
        for (var i = 0; i < Math.min(b.length, 400); i++) head += String.fromCharCode(b[i]);
        if (/^\s*<\?xml|^\s*<Document|<BkToCstmrStmt|<BkToCstmrAcctRpt/.test(head)) return 'xml';
        if (/^\s*:20:/.test(head)) return 'mt940';
        if (/^\s*\{/.test(head)) return 'json';
        return 'text';
    }

    function fileKindHint(kind) {
        if (kind === 'pdf') return 'Das ist eine PDF-Datei. Bitte den Export als CSV herunterladen.';
        if (kind === 'xlsx' || kind === 'xls' || kind === 'sheet') return 'Das ist eine Excel-Datei. Bitte den Export als CSV herunterladen oder in Excel als „CSV (Trennzeichen-getrennt)“ speichern.';
        if (kind === 'zip') return 'Das ist ein ZIP-Archiv. Bitte zuerst entpacken und die enthaltene CSV-Datei hochladen.';
        if (kind === 'xml') return 'Das ist eine XML-Datei (z. B. CAMT). Bitte den Export als CSV herunterladen.';
        if (kind === 'mt940') return 'Das ist eine MT940-Datei. Bitte den Export als CSV herunterladen.';
        return '';
    }

    // ── Delimiters ──────────────────────────────────────────────────────
    function countOutsideQuotes(line, ch) {
        var n = 0, inQ = false;
        for (var i = 0; i < line.length; i++) {
            var c = line[i];
            if (c === '"') inQ = !inQ;
            else if (c === ch && !inQ) n++;
        }
        return n;
    }

    function sniffDelimiter(line) {
        var best = ';', bestN = 0;
        [';', ',', '\t', '|'].forEach(function (d) {
            var n = countOutsideQuotes(line || '', d);
            if (n > bestN) { best = d; bestN = n; }
        });
        return best;
    }

    // ── Keys ────────────────────────────────────────────────────────────
    // "Begünstigter / Auftraggeber" → "begunstigterauftraggeber": survives
    // BOMs, stray quotes, umlaut-vs-ASCII spellings and spacing differences.
    function foldKey(value) {
        return String(value == null ? '' : value)
            .replace(/^﻿/, '')
            .replace(/ß/g, 'ss')
            .normalize('NFD').replace(/[̀-ͯ]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '');
    }

    // ── Amounts ─────────────────────────────────────────────────────────
    // decimal: ',' | '.' | undefined. Only consulted when the string itself
    // is ambiguous ("1.234" or "1,234").
    function parseAmount(value, decimal) {
        var raw = String(value == null ? '' : value).trim();
        if (!raw || raw === '--' || raw === '-') return NaN;
        var negative = false;
        if (/^\(.*\)$/.test(raw)) { negative = true; raw = raw.slice(1, -1); }
        raw = raw.replace(/[\s  ']/g, '');
        if (/[-−–]/.test(raw)) negative = true;
        raw = raw.replace(/[^0-9.,]/g, '');
        if (!/\d/.test(raw)) return NaN;

        var lastComma = raw.lastIndexOf(',');
        var lastDot = raw.lastIndexOf('.');
        if (lastComma !== -1 && lastDot !== -1) {
            raw = lastComma > lastDot
                ? raw.replace(/\./g, '').replace(',', '.')
                : raw.replace(/,/g, '');
        } else if (lastComma !== -1) {
            if (decimal === '.' || raw.indexOf(',') !== lastComma) raw = raw.replace(/,/g, '');
            else raw = raw.replace(',', '.');
        } else if (lastDot !== -1) {
            var groups = /^\d{1,3}(\.\d{3})+$/.test(raw);
            if (raw.indexOf('.') !== lastDot || (groups && decimal !== '.')) raw = raw.replace(/\./g, '');
        }
        var n = parseFloat(raw);
        if (!isFinite(n)) return NaN;
        return negative ? -n : n;
    }

    // Looks at a whole column and decides which character is the decimal mark.
    function detectDecimal(values) {
        var comma = 0, dot = 0;
        (values || []).forEach(function (v) {
            var s = String(v == null ? '' : v).replace(/[^0-9.,]/g, '');
            if (!s) return;
            var lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
            if (lc !== -1 && ld !== -1) { if (lc > ld) comma += 3; else dot += 3; return; }
            if (lc !== -1 && /,\d{1,2}$/.test(s)) comma++;
            if (ld !== -1 && /\.\d{1,2}$/.test(s)) dot++;
        });
        if (comma === 0 && dot === 0) return undefined;
        return comma >= dot ? ',' : '.';
    }

    function toGermanAmount(num) {
        var n = Math.round((Number(num) + (num < 0 ? -1e-9 : 1e-9)) * 100) / 100;
        if (Object.is(n, -0)) n = 0;
        return n.toFixed(2).replace('.', ',');
    }

    // ── Dates ───────────────────────────────────────────────────────────
    var MONTHS = {
        jan: 1, januar: 1, january: 1, 'jän': 1, 'jänner': 1,
        feb: 2, februar: 2, february: 2,
        mar: 3, 'mär': 3, mrz: 3, 'märz': 3, maerz: 3, march: 3,
        apr: 4, april: 4,
        mai: 5, may: 5,
        jun: 6, juni: 6, june: 6,
        jul: 7, juli: 7, july: 7,
        aug: 8, august: 8,
        sep: 9, sept: 9, september: 9,
        okt: 10, oct: 10, oktober: 10, october: 10,
        nov: 11, november: 11,
        dez: 12, dec: 12, dezember: 12, december: 12
    };

    function pad2(n) { return ('0' + n).slice(-2); }

    function iso(y, m, d) {
        y = parseInt(y, 10); m = parseInt(m, 10); d = parseInt(d, 10);
        if (y < 100) y += y < 70 ? 2000 : 1900;
        if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 31) || !(y >= 1990 && y <= 2100)) return null;
        var probe = new Date(Date.UTC(y, m - 1, d));
        if (probe.getUTCMonth() !== m - 1) return null; // 31.02. and friends
        return y + '-' + pad2(m) + '-' + pad2(d);
    }

    // order: 'dmy' (default) | 'mdy'. Only used for all-numeric dates where
    // neither part is > 12.
    function parseDate(value, order) {
        var s = String(value == null ? '' : value).trim().replace(/^"|"$/g, '');
        if (!s) return null;
        var m;
        if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/))) return iso(m[1], m[2], m[3]);
        if ((m = s.match(/^(\d{4})[\/.](\d{1,2})[\/.](\d{1,2})(?:\s.*)?$/))) return iso(m[1], m[2], m[3]);
        if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return iso(m[1], m[2], m[3]);
        if ((m = s.match(/^(\d{1,2})[.\/\-](\d{1,2})[.\/\-](\d{2}|\d{4})(?:[,\s].*)?$/))) {
            var a = parseInt(m[1], 10), b = parseInt(m[2], 10);
            if (a > 12 && b <= 12) return iso(m[3], b, a);
            if (b > 12 && a <= 12) return iso(m[3], a, b);
            return order === 'mdy' ? iso(m[3], a, b) : iso(m[3], b, a);
        }
        // "31. Januar 2024", "31 Jan 2024", "31-Jan-2024", "31 January, 2024"
        if ((m = s.match(/^(\d{1,2})\.?[\s\-]*([A-Za-zäöüÄÖÜ]+)\.?,?[\s\-]*(\d{4})/))) {
            var mon = MONTHS[m[2].toLowerCase()] || MONTHS[m[2].toLowerCase().slice(0, 3)];
            if (mon) return iso(m[3], mon, m[1]);
        }
        // "January 31, 2024", "Jan 31 2024"
        if ((m = s.match(/^([A-Za-zäöüÄÖÜ]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/))) {
            var mon2 = MONTHS[m[1].toLowerCase()] || MONTHS[m[1].toLowerCase().slice(0, 3)];
            if (mon2) return iso(m[3], mon2, m[2]);
        }
        return null;
    }

    function detectDateOrder(values) {
        var dmy = 0, mdy = 0;
        (values || []).forEach(function (v) {
            var m = String(v == null ? '' : v).trim().match(/^(\d{1,2})[.\/\-](\d{1,2})[.\/\-]\d{2,4}/);
            if (!m) return;
            if (parseInt(m[1], 10) > 12) dmy++;
            else if (parseInt(m[2], 10) > 12) mdy++;
        });
        return mdy > dmy ? 'mdy' : 'dmy';
    }

    function isoToGerman(isoDate) {
        var p = String(isoDate).split('-');
        return p[2] + '.' + p[1] + '.' + p[0];
    }

    // ── Lexware output ──────────────────────────────────────────────────
    // Lexware reads the file as Windows-1252 and splits on ';' without any
    // quoting support, so the field itself must be made safe.
    function sanitizeField(value) {
        return String(value == null ? '' : value)
            .replace(/€/g, 'EUR')
            .replace(/[„“”]/g, "'")
            .replace(/[‘’]/g, "'")
            .replace(/[–—]/g, '-')
            .replace(/…/g, '...')
            .replace(/;/g, ',')
            .replace(/"/g, '')
            .replace(/[\r\n\t]+/g, ' ')
            .replace(/[^\u0000-ÿ]/g, '')
            .replace(/\s{2,}/g, ' ')
            .trim();
    }

    function buildCsv(rows, columns) {
        var lines = [columns.join(';')];
        rows.forEach(function (row) {
            lines.push(columns.map(function (c) { return sanitizeField(row[c]); }).join(';'));
        });
        return lines.join('\r\n') + '\r\n';
    }

    function toLatin1Bytes(text) {
        var bytes = new Uint8Array(text.length);
        for (var i = 0; i < text.length; i++) {
            var code = text.charCodeAt(i);
            bytes[i] = code <= 0xFF ? code : 0x3F;
        }
        return bytes;
    }

    function dateRangeLabel(isoDates) {
        var min = null, max = null;
        isoDates.forEach(function (d) {
            if (!d) return;
            if (!min || d < min) min = d;
            if (!max || d > max) max = d;
        });
        if (!min) return 'export';
        return min === max ? min : min + '_bis_' + max;
    }

    return {
        decodeBytes: decodeBytes,
        fileKind: fileKind,
        fileKindHint: fileKindHint,
        sniffDelimiter: sniffDelimiter,
        foldKey: foldKey,
        parseAmount: parseAmount,
        detectDecimal: detectDecimal,
        toGermanAmount: toGermanAmount,
        parseDate: parseDate,
        detectDateOrder: detectDateOrder,
        isoToGerman: isoToGerman,
        sanitizeField: sanitizeField,
        buildCsv: buildCsv,
        toLatin1Bytes: toLatin1Bytes,
        dateRangeLabel: dateRangeLabel
    };
}));
