import { describe, it, expect } from 'vitest';
import {
  deriveClaimsFromOrder,
  deriveClaims,
  claimTransitionKey,
  isCollectedStatus,
  isFinalCompletedStatus,
  buildTrackingUrl,
  type DerivedClaim,
} from '../claim-derive';

function makeOrder(overrides: any = {}) {
  return {
    productOrderId: 'P-1001',
    productName: '와이그라운드 테스트 상품',
    productOption: '단품',
    quantity: 2,
    __claim: {
      cancel: null,
      return: null,
      exchange: null,
      beforeClaim: null,
      currentClaim: null,
      completedClaims: null,
    },
    ...overrides,
  };
}

describe('deriveClaimsFromOrder', () => {
  it('진행중인 반품(RETURN) 클레임을 파생한다 — 수거택배사/송장 후보 경로 탐색', () => {
    const order = makeOrder({
      __claim: {
        cancel: null,
        return: {
          claimStatus: 'RETURNING',
          collectDeliveryCompany: 'CJGLS',
          collectDeliveryInvoiceNo: '111111111',
          claimRequestDate: '2026-07-01T00:00:00.000Z',
        },
        exchange: null,
        beforeClaim: null,
        // 주의: 실응답은 currentClaim.<kind> 중첩 형태이며 이 평평한 claimType 형태는 쓰지 않는다(방어 분기 검증용).
        currentClaim: { claimType: 'RETURN', claimStatus: 'RETURNING' },
        completedClaims: null,
      },
    });

    const claims = deriveClaimsFromOrder(order);
    expect(claims).toHaveLength(1);
    const c = claims[0];
    expect(c.productOrderId).toBe('P-1001');
    expect(c.claimType).toBe('RETURN');
    expect(c.claimStatus).toBe('RETURNING');
    expect(c.claimStatusLabel).toBe('반품 수거중');
    expect(c.collectDeliveryCompanyCode).toBe('CJGLS');
    expect(c.collectDeliveryInvoiceNo).toBe('111111111');
    expect(c.requestDate).toBe('2026-07-01T00:00:00.000Z');
    expect(c.isCompleted).toBe(false);
    expect(c.raw).toEqual(order.__claim.return);
  });

  it('교환(EXCHANGE) 클레임을 파생한다', () => {
    const order = makeOrder({
      __claim: {
        cancel: null,
        return: null,
        exchange: {
          claimStatus: 'EXCHANGE_REQUEST',
          returnDeliveryCompany: 'HANJIN',
          returnDeliveryInvoiceNo: '222222222',
        },
        beforeClaim: null,
        currentClaim: { claimType: 'EXCHANGE' },
        completedClaims: null,
      },
    });

    const claims = deriveClaimsFromOrder(order);
    expect(claims).toHaveLength(1);
    expect(claims[0].claimType).toBe('EXCHANGE');
    expect(claims[0].claimStatus).toBe('EXCHANGE_REQUEST');
    expect(claims[0].claimStatusLabel).toBe('교환 요청');
    expect(claims[0].collectDeliveryCompanyCode).toBe('HANJIN');
    expect(claims[0].collectDeliveryInvoiceNo).toBe('222222222');
  });

  it('완료된 클레임(completedClaims)은 isCompleted=true로 파생된다', () => {
    const order = makeOrder({
      __claim: {
        cancel: null,
        return: null,
        exchange: null,
        beforeClaim: null,
        currentClaim: null,
        completedClaims: [
          {
            claimType: 'RETURN',
            claimStatus: 'RETURN_DONE',
            collectDeliveryCompany: 'KGB',
            collectDeliveryInvoiceNo: '333333333',
          },
        ],
      },
    });

    const claims = deriveClaimsFromOrder(order);
    expect(claims).toHaveLength(1);
    expect(claims[0].claimType).toBe('RETURN');
    expect(claims[0].claimStatus).toBe('RETURN_DONE');
    expect(claims[0].claimStatusLabel).toBe('반품 완료');
    expect(claims[0].isCompleted).toBe(true);
  });

  it.each([
    ['RETURN', 'return', 'RETURN_REJECT', '반품 철회'],
    ['CANCEL', 'cancel', 'CANCEL_REJECT', '취소 철회'],
    ['EXCHANGE', 'exchange', 'EXCHANGE_REJECT', '교환 철회'],
  ])('%s 거부 상태(%s.%s)는 영문 코드 대신 한글 라벨로 표시한다', (claimType, bagKey, status, label) => {
    const order = makeOrder({
      __claim: { ...makeOrder().__claim, [bagKey]: { claimStatus: status } },
    });
    const claims = deriveClaimsFromOrder(order);
    expect(claims).toHaveLength(1);
    expect(claims[0].claimType).toBe(claimType);
    expect(claims[0].claimStatusLabel).toBe(label);
  });

  it('같은 클레임이 터미널 키(cancel)와 completedClaims에 중복 존재하면 1행으로만 파생한다(이중카운트 방지)', () => {
    // 네이버 실응답: 완료된 취소가 __claim.cancel(터미널)과 completedClaims[] 양쪽에 동시에 실려
    // 같은 취소가 2행으로 파생되던 버그(실측 65/66 주문). 같은 claimType이면 1행으로 접는다.
    const order = makeOrder({
      __claim: {
        cancel: { claimStatus: 'CANCEL_DONE' },
        return: null,
        exchange: null,
        beforeClaim: null,
        currentClaim: { claimType: 'CANCEL', claimStatus: 'CANCEL_DONE' },
        completedClaims: [{ claimType: 'CANCEL', claimStatus: 'CANCEL_DONE' }],
      },
    });
    const claims = deriveClaimsFromOrder(order);
    expect(claims).toHaveLength(1);
    expect(claims[0].claimType).toBe('CANCEL');
    expect(claims[0].claimStatus).toBe('CANCEL_DONE');
  });

  it('한 주문에 서로 다른 claimType(취소+반품)이면 각각 파생한다(dedup은 동일 타입에만 적용)', () => {
    const order = makeOrder({
      __claim: {
        cancel: { claimStatus: 'CANCEL_DONE' },
        return: { claimStatus: 'RETURNING' },
        exchange: null,
        beforeClaim: null,
        currentClaim: null,
        completedClaims: null,
      },
    });
    const claims = deriveClaimsFromOrder(order);
    const types = claims.map((c) => c.claimType).sort();
    expect(types).toEqual(['CANCEL', 'RETURN']);
  });

  it('빈 클레임(__claim의 모든 키가 null)이면 빈 배열을 반환한다', () => {
    const order = makeOrder();
    expect(deriveClaimsFromOrder(order)).toEqual([]);
  });

  it('이상 형태(__claim이 없거나, productOrderId가 없거나, 배열이 아닌 completedClaims)여도 throw하지 않고 방어적으로 처리한다', () => {
    // __claim 자체가 없음
    expect(deriveClaimsFromOrder({ productOrderId: 'P-1' })).toEqual([]);
    // productOrderId가 없음
    expect(deriveClaimsFromOrder({ __claim: { return: { claimStatus: 'RETURNING' } } })).toEqual([]);
    // __claim이 문자열 등 이상 타입
    expect(deriveClaimsFromOrder({ productOrderId: 'P-2', __claim: 'not-an-object' })).toEqual([]);
    // completedClaims가 배열이 아님(이상 응답 형태 대비)
    expect(
      deriveClaimsFromOrder({
        productOrderId: 'P-3',
        __claim: { return: null, exchange: null, cancel: null, currentClaim: null, completedClaims: { claimType: 'RETURN' } },
      }),
    ).toEqual([]);
    // 완전히 null
    expect(deriveClaimsFromOrder(null)).toEqual([]);
    expect(deriveClaimsFromOrder(undefined)).toEqual([]);
  });
});

