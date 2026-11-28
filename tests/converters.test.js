// Run with: node --test tests/
// Fixtures are synthetic; no real account data.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../shared/b2l-core.js');
const DB = require('../shared/conv-deutsche-bank.js');
const WiseHistory = require('../shared/conv-wise-history.js');
const Etsy = require('../shared/conv-etsy.js');
const Generic = require('../shared/conv-generic.js');

const latin1 = (s) => Uint8Array.from(Buffer.from(s, 'latin1'));
const sum = (rows) => Math.round(rows.reduce((t, r) => t + Core.parseAmount(r.Betrag, ','), 0) * 100) / 100;

test('core: amounts', () => {
    const cases = [
        ['1.234,56', undefined, 1234.56], ['-1.234,56', undefined, -1234.56], ['1,234.56', undefined, 1234.56],
        ['12,5', undefined, 12.5], ['12.5', undefined, 12.5], ['-0,99', undefined, -0.99], ['€12.34', undefined, 12.34],
        ['-€1.23', undefined, -1.23], ['12,34 €', undefined, 12.34], ['(45.00)', undefined, -45], ['45,00-', undefined, -45],
        ["1'234.50", undefined, 1234.5], ['1 234,50', undefined, 1234.5], ['1.234', undefined, 1234], ['1.234', '.', 1.234],
        ['1,234', '.', 1234], ['1,234', ',', 1.234], ['+7', undefined, 7], ['343', undefined, 343],
    ];
    for (const [input, hint, want] of cases) assert.equal(Core.parseAmount(input, hint), want, input);
    for (const bad of ['', '--', 'abc', null]) assert.ok(Number.isNaN(Core.parseAmount(bad)), String(bad));
    assert.equal(Core.toGermanAmount(-1234.5), '-1234,50');
    assert.equal(Core.toGermanAmount(0.005), '0,01');
    assert.equal(Core.toGermanAmount(-0.001), '0,00');
});

test('core: dates', () => {
    const cases = [
        ['15.03.2026', undefined, '2026-03-15'], ['2026-03-15', undefined, '2026-03-15'], ['2026-03-15 10:22:01', undefined, '2026-03-15'],
        ['2026-03-15T10:22:01Z', undefined, '2026-03-15'], ['03/15/2026', undefined, '2026-03-15'], ['03/04/2026', 'mdy', '2026-03-04'],
        ['03/04/2026', undefined, '2026-04-03'], ['15.03.26', undefined, '2026-03-15'], ['20260315', undefined, '2026-03-15'],
        ['21. Jun 2026', undefined, '2026-06-21'], ['31. Januar 2024', undefined, '2024-01-31'], ['31 January, 2024', undefined, '2024-01-31'],
        ['January 31, 2024', undefined, '2024-01-31'], ['7. März 2025', undefined, '2025-03-07'], ['Mar 7, 2025', undefined, '2025-03-07'],
    ];
    for (const [input, order, want] of cases) assert.equal(Core.parseDate(input, order), want, input);
    for (const bad of ['', 'Kontostand', '31.02.2026', 'Account balance', '12345']) assert.equal(Core.parseDate(bad), null, bad);
    assert.equal(Core.detectDateOrder(['01/02/2026', '01/25/2026']), 'mdy');
    assert.equal(Core.detectDateOrder(['01/02/2026', '25/01/2026']), 'dmy');
});

test('core: decoding, file kinds, CSV output', () => {
    assert.equal(Core.decodeBytes(latin1('Begünstigter;Müller')), 'Begünstigter;Müller');
    assert.equal(Core.decodeBytes(new TextEncoder().encode('﻿Begünstigter')), 'Begünstigter');
    assert.equal(Core.fileKind(latin1('%PDF-1.7'), 'a.pdf'), 'pdf');
    assert.equal(Core.fileKind(Uint8Array.from([0x50, 0x4B, 3, 4]), 'a.xlsx'), 'xlsx');
    assert.equal(Core.fileKind(latin1('Date;Amount'), 'a.csv'), 'text');
    assert.equal(Core.sniffDelimiter('"a,b";c;d'), ';');
    assert.equal(Core.sniffDelimiter('a,b,"c;d"'), ',');
    const csv = Core.buildCsv([{ A: 'Zeile;mit "Semikolon"\n€ 5 – ok 日本', B: '1,00' }], ['A', 'B']);
    assert.equal(csv, "A;B\r\nZeile,mit Semikolon EUR 5 - ok;1,00\r\n");
    assert.deepEqual(Array.from(Core.toLatin1Bytes('Müller')), [0x4D, 0xFC, 0x6C, 0x6C, 0x65, 0x72]);
});

