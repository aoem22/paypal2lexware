/*
 * Any bank CSV → Lexware. Pure core of the universal converter
 * (browser: window.B2LGeneric).
 *
 *   analyze(text)            → what the file looks like + a guessed column mapping
 *   convert(analysis, map)   → Lexware rows
 *
 * The UI shows the guess, lets the user correct it and then calls convert().
 */
(function (root, factory) {
    var core = (typeof module === 'object' && module.exports) ? require('./b2l-core.js') : root.B2LCore;
    var papa = (typeof module === 'object' && module.exports) ? require('./papaparse.min.js') : root.Papa;
    var api = factory(core, papa);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.B2LGeneric = api;
}(typeof self !== 'undefined' ? self : this, function (Core, Papa) {
    'use strict';

    var COLUMNS = ['Buchungsdatum', 'Auftraggeber/Empfänger', 'Verwendungszweck', 'Betrag'];

    // Ordered by preference: the first header that matches wins.
    var ROLE_KEYS = {
        date: ['buchungstag', 'buchungsdatum', 'bookingdate', 'buchung', 'umsatzdatum', 'transactiondate', 'completeddate',
            'datum', 'date', 'belegdatum', 'valuta', 'valutadatum', 'wertstellung', 'wert', 'valuedate', 'startedat', 'createdat'],
        amount: ['betrageur', 'betragineur', 'amounteur', 'umsatzineur', 'betrag', 'amount', 'umsatz', 'summe', 'total', 'value'],
        debit: ['soll', 'debit', 'ausgang', 'ausgaben', 'belastung', 'lastschrift', 'moneyout', 'paidout', 'withdrawal'],
        credit: ['haben', 'credit', 'eingang', 'einnahmen', 'gutschrift', 'moneyin', 'paidin', 'deposit'],
        name: ['begunstigterauftraggeber', 'beguenstigterzahlungspflichtiger', 'begunstigterzahlungspflichtiger',
            'auftraggeberempfanger', 'nameauftraggeberempfanger', 'auftraggeber', 'empfanger', 'begunstigter', 'zahlungspflichtiger',
            'zahlungsempfanger', 'partnername', 'gegenpartei', 'counterparty', 'counterpartyname', 'payee', 'payer',
            'merchant', 'handler', 'name', 'kontoinhaber'],
        purpose: ['verwendungszweck', 'buchungstext', 'zahlungsreferenz', 'referenz', 'reference', 'beschreibung', 'description',
            'details', 'memo', 'text', 'notiz', 'note', 'buchungsdetails']
    };
    // Only used when nothing better exists: these usually hold "Lastschrift",
    // "Gutschrift" etc., not what the payment was for.
    var WEAK_KEYS = { purpose: ['umsatzart', 'umsatztyp', 'transactiontype', 'type', 'typ'] };
    var NOT_AMOUNT = ['saldo', 'balance', 'kontostand', 'kurs', 'rate', 'gebuhr', 'fee', 'steuer', 'tax', 'iban', 'bic', 'konto', 'blz', 'nummer', 'id'];

    function detectDelimiter(lines) {
        var best = { d: ';', score: 0, cols: 1 };
        [';', ',', '\t', '|'].forEach(function (d) {
            var counts = {};
            lines.forEach(function (l) {
                var n = 0, inQ = false;
                for (var i = 0; i < l.length; i++) {
                    if (l[i] === '"') inQ = !inQ; else if (l[i] === d && !inQ) n++;
                }
                if (n >= 2) counts[n] = (counts[n] || 0) + 1;
            });
            Object.keys(counts).forEach(function (n) {
                var score = counts[n] * Math.min(parseInt(n, 10), 12);
                if (score > best.score) best = { d: d, score: score, cols: parseInt(n, 10) + 1 };
            });
        });
        return best;
    }

    function looksNumericOrDate(cell) {
        var s = String(cell || '').trim();
        if (!s) return false;
        return Core.parseDate(s) !== null || /^[-+(]?[\d.,\s€$£]+\)?-?$/.test(s);
    }

    function analyze(text) {
        var allLines = String(text || '').split(/\r?\n/);
        var sample = allLines.filter(function (l) { return l.trim(); }).slice(0, 80);
        if (sample.length < 2) {
            return { ok: false, error: 'Die Datei enthält keine auswertbaren Zeilen.' };
        }
        var det = detectDelimiter(sample);
        if (det.score === 0) {
            return { ok: false, error: 'In der Datei wurden keine Spalten erkannt. Erwartet wird eine CSV-Datei mit Semikolon, Komma oder Tabulator als Trennzeichen.' };
        }

        var parsed = Papa.parse(allLines.join('\n'), { header: false, skipEmptyLines: true, delimiter: det.d });
        var table = parsed.data || [];

        // Skip leading metadata: the table starts at the first line that has
        // (about) the dominant column count.
        var start = 0;
        while (start < table.length && table[start].length < Math.max(3, det.cols - 1)) start++;
        if (start >= table.length - 0) {
            return { ok: false, error: 'Es wurde keine Tabelle mit Buchungszeilen gefunden.' };
        }

        var headerRow = table[start];
        var hasHeader = headerRow.filter(looksNumericOrDate).length <= headerRow.length * 0.25;
        var fields = [];
        var seen = {};
        for (var c = 0; c < Math.max(headerRow.length, det.cols); c++) {
            var label = hasHeader ? String(headerRow[c] == null ? '' : headerRow[c]).trim() : '';
            if (!label) label = 'Spalte ' + (c + 1);
            if (seen[label]) { seen[label]++; label = label + ' (' + seen[label] + ')'; } else seen[label] = 1;
            fields.push(label);
        }

        var body = table.slice(hasHeader ? start + 1 : start).filter(function (r) {
            return r.length >= Math.max(3, det.cols - 2);
        });
        if (body.length === 0) {
            return { ok: false, error: 'Unter der Kopfzeile wurden keine Buchungszeilen gefunden.' };
        }
        var rows = body.map(function (r) {
            var o = {};
            fields.forEach(function (f, i) { o[f] = r[i] == null ? '' : String(r[i]).trim(); });
            return o;
        });

        // Column statistics drive the content-based fallback of the guess.
        var statsByField = {};
        fields.forEach(function (f) {
            var filled = 0, dates = 0, nums = 0, negs = 0, decimals = 0;
            rows.forEach(function (r) {
                var v = r[f];
                if (!v) return;
                filled++;
                if (Core.parseDate(v) !== null) { dates++; return; }
                if (/^[-+(]?[€$£]?\s?[\d.,\s' ]+\s?[€$£]?\)?-?$/.test(v) && isFinite(Core.parseAmount(v))) {
                    nums++;
                    if (/^[-(]|-$/.test(v)) negs++;
                    if (/[.,]\d{1,2}\D*$/.test(v)) decimals++;
                }
            });
            statsByField[f] = { filled: filled, dates: dates, nums: nums, negs: negs, decimals: decimals };
        });

        function byHeader(role, taken) {
            var folded = fields.map(Core.foldKey);
            var keys = ROLE_KEYS[role];
            var i, k, idx;
            for (i = 0; i < keys.length; i++) {
                idx = folded.indexOf(keys[i]);
                if (idx !== -1 && taken.indexOf(fields[idx]) === -1) return fields[idx];
            }
            for (i = 0; i < keys.length; i++) {
                if (keys[i].length < 5) continue; // "wert", "text" are too short to match as substrings
                for (k = 0; k < folded.length; k++) {
                    if (folded[k].indexOf(keys[i]) !== -1 && taken.indexOf(fields[k]) === -1) return fields[k];
                }
            }
            var weak = WEAK_KEYS[role] || [];
            for (i = 0; i < weak.length; i++) {
                idx = folded.indexOf(weak[i]);
                if (idx !== -1 && taken.indexOf(fields[idx]) === -1) return fields[idx];
            }
            return null;
        }
        function excluded(field) {
            var f = Core.foldKey(field);
            return NOT_AMOUNT.some(function (k) { return f.indexOf(k) !== -1; });
        }

        var guess = { date: null, name: null, nameOut: null, purpose: [], amount: null, debit: null, credit: null, invert: false };
        var taken = [];

        guess.date = byHeader('date', taken);
        if (!guess.date || statsByField[guess.date].dates < statsByField[guess.date].filled * 0.6) {
            var bestDate = null;
            fields.forEach(function (f) {
                var s = statsByField[f];
                if (s.filled && s.dates >= s.filled * 0.8 && (!bestDate || s.dates > statsByField[bestDate].dates)) bestDate = f;
            });
            if (bestDate) guess.date = bestDate;
        }
        if (guess.date) taken.push(guess.date);

        var debit = byHeader('debit', taken);
        var credit = byHeader('credit', taken.concat(debit ? [debit] : []));
        var amount = byHeader('amount', taken);
        if (amount && (excluded(amount) || statsByField[amount].nums < statsByField[amount].filled * 0.5)) amount = null;
        var debitOk = debit && credit && statsByField[debit].nums + statsByField[credit].nums > 0;
        if (debitOk && (!amount || statsByField[amount].nums < rows.length * 0.5)) {
            guess.debit = debit; guess.credit = credit; taken.push(debit, credit);
        } else if (amount) {
            guess.amount = amount; taken.push(amount);
        } else {
            var bestAmount = null, bestScore = 0;
            fields.forEach(function (f) {
                if (taken.indexOf(f) !== -1 || excluded(f)) return;
                var s = statsByField[f];
                if (!s.filled || s.nums < s.filled * 0.8) return;
                var score = s.decimals * 2 + s.negs * 3 + s.nums;
                if (score > bestScore) { bestScore = score; bestAmount = f; }
            });
            if (bestAmount) { guess.amount = bestAmount; taken.push(bestAmount); }
        }

        // Some banks (DKB, C24) keep payer and payee in two columns: the
        // counterparty is the payer on incoming and the payee on outgoing lines.
        var payerCol = null, payeeCol = null;
        fields.forEach(function (f) {
            var k = Core.foldKey(f);
            if (taken.indexOf(f) !== -1 || /iban|bic|konto|nummer|id$/.test(k)) return;
            if (!payerCol && /^(zahlungspflichtig|payer|absender|sender|auftraggeber$)/.test(k)) payerCol = f;
            else if (!payeeCol && /^(zahlungsempfang|payee|empfanger$|recipient|begunstigter$)/.test(k)) payeeCol = f;
        });
        if (payerCol && payeeCol) {
            guess.name = payerCol; guess.nameOut = payeeCol; taken.push(payerCol, payeeCol);
        } else {
            guess.name = byHeader('name', taken);
            if (guess.name) taken.push(guess.name);
        }
        var purpose = byHeader('purpose', taken);
        if (purpose) { guess.purpose = [purpose]; taken.push(purpose); }

        return {
            ok: true,
            delimiter: det.d,
            hasHeader: hasHeader,
            skippedLines: start,
            fields: fields,
            rows: rows,
            guess: guess,
            preview: rows.slice(0, 5)
        };
    }

    // map: { date, name, nameOut, purpose: [..], amount, debit, credit, invert }
    function convert(analysis, map) {
        var rows = analysis.rows;
        if (!map.date) return { ok: false, rows: [], error: 'Bitte die Spalte mit dem Buchungsdatum auswählen.' };
        if (!map.amount && !(map.debit || map.credit)) {
            return { ok: false, rows: [], error: 'Bitte die Spalte mit dem Betrag auswählen (oder Soll und Haben).' };
        }

        var dateOrder = Core.detectDateOrder(rows.map(function (r) { return r[map.date]; }));
        var amountCols = map.amount ? [map.amount] : [map.debit, map.credit].filter(Boolean);
        var numbers = [];
        rows.forEach(function (r) { amountCols.forEach(function (c) { if (r[c]) numbers.push(r[c]); }); });
        var decimal = Core.detectDecimal(numbers);

        var out = [];
        var skipped = { date: 0, amount: 0 };
        rows.forEach(function (r) {
            var isoDate = Core.parseDate(r[map.date], dateOrder);
            if (!isoDate) { skipped.date++; return; }

            var amount;
            if (map.amount) {
                amount = Core.parseAmount(r[map.amount], decimal);
            } else {
                var d = map.debit ? Core.parseAmount(r[map.debit], decimal) : NaN;
                var c = map.credit ? Core.parseAmount(r[map.credit], decimal) : NaN;
                if (isFinite(c) && c !== 0) amount = Math.abs(c);
                else if (isFinite(d) && d !== 0) amount = -Math.abs(d);
                else amount = NaN;
            }
            if (!isFinite(amount) || amount === 0) { skipped.amount++; return; }
            if (map.invert) amount = -amount;

            var purposeParts = (map.purpose || []).map(function (p) { return r[p]; }).filter(Boolean);
            var name = map.name ? r[map.name] : '';
            if (amount < 0 && map.nameOut && r[map.nameOut]) name = r[map.nameOut];
            // Lexware silently drops lines without a Verwendungszweck.
            var purpose = purposeParts.join(' | ') || name || 'Keine Angabe';

            out.push({
                iso: isoDate,
                'Buchungsdatum': Core.isoToGerman(isoDate),
                'Auftraggeber/Empfänger': name || 'Keine Angabe',
                'Verwendungszweck': purpose,
                'Betrag': Core.toGermanAmount(amount)
            });
        });

        if (out.length === 0) {
            return {
                ok: false, rows: [], skipped: skipped,
                error: skipped.date >= skipped.amount
                    ? 'In der gewählten Datumsspalte wurde kein lesbares Datum gefunden. Bitte eine andere Spalte wählen.'
                    : 'In der gewählten Betragsspalte wurde kein lesbarer Betrag gefunden. Bitte eine andere Spalte wählen.'
            };
        }
        out.sort(function (a, b) { return a.iso < b.iso ? -1 : (a.iso > b.iso ? 1 : 0); });
        return { ok: true, rows: out, skipped: skipped };
    }

    function toCsv(rows) { return Core.buildCsv(rows, COLUMNS); }

    function fileName(rows) {
        return Core.dateRangeLabel(rows.map(function (r) { return r.iso; })) + '_lexware_import.csv';
    }

    return { analyze: analyze, convert: convert, toCsv: toCsv, fileName: fileName, COLUMNS: COLUMNS };
}));