describe('claimTransitionKey', () => {
  it('productOrderId:claimType:claimStatus 조합 키를 만든다', () => {
    const claim: DerivedClaim = {
      productOrderId: 'P-1001',
      claimType: 'RETURN',
      claimStatus: 'RETURNING',
      claimStatusLabel: '반품 수거중',
      collectDeliveryCompanyCode: 'CJGLS',
      collectDeliveryInvoiceNo: '111',
      productName: null,
      productOption: null,
      productId: null,
      quantity: null,
      requestDate: null,
      isCompleted: false,
      buyerName: null,
      buyerTel: null,
      claimReason: null,
      raw: {},
    };
    expect(claimTransitionKey(claim)).toBe('P-1001:RETURN:RETURNING');
  });

  it('claimStatus가 null이면 UNKNOWN으로 대체한다', () => {
    const claim: DerivedClaim = {
      productOrderId: 'P-2',
      claimType: 'EXCHANGE',
      claimStatus: null,
      claimStatusLabel: '상태 미확인',
      collectDeliveryCompanyCode: null,
      collectDeliveryInvoiceNo: null,
      productName: null,
      productOption: null,
      productId: null,
      quantity: null,
      requestDate: null,
      isCompleted: false,
      buyerName: null,
      buyerTel: null,
      claimReason: null,
      raw: {},
    };
    expect(claimTransitionKey(claim)).toBe('P-2:EXCHANGE:UNKNOWN');
  });
});