const DB_GERMAN = [
    'Umsätze Girokonto;;;Kundennummer: 100 1234567',
    '01.10.2026 - 31.10.2026',
    'Letzter Kontostand;;;;4.321,09;EUR',
    'Vorgemerkte und noch nicht gebuchte Umsätze sind nicht Bestandteil dieser Übersicht.',
    'Buchungstag;Wert;Umsatzart;Begünstigter / Auftraggeber;Verwendungszweck;IBAN;BIC;Kundenreferenz;Mandatsreferenz ;Gläubiger ID;Fremde Gebühren;Betrag;Abweichender Empfänger;Anzahl der Aufträge;Anzahl der Schecks;Soll;Haben;Währung',
    '02.10.2026;02.10.2026;SEPA-Überweisung an;Müller Büro GmbH;Miete Oktober; DE00123;BIC;;;;;;;;;-1.250,00;;EUR',
    '05.10.2026;05.10.2026;SEPA-Gutschrift von;Kunde Schäfer;Rechnung 2026-041;DE00456;BIC;;;;;;;;;;2.380,50;EUR',
    '09.10.2026;09.10.2026;Kartenzahlung;;;;;;;;;;;;;-19,99;;EUR',
    '12.10.2026;12.10.2026;Auslandsüberweisung;US Supplier Inc;Invoice 77;;;;;;;-500,00;;;;-463,20;;EUR',
    'Kontostand;31.10.2026;;;4.968,40;EUR',
].join('\r\n');

test('deutsche bank: German export (Windows-1252)', () => {
    const res = DB.convert(Core.decodeBytes(latin1(DB_GERMAN)));
    assert.equal(res.ok, true);
    assert.equal(res.lang, 'de');
    assert.equal(res.rows.length, 4);
    assert.deepEqual(res.rows[0], {
        iso: '2026-10-02', Datum: '02.10.2026', 'Auftraggeber/Empfänger': 'Müller Büro GmbH',
        Verwendungszweck: 'Miete Oktober', Betrag: '-1250,00',
    });
    assert.equal(res.rows[1].Betrag, '2380,50');
    assert.equal(res.rows[2]['Auftraggeber/Empfänger'], 'Kartenzahlung');
    assert.equal(res.rows[2].Verwendungszweck, 'Kartenzahlung');
    // Booked EUR amount wins over the foreign-currency "Betrag" column.
    assert.equal(res.rows[3].Betrag, '-463,20');
    assert.equal(sum(res.rows), 647.31);
    assert.equal(DB.fileName(res.rows), 'DeutscheBank_2026-10-02_bis_2026-10-12_lexware_import.csv');
    assert.ok(DB.toCsv(res.rows).startsWith('Datum;Auftraggeber/Empfänger;Verwendungszweck;Betrag\r\n02.10.2026;Müller Büro GmbH;Miete Oktober;-1250,00\r\n'));
});

test('deutsche bank: English export', () => {
    const text = [
        'Transactions Current Account;;;Customer number: 100 1234567',
        '10/01/2026 - 10/31/2026',
        'Booking date;Value date;Transaction Type;Beneficiary / Originator;Payment Details;IBAN;BIC;Customer Reference;Mandate Reference;Creditor ID;Compensation amount;Original Amount;Ultimate creditor;Number of transactions;Number of cheques;Debit;Credit;Currency',
        '10/02/2026;10/02/2026;SEPA-Credit Transfer to;Mueller GmbH;Rent;DE00;BIC;;;;;;;;;-1,250.00;;EUR',
        '10/13/2026;10/13/2026;SEPA-Credit Transfer from;Client;Invoice 5;DE00;BIC;;;;;;;;;;2,380.50;EUR',
        'Account balance;10/31/2026;;;4,968.40;EUR',
    ].join('\n');
    const res = DB.convert(text);
    assert.equal(res.ok, true);
    assert.equal(res.lang, 'en');
    assert.deepEqual(res.rows.map((r) => [r.Datum, r.Betrag]), [['02.10.2026', '-1250,00'], ['13.10.2026', '2380,50']]);
});

