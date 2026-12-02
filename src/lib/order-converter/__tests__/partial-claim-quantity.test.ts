import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {
  COMPLETED_CANCEL_OR_RETURN_CLAIM_STATUSES,
  claimQuantityOf,
  deriveClaimsFromOrder,
  isCompletedCancelOrReturnClaim,
} from '../claim-derive';
import { postCloseCancelBreakdownOf } from '../naver-settlement-sync';
import { isPostCloseTerminalOrder } from '../post-close-check-window';

const subtractedQuantity = (o: unknown) => postCloseCancelBreakdownOf(o).quantity;

// Synthetic fixtures shaped like the real Naver response: the claim object carries
// `requestQuantity` (never `claimQuantity`) and may live only under currentClaim.<kind>.
function claimObj(claimStatus: string, extra: Record<string, unknown> = {}) {
  return { claimId: 'CLM-TEST', claimStatus, requestQuantity: 1, ...extra };
}

function order(
  productOrderStatus: string,
  quantity: number,
  claims: { cancel?: any; return?: any },
  where: 'top' | 'current' = 'current',
) {
  const bag: any = { currentClaim: {}, completedClaims: null };
  for (const [kind, obj] of Object.entries(claims)) {
    if (where === 'top') bag[kind] = obj;
    else bag.currentClaim[kind] = obj;
  }
  return { productOrderId: 'PO-TEST-1', productName: '테스트 상품', productOrderStatus, quantity, __claim: bag };
}

describe('claimQuantityOf', () => {
  it('reads requestQuantity (real response key) first', () => {
    expect(claimQuantityOf({ requestQuantity: 2, claimQuantity: 9 })).toBe(2);
  });
  it('falls back to claimQuantity (legacy shape)', () => {
    expect(claimQuantityOf({ claimQuantity: 3 })).toBe(3);
  });
  it.each([undefined, null, {}, { requestQuantity: null }, { requestQuantity: '' }, { requestQuantity: 0 }, { requestQuantity: 'x' }])(
    'returns null when no usable quantity: %j',
    (obj) => {
      expect(claimQuantityOf(obj)).toBeNull();
    },
  );
  it('parses numeric strings', () => {
    expect(claimQuantityOf({ requestQuantity: '2' })).toBe(2);
  });
});

describe('isCompletedCancelOrReturnClaim', () => {
  it.each(['CANCEL_DONE', 'RETURN_DONE', 'ADMIN_CANCEL_DONE'])('%s is completed', (s) => {
    expect(isCompletedCancelOrReturnClaim(claimObj(s))).toBe(true);
  });
  it.each(['CANCEL_REJECT', 'RETURN_REJECT', 'ADMIN_CANCEL_REJECT', 'CANCEL_REQUEST', 'RETURN_REQUEST', 'COLLECT_DONE', 'EXCHANGE_DONE'])(
    '%s is not completed',
    (s) => {
      expect(isCompletedCancelOrReturnClaim(claimObj(s))).toBe(false);
    },
  );
  it('every completed status is also a finished (terminal) status in the post-close window', () => {
    for (const s of COMPLETED_CANCEL_OR_RETURN_CLAIM_STATUSES) {
      expect(isPostCloseTerminalOrder(order('DELIVERED', 2, { cancel: claimObj(s) }, 'top'))).toBe(true);
    }
  });
});

describe('postCloseCancelBreakdownOf — quantity subtracted after close', () => {
  it('completed partial cancel on a still-valid order subtracts its requested quantity', () => {
    expect(subtractedQuantity(order('DELIVERED', 3, { cancel: claimObj('CANCEL_DONE') }))).toBe(1);
    expect(subtractedQuantity(order('PURCHASE_DECIDED', 3, { return: claimObj('RETURN_DONE') }, 'top'))).toBe(1);
    expect(subtractedQuantity(order('DELIVERED', 3, { cancel: claimObj('ADMIN_CANCEL_DONE') }))).toBe(1);
  });

  it.each(['CANCEL_REJECT', 'RETURN_REJECT', 'CANCEL_REQUEST', 'RETURN_REQUEST', 'COLLECT_DONE'])(
    'claim in %s is not subtracted',
    (s) => {
      expect(subtractedQuantity(order('DELIVERED', 3, { cancel: claimObj(s), return: claimObj(s) }))).toBe(0);
    },
  );

  it.each(['CANCELED_BY_NOPAYMENT', 'PAYMENT_WAITING', 'EXCHANGED'])(
    'order status %s was never counted as a sale, so nothing is subtracted',
    (st) => {
      expect(subtractedQuantity(order(st, 3, { cancel: claimObj('CANCEL_DONE', { requestQuantity: 3 }) }))).toBe(0);
    },
  );

  it('fully canceled/returned orders subtract the whole order quantity (unchanged)', () => {
    expect(subtractedQuantity(order('CANCELED', 3, {}))).toBe(3);
    expect(subtractedQuantity(order('RETURNED', 2, { return: claimObj('RETURN_DONE') }))).toBe(2);
  });

  it('legacy claimQuantity-only shape still counts', () => {
    const legacy = { claimStatus: 'CANCEL_DONE', claimQuantity: 2 };
    expect(subtractedQuantity(order('DELIVERED', 3, { cancel: legacy }, 'top'))).toBe(2);
  });

  it('completed cancel and return on one order add up, capped at the order quantity', () => {
    expect(
      subtractedQuantity(order('DELIVERED', 3, { cancel: claimObj('CANCEL_DONE'), return: claimObj('RETURN_DONE') })),
    ).toBe(2);
    expect(
      subtractedQuantity(order('DELIVERED', 2, { cancel: claimObj('CANCEL_DONE', { requestQuantity: 5 }) })),
    ).toBe(2);
  });

  it('completed claim without any quantity key subtracts nothing', () => {
    expect(subtractedQuantity(order('DELIVERED', 3, { cancel: { claimStatus: 'CANCEL_DONE' } }))).toBe(0);
  });
});

