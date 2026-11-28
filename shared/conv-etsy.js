/*
 * Etsy → Lexware. Pure conversion core (browser: window.B2LEtsy).
 *
 * Input: the Etsy monthly statement CSV (Shop-Manager → Finanzen →
 * Monatsabrechnungen → CSV herunterladen), English or German shop language:
 *   Date, Type, Title, Info, Currency, Amount, Fees & Taxes, Net, Tax Details
 *   Datum, Typ, Titel, Info, Währung, Betrag, Gebühren & Steuern, Netto, Steuerdetails
 *
 * Every statement line becomes one booking on an Etsy clearing account. The sum
 * of all lines equals the movement of the Etsy balance, so the account reconciles
 * against the payouts that arrive on the bank account.
 */
(function (root, factory) {
    var core = (typeof module === 'object' && module.exports) ? require('./b2l-core.js') : root.B2LCore;
    var papa = (typeof module === 'object' && module.exports) ? require('./papaparse.min.js') : root.Papa;
    var api = factory(core, papa);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.B2LEtsy = api;
}(typeof self !== 'undefined' ? self : this, function (Core, Papa) {
    'use strict';

    var COLUMNS = ['Buchungsdatum', 'Auftraggeber/Empfänger', 'Verwendungszweck', 'Betrag', 'Zusatzinfo'];

    var TYPE_MAP = {
        sale: 'sale', verkauf: 'sale', sales: 'sale',
        fee: 'fee', gebuhr: 'fee', gebuhren: 'fee', fees: 'fee',
        tax: 'tax', steuer: 'tax', steuern: 'tax', vat: 'tax', ust: 'tax', mwst: 'tax', umsatzsteuer: 'tax', mehrwertsteuer: 'tax',
        shipping: 'shipping', versand: 'shipping', shippinglabel: 'shipping', versandetikett: 'shipping',
        marketing: 'marketing', werbung: 'marketing',
        refund: 'refund', ruckerstattung: 'refund', erstattung: 'refund',
        deposit: 'deposit', einzahlung: 'deposit', auszahlung: 'deposit', uberweisung: 'deposit'
    };

    var GROUPABLE = { fee: 'Etsy-Gebühren', tax: 'Etsy-USt auf Gebühren', marketing: 'Etsy-Werbung' };

    function findColumn(fields, exact, contains) {
        var folded = fields.map(Core.foldKey);
        for (var i = 0; i < exact.length; i++) {
            var idx = folded.indexOf(exact[i]);
            if (idx !== -1) return fields[idx];
        }
        for (var j = 0; j < (contains || []).length; j++) {
            for (var k = 0; k < folded.length; k++) {
                if (folded[k].indexOf(contains[j]) !== -1) return fields[k];
            }
        }
        return null;
    }

    function wrongExportHint(fields) {
        var f = fields.map(Core.foldKey);
        function has(k) { return f.indexOf(k) !== -1; }
        if (has('saledate') || has('orderid') || has('verkaufsdatum') || has('bestellnummer')) {
            return 'Das ist der Etsy-Bestell-Export. Für die Buchhaltung wird die Monatsabrechnung benötigt: Shop-Manager → Finanzen → Monatsabrechnungen → CSV herunterladen.';
        }
        if (has('paymentid') || has('grossamount')) {
            return 'Das ist der Export „Etsy Payments Verkäufe“. Bitte die Monatsabrechnung verwenden: Shop-Manager → Finanzen → Monatsabrechnungen → CSV herunterladen.';
        }
        return '';
    }

    function firstAmountIn(text, decimal) {
        var m = String(text || '').match(/\d[\d.,\s  ]*\d|\d/);
        return m ? Core.parseAmount(m[0], decimal) : NaN;
    }

    function orderRef(title, info) {
        var m = (String(title || '') + ' ' + String(info || '')).match(/#\s?(\d{6,})/);
        return m ? '#' + m[1] : '';
    }

    // options: { groupFees: true|false, startDate, endDate }  (ISO dates, inclusive)
    function convert(text, options) {
        options = options || {};
        var groupFees = options.groupFees !== false;

        var lines = String(text || '').split(/\r?\n/);
        var headerIndex = -1;
        for (var i = 0; i < Math.min(lines.length, 30); i++) {
            var cells = lines[i].split(/[;,\t]/).map(Core.foldKey);
            var hasDate = cells.indexOf('date') !== -1 || cells.indexOf('datum') !== -1;
            var hasType = cells.indexOf('type') !== -1 || cells.indexOf('typ') !== -1;
            var hasNet = cells.indexOf('net') !== -1 || cells.indexOf('netto') !== -1;
            if (hasDate && hasType && hasNet) { headerIndex = i; break; }
        }
        if (headerIndex === -1) {
            var firstFields = (lines[0] || '').split(/[;,\t]/);
            var hint = wrongExportHint(firstFields);
            return {
                ok: false, rows: [], error: hint ||
                    'Diese Datei scheint keine Etsy-Monatsabrechnung zu sein. Erwartet werden die Spalten Datum, Typ, Titel, Betrag, Gebühren & Steuern und Netto (Shop-Manager → Finanzen → Monatsabrechnungen → CSV).'
            };
        }

        var parsed = Papa.parse(lines.slice(headerIndex).join('\n'), {
            header: true, skipEmptyLines: true, delimiter: Core.sniffDelimiter(lines[headerIndex])
        });
        var fields = (parsed.meta && parsed.meta.fields) || [];
        var data = parsed.data || [];

        var dateCol = findColumn(fields, ['date', 'datum']);
        var typeCol = findColumn(fields, ['type', 'typ']);
        var titleCol = findColumn(fields, ['title', 'titel']);
        var infoCol = findColumn(fields, ['info']);
        var curCol = findColumn(fields, ['currency', 'wahrung', 'waehrung']);
        var amountCol = findColumn(fields, ['amount', 'betrag']);
        var feeCol = findColumn(fields, ['feestaxes', 'gebuhrensteuern', 'gebuhrenundsteuern'], ['fee', 'gebuhr']);
        var netCol = findColumn(fields, ['net', 'netto']);

        var sample = [];
        data.forEach(function (row) {
            [amountCol, feeCol, netCol].forEach(function (c) { if (c && row[c]) sample.push(row[c]); });
        });
        var decimal = Core.detectDecimal(sample);
        var dateOrder = Core.detectDateOrder(data.map(function (r) { return r[dateCol]; }));

        var entries = [];
        var stats = { sales: 0, fees: 0, taxes: 0, marketing: 0, shipping: 0, refunds: 0, payouts: 0, other: 0 };
        var skippedDates = 0, foreign = 0, outOfRange = 0;
        var minDate = null, maxDate = null;
        var balance = 0;

        data.forEach(function (row) {
            var isoDate = Core.parseDate(row[dateCol], dateOrder);
            if (!isoDate) { skippedDates++; return; }
            if (!minDate || isoDate < minDate) minDate = isoDate;
            if (!maxDate || isoDate > maxDate) maxDate = isoDate;
            if ((options.startDate && isoDate < options.startDate) || (options.endDate && isoDate > options.endDate)) {
                outOfRange++; return;
            }

            var rawType = String(row[typeCol] || '').trim();
            var kind = TYPE_MAP[Core.foldKey(rawType)] || 'other';
            var title = String((titleCol && row[titleCol]) || '').trim();
            var info = String((infoCol && row[infoCol]) || '').trim();
            var currency = String((curCol && row[curCol]) || '').trim().toUpperCase();

            var amount = amountCol ? Core.parseAmount(row[amountCol], decimal) : NaN;
            var fees = feeCol ? Core.parseAmount(row[feeCol], decimal) : NaN;
            var net = netCol ? Core.parseAmount(row[netCol], decimal) : NaN;
            var value = isFinite(net) ? net : ((isFinite(amount) ? amount : 0) + (isFinite(fees) ? fees : 0));

            if (kind === 'deposit') {
                // "€123.45 sent to your bank account": the amount lives in the title.
                var sent = isFinite(net) && net !== 0 ? Math.abs(net)
                    : (isFinite(amount) && amount !== 0 ? Math.abs(amount) : Math.abs(firstAmountIn(title, decimal)));
                if (!isFinite(sent) || sent === 0) { skippedDates++; return; }
                value = -sent;
            }
            if (!isFinite(value) || Math.abs(value) < 0.005) return;

            var suffix = '';
            if (currency && currency !== 'EUR') { foreign++; suffix = ' (' + currency + ', nicht umgerechnet)'; }
            var order = orderRef(title, info);
            var entry = { iso: isoDate, kind: kind, amount: value };

            if (kind === 'sale') {
                entry.name = 'Etsy-Kunde';
                entry.purpose = 'Etsy-Verkauf' + (order ? ' Bestellung ' + order : (title ? ' ' + title : '')) + suffix;
                entry.extra = 'Etsy-Verkauf'; stats.sales++;
            } else if (kind === 'refund') {
                entry.name = 'Etsy-Kunde';
                entry.purpose = 'Etsy-Rückerstattung' + (order ? ' Bestellung ' + order : (title ? ' ' + title : '')) + suffix;
                entry.extra = 'Etsy-Rückerstattung'; stats.refunds++;
            } else if (kind === 'deposit') {
                entry.name = 'Etsy Auszahlung';
                entry.purpose = 'Auszahlung aufs Bankkonto' + suffix;
                entry.extra = 'Auszahlung'; stats.payouts++;
            } else if (kind === 'shipping') {
                entry.name = 'Etsy';
                entry.purpose = 'Etsy-Versandetikett' + (order ? ' Bestellung ' + order : (title ? ' ' + title : '')) + suffix;
                entry.extra = 'Versandkosten'; stats.shipping++;
            } else if (GROUPABLE[kind]) {
                entry.name = 'Etsy';
                entry.purpose = (title || GROUPABLE[kind]) + (info && title.indexOf(info) === -1 ? ' (' + info + ')' : '') + suffix;
                entry.extra = GROUPABLE[kind];
                entry.groupKey = groupFees && !suffix ? isoDate + '|' + kind : null;
                if (kind === 'fee') stats.fees++; else if (kind === 'tax') stats.taxes++; else stats.marketing++;
            } else {
                entry.name = 'Etsy';
                entry.purpose = (rawType || 'Etsy') + (title ? ': ' + title : '') + suffix;
                entry.extra = rawType || 'Etsy'; stats.other++;
            }
            balance += value;
            entries.push(entry);
        });

        // Fold the many small fee lines into one line per day and category.
        var grouped = {};
        var final = [];
        entries.forEach(function (e) {
            if (!e.groupKey) { final.push(e); return; }
            var g = grouped[e.groupKey];
            if (!g) {
                g = grouped[e.groupKey] = { iso: e.iso, kind: e.kind, name: 'Etsy', extra: e.extra, amount: 0, count: 0, first: e.purpose };
                final.push(g);
            }
            g.amount += e.amount; g.count++;
        });
        final = final.filter(function (e) { return Math.abs(e.amount) >= 0.005; });
        final.forEach(function (e) {
            if (e.count === undefined) return;
            e.purpose = e.count === 1 ? e.first : e.extra + ' ' + Core.isoToGerman(e.iso) + ' (' + e.count + ' Posten)';
        });

        var order = { sale: 0, refund: 1, fee: 2, tax: 3, marketing: 4, shipping: 5, other: 6, deposit: 7 };
        final.sort(function (a, b) {
            return a.iso === b.iso ? (order[a.kind] - order[b.kind]) : (a.iso < b.iso ? -1 : 1);
        });

        var rows = final.map(function (e) {
            return {
                iso: e.iso,
                'Buchungsdatum': Core.isoToGerman(e.iso),
                'Auftraggeber/Empfänger': e.name,
                'Verwendungszweck': e.purpose,
                'Betrag': Core.toGermanAmount(e.amount),
                'Zusatzinfo': e.extra
            };
        });

        if (rows.length === 0) {
            return {
                ok: false, rows: [], minDate: minDate, maxDate: maxDate,
                error: outOfRange > 0 ? 'Keine Transaktionen im gewählten Zeitraum gefunden.' : 'Keine gültigen Etsy-Buchungen in der Datei gefunden.'
            };
        }
        return {
            ok: true, rows: rows, stats: stats, minDate: minDate, maxDate: maxDate,
            skippedDates: skippedDates, foreign: foreign,
            balance: Math.round(balance * 100) / 100
        };
    }

    function toCsv(rows) { return Core.buildCsv(rows, COLUMNS); }

    function fileName(rows) {
        return Core.dateRangeLabel(rows.map(function (r) { return r.iso; })) + '_etsy_lexware_import.csv';
    }

    return { convert: convert, toCsv: toCsv, fileName: fileName, COLUMNS: COLUMNS };
}));