describe('isCollectedStatus / isFinalCompletedStatus', () => {
  it('COLLECT_DONE류 상태를 수거완료로 판정한다', () => {
    expect(isCollectedStatus('COLLECT_DONE')).toBe(true);
    expect(isCollectedStatus('RETURNING')).toBe(false);
    expect(isCollectedStatus(null)).toBe(false);
  });

  it('DONE/COMPLETE류 상태를 종단완료로 판정한다', () => {
    expect(isFinalCompletedStatus('RETURN_DONE')).toBe(true);
    expect(isFinalCompletedStatus('EXCHANGE_DONE')).toBe(true);
    expect(isFinalCompletedStatus('RETURNING')).toBe(false);
    expect(isFinalCompletedStatus(null)).toBe(false);
  });

  it('철회·거부(*_REJECT)도 종단으로 판정한다 — 진행 중 클레임으로 남지 않는다', () => {
    for (const s of ['RETURN_REJECT', 'CANCEL_REJECT', 'EXCHANGE_REJECT', 'ADMIN_CANCEL_REJECT']) {
      expect(isFinalCompletedStatus(s)).toBe(true);
    }
    expect(isFinalCompletedStatus('RETURN_REQUEST')).toBe(false);
    const [claim] = deriveClaimsFromOrder(
      makeOrder({ __claim: { ...makeOrder().__claim, cancel: { claimStatus: 'CANCEL_REJECT' } } }),
    );
    expect(claim.isCompleted).toBe(true);
  });
});