test('deutsche bank: wrong file', () => {
    const res = DB.convert('Date,Amount\n2026-01-01,5');
    assert.equal(res.ok, false);
    assert.match(res.error, /Buchungstag/);
});

test('wise: transaction history → statement rows', () => {
    const fields = ['ID', 'Status', 'Direction', 'Created on', 'Finished on', 'Source fee amount', 'Source fee currency',
        'Target fee amount', 'Target fee currency', 'Source name', 'Source amount (after fees)', 'Source currency',
        'Target name', 'Target amount (after fees)', 'Target currency', 'Exchange rate', 'Reference', 'Batch', 'Created by'];
    const mk = (vals) => Object.fromEntries(fields.map((f, i) => [f, vals[i] ?? '']));
    const data = [
        mk(['TRANSFER-1', 'COMPLETED', 'OUT', '2026-10-01 09:00:00', '2026-10-02 10:00:00', '0.55', 'EUR', '', '', 'Me GmbH', '99.45', 'EUR', 'Lieferant AG', '99.45', 'EUR', '1.0', 'RE-1']),
        mk(['TRANSFER-2', 'COMPLETED', 'IN', '2026-10-03 09:00:00', '2026-10-03 09:05:00', '', '', '4.14', 'USD', 'US Client', '500.00', 'USD', 'Me GmbH', '495.86', 'USD', '1.0', 'INV-9']),
        mk(['CARD_TRANSACTION-3', 'COMPLETED', 'OUT', '2026-10-04 12:00:00', '2026-10-04 12:00:00', '0', 'EUR', '', '', 'Me GmbH', '23.80', 'EUR', 'Hetzner', '23.80', 'EUR', '1.0', '']),
        mk(['BALANCE-4', 'COMPLETED', 'NEUTRAL', '2026-10-05 08:00:00', '2026-10-05 08:00:00', '1.20', 'EUR', '', '', 'Me GmbH', '298.80', 'EUR', 'Me GmbH', '325.00', 'USD', '1.0877', '']),
        mk(['BALANCE-5', 'COMPLETED', 'NEUTRAL', '2026-10-05 08:00:00', '2026-10-05 08:00:00', '', '', '', '', 'Me GmbH', '50', 'EUR', 'Me GmbH', '50', 'EUR', '1', '']),
        mk(['TRANSFER-6', 'CANCELLED', 'OUT', '2026-10-06 08:00:00', '', '0.5', 'EUR', '', '', 'Me GmbH', '10', 'EUR', 'X', '10', 'EUR', '1', '']),
    ];
    assert.equal(WiseHistory.isHistory(fields), true);
    assert.equal(WiseHistory.isStatement(fields), false);
    assert.equal(WiseHistory.isStatement(['TransferWise ID', 'Date', 'Amount']), true);

    const { rows, skipped } = WiseHistory.toStatementRows(data, fields);
    assert.deepEqual(skipped, { notCompleted: 1, internal: 1, unreadable: 0 });
    assert.equal(rows.length, 5);
    // OUT: balance movement includes the fee, fee reported separately.
    assert.equal(rows[0].Date, '2026-10-02');
    assert.equal(Number(rows[0].Amount), -100);
    assert.equal(Number(rows[0]['Total fees']), 0.55);
    assert.equal(rows[0]['Transaction Type'], 'DEBIT');
    assert.equal(rows[0]['Payee Name'], 'Lieferant AG');
    // IN: what reached the balance, in the target currency.
    assert.equal(Number(rows[1].Amount), 495.86);
    assert.equal(rows[1].Currency, 'USD');
    assert.equal(Number(rows[1]['Total fees']), 4.14);
    assert.equal(rows[1]['Payer Name'], 'US Client');
    // Card payment keeps the merchant.
    assert.equal(rows[2].Merchant, 'Hetzner');
    assert.equal(rows[2]['Transaction Details Type'], 'CARD');
    // Conversion: one leg out, one leg in.
    assert.equal(Number(rows[3].Amount), -300);
    assert.equal(rows[3].Currency, 'EUR');
    assert.equal(Number(rows[4].Amount), 325);
    assert.equal(rows[4].Currency, 'USD');
    assert.equal(rows[4]['Transaction Details Type'], 'CONVERSION');
});

