import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentPeriod, comparePeriods, InvalidPeriod } from '../src/support/essentialPeriods.ts';
import { addDecimal, subtractDecimal, multiplyDecimal, compareDecimal, divideDecimal, percentChange, averageChange } from '../src/support/essentialDecimal.ts';

test('business dates use ISO weeks and the shop day, including leap years, year ends and daylight saving', () => {
    const week = comparePeriods({}, '2026-01-01', 'this_week');
    assert.deepEqual(week.current, { from:'2025-12-29', to:'2026-01-01', days:4, includes_open_day:true });
    assert.deepEqual(week.previous, { from:'2025-12-22', to:'2025-12-25', days:4, includes_open_day:false });
    assert.equal(week.equal_duration, true);
    assert.deepEqual(currentPeriod({}, '2024-03-01','yesterday'),
        { from:'2024-02-29', to:'2024-02-29', days:1, includes_open_day:false });
    assert.deepEqual(currentPeriod({period:'last_week'}, '2026-03-30','today'),
        { from:'2026-03-23', to:'2026-03-29', days:7, includes_open_day:false });
    assert.deepEqual(currentPeriod({period:'last_28_days'}, '2026-10-26','today'),
        { from:'2026-09-28', to:'2026-10-25', days:28, includes_open_day:false });
});

test('month comparisons stop at the equivalent date or last existing day and indicate unequal spans', () => {
    const short = comparePeriods({}, '2024-03-31', 'this_month');
    assert.equal(short.previous.to, '2024-02-29');
    assert.equal(short.equal_duration, false);
    const first = comparePeriods({period:'this_month'}, '2026-01-06', 'today');
    assert.equal(first.previous.from, '2025-12-01');
    assert.equal(first.previous.to, '2025-12-06');
    const full = comparePeriods({period:'last_month'}, '2026-03-06', 'today');
    assert.equal(full.previous.to, '2026-01-31');
    assert.equal(full.current.to, '2026-02-28');
    assert.equal(full.equal_duration, false);
});

test('explicit ranges, previous periods and invalid or overlapping dates', () => {
    const dates = { from:'2026-01-01', to:'2026-01-07' };
    const compare = input => comparePeriods(input, '2026-12-31','this_month');
    assert.deepEqual(compare(dates).previous,
        { from:'2025-12-25', to:'2025-12-31', days:7, includes_open_day:false });
    assert.equal(compare({...dates, previous_from:'2025-01-01',previous_to:'2025-01-07'}).comparison_basis, 'custom');
    assert.equal(compare({...dates, to:'2026-12-26'}).current.days,360);
    for(const args of [
        { from:dates.from }, { to:dates.to }, { ...dates,period:'today' }, {...dates,from:'2026-01-08'},
        {...dates, to:'2026-12-27'}, {...dates, previous_to:'2025-12-31'},
        {...dates, previous_from:'2025-12-25',previous_to:dates.from},
        { from:'2027-01-01',to:'2027-01-01' }, {from:'1000-01-01',to:'1000-01-01'},
    ]) assert.throws(()=>compare(args), InvalidPeriod);
});

test('exact signed decimal arithmetic with explicit unavailable denominators', () => {
    assert.equal(addDecimal('9007199254740993.09','0.001'),'9007199254740993.091');
    assert.equal(subtractDecimal('-0.20','-0.20500'),'0.00500');
    assert.equal(multiplyDecimal('1.002',3),'3.006');
    assert.equal(compareDecimal('1.020','1.02'),0);
    assert.equal(divideDecimal('-1.01',2),'-0.51');
    assert.equal(divideDecimal('0.01',3),'0.00');
    assert.equal(percentChange('1.00','3.00'),'-66.67');
    assert.equal(percentChange('50','0.00'),null);
    assert.equal(percentChange('50','-10'),null);
    assert.deepEqual(averageChange('0.01',3,'0.01',4),{delta:'0.00',change_percent:'33.33'});
    assert.deepEqual(averageChange('0.00',0,'50',3),{delta:null,change_percent:null});
    assert.throws(()=>divideDecimal('50',0));
    assert.throws(()=>addDecimal('NaN','1.00'));
});