describe('deriveClaims (전체 orders 배열 + 캠페인 매칭)', () => {
  it('여러 주문에서 클레임을 모으고, campaignNames가 주어지면 유사도로 매칭한다', () => {
    const orders = [
      makeOrder({
        productOrderId: 'P-1',
        productName: '와이그라운드 콜라겐 3박스',
        __claim: {
          cancel: null,
          return: { claimStatus: 'RETURNING', collectDeliveryCompany: 'CJGLS' },
          exchange: null,
          beforeClaim: null,
          currentClaim: null,
          completedClaims: null,
        },
      }),
      makeOrder({ productOrderId: 'P-2' }), // 클레임 없음 — 결과에서 제외돼야 함
    ];

    const claims = deriveClaims(orders, ['콜라겐 3박스 세트', '전혀다른캠페인']);
    expect(claims).toHaveLength(1);
    expect(claims[0].productOrderId).toBe('P-1');
    expect(claims[0].matchedCampaignName).toBe('콜라겐 3박스 세트');
  });

  it('orders가 배열이 아니면 빈 배열을 반환한다', () => {
    expect(deriveClaims(null as any)).toEqual([]);
    expect(deriveClaims(undefined as any)).toEqual([]);
  });

  it('campaignNames를 생략하면 매칭 없이 파생만 한다', () => {
    const orders = [
      makeOrder({
        __claim: {
          cancel: { claimStatus: 'CANCEL_DONE' },
          return: null,
          exchange: null,
          beforeClaim: null,
          currentClaim: null,
          completedClaims: null,
        },
      }),
    ];
    const claims = deriveClaims(orders);
    expect(claims).toHaveLength(1);
    expect(claims[0].matchedCampaignName).toBeUndefined();
  });

  it('CampaignMatchInfo[]가 주어지면 상품명 fuzzy가 아니라 productId로 귀속한다', () => {
    // 두 캠페인이 이름은 유사(둘 다 "콜라겐")하지만 productId가 다르다.
    // 상품명 fuzzy였다면 한 캠페인이 양쪽 취소를 다 흡수했을 것 → productId로 정확히 갈라야 한다.
    const orders = [
      makeOrder({
        productOrderId: 'P-A',
        productName: '뉴트리원 콜라겐 3박스',
        productId: '111',
        __claim: { cancel: { claimStatus: 'CANCEL_DONE' }, return: null, exchange: null, beforeClaim: null, currentClaim: null, completedClaims: null },
      }),
      makeOrder({
        productOrderId: 'P-B',
        productName: '트리프 콜라겐 3박스',
        productId: '222',
        __claim: { cancel: { claimStatus: 'CANCEL_DONE' }, return: null, exchange: null, beforeClaim: null, currentClaim: null, completedClaims: null },
      }),
    ];
    const claims = deriveClaims(orders, [
      { name: '콜라겐 딜 - 셀러가 (뉴트리원)', productId: '111' },
      { name: '콜라겐 딜 - 셀러나 (트리프)', productId: '222' },
    ]);
    const byId = Object.fromEntries(claims.map((c) => [c.productOrderId, c.matchedCampaignName]));
    expect(byId['P-A']).toBe('콜라겐 딜 - 셀러가 (뉴트리원)');
    expect(byId['P-B']).toBe('콜라겐 딜 - 셀러나 (트리프)');
  });

  it('동일 productId의 회차(기간분리) 캠페인은 주문 결제일로 갈라 귀속한다', () => {
    const orders = [
      makeOrder({
        productOrderId: 'P-1CHA',
        productId: '900',
        paymentDate: '2026-01-10T00:00:00Z',
        __claim: { cancel: { claimStatus: 'CANCEL_DONE' }, return: null, exchange: null, beforeClaim: null, currentClaim: null, completedClaims: null },
      }),
      makeOrder({
        productOrderId: 'P-2CHA',
        productId: '900',
        paymentDate: '2026-03-10T00:00:00Z',
        __claim: { cancel: { claimStatus: 'CANCEL_DONE' }, return: null, exchange: null, beforeClaim: null, currentClaim: null, completedClaims: null },
      }),
    ];
    const claims = deriveClaims(orders, [
      { name: '겨울딜 - 셀러 1차', productId: '900', startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-31T23:59:59Z' },
      { name: '겨울딜 - 셀러 2차', productId: '900', startDate: '2026-03-01T00:00:00Z', endDate: '2026-03-31T23:59:59Z' },
    ]);
    const byId = Object.fromEntries(claims.map((c) => [c.productOrderId, c.matchedCampaignName]));
    expect(byId['P-1CHA']).toBe('겨울딜 - 셀러 1차');
    expect(byId['P-2CHA']).toBe('겨울딜 - 셀러 2차');
  });

  it('캠페인 productId가 주문의 원상품번호(originalProductId)와 일치하면 귀속한다(채널상품번호 불일치 무관)', () => {
    // 네이버: 캠페인은 원상품번호로 저장되고 주문 1차 필드 productId는 채널상품번호라 서로 다르다.
    // 주문의 productId(채널)·originalProductId(원상품) 둘 다 후보키로 비교해야 매칭된다.
    const orders = [
      makeOrder({
        productOrderId: 'P-ORIG',
        productName: '[김본명 X 보바] 보조 배터리 마켓',
        productId: '13643025431', // 채널상품번호 — 캠페인과 다름
        originalProductId: '13583224998', // 원상품번호 — 캠페인 productId와 일치
        __claim: { cancel: { claimStatus: 'CANCEL_DONE' }, return: null, exchange: null, beforeClaim: null, currentClaim: null, completedClaims: null },
      }),
    ];
    const claims = deriveClaims(orders, [{ name: '[김본명 X 보바] 보조 배터리 마켓', productId: '13583224998' }]);
    expect(claims).toHaveLength(1);
    expect(claims[0].matchedCampaignName).toBe('[김본명 X 보바] 보조 배터리 마켓');
  });

  it('productId가 어느 캠페인과도 안 맞으면(무관 상품) 귀속하지 않는다', () => {
    const orders = [
      makeOrder({
        productOrderId: 'P-X',
        productName: '전혀다른 상품',
        productId: '999',
        __claim: { cancel: { claimStatus: 'CANCEL_DONE' }, return: null, exchange: null, beforeClaim: null, currentClaim: null, completedClaims: null },
      }),
    ];
    const claims = deriveClaims(orders, [
      { name: '콜라겐 딜 - 셀러가', productId: '111' },
      { name: '콜라겐 딜 - 셀러나', productId: '222' },
    ]);
    expect(claims).toHaveLength(1);
    expect(claims[0].matchedCampaignName).toBeNull();
  });
});

describe('buildTrackingUrl', () => {
  it('택배사별 URL 템플릿에 송장번호를 치환한다', () => {
    expect(buildTrackingUrl('CJGLS', '123456789')).toBe(
      'https://trace.cjlogistics.com/next/tracking.html?wblNo=123456789',
    );
    expect(buildTrackingUrl('HANJIN', '987654321')).toBe(
      'https://www.hanjin.com/kor/CMS/DeliveryMgr/WaybillResult.do?mCode=MN038&schLang=KR&wblnumText2=987654321',
    );
    expect(buildTrackingUrl('HYUNDAI', '111')).toBe(
      'https://www.lotteglogis.com/home/reservation/tracking/linkView?InvNo=111',
    );
    expect(buildTrackingUrl('KGB', '222')).toBe('https://www.ilogen.com/web/personal/trace/222');
    expect(buildTrackingUrl('EPOST', '333')).toBe(
      'https://service.epost.go.kr/trace.RetrieveDomRigiTraceList.comm?sid1=333',
    );
    expect(buildTrackingUrl('KDEXP', '444')).toBe(
      'https://kdexp.com/service/delivery/etc/delivery.do?barcode=444',
    );
  });

  it('미매핑 택배사 코드는 null을 반환한다', () => {
    expect(buildTrackingUrl('UNKNOWN_CODE', '123')).toBeNull();
  });

  it('송장번호나 코드가 없으면 null을 반환한다', () => {
    expect(buildTrackingUrl(null, '123')).toBeNull();
    expect(buildTrackingUrl('CJGLS', null)).toBeNull();
    expect(buildTrackingUrl(undefined, undefined)).toBeNull();
  });

  it('송장번호를 URL-safe하게 인코딩한다', () => {
    expect(buildTrackingUrl('CJGLS', 'ABC 123')).toBe(
      'https://trace.cjlogistics.com/next/tracking.html?wblNo=ABC%20123',
    );
  });
});

// ============================================================================
// claimSource write-path 프로젝션 (egress 절감, 2026-07-21 · P7)
// 핵심 계약: 블롭 전량 파생 vs 저장 프로젝션 파생이 동일 입력에서 동일 결과여야 한다.
// ============================================================================

import {
  extractClaimSourceOrders,
  computeSnapshotClaimSource,
  parseSnapshotClaimSource,
  SNAPSHOT_CLAIM_SOURCE_VERSION,
  SNAPSHOT_CLAIM_SOURCE_UNAVAILABLE,
  type CampaignMatchInfo,
} from '../claim-derive';

/** 실스냅샷 형태를 흉내낸 혼합 픽스처 — 클레임 3종 + 무클레임 + 이상 형태를 섞는다. */
function mixedSnapshotOrders(): any[] {
  return [
    // A: 진행중 반품 — 상품명 폴백 매칭 대상
    {
      productOrderId: 'P-A',
      productName: '콜라겐 공구',
      productOption: '단품',
      quantity: 1,
      orderDate: '2026-07-10T10:00:00+09:00',
      ordererName: '김주문자',
      ordererTel: '010-1111-2222',
      __claim: {
        return: { claimStatus: 'RETURNING', collectDeliveryCompany: 'CJGLS', collectDeliveryInvoiceNo: '111' },
        // 주의: 실응답은 currentClaim.<kind> 중첩 형태이며 이 평평한 claimType 형태는 쓰지 않는다(방어 분기 검증용).
        currentClaim: { claimType: 'RETURN', claimStatus: 'RETURNING' },
      },
    },
    // B: 취소 완료 — 터미널 키와 completedClaims 양쪽에 실린 이중카운트 케이스
    {
      productOrderId: 'P-B',
      productName: '유산균',
      quantity: 2,
      __claim: {
        cancel: { claimStatus: 'CANCEL_DONE' },
        completedClaims: [{ claimType: 'CANCEL', claimStatus: 'CANCEL_DONE' }],
      },
    },
    // C: 클레임 없음 — 프로젝션에서 탈락해야 한다
    { productOrderId: 'P-C', productName: '비타민', quantity: 1, __claim: { cancel: null, return: null } },
    // D: __claim 자체가 없음
    { productOrderId: 'P-D', productName: '오메가3', quantity: 3 },
    // E: 교환 — productId/originalProductId 기반 캠페인 귀속 대상
    {
      productOrderId: 'P-E',
      productName: '슬림핏 레깅스',
      productId: '13643025431',
      originalProductId: '13583224998',
      quantity: 1,
      paymentDate: '2026-07-08T12:00:00+09:00',
      shippingAddress: { name: '이수취', tel1: '010-3333-4444', baseAddress: '서울시 어딘가', zipCode: '12345' },
      __claim: { exchange: { claimStatus: 'EXCHANGE_REQUEST', claimRequestDate: '2026-07-09T00:00:00.000Z' } },
    },
    // F: productOrderId 없음 + 클레임 있음 — 파생 자체가 빈 배열이므로 프로젝션도 탈락(동치)
    { productName: '이상 주문', __claim: { cancel: { claimStatus: 'CANCEL_REQUEST' } } },
  ];
}

function matchCampaigns(): CampaignMatchInfo[] {
  return [
    {
      name: '레깅스 7월 공구',
      productId: '13583224998',
      startDate: '2026-07-01T00:00:00+09:00',
      endDate: '2026-07-31T23:59:59+09:00',
    },
    { name: '콜라겐 공구' },
  ];
}

describe('extractClaimSourceOrders / computeSnapshotClaimSource', () => {
  it('클레임 보유 주문만 최소 프로젝션으로 남긴다', () => {
    const projected = extractClaimSourceOrders(mixedSnapshotOrders());
    expect(projected.map((o) => o.productOrderId)).toEqual(['P-A', 'P-B', 'P-E']);
    // 프로젝션은 __claim 원본을 그대로 보존한다(?debug=1 raw 노출 계약).
    expect((projected[0].__claim as any).return.collectDeliveryCompany).toBe('CJGLS');
  });

  it('배열이 아닌 입력은 빈 프로젝션으로 강등한다', () => {
    expect(extractClaimSourceOrders(null as any)).toEqual([]);
    expect(extractClaimSourceOrders({} as any)).toEqual([]);
  });

  it('저장값은 버전 봉투(v1)를 갖는다', () => {
    const stored = computeSnapshotClaimSource(mixedSnapshotOrders());
    expect(stored.v).toBe(SNAPSHOT_CLAIM_SOURCE_VERSION);
    expect(stored.orders).toHaveLength(3);
  });
});

describe('블롭 파생 vs 저장 프로젝션 파생 동치성 (회귀 고정)', () => {
  it('deriveClaims 결과가 캠페인 매칭 포함 완전히 일치한다', () => {
    const orders = mixedSnapshotOrders();
    const campaigns = matchCampaigns();

    const fromBlob = deriveClaims(orders, campaigns);
    const fromProjection = deriveClaims(extractClaimSourceOrders(orders), campaigns);

    expect(fromProjection).toEqual(fromBlob);
    // 검증이 공허하지 않다는 가드: 실제로 클레임이 파생되고 매칭도 걸렸다.
    expect(fromBlob.length).toBeGreaterThanOrEqual(3);
    expect(fromBlob.find((c) => c.productOrderId === 'P-E')?.matchedCampaignName).toBe('레깅스 7월 공구');
    expect(fromBlob.find((c) => c.productOrderId === 'P-A')?.matchedCampaignName).toBe('콜라겐 공구');
    // B의 이중카운트 dedup도 두 경로에서 동일하게 1건이다.
    expect(fromBlob.filter((c) => c.productOrderId === 'P-B')).toHaveLength(1);
  });

  it('저장→파싱 왕복(SQLite 문자열 직렬화 포함) 후에도 동치성이 유지된다', () => {
    const orders = mixedSnapshotOrders();
    const campaigns = matchCampaigns();
    const stored = computeSnapshotClaimSource(orders);

    const viaObject = parseSnapshotClaimSource(stored);
    const viaString = parseSnapshotClaimSource(JSON.stringify(stored));

    expect(viaObject).not.toBeNull();
    expect(viaString).not.toBeNull();
    expect(deriveClaims(viaObject!, campaigns)).toEqual(deriveClaims(orders, campaigns));
    expect(deriveClaims(viaString!, campaigns)).toEqual(deriveClaims(orders, campaigns));
  });
});

describe('parseSnapshotClaimSource 폴백 강등', () => {
  it('null(레거시 행)·UNAVAILABLE 마커·버전 불일치·형태 불량은 전부 null', () => {
    expect(parseSnapshotClaimSource(null)).toBeNull();
    expect(parseSnapshotClaimSource(undefined)).toBeNull();
    expect(parseSnapshotClaimSource(SNAPSHOT_CLAIM_SOURCE_UNAVAILABLE)).toBeNull();
    expect(parseSnapshotClaimSource({ v: 0 })).toBeNull();
    expect(parseSnapshotClaimSource({ v: 999, orders: [] })).toBeNull();
    expect(parseSnapshotClaimSource({ v: SNAPSHOT_CLAIM_SOURCE_VERSION })).toBeNull(); // orders 누락
    expect(parseSnapshotClaimSource('not-json{')).toBeNull();
    expect(parseSnapshotClaimSource(42)).toBeNull();
  });

  it('클레임 0건인 날의 정상 저장값은 null이 아니라 빈 배열(블롭 폴백 불필요)', () => {
    const stored = computeSnapshotClaimSource([{ productOrderId: 'P-1', productName: 'x' }]);
    expect(parseSnapshotClaimSource(stored)).toEqual([]);
  });
});

// ============================================================================
// 구매자 식별 정보 가림 (반품/교환 목록: *** → 클릭 시 뒷 4자리)
// ============================================================================

import { lastFour, maskClaimForClient } from '../claim-derive';

describe('lastFour', () => {
  it('뒷 4글자만 남기고, 한글은 글자 단위로 자른다', () => {
    expect(lastFour('010-1234-5678')).toBe('5678');
    expect(lastFour('2099010112345678')).toBe('5678');
    expect(lastFour('단순 변심입니다')).toBe('심입니다');
    expect(lastFour('홍길동')).toBe('홍길동');
  });

  it('비었거나 공백뿐이면 null', () => {
    expect(lastFour(null)).toBeNull();
    expect(lastFour(undefined)).toBeNull();
    expect(lastFour('   ')).toBeNull();
  });
});

describe('구매자명·연락처·사유 파생과 가림', () => {
  it('발주서 기준으로 구매자명·연락처를 채우고 상세 사유를 사유 코드보다 우선한다', () => {
    const order = makeOrder({
      ordererName: '김구매',
      ordererTel: '010-9876-5432',
      __claim: {
        ...makeOrder().__claim,
        return: { claimStatus: 'RETURN_REQUEST', returnReason: 'INTENT_CHANGED', returnDetailedReason: '색상이 달라요' },
      },
    });
    const [claim] = deriveClaimsFromOrder(order);
    expect(claim.buyerName).toBe('김구매');
    expect(claim.buyerTel).toBe('010-9876-5432');
    expect(claim.claimReason).toBe('색상이 달라요');
  });

  it('주문자 정보가 없으면 수취인 이름·연락처1로 폴백한다(발주서와 동일)', () => {
    const order = makeOrder({
      shippingAddress: { name: '박수취', tel1: '010-5555-6666' },
      __claim: { ...makeOrder().__claim, cancel: { claimStatus: 'CANCEL_REQUEST', cancelReason: 'SOLD_OUT' } },
    });
    const [claim] = deriveClaimsFromOrder(order);
    expect(claim.buyerName).toBe('박수취');
    expect(claim.buyerTel).toBe('010-5555-6666');
    expect(claim.claimReason).toBe('상품 품절');
  });

  it('사유 코드는 한글로 바꾸고, 표에 없는 코드는 원문 그대로 둔다', () => {
    const withCode = (reason: string) =>
      deriveClaimsFromOrder(
        makeOrder({ __claim: { ...makeOrder().__claim, return: { claimStatus: 'RETURN_REQUEST', returnReason: reason } } }),
      )[0].claimReason;
    expect(withCode('INTENT_CHANGED')).toBe('구매 의사 취소');
    // 운영에서 실측된 코드는 전부 한글로 보인다(2026-09-28 실측 6종).
    expect(withCode('SIMPLE_INTENT_CHANGED')).toBe('단순 변심');
    expect(withCode('MISTAKE_ORDER')).toBe('주문 실수');
    expect(withCode('PRODUCT_UNSATISFIED_BY_PURCHASER')).toBe('상품 불만족');
    expect(withCode('DELAYED_DELIVERY_BY_PURCHASER')).toBe('배송 지연');
    expect(withCode('BROKEN_AND_BAD')).toBe('상품 파손·불량');
    expect(withCode('SOMETHING_NEW')).toBe('SOMETHING_NEW');
  });

  it('반품 수거 송장은 실응답 필드 collectTrackingNumber 에서 읽는다', () => {
    const [claim] = deriveClaimsFromOrder(
      makeOrder({
        __claim: {
          ...makeOrder().__claim,
          return: { claimStatus: 'RETURN_DONE', collectDeliveryCompany: 'CJGLS', collectTrackingNumber: '999999999' },
        },
      }),
    );
    expect(claim.collectDeliveryCompanyCode).toBe('CJGLS');
    expect(claim.collectDeliveryInvoiceNo).toBe('999999999');
    expect(buildTrackingUrl(claim.collectDeliveryCompanyCode, claim.collectDeliveryInvoiceNo)).toContain('999999999');
  });

  it('화면용 변환은 연락처 원문만 지우고 뒷 4자리를 남긴다 — 이름·사유는 그대로', () => {
    const order = makeOrder({
      ordererName: '김구매자님',
      ordererTel: '010-9876-5432',
      __claim: { ...makeOrder().__claim, return: { claimStatus: 'RETURN_REQUEST', returnDetailedReason: '사이즈불만족' } },
    });
    const masked = maskClaimForClient(deriveClaimsFromOrder(order)[0]);
    expect(masked).not.toHaveProperty('buyerTel');
    expect(masked.buyerTelLast4).toBe('5432');
    expect(masked.buyerName).toBe('김구매자님');
    expect(masked.claimReason).toBe('사이즈불만족');
    expect(JSON.stringify(masked)).not.toContain('010-9876');
  });

  it('프로젝션은 배송지 중 이름·연락처1만 싣고 주소는 버린다', () => {
    const projected = extractClaimSourceOrders(mixedSnapshotOrders());
    const e = projected.find((o) => o.productOrderId === 'P-E');
    expect(e?.shippingAddress).toEqual({ name: '이수취', tel1: '010-3333-4444' });
    expect(JSON.stringify(projected)).not.toContain('서울시 어딘가');
  });

  it('구매자 필드를 넣어도 블롭 파생과 프로젝션 파생이 일치한다', () => {
    const orders = mixedSnapshotOrders();
    const fromBlob = deriveClaims(orders);
    const fromProjection = deriveClaims(extractClaimSourceOrders(orders));
    expect(fromProjection).toEqual(fromBlob);
    expect(fromBlob.find((c) => c.productOrderId === 'P-A')?.buyerName).toBe('김주문자');
    expect(fromBlob.find((c) => c.productOrderId === 'P-E')?.buyerTel).toBe('010-3333-4444');
  });

  it('구매자 필드가 없는 기존 저장 행(v1)도 그대로 읽히고 값은 null이다', () => {
    const legacy = { v: 1, orders: [{ productOrderId: 'P-OLD', __claim: { return: { claimStatus: 'RETURN_REQUEST' } } }] };
    const [claim] = deriveClaims(parseSnapshotClaimSource(legacy) ?? []);
    expect(claim.buyerName).toBeNull();
    expect(claim.buyerTel).toBeNull();
  });
});

import { redactPersonalValues } from '../claim-derive';

describe('redactPersonalValues (?debug=1 원본 가림)', () => {
  it('키 구조는 남기고 이름·연락처·주소 값만 가린다', () => {
    const raw = {
      claimStatus: 'RETURN_REQUEST',
      collectDeliveryCompany: 'CJGLS',
      collectTrackingNumber: '123456789',
      collectAddress: { name: '홍길동', tel1: '010-1234-5678', baseAddress: '서울시', zipCode: '12345' },
      returnReceiveAddress: { detailedAddress: '101호' },
      requesterName: '홍길동',
      collectDeliveryCompanyName: 'CJ대한통운',
      deliveryCompanyTel: '1588-0000',
    };
    const redacted = redactPersonalValues(raw) as any;
    expect(redacted.claimStatus).toBe('RETURN_REQUEST');
    expect(redacted.collectTrackingNumber).toBe('123456789');
    expect(redacted.collectDeliveryCompanyName).toBe('CJ대한통운');
    expect(redacted.collectAddress).toEqual({ name: '***', tel1: '***', baseAddress: '***', zipCode: '***' });
    expect(redacted.returnReceiveAddress).toEqual({ detailedAddress: '***' });
    expect(redacted.requesterName).toBe('***');
    // company 가 섞여 있어도 연락처 계열은 가린다
    expect(redacted.deliveryCompanyTel).toBe('***');
    expect(JSON.stringify(redacted)).not.toContain('010-1234');
    // 원본 불변
    expect(raw.collectAddress.name).toBe('홍길동');
  });
});

// 홈 「오늘 처리할 주문」은 반품/교환 캠페인 수를 **캠페인 id** 로 센다(리뷰 C4) — 같은 이름의 두
// 회차가 있으면 이름으로는 하나로 뭉친다. 후보에 id 가 있을 때만 matchedCampaignId 를 싣고,
// 이름 귀속(matchedCampaignName)은 종전 그대로다.
describe('deriveClaims — matchedCampaignId', () => {
  const claimOrder = (productOrderId: string, productId: string, paymentDate: string) => ({
    productOrderId,
    productName: '같은 이름 상품',
    productId,
    paymentDate,
    __claim: { return: { claimStatus: 'RETURN_REQUEST' } },
  });

  it('같은 이름의 두 회차를 기간으로 갈라 각자의 id 를 싣는다', () => {
    const claims = deriveClaims(
      [claimOrder('a', 'P1', '2026-01-05T00:00:00Z'), claimOrder('b', 'P1', '2026-02-05T00:00:00Z')],
      [
        { id: 'oc-jan', name: '같은 이름 상품', productId: 'P1', startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-31T00:00:00Z' },
        { id: 'oc-feb', name: '같은 이름 상품', productId: 'P1', startDate: '2026-02-01T00:00:00Z', endDate: '2026-02-28T00:00:00Z' },
      ],
    );
    expect(claims.map((c) => [c.productOrderId, c.matchedCampaignName, c.matchedCampaignId])).toEqual([
      ['a', '같은 이름 상품', 'oc-jan'],
      ['b', '같은 이름 상품', 'oc-feb'],
    ]);
  });

  it('후보에 id 가 없으면 필드를 싣지 않는다(종전 응답 모양 유지)', () => {
    const [claim] = deriveClaims([claimOrder('a', 'P1', '2026-01-05T00:00:00Z')], [{ name: '같은 이름 상품', productId: 'P1' }]);
    expect(claim.matchedCampaignName).toBe('같은 이름 상품');
    expect('matchedCampaignId' in claim).toBe(false);
  });
});