const ETSY_EN = [
    'Date,Type,Title,Info,Currency,Amount,Fees & Taxes,Net,Tax Details',
    '"31 October, 2026",Deposit,"€55.10 sent to your bank account",,EUR,--,--,--,--',
    '"30 October, 2026",Sale,"Payment for Order #3141592653",,EUR,€40.00,--,€40.00,--',
    '"30 October, 2026",Fee,"Transaction fee: Handmade mug","Order #3141592653",EUR,--,-€2.60,-€2.60,--',
    '"30 October, 2026",Fee,"Processing fee","Order #3141592653",EUR,--,-€1.90,-€1.90,--',
    '"30 October, 2026",VAT,"VAT: Processing fee","Order #3141592653",EUR,--,-€0.36,-€0.36,--',
    '"30 October, 2026",Fee,"Listing fee","Listing #1234567890",EUR,--,-€0.18,-€0.18,--',
    '"29 October, 2026",Sale,"Payment for Order #2718281828",,EUR,"€1,250.00",--,"€1,250.00",--',
    '"29 October, 2026",Marketing,"Etsy Ads",,EUR,--,-€3.20,-€3.20,--',
    '"28 October, 2026",Refund,"Refund for Order #2718281828",,EUR,-€25.00,--,-€25.00,--',
    '"28 October, 2026",Fee,"Credit for transaction fee","Order #2718281828",EUR,--,€1.63,€1.63,--',
    '"27 October, 2026",Shipping,"Shipping label for Order #2718281828",,EUR,--,-€4.89,-€4.89,--',
].join('\n');

test('etsy: English statement, fees grouped per day', () => {
    const res = Etsy.convert(ETSY_EN);
    assert.equal(res.ok, true);
    assert.equal(res.minDate, '2026-10-27');
    assert.equal(res.maxDate, '2026-10-31');
    assert.deepEqual(res.stats, { sales: 2, fees: 4, taxes: 1, marketing: 1, shipping: 1, refunds: 1, payouts: 1, other: 0 });
    const lines = res.rows.map((r) => [r.Buchungsdatum, r.Verwendungszweck, r.Betrag, r.Zusatzinfo]);
    assert.deepEqual(lines, [
        ['27.10.2026', 'Etsy-Versandetikett Bestellung #2718281828', '-4,89', 'Versandkosten'],
        ['28.10.2026', 'Etsy-Rückerstattung Bestellung #2718281828', '-25,00', 'Etsy-Rückerstattung'],
        ['28.10.2026', 'Credit for transaction fee (Order #2718281828)', '1,63', 'Etsy-Gebühren'],
        ['29.10.2026', 'Etsy-Verkauf Bestellung #2718281828', '1250,00', 'Etsy-Verkauf'],
        ['29.10.2026', 'Etsy Ads', '-3,20', 'Etsy-Werbung'],
        ['30.10.2026', 'Etsy-Verkauf Bestellung #3141592653', '40,00', 'Etsy-Verkauf'],
        ['30.10.2026', 'Etsy-Gebühren 30.10.2026 (3 Posten)', '-4,68', 'Etsy-Gebühren'],
        ['30.10.2026', 'VAT: Processing fee (Order #3141592653)', '-0,36', 'Etsy-USt auf Gebühren'],
        ['31.10.2026', 'Auszahlung aufs Bankkonto', '-55,10', 'Auszahlung'],
    ]);
    // Everything that happened minus what was paid out = what is left on Etsy.
    assert.equal(sum(res.rows), res.balance);
    assert.equal(res.balance, 1198.4);
    assert.equal(Etsy.fileName(res.rows), '2026-10-27_bis_2026-10-31_etsy_lexware_import.csv');
});

test('etsy: ungrouped keeps every fee line and the same total', () => {
    const grouped = Etsy.convert(ETSY_EN);
    const single = Etsy.convert(ETSY_EN, { groupFees: false });
    assert.equal(single.rows.length, 11);
    assert.equal(sum(single.rows), sum(grouped.rows));
});