describe('postCloseCancelBreakdownOf — run-summary counters', () => {
  it('flags claim-based subtraction and counts skipped incomplete claims', () => {
    expect(postCloseCancelBreakdownOf(order('DELIVERED', 3, { cancel: claimObj('CANCEL_DONE') }))).toEqual({
      quantity: 1,
      fromClaims: true,
      skippedIncompleteClaims: 0,
      completedClaimsWithoutQuantity: 0,
    });
    expect(
      postCloseCancelBreakdownOf(order('DELIVERED', 3, { cancel: claimObj('CANCEL_REJECT'), return: claimObj('RETURN_REQUEST') })),
    ).toEqual({ quantity: 0, fromClaims: false, skippedIncompleteClaims: 2, completedClaimsWithoutQuantity: 0 });
    expect(postCloseCancelBreakdownOf(order('CANCELED', 3, { cancel: claimObj('CANCEL_DONE') }))).toEqual({
      quantity: 3,
      fromClaims: false,
      skippedIncompleteClaims: 0,
      completedClaimsWithoutQuantity: 0,
    });
  });

  it('surfaces a completed claim whose quantity cannot be read instead of silently subtracting 0', () => {
    expect(
      postCloseCancelBreakdownOf(order('DELIVERED', 3, { cancel: { claimStatus: 'CANCEL_DONE' } })),
    ).toEqual({ quantity: 0, fromClaims: false, skippedIncompleteClaims: 0, completedClaimsWithoutQuantity: 1 });
  });
});

describe('claims screen quantity', () => {
  it('shows the requested quantity of a partial claim, not the whole order', () => {
    const [claim] = deriveClaimsFromOrder(order('DELIVERED', 3, { return: claimObj('RETURN_REQUEST') }));
    expect(claim.quantity).toBe(1);
  });
  it('falls back to the order quantity when the claim carries none', () => {
    const [claim] = deriveClaimsFromOrder(order('DELIVERED', 3, { return: { claimStatus: 'RETURN_REQUEST' } }));
    expect(claim.quantity).toBe(3);
  });
});

// ── Source-scan contract: quantity keys and claim kinds are read only inside their helpers ──
function findAccessViolations(source: string, names: Set<string>, helpers: Set<string>): string[] {
  const sf = ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  const visit = (node: ts.Node, inside: boolean) => {
    const inHelper = inside || (ts.isFunctionDeclaration(node) && !!node.name && helpers.has(node.name.text));
    if (!inHelper) {
      if (ts.isPropertyAccessExpression(node) && names.has(node.name.text)) {
        violations.push(node.getText(sf));
      } else if (ts.isBindingElement(node) && names.has((node.propertyName ?? node.name).getText(sf))) {
        violations.push(node.getText(sf));
      } else if (
        ts.isElementAccessExpression(node) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        names.has(node.argumentExpression.text)
      ) {
        violations.push(node.getText(sf));
      }
    }
    ts.forEachChild(node, (c) => visit(c, inHelper));
  };
  visit(sf, false);
  return violations;
}

const QTY_KEYS = new Set(['claimQuantity', 'requestQuantity']);
const QTY_HELPERS = new Set(['claimQuantityOf']);
const KIND_KEYS = new Set(['cancel', 'return', 'exchange']);
const KIND_HELPERS = new Set(['claimObjectOf']);

describe('source-scan contract', () => {
  const read = (f: string) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

  it.each(['claim-derive.ts', 'naver-settlement-sync.ts'])('%s reads claim quantity keys only via claimQuantityOf', (f) => {
    expect(findAccessViolations(read(f), QTY_KEYS, QTY_HELPERS)).toEqual([]);
  });

  it('naver-settlement-sync.ts reads claim kinds only via claimObjectOf', () => {
    expect(findAccessViolations(read('naver-settlement-sync.ts'), KIND_KEYS, KIND_HELPERS)).toEqual([]);
  });

  it('probe: accesses outside the helper are caught, inside are not', () => {
    expect(findAccessViolations('const q = o.__claim?.cancel?.claimQuantity;', QTY_KEYS, QTY_HELPERS)).toEqual([
      'o.__claim?.cancel?.claimQuantity',
    ]);
    expect(findAccessViolations("const q = c['requestQuantity'];", QTY_KEYS, QTY_HELPERS)).toEqual(["c['requestQuantity']"]);
    expect(findAccessViolations('const { requestQuantity } = c;', QTY_KEYS, QTY_HELPERS)).toEqual(['requestQuantity']);
    expect(findAccessViolations('const q = o.__claim?.return;', KIND_KEYS, KIND_HELPERS)).toEqual(['o.__claim?.return']);
    expect(
      findAccessViolations('function claimQuantityOf(c: any) { return c.requestQuantity; }', QTY_KEYS, QTY_HELPERS),
    ).toEqual([]);
  });
});
