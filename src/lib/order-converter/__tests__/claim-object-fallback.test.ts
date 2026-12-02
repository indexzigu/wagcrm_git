import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { claimObjectOf, deriveClaimsFromOrder } from '../claim-derive';

type Kind = 'cancel' | 'return' | 'exchange';

// 실응답 키 형태(currentClaim.<kind>)를 흉내낸 합성 픽스처 — 가짜 값만 쓴다.
function innerFor(kind: Kind) {
  return {
    claimId: `PO-TEST-${kind}`,
    claimStatus:
      kind === 'cancel' ? 'CANCEL_REQUEST' : kind === 'return' ? 'RETURN_REQUEST' : 'EXCHANGE_REQUEST',
    requestQuantity: 1,
    claimRequestDate: '2026-07-01T00:00:00.000Z',
  };
}

function orderWith(kind: Kind, topLevel: 'present' | 'deleted' | 'null' | 'empty', extraBag: any = {}) {
  const inner = innerFor(kind);
  const bag: any = { currentClaim: { [kind]: inner }, completedClaims: null, ...extraBag };
  if (topLevel === 'present') bag[kind] = { ...inner };
  if (topLevel === 'null') bag[kind] = null;
  if (topLevel === 'empty') bag[kind] = {};
  return { productOrderId: 'PO-TEST-1', productName: '테스트 상품', quantity: 2, __claim: bag };
}

const KINDS: Kind[] = ['cancel', 'return', 'exchange'];
const TYPE_OF: Record<Kind, string> = { cancel: 'CANCEL', return: 'RETURN', exchange: 'EXCHANGE' };

describe('claimObjectOf', () => {
  it('최상위가 있으면 최상위를 쓴다', () => {
    const bag = { cancel: { claimId: 'A' }, currentClaim: { cancel: { claimId: 'B' } } };
    expect(claimObjectOf(bag, 'cancel')).toEqual({ claimId: 'A' });
  });
  it.each([undefined, null, {}])('최상위가 %j 이면 currentClaim 으로 폴백한다', (top) => {
    const bag = { cancel: top, currentClaim: { cancel: { claimId: 'B' } } };
    expect(claimObjectOf(bag, 'cancel')).toEqual({ claimId: 'B' });
  });
  it('둘 다 없거나 빈 값이면 null', () => {
    expect(claimObjectOf(null, 'return')).toBeNull();
    expect(claimObjectOf({}, 'return')).toBeNull();
    expect(claimObjectOf({ return: {}, currentClaim: { return: {} } }, 'return')).toBeNull();
    expect(claimObjectOf({ currentClaim: null }, 'exchange')).toBeNull();
  });
});

describe('deriveClaimsFromOrder — 최상위 위치와 무관하게 같은 결과', () => {
  for (const kind of KINDS) {
    it(`${kind}: present/deleted/null/{} 결과 동일`, () => {
      const base = deriveClaimsFromOrder(orderWith(kind, 'present'));
      expect(base).toHaveLength(1);
      expect(base[0].claimType).toBe(TYPE_OF[kind]);
      expect(base[0].claimStatus).toBe(innerFor(kind).claimStatus);
      for (const variant of ['deleted', 'null', 'empty'] as const) {
        expect(deriveClaimsFromOrder(orderWith(kind, variant))).toEqual(base);
      }
    });
  }

  it('진행중 반품은 completedClaims 항목 없이도 파생된다', () => {
    const claims = deriveClaimsFromOrder(orderWith('return', 'deleted', { completedClaims: [] }));
    expect(claims).toHaveLength(1);
    expect(claims[0].claimType).toBe('RETURN');
    expect(claims[0].isCompleted).toBe(false);
  });

  it('currentClaim 과 최상위 양쪽에 있어도 종류당 한 행', () => {
    for (const kind of KINDS) {
      const claims = deriveClaimsFromOrder(
        orderWith(kind, 'present', {
          completedClaims: [{ claimType: TYPE_OF[kind], claimStatus: innerFor(kind).claimStatus }],
        }),
      );
      expect(claims.filter((c) => c.claimType === TYPE_OF[kind])).toHaveLength(1);
    }
  });
});

// ── 소스 스캔 계약: 클레임 종류 키 접근은 claimObjectOf 안에서만 ──
function findKindAccessViolations(source: string): string[] {
  const sf = ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, true);
  const names = new Set<string>(['cancel', 'return', 'exchange']);
  const violations: string[] = [];
  const visit = (node: ts.Node, insideHelper: boolean) => {
    const inHelper =
      insideHelper || (ts.isFunctionDeclaration(node) && node.name?.text === 'claimObjectOf');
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

describe('소스 스캔 계약 — claim-derive.ts', () => {
  it('.cancel/.return/.exchange 접근은 claimObjectOf 안에서만 일어난다', () => {
    const file = path.join(__dirname, '..', 'claim-derive.ts');
    expect(findKindAccessViolations(fs.readFileSync(file, 'utf8'))).toEqual([]);
  });
  it('반례 프로브: 헬퍼 밖 접근은 위반으로 잡힌다', () => {
    expect(findKindAccessViolations('function f(claimBag: any) { return claimBag.cancel; }')).toEqual([
      'claimBag.cancel',
    ]);
    expect(findKindAccessViolations("const x = claimBag['return'];")).toEqual(["claimBag['return']"]);
    expect(findKindAccessViolations('const { cancel } = claimBag;')).toEqual(['cancel']);
    expect(findKindAccessViolations('const { return: r } = bag;')).toEqual(['return: r']);
    expect(
      findKindAccessViolations('function claimObjectOf(b: any) { return b.cancel; }'),
    ).toEqual([]);
  });
});