test('etsy: German statement, date range, wrong export', () => {
    const de = [
        'Datum;Typ;Titel;Info;Währung;Betrag;Gebühren & Steuern;Netto;Steuerdetails',
        '31. Oktober 2026;Überweisung;55,10 € an dein Bankkonto gesendet;;EUR;--;--;--;--',
        '30. Oktober 2026;Verkauf;Zahlung für Bestellung #3141592653;;EUR;40,00 €;--;40,00 €;--',
        '30. Oktober 2026;Gebühr;Transaktionsgebühr: Tasse;Bestellung #3141592653;EUR;--;-2,60 €;-2,60 €;--',
        '2. Oktober 2026;USt.;USt.: Bearbeitungsgebühr;Bestellung #1;EUR;--;-0,36 €;-0,36 €;--',
    ].join('\n');
    const res = Etsy.convert(de);
    assert.equal(res.ok, true);
    assert.deepEqual(res.rows.map((r) => [r.Buchungsdatum, r.Betrag, r.Zusatzinfo]), [
        ['02.10.2026', '-0,36', 'Etsy-USt auf Gebühren'],
        ['30.10.2026', '40,00', 'Etsy-Verkauf'],
        ['30.10.2026', '-2,60', 'Etsy-Gebühren'],
        ['31.10.2026', '-55,10', 'Auszahlung'],
    ]);
    const ranged = Etsy.convert(de, { startDate: '2026-10-30', endDate: '2026-10-30' });
    assert.equal(ranged.rows.length, 2);
    assert.equal(Etsy.convert(de, { startDate: '2027-01-01', endDate: '2027-01-31' }).ok, false);

    const orders = Etsy.convert('Sale Date,Order ID,Buyer User ID,Full Name\n10/30/26,123,abc,Jane');
    assert.equal(orders.ok, false);
    assert.match(orders.error, /Monatsabrechnung/);
    assert.equal(Etsy.convert('a,b\n1,2').ok, false);
});

test('generic: N26 (comma, ISO dates, dot decimals)', () => {
    const text = [
        '"Booking Date","Value Date","Partner Name","Partner Iban",Type,"Payment Reference","Account Name","Amount (EUR)","Original Amount","Original Currency","Exchange Rate"',
        '2026-10-02,2026-10-02,"Hetzner Online GmbH",DE00,Direct Debit,"Rechnung R123",Main,-23.80,,,',
        '2026-10-05,2026-10-05,"Kunde, Anna",DE11,Credit Transfer,"RE 2026-12",Main,1190.00,,,',
    ].join('\n');
    const a = Generic.analyze(text);
    assert.equal(a.ok, true);
    assert.equal(a.delimiter, ',');
    assert.deepEqual(a.guess, {
        date: 'Booking Date', name: 'Partner Name', nameOut: null, purpose: ['Payment Reference'],
        amount: 'Amount (EUR)', debit: null, credit: null, invert: false,
    });
    const res = Generic.convert(a, a.guess);
    assert.deepEqual(res.rows.map((r) => [r.Buchungsdatum, r['Auftraggeber/Empfänger'], r.Verwendungszweck, r.Betrag]), [
        ['02.10.2026', 'Hetzner Online GmbH', 'Rechnung R123', '-23,80'],
        ['05.10.2026', 'Kunde, Anna', 'RE 2026-12', '1190,00'],
    ]);
    assert.equal(Generic.toCsv(res.rows).split('\r\n')[2], '05.10.2026;Kunde, Anna;RE 2026-12;1190,00');
});

