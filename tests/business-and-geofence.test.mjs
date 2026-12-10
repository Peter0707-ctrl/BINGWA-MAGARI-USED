import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// Pure geofence & financial formulas verified directly in Node test runner
const YARD_LAT = -6.800694; // 6°48'02.5"S
const YARD_LNG = 39.251889; // 39°15'06.8"E
const YARD_LIMIT_M = 80;

function evaluateYardBounds(userLat, userLng, yardLat, yardLng, limitMeters = 80) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(userLat - yardLat);
  const dLng = toRad(userLng - yardLng);
  const avgLat = toRad((userLat + yardLat) / 2);
  const northSouthMeters = Math.round(Math.abs(dLat * R) * 10) / 10;
  const eastWestMeters = Math.round(Math.abs(dLng * Math.cos(avgLat) * R) * 10) / 10;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(yardLat)) * Math.cos(toRad(userLat)) * Math.sin(dLng / 2) ** 2;
  const distanceMeters = Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
  return {
    inside:
      northSouthMeters <= limitMeters &&
      eastWestMeters <= limitMeters &&
      distanceMeters <= limitMeters,
    distanceMeters,
    northSouthMeters,
    eastWestMeters,
  };
}

function computeLipaPolepoleBalance(agreedPriceTzs, payments) {
  const safePrice = Math.max(0, Math.round(Number(agreedPriceTzs) || 0));
  const totalPaidTzs = payments.reduce(
    (sum, p) => sum + Math.max(0, Math.round(Number(p?.amountTzs) || 0)),
    0
  );
  const remainingBalanceTzs = Math.max(0, safePrice - totalPaidTzs);
  const percentPaid = safePrice > 0 ? Math.min(100, Math.round((totalPaidTzs / safePrice) * 100)) : 0;
  return {
    totalPaidTzs,
    remainingBalanceTzs,
    percentPaid,
    isFullyPaid: safePrice > 0 && remainingBalanceTzs === 0,
  };
}

function computeBossNetProfit(input) {
  const sell = Math.max(0, Math.round(Number(input.sellingPriceTzs) || 0));
  const buy = Math.max(0, Math.round(Number(input.buyingPriceTzs) || 0));
  const totalExpensesTzs =
    Math.max(0, Math.round(Number(input.repairCostTzs) || 0)) +
    Math.max(0, Math.round(Number(input.salesCommissionTzs) || 0)) +
    Math.max(0, Math.round(Number(input.brokerCommissionTzs) || 0)) +
    Math.max(0, Math.round(Number(input.inspectorFeeTzs) || 0)) +
    Math.max(0, Math.round(Number(input.otherExpensesTzs) || 0));
  const grossMarginTzs = sell - buy;
  const netProfitTzs = grossMarginTzs - totalExpensesTzs;
  return { grossMarginTzs, totalExpensesTzs, netProfitTzs };
}

describe('Bingwa Magari Used — 80m Yard Geofence & Financial Integrity Unit Tests', () => {
  it('verifies DMS conversion of 6°48\'02.5"S 39°15\'06.8"E matches -6.800694, 39.251889', () => {
    const latFromDms = -(6 + 48 / 60 + 2.5 / 3600);
    const lngFromDms = 39 + 15 / 60 + 6.8 / 3600;
    assert.equal(Number(latFromDms.toFixed(6)), YARD_LAT);
    assert.equal(Number(lngFromDms.toFixed(6)), YARD_LNG);
  });

  it('allows GPS check-ins inside 80m length & width of Bingwa Magari Used and rejects beyond 80m', () => {
    // Exact center pin
    const center = evaluateYardBounds(YARD_LAT, YARD_LNG, YARD_LAT, YARD_LNG, YARD_LIMIT_M);
    assert.equal(center.inside, true);
    assert.equal(center.distanceMeters, 0);

    // ~50m North inside yard
    const north50 = evaluateYardBounds(YARD_LAT + 0.00045, YARD_LNG, YARD_LAT, YARD_LNG, YARD_LIMIT_M);
    assert.equal(north50.inside, true);
    assert.ok(north50.northSouthMeters <= 55);

    // ~65m East inside yard
    const east65 = evaluateYardBounds(YARD_LAT, YARD_LNG + 0.00059, YARD_LAT, YARD_LNG, YARD_LIMIT_M);
    assert.equal(east65.inside, true);
    assert.ok(east65.eastWestMeters <= 70);

    // ~95m South (outside 80m length limit) -> MUST be rejected
    const south95 = evaluateYardBounds(YARD_LAT - 0.00086, YARD_LNG, YARD_LAT, YARD_LNG, YARD_LIMIT_M);
    assert.equal(south95.inside, false);
    assert.ok(south95.distanceMeters > 80);

    // ~105m West (outside 80m width limit) -> MUST be rejected
    const west105 = evaluateYardBounds(YARD_LAT, YARD_LNG - 0.00095, YARD_LAT, YARD_LNG, YARD_LIMIT_M);
    assert.equal(west105.inside, false);
    assert.ok(west105.eastWestMeters > 80);
  });

  it('computes Lipa Polepole installment balances accurately without negative drift', () => {
    const partial = computeLipaPolepoleBalance(54_000_000, [
      { amountTzs: 25_000_000 },
      { amountTzs: 5_000_000 },
      { amountTzs: 4_833_333 },
    ]);
    assert.equal(partial.totalPaidTzs, 34_833_333);
    assert.equal(partial.remainingBalanceTzs, 19_166_667);
    assert.equal(partial.isFullyPaid, false);

    const paidOff = computeLipaPolepoleBalance(20_000_000, [
      { amountTzs: 12_000_000 },
      { amountTzs: 8_000_000 },
    ]);
    assert.equal(paidOff.remainingBalanceTzs, 0);
    assert.equal(paidOff.percentPaid, 100);
    assert.equal(paidOff.isFullyPaid, true);
  });

  it('computes Boss net profit accurately after vehicle cost, repairs, and commissions', () => {
    const res = computeBossNetProfit({
      sellingPriceTzs: 31_000_000,
      buyingPriceTzs: 25_000_000,
      repairCostTzs: 450_000,
      salesCommissionTzs: 300_000,
      brokerCommissionTzs: 500_000,
      inspectorFeeTzs: 100_000,
      otherExpensesTzs: 150_000,
    });
    assert.equal(res.grossMarginTzs, 6_000_000);
    assert.equal(res.totalExpensesTzs, 1_500_000);
    assert.equal(res.netProfitTzs, 4_500_000);
  });
});
