/*
 * Deutsche Bank → Lexware. Pure conversion core (browser: window.B2LDeutscheBank).
 *
 * Handles both exports of the Deutsche Bank online banking:
 *   German  — "Buchungstag;Wert;Umsatzart;Begünstigter / Auftraggeber;…;Soll;Haben;Währung",
 *             DD.MM.YYYY, amounts "-1.234,56", Windows-1252
 *   English — "Booking date;Value date;Transaction Type;Beneficiary / Originator;…;Debit;Credit;Currency",
 *             MM/DD/YYYY, amounts "-1,234.56"
 * Both start with a few account/metadata lines and end with a balance line.
 */
(function (root, factory) {
    var core = (typeof module === 'object' && module.exports) ? require('./b2l-core.js') : root.B2LCore;
    var papa = (typeof module === 'object' && module.exports) ? require('./papaparse.min.js') : root.Papa;
    var api = factory(core, papa);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.B2LDeutscheBank = api;
}(typeof self !== 'undefined' ? self : this, function (Core, Papa) {
    'use strict';

    var COLUMNS = ['Datum', 'Auftraggeber/Empfänger', 'Verwendungszweck', 'Betrag'];

    var DATE_KEYS = ['bookingdate', 'buchungstag', 'buchungsdatum'];
    var NAME_KEYS = ['beneficiaryoriginator', 'begunstigterauftraggeber', 'beneficiary', 'originator', 'begunstigter', 'auftraggeber', 'empfanger'];
    var PURPOSE_KEYS = ['paymentdetails', 'verwendungszweck'];
    var TYPE_KEYS = ['transactiontype', 'umsatzart', 'transaktionsart'];
    var DEBIT_KEYS = ['debit', 'soll'];
    var CREDIT_KEYS = ['credit', 'haben'];
    var ORIGINAL_KEYS = ['originalamount', 'betrag'];

    function findHeaderIndex(lines) {
        for (var i = 0; i < lines.length; i++) {
            var cells = lines[i].split(/[;,\t]/).map(Core.foldKey);
            if (cells.some(function (c) { return DATE_KEYS.indexOf(c) !== -1; })) return i;
        }
        return -1;
    }

    function pick(fields, keys, fuzzy) {
        var folded = fields.map(Core.foldKey);
        for (var i = 0; i < keys.length; i++) {
            var idx = folded.indexOf(keys[i]);
            if (idx !== -1) return fields[idx];
        }
        if (fuzzy) {
            for (var j = 0; j < keys.length; j++) {
                for (var k = 0; k < folded.length; k++) {
                    if (folded[k].indexOf(keys[j]) !== -1) return fields[k];
                }
            }
        }
        return null;
    }

    // text: the decoded file content. Returns { ok, error, rows, skipped, lang }.
    // rows: [{ iso, Datum, 'Auftraggeber/Empfänger', Verwendungszweck, Betrag }]
    function convert(text) {
        var lines = String(text || '').split(/\r?\n/);
        var headerIndex = findHeaderIndex(lines);
        if (headerIndex === -1) {
            return {
                ok: false, rows: [], skipped: 0,
                error: "Keine gültige Deutsche Bank CSV-Datei erkannt. Die Kopfzeile mit 'Buchungstag' (deutscher Export) bzw. 'Booking date' (englischer Export) wurde nicht gefunden."
            };
        }
        var delimiter = Core.sniffDelimiter(lines[headerIndex]);
        var parsed = Papa.parse(lines.slice(headerIndex).join('\n'), {
            header: true, skipEmptyLines: true, delimiter: delimiter
        });
        var fields = (parsed.meta && parsed.meta.fields) || [];
        var data = parsed.data || [];

        var dateCol = pick(fields, DATE_KEYS);
        var english = Core.foldKey(dateCol) === 'bookingdate';
        var nameCol = pick(fields, NAME_KEYS, true);
        var purposeCol = pick(fields, PURPOSE_KEYS, true);
        var typeCol = pick(fields, TYPE_KEYS);
        var debitCol = pick(fields, DEBIT_KEYS);
        var creditCol = pick(fields, CREDIT_KEYS);
        var originalCol = pick(fields, ORIGINAL_KEYS);

        // The English export writes 1,234.56 — the German one 1.234,56. Decide
        // from the data, fall back to the export language.
        var sample = [];
        data.forEach(function (row) {
            [debitCol, creditCol, originalCol].forEach(function (c) { if (c && row[c]) sample.push(row[c]); });
        });
        var decimal = Core.detectDecimal(sample) || (english ? '.' : ',');
        var dateOrder = english ? 'mdy' : 'dmy';

        var rows = [];
        var skipped = 0;
        data.forEach(function (row) {
            var isoDate = Core.parseDate(row[dateCol], dateOrder);
            if (!isoDate) { skipped++; return; } // metadata and balance lines

            var debit = debitCol ? Core.parseAmount(row[debitCol], decimal) : NaN;
            var credit = creditCol ? Core.parseAmount(row[creditCol], decimal) : NaN;
            var amount;
            // Soll/Haben are booked in the account currency; "Betrag" /
            // "Original Amount" can be the foreign-currency amount, so it is
            // only the fallback.
            if (isFinite(credit) && credit !== 0) amount = Math.abs(credit);
            else if (isFinite(debit) && debit !== 0) amount = -Math.abs(debit);
            else if (originalCol && isFinite(Core.parseAmount(row[originalCol], decimal))) amount = Core.parseAmount(row[originalCol], decimal);
            else { skipped++; return; }
            if (amount === 0) { skipped++; return; }

            var name = String((nameCol && row[nameCol]) || '').trim();
            var type = String((typeCol && row[typeCol]) || '').trim();
            var purpose = String((purposeCol && row[purposeCol]) || '').trim();
            var party = name || type;
            if (!purpose) purpose = type ? (type + (name ? ' - ' + name : '')) : name;
            if (!purpose) purpose = 'Keine Angabe';

            rows.push({
                iso: isoDate,
                'Datum': Core.isoToGerman(isoDate),
                'Auftraggeber/Empfänger': party,
                'Verwendungszweck': purpose,
                'Betrag': Core.toGermanAmount(amount)
            });
        });

        if (rows.length === 0) {
            return { ok: false, rows: [], skipped: skipped, error: 'Keine gültigen Transaktionen gefunden.' };
        }
        return { ok: true, rows: rows, skipped: skipped, lang: english ? 'en' : 'de' };
    }

    function toCsv(rows) {
        return Core.buildCsv(rows, COLUMNS);
    }

    function fileName(rows) {
        return 'DeutscheBank_' + Core.dateRangeLabel(rows.map(function (r) { return r.iso; })) + '_lexware_import.csv';
    }

    return { convert: convert, toCsv: toCsv, fileName: fileName, COLUMNS: COLUMNS };
}));