test('generic: ING (metadata block, semicolon, Saldo column must not win)', () => {
    const text = [
        'Umsatzanzeige;Datei erstellt am: 01.11.2026 08:00',
        ';Letztes Update: aktuell',
        '',
        'IBAN;DE00 1234',
        'Kontoname;Girokonto',
        'Zeitraum;01.10.2026 - 31.10.2026',
        'Saldo;1.000,00;EUR',
        '',
        'Sortierung;Datum absteigend',
        '',
        'Buchung;Valuta;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Saldo;Währung;Betrag;Währung',
        '05.10.2026;05.10.2026;Kunde Schäfer;Gutschrift;Rechnung 41;1.000,00;EUR;238,00;EUR',
        '02.10.2026;02.10.2026;Stadtwerke;Lastschrift;Abschlag Okt;762,00;EUR;-1.120,50;EUR',
    ].join('\r\n');
    const a = Generic.analyze(text);
    assert.equal(a.ok, true);
    assert.equal(a.guess.date, 'Buchung');
    assert.equal(a.guess.amount, 'Betrag');
    assert.equal(a.guess.name, 'Auftraggeber/Empfänger');
    assert.deepEqual(a.guess.purpose, ['Verwendungszweck']);
    assert.deepEqual(a.fields.slice(-3), ['Währung', 'Betrag', 'Währung (2)']);
    const res = Generic.convert(a, a.guess);
    assert.deepEqual(res.rows.map((r) => [r.Buchungsdatum, r.Betrag]), [['02.10.2026', '-1120,50'], ['05.10.2026', '238,00']]);
});

test('generic: DKB (payer/payee columns, quoted, "Betrag (€)")', () => {
    const text = [
        '"Girokonto";"DE00 1234"',
        '"Kontostand vom 31.10.2026:";"1.000,00 €"',
        '""',
        '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"',
        '"05.10.26";"05.10.26";"Gebucht";"Kunde Schäfer";"Ich GmbH";"Rechnung 41";"Eingang";"DE11";"238,00";"";"";""',
        '"02.10.26";"02.10.26";"Gebucht";"Ich GmbH";"Stadtwerke";"Abschlag Okt";"Ausgang";"DE22";"-1.120,50";"";"";""',
    ].join('\n');
    const a = Generic.analyze(text);
    assert.equal(a.ok, true);
    assert.equal(a.guess.date, 'Buchungsdatum');
    assert.equal(a.guess.amount, 'Betrag (€)');
    assert.equal(a.guess.name, 'Zahlungspflichtige*r');
    assert.equal(a.guess.nameOut, 'Zahlungsempfänger*in');
    const res = Generic.convert(a, a.guess);
    assert.deepEqual(res.rows.map((r) => [r.Buchungsdatum, r['Auftraggeber/Empfänger'], r.Betrag]), [
        ['02.10.2026', 'Stadtwerke', '-1120,50'], ['05.10.2026', 'Kunde Schäfer', '238,00'],
    ]);
});

test('generic: Soll/Haben columns, US dates, no usable purpose', () => {
    const text = [
        'Date\tDescription\tDebit\tCredit\tBalance',
        '10/13/2026\tCoffee\t4.50\t\t995.50',
        '10/14/2026\t\t\t1,200.00\t2195.50',
    ].join('\n');
    const a = Generic.analyze(text);
    assert.equal(a.delimiter, '\t');
    assert.equal(a.guess.debit, 'Debit');
    assert.equal(a.guess.credit, 'Credit');
    assert.equal(a.guess.amount, null);
    const res = Generic.convert(a, a.guess);
    assert.deepEqual(res.rows.map((r) => [r.Buchungsdatum, r.Verwendungszweck, r.Betrag]), [
        ['13.10.2026', 'Coffee', '-4,50'], ['14.10.2026', 'Keine Angabe', '1200,00'],
    ]);
    const inverted = Generic.convert(a, Object.assign({}, a.guess, { invert: true }));
    assert.equal(inverted.rows[0].Betrag, '4,50');
});

test('generic: headerless file and unusable input', () => {
    const a = Generic.analyze('01.10.2026;Miete;-800,00\n03.10.2026;Kunde A;1.500,00\n');
    assert.equal(a.ok, true);
    assert.equal(a.hasHeader, false);
    assert.deepEqual(a.fields, ['Spalte 1', 'Spalte 2', 'Spalte 3']);
    assert.equal(a.guess.date, 'Spalte 1');
    assert.equal(a.guess.amount, 'Spalte 3');
    const res = Generic.convert(a, Object.assign({}, a.guess, { purpose: ['Spalte 2'] }));
    assert.equal(res.rows.length, 2);
    assert.equal(Generic.analyze('just one line').ok, false);
    assert.equal(Generic.analyze('a\nb\nc').ok, false);
    assert.equal(Generic.convert(a, { date: null }).ok, false);
    assert.equal(Generic.convert(a, { date: 'Spalte 2', amount: 'Spalte 3' }).ok, false);
});
