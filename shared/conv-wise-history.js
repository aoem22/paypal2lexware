/*
 * Wise "transaction history" export → the row shape of the Wise statement CSV.
 *
 * Wise offers two different CSV downloads:
 *   1. Balance statement ("Kontoauszug"): TransferWise ID, Date, Amount, Currency,
 *      Description, …, Total fees, Transaction Type, Transaction Details Type.
 *      One file per currency balance. This is what the Wise converter was built for.
 *   2. Transaction history (the download button in the transactions list):
 *      ID, Status, Direction, Created on, Finished on, Source fee amount,
 *      Source fee currency, Target fee amount, Target fee currency, Source name,
 *      Source amount (after fees), Source currency, Target name,
 *      Target amount (after fees), Target currency, Exchange rate, Reference, …
 *      One file across all balances.
 *
 * Rather than a second converter, history rows are rewritten into statement-shaped
 * rows so the existing pipeline (date range, ECB conversion, fee split) handles both.
 *
 * Browser: window.B2LWiseHistory
 */
(function (root, factory) {
    var core = (typeof module === 'object' && module.exports) ? require('./b2l-core.js') : root.B2LCore;
    var api = factory(core);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.B2LWiseHistory = api;
}(typeof self !== 'undefined' ? self : this, function (Core) {
    'use strict';

    function index(fields) {
        var map = {};
        (fields || []).forEach(function (f) { map[Core.foldKey(f)] = f; });
        return map;
    }

    function isHistory(fields) {
        var map = index(fields);
        var hasSource = map.sourceamountafterfees || map.sourceamount;
        var hasTarget = map.targetamountafterfees || map.targetamount;
        return !!(map.direction && hasSource && hasTarget);
    }

    function isStatement(fields) {
        var map = index(fields);
        return !!(map.transferwiseid || map.wiseid ||
            (map.amount && map.runningbalance && map.transactiontype));
    }

    var ID_DETAILS = [
        [/^CARD_TRANSACTION/i, 'CARD'],
        [/^CARD_CASHBACK|^BALANCE_CASHBACK/i, 'CASHBACK'],
        [/^DIRECT_DEBIT/i, 'DIRECT_DEBIT'],
        [/^BALANCE_INTEREST|^INTEREST/i, 'INTEREST'],
        [/^FEE/i, 'FEE'],
        [/^ATM/i, 'ATM'],
        [/^TRANSFER/i, 'TRANSFER'],
        [/^BALANCE/i, 'CONVERSION']
    ];

    function detailsFromId(id, fallback) {
        for (var i = 0; i < ID_DETAILS.length; i++) {
            if (ID_DETAILS[i][0].test(id || '')) return ID_DETAILS[i][1];
        }
        return fallback;
    }

    // Returns { rows, skipped: { notCompleted, internal, unreadable } }
    function toStatementRows(data, fields) {
        var map = index(fields);
        function get(row, key) {
            var col = map[key];
            return col ? String(row[col] == null ? '' : row[col]).trim() : '';
        }
        function num(row, a, b) {
            var n = Core.parseAmount(get(row, a) || (b ? get(row, b) : ''), '.');
            return isFinite(n) ? Math.abs(n) : 0;
        }

        var out = [];
        var skipped = { notCompleted: 0, internal: 0, unreadable: 0 };

        (data || []).forEach(function (row) {
            var status = get(row, 'status').toUpperCase();
            if (status && status !== 'COMPLETED') { skipped.notCompleted++; return; }

            var date = (get(row, 'finishedon') || get(row, 'createdon')).split(/[ T]/)[0];
            if (!Core.parseDate(date)) { skipped.unreadable++; return; }

            var direction = get(row, 'direction').toUpperCase();
            var id = get(row, 'id');
            var srcAmt = num(row, 'sourceamountafterfees', 'sourceamount');
            var srcCur = get(row, 'sourcecurrency') || 'EUR';
            var tgtAmt = num(row, 'targetamountafterfees', 'targetamount');
            var tgtCur = get(row, 'targetcurrency') || srcCur;
            var srcFee = num(row, 'sourcefeeamount');
            var srcFeeCur = get(row, 'sourcefeecurrency') || srcCur;
            var tgtFee = num(row, 'targetfeeamount');
            var tgtFeeCur = get(row, 'targetfeecurrency') || tgtCur;
            var srcName = get(row, 'sourcename');
            var tgtName = get(row, 'targetname');
            var reference = get(row, 'reference');
            var note = get(row, 'note');
            var category = get(row, 'category');

            function base(extra) {
                var r = {
                    'TransferWise ID': id,
                    'Date': date,
                    'Payment Reference': reference,
                    'Payer Name': srcName,
                    'Payee Name': tgtName,
                    'Merchant': '',
                    'Total fees': '0',
                    'Running Balance': ''
                };
                for (var k in extra) r[k] = extra[k];
                return r;
            }
            // A fee charged in another currency than the amount cannot ride on
            // the same row (the pipeline converts amount and fee with one rate).
            function separateFee(amount, currency, label) {
                out.push(base({
                    'Amount': String(-amount), 'Currency': currency,
                    'Description': 'Wise-Gebühr zu "' + label + '"',
                    'Transaction Type': 'DEBIT', 'Transaction Details Type': 'FEE',
                    'Payer Name': '', 'Payee Name': 'Wise'
                }));
            }

            if (direction === 'OUT') {
                if (srcAmt === 0 && srcFee === 0) { skipped.unreadable++; return; }
                var outLabel = note || category || (tgtName ? 'An ' + tgtName : 'Ausgang');
                var sameCur = srcFeeCur === srcCur;
                out.push(base({
                    'Amount': String(-(srcAmt + (sameCur ? srcFee : 0))), 'Currency': srcCur,
                    'Total fees': String(sameCur ? srcFee : 0),
                    'Description': outLabel,
                    'Transaction Type': 'DEBIT',
                    'Transaction Details Type': detailsFromId(id, 'TRANSFER'),
                    'Merchant': /^CARD_TRANSACTION/i.test(id) ? tgtName : ''
                }));
                if (!sameCur && srcFee > 0) separateFee(srcFee, srcFeeCur, outLabel);
            } else if (direction === 'IN') {
                if (tgtAmt === 0 && tgtFee === 0) { skipped.unreadable++; return; }
                var inLabel = note || category || (srcName ? 'Von ' + srcName : 'Eingang');
                var sameCurIn = tgtFeeCur === tgtCur;
                // "after fees" is what reached the balance. The statement shape
                // wants the balance movement plus the fee that was deducted.
                out.push(base({
                    'Amount': String(tgtAmt), 'Currency': tgtCur,
                    'Total fees': String(sameCurIn ? tgtFee : 0),
                    'Description': inLabel,
                    'Transaction Type': 'CREDIT',
                    'Transaction Details Type': detailsFromId(id, 'DEPOSIT')
                }));
            } else {
                // NEUTRAL: money moved between the user's own balances.
                if (srcCur === tgtCur) { skipped.internal++; return; }
                if (srcAmt === 0 && tgtAmt === 0) { skipped.unreadable++; return; }
                var convLabel = 'Umtausch ' + srcCur + ' in ' + tgtCur;
                var sameCurConv = srcFeeCur === srcCur;
                out.push(base({
                    'Amount': String(-(srcAmt + (sameCurConv ? srcFee : 0))), 'Currency': srcCur,
                    'Total fees': String(sameCurConv ? srcFee : 0),
                    'Description': convLabel, 'Transaction Type': 'DEBIT',
                    'Transaction Details Type': 'CONVERSION',
                    'Payer Name': '', 'Payee Name': 'Wise'
                }));
                out.push(base({
                    'Amount': String(tgtAmt), 'Currency': tgtCur,
                    'Description': convLabel, 'Transaction Type': 'CREDIT',
                    'Transaction Details Type': 'CONVERSION',
                    'Payer Name': 'Wise', 'Payee Name': ''
                }));
                if (!sameCurConv && srcFee > 0) separateFee(srcFee, srcFeeCur, convLabel);
            }
        });

        return { rows: out, skipped: skipped };
    }

    return { isHistory: isHistory, isStatement: isStatement, toStatementRows: toStatementRows };
}));
