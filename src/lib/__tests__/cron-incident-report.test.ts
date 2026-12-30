import { describe, it, expect } from "vitest";
import {
  digestWindow,
  formatDigest,
  formatImmediate,
  formatRecovery,
  incidentCauseLabel,
  incidentCauseText,
  type DigestIncident,
  type ReportIncident,
} from "@/lib/cron-incident-report";
import { matchPlaybook } from "@/lib/cron-incident-playbook";
import { ownerActionFor } from "@/lib/cron-incident-escalation";

// 기준 시각: KST 2026-10-18 09:30
const NOW = new Date("2026-10-18T00:30:00Z");

function incident(over: Partial<ReportIncident> = {}): ReportIncident {
  return {
    id: "inc1",
    jobKey: "naver-settlement-sync",
    kind: "A",
    errorKind: "network",
    firstSeenAt: new Date("2026-10-17T18:00:00Z"), // KST 10-18 03:00
    ownerAction: "외부 서비스 상태를 확인해 주세요.",
    prNumber: null,
    normalizedAt: null,
    normalizedEvidence: null,
    actions: null,
    ...over,
  };
}

const digestItem = (over: Partial<DigestIncident> = {}): DigestIncident => ({
  ...incident(over),
  jobName: "네이버 정산 동기화",
  ...over,
});

describe("incidentCauseLabel", () => {
  it.each([
    ["network", "네트워크 끊김"],
    ["timeout", "시간 초과"],
    ["upstream_5xx", "외부 서버 오류"],
    ["proxy_quota", "프록시 한도 소진"],
    ["auth", "인증 실패"],
    ["rate_limit", "호출 한도 초과"],
    ["config", "설정·접속 오류"],
    ["app_down", "서버 응답 없음"],
    ["unknown", "원인 불명"],
  ] as const)("A/%s → %s", (errorKind, label) => {
    expect(incidentCauseLabel("A", errorKind)).toBe(label);
  });

  it("B 는 오류 종류와 무관하게 「결과 0건」", () => {
    expect(incidentCauseLabel("B", null)).toBe("결과 0건");
    expect(incidentCauseLabel("B", "network")).toBe("결과 0건");
  });

  it("오류 종류가 없으면 「원인 불명」", () => {
    expect(incidentCauseLabel("A", null)).toBe("원인 불명");
  });
});

describe("formatImmediate", () => {
  it("A 는 원인과 조치 두 줄", () => {
    expect(formatImmediate(incident(), "네이버 정산 동기화")).toEqual({
      key: "incident-inc1",
      icon: "🙋",
      title: "네이버 정산 동기화 조치대기",
      detail: "원인: 네트워크 끊김\n조치: 외부 서비스 상태를 확인해 주세요.",
      ackField: "alertedAt",
      incidentIds: ["inc1"],
    });
  });

  it("B 는 조치 한 줄", () => {
    const msg = formatImmediate(incident({ kind: "B", errorKind: null, ownerAction: "로그를 봐 주세요." }), "작업");
    expect(msg.detail).toBe("조치: 로그를 봐 주세요.");
  });

  it("PR 번호가 있으면 끝에 붙인다", () => {
    const msg = formatImmediate(incident({ prNumber: 42 }), "작업");
    expect(msg.detail).toBe("원인: 네트워크 끊김\n조치: 외부 서비스 상태를 확인해 주세요.\nPR #42");
  });

  it("조치 문구가 비어 있으면 승격 규칙의 문구로 채운다", () => {
    const msg = formatImmediate(incident({ ownerAction: null, errorKind: "auth" }), "작업");
    expect(msg.detail).toBe(`원인: 인증 실패\n조치: ${ownerActionFor({ kind: "A", errorKind: "auth" })}`);
  });
});

describe("incidentCauseText — 플레이북 원인이 있으면 그것을 확신과 함께", () => {
  it("원인이 있으면 「확정|후보 원인」", () => {
    expect(incidentCauseText({ kind: "A", errorKind: "network", cause: "프록시 월 한도 소진", causeConfidence: "확정" })).toBe(
      "확정 프록시 월 한도 소진",
    );
    expect(incidentCauseText({ kind: "A", errorKind: "rate_limit", cause: "Gemini 사용 한도 도달", causeConfidence: "후보" })).toBe(
      "후보 Gemini 사용 한도 도달",
    );
  });

  it("확신 표기가 정해진 둘이 아니면 원인만", () => {
    expect(incidentCauseText({ kind: "A", errorKind: null, cause: "어떤 원인", causeConfidence: "불명" })).toBe("어떤 원인");
  });

  it("원인이 없으면 지금 라벨", () => {
    expect(incidentCauseText({ kind: "A", errorKind: "network" })).toBe("네트워크 끊김");
    expect(incidentCauseText({ kind: "A", errorKind: "network", cause: null, causeConfidence: null })).toBe("네트워크 끊김");
    expect(incidentCauseText({ kind: "B", errorKind: null, cause: "  " })).toBe("결과 0건");
  });
});

describe("formatImmediate — 알려진 원인", () => {
  it("프록시 한도 확정: 원인 줄에 확정 원인, 조치는 플레이북 문장", () => {
    const action =
      "프록시 월 한도가 바닥났습니다. 운영 서버 설정의 프록시 목록 맨 앞에 여유 있는 계정을 넣고 서버를 다시 시작해 주세요.";
    const msg = formatImmediate(
      incident({ jobKey: "naver-order-sync", cause: "프록시 월 한도 소진", causeConfidence: "확정", ownerAction: action }),
      "네이버 발주 동기화",
    );
    expect(msg.detail).toBe(`원인: 확정 프록시 월 한도 소진\n조치: ${action}`);
  });
});

describe("formatImmediate — 설정값 누락(플레이북 결과를 그대로 실은 경우)", () => {
  it("원인 줄에 키 이름, 조치는 키 이름을 끼운 고정 문장 — 원문은 싣지 않는다", () => {
    const lastMessage = "EXAMPLE_API_KEY 설정되지 않음 (seller_a) token=placeholder";
    const m = matchPlaybook({ jobKey: "enrich-references", kind: "A", errorKind: "config", lastMessage })!;
    const msg = formatImmediate(
      incident({ jobKey: "enrich-references", errorKind: "config", cause: m.cause, causeConfidence: m.confidence, ownerAction: m.ownerAction }),
      "참고 자료 보강",
    );
    expect(msg.detail).toBe(
      "원인: 확정 설정값 누락: EXAMPLE_API_KEY\n조치: 운영 서버 설정에 EXAMPLE_API_KEY 값이 비어 있습니다. 값을 넣고 서버를 다시 시작해 주세요.",
    );
    expect(msg.detail).not.toContain("seller_a");
    expect(msg.detail).not.toContain("placeholder");
  });

  it("플레이북이 안 맞은 사고는 지금처럼 오류 종류 라벨", () => {
    const msg = formatImmediate(incident({ errorKind: "config", ownerAction: null }), "참고 자료 보강");
    expect(msg.detail.split("\n")[0]).toBe(`원인: ${incidentCauseLabel("A", "config")}`);
  });
});

describe("formatRecovery", () => {
  it("오늘(KST) 정상화면 HH:mm, 실행 시각은 정상화 증거의 runAt", () => {
    const msg = formatRecovery(
      incident({
        normalizedAt: new Date("2026-10-18T00:10:00Z"),
        normalizedEvidence: { runAt: "2026-10-18T00:05:00.000Z" },
      }),
      "네이버 정산 동기화",
      NOW,
    );
    expect(msg).toEqual({
      key: "incident-inc1-ok",
      icon: "✅",
      title: "네이버 정산 동기화 정상화",
      detail: "09:05 실행부터 정상입니다.",
      ackField: "recoveryAlertedAt",
      incidentIds: ["inc1"],
    });
  });

  it("다른 날이면 MM-DD HH:mm", () => {
    const msg = formatRecovery(
      incident({ normalizedAt: new Date("2026-10-17T10:00:00Z"), normalizedEvidence: null }),
      "작업",
      NOW,
    );
    expect(msg.detail).toBe("10-17 19:00 실행부터 정상입니다.");
  });

  it("KST 자정 경계: UTC 로는 같은 날이어도 KST 로 하루 앞이면 날짜를 붙인다", () => {
    // UTC 10-17 14:59 = KST 10-17 23:59, NOW 는 KST 10-18
    const msg = formatRecovery(incident({ normalizedAt: new Date("2026-10-17T14:59:00Z") }), "작업", NOW);
    expect(msg.detail).toBe("10-17 23:59 실행부터 정상입니다.");
  });
});

describe("formatRecovery — 확인 대상 0건 회차(작업별 선언)", () => {
  const evidenceAt = (targets?: number) => ({
    runAt: "2026-10-18T00:05:00.000Z",
    ...(targets === undefined ? {} : { targets }),
  });
  const recover = (jobKey: string, targets?: number) =>
    formatRecovery(
      incident({ jobKey, normalizedAt: new Date("2026-10-18T00:10:00Z"), normalizedEvidence: evidenceAt(targets) }),
      "최저가 모니터링",
      NOW,
    );

  it("선언한 작업 + 대상 0건 → 성공 아이콘 없이 사실만 적는다", () => {
    const msg = recover("price-monitoring", 0);
    expect(msg.icon).not.toBe("✅");
    expect(msg.title).toBe("최저가 모니터링 실패 멈춤(확인 대상 없음)");
    expect(msg.detail).toBe(
      "09:05 실행은 확인 대상이 0건이었습니다. 고쳐졌는지는 대상이 생긴 첫 실행에서 판단됩니다.",
    );
    expect(msg.key).toBe("incident-inc1-ok");
    expect(msg.ackField).toBe("recoveryAlertedAt");
  });

  it("선언한 작업이라도 targets 가 없거나 1 이상이면 기존 문구", () => {
    for (const targets of [undefined, 1, 7]) {
      const msg = recover("price-monitoring", targets);
      expect(msg.icon).toBe("✅");
      expect(msg.title).toBe("최저가 모니터링 정상화");
      expect(msg.detail).toBe("09:05 실행부터 정상입니다.");
    }
  });

  it("선언하지 않은 작업은 대상 0건이어도 기존 문구(연결형 작업은 0건 성공도 정상화 증거)", () => {
    const msg = recover("naver-settlement-sync", 0);
    expect(msg.icon).toBe("✅");
    expect(msg.title).toBe("최저가 모니터링 정상화");
    expect(msg.detail).toBe("09:05 실행부터 정상입니다.");
  });
});

describe("digestWindow", () => {
  it("KST 오늘 08:00 이후면 전날 08:00 ~ 오늘 08:00", () => {
    const { start, end } = digestWindow(NOW);
    expect(start.toISOString()).toBe("2026-10-16T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-10-17T23:00:00.000Z");
  });

  it("KST 08:00 전이면 한 칸 앞 창(아직 오지 않은 08:00 을 끝으로 잡지 않는다)", () => {
    const { start, end } = digestWindow(new Date("2026-10-17T22:00:00Z")); // KST 10-18 07:00
    expect(start.toISOString()).toBe("2026-10-15T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-10-16T23:00:00.000Z");
  });
});

describe("formatDigest", () => {
  const resolvedOne = digestItem({
    id: "r1",
    normalizedAt: new Date("2026-10-17T21:15:00Z"), // KST 06:15
  });

  describe("대상 0건 정상화 표시(작업별 선언)", () => {
    const zero = (over: Partial<DigestIncident> = {}) =>
      digestItem({
        id: "z1",
        jobKey: "price-monitoring",
        jobName: "최저가 모니터링",
        normalizedAt: new Date("2026-10-17T21:15:00Z"), // KST 06:15
        normalizedEvidence: { runAt: "2026-10-17T21:10:00.000Z", targets: 0 },
        ...over,
      });
    const lineOf = (i: DigestIncident, retry: DigestIncident[] = []) =>
      formatDigest([i], [], 0, NOW, retry)!.detail.split("\n")[1];

    it("선언한 작업 + 대상 0건이면 마지막 칸이 「정상화(대상 없음) HH:mm」", () => {
      expect(lineOf(zero())).toBe("10-18 03:00 최저가 모니터링 · 네트워크 끊김 · 정상화(대상 없음) 06:15");
    });

    it("기록된 조치가 있으면 원인 · 조치 · 정상화(대상 없음) 순서", () => {
      const line = lineOf(zero({ actions: [{ at: "2026-10-17T20:00:00Z", what: "다시 시도" }] }));
      expect(line).toBe("10-18 03:00 최저가 모니터링 · 네트워크 끊김 · 다시 시도 · 정상화(대상 없음) 06:15");
    });

    it("재시도 정상화 문구가 있으면 원인 · 재시도 문구 · 정상화(대상 없음) 순서", () => {
      const line = lineOf(zero({ normalizedEvidence: { runAt: "2026-10-17T21:10:00.000Z", targets: 0, attempt: 2 } }));
      expect(line).toBe(
        "10-18 03:00 최저가 모니터링 · 네트워크 끊김 · 자동 재시도로 정상화 · 정상화(대상 없음) 06:15",
      );
    });

    it("targets 가 없거나 1 이상이거나 미선언 작업이면 기존 「정상화 HH:mm」", () => {
      const base = "10-18 03:00 최저가 모니터링 · 네트워크 끊김 · 정상화 06:15";
      expect(lineOf(zero({ normalizedEvidence: { runAt: "2026-10-17T21:10:00.000Z" } }))).toBe(base);
      expect(lineOf(zero({ normalizedEvidence: { runAt: "2026-10-17T21:10:00.000Z", targets: 2 } }))).toBe(base);
      expect(lineOf(zero({ jobKey: "naver-settlement-sync" }))).toBe(base);
    });
  });

  it("정상화·조치대기가 모두 0이면 null(막은 건만으로는 보내지 않는다)", () => {
    expect(formatDigest([], [], 3, NOW)).toBeNull();
    expect(formatDigest([], [], 0, NOW)).toBeNull();
  });

  it("정상화 줄 · 조치대기 줄 · 막은 건 꼬리", () => {
    const waiting = digestItem({ id: "w1", kind: "B", errorKind: null, jobName: "스토리 수집" });
    const msg = formatDigest([resolvedOne], [waiting], 2, NOW);
    expect(msg).toEqual({
      key: "digest-incident",
      icon: "📋",
      title: "지난 24시간 자동화 작업",
      detail: [
        "정상화 1건",
        "10-18 03:00 네이버 정산 동기화 · 네트워크 끊김 · 정상화 06:15",
        "조치대기 1건",
        "스토리 수집 · 결과 0건",
        "알림 직전에 정상화돼 보내지 않은 건 2건",
      ].join("\n"),
      ackField: "digestedAt",
      incidentIds: ["r1"],
    });
  });

  it("actions 마지막 항목이 있으면 정상화 앞에 조치를 넣는다", () => {
    const withAction = digestItem({
      id: "r2",
      normalizedAt: new Date("2026-10-17T21:15:00Z"),
      actions: [
        { at: "2026-10-17T19:00:00Z", what: "처음 조치" },
        { at: "2026-10-17T20:00:00Z", what: "다시 시도" },
      ],
    });
    const msg = formatDigest([withAction], [], 0, NOW);
    expect(msg?.detail).toBe(
      "정상화 1건\n10-18 03:00 네이버 정산 동기화 · 네트워크 끊김 · 다시 시도 · 정상화 06:15",
    );
  });

  it("기록된 조치 없이 재시도 회차(2 이상)에서 풀렸으면 조치 칸에 「자동 재시도로 정상화」", () => {
    const retried = digestItem({
      id: "r3",
      normalizedAt: new Date("2026-10-17T21:15:00Z"),
      normalizedEvidence: { runAt: "2026-10-17T21:15:00.000Z", attempt: 2 },
    });
    expect(formatDigest([retried], [], 0, NOW)?.detail).toBe(
      "정상화 1건\n10-18 03:00 네이버 정산 동기화 · 네트워크 끊김 · 자동 재시도로 정상화 · 정상화 06:15",
    );
  });

  describe("재시도 반복 — 같은 작업이 7일 안에 재시도로 2번 이상 풀렸으면 「(7일 중 N번째)」", () => {
    const retried = (id: string, normalizedAt: string, over: Partial<DigestIncident> = {}) =>
      digestItem({ id, normalizedAt: new Date(normalizedAt), normalizedEvidence: { runAt: normalizedAt, attempt: 2 }, ...over });
    const history = (id: string, normalizedAt: string, attempt: number, jobKey = "naver-settlement-sync") => ({
      id,
      jobKey,
      normalizedAt: new Date(normalizedAt),
      normalizedEvidence: { attempt },
    });

    it("지난 7일 기록과 합쳐 몇 번째인지 붙인다", () => {
      const today = retried("r3", "2026-10-17T21:15:00Z");
      const msg = formatDigest([today], [], 0, NOW, [
        history("h1", "2026-10-12T21:15:00Z", 2),
        history("h2", "2026-10-15T21:15:00Z", 3),
        history("r3", "2026-10-17T21:15:00Z", 2), // 자기 자신이 이력에 있어도 한 번만 센다
      ]);
      expect(msg?.detail).toBe(
        "정상화 1건\n10-18 03:00 네이버 정산 동기화 · 네트워크 끊김 · 자동 재시도로 정상화 (7일 중 3번째) · 정상화 06:15",
      );
    });

    it("7일보다 오래된 것·첫 실행으로 풀린 것·다른 작업은 세지 않는다 — 1번째면 붙이지 않는다", () => {
      const today = retried("r3", "2026-10-17T21:15:00Z");
      const msg = formatDigest([today], [], 0, NOW, [
        history("old", "2026-10-10T21:00:00Z", 2), // 7일 넘음
        history("first", "2026-10-15T21:15:00Z", 1), // 재시도 아님
        history("other", "2026-10-16T21:15:00Z", 2, "collect-instagram"),
      ]);
      expect(msg?.detail).toBe(
        "정상화 1건\n10-18 03:00 네이버 정산 동기화 · 네트워크 끊김 · 자동 재시도로 정상화 · 정상화 06:15",
      );
    });

    it("같은 요약에 같은 작업이 두 줄이면 줄마다 그때까지의 번째", () => {
      const a = retried("a", "2026-10-16T21:15:00Z");
      const b = retried("b", "2026-10-17T21:15:00Z");
      const lines = formatDigest([a, b], [], 0, NOW, [])!.detail.split("\n");
      expect(lines[1]).toContain("자동 재시도로 정상화 · 정상화");
      expect(lines[2]).toContain("자동 재시도로 정상화 (7일 중 2번째) · 정상화");
    });

    it("기록된 조치가 있는 줄에는 붙이지 않는다 — 재시도 문구가 아니다", () => {
      const both = retried("r5", "2026-10-17T21:15:00Z", { actions: [{ at: "2026-10-17T20:00:00Z", what: "다시 시도" }] });
      const msg = formatDigest([both], [], 0, NOW, [history("h1", "2026-10-15T21:15:00Z", 2)]);
      expect(msg?.detail).not.toContain("번째");
    });
  });

  it("첫 실행(회차 1)으로 풀린 정상화 줄은 그대로다", () => {
    const plain = digestItem({
      id: "r4",
      normalizedAt: new Date("2026-10-17T21:15:00Z"),
      normalizedEvidence: { runAt: "2026-10-17T21:15:00.000Z", attempt: 1 },
    });
    expect(formatDigest([plain], [], 0, NOW)?.detail).toBe(
      "정상화 1건\n10-18 03:00 네이버 정산 동기화 · 네트워크 끊김 · 정상화 06:15",
    );
  });

  it("기록된 조치가 있으면 재시도 회차여도 그 조치를 적는다", () => {
    const both = digestItem({
      id: "r5",
      normalizedAt: new Date("2026-10-17T21:15:00Z"),
      normalizedEvidence: { attempt: 3 },
      actions: [{ at: "2026-10-17T20:00:00Z", what: "다시 시도" }],
    });
    expect(formatDigest([both], [], 0, NOW)?.detail).toContain("네트워크 끊김 · 다시 시도 · 정상화 06:15");
  });

  it("조치대기가 7일을 넘으면 (N일째)", () => {
    const old = digestItem({ id: "w2", firstSeenAt: new Date("2026-10-09T00:30:00Z") }); // 9일 전
    const recent = digestItem({ id: "w3", firstSeenAt: new Date("2026-10-11T00:30:00Z") }); // 7일 전
    const msg = formatDigest([], [old, recent], 0, NOW);
    expect(msg?.detail).toBe(
      "조치대기 2건\n네이버 정산 동기화 · 네트워크 끊김 (9일째)\n네이버 정산 동기화 · 네트워크 끊김",
    );
  });

  it("원인이 확정된 사고는 정상화·조치대기 줄의 원인 칸에 그 원인을 쓴다", () => {
    const resolved = digestItem({
      id: "r9",
      errorKind: "auth",
      cause: "인스타그램 접근 토큰 만료",
      causeConfidence: "확정",
      normalizedAt: new Date("2026-10-17T21:15:00Z"),
    });
    const waiting = digestItem({
      id: "w9",
      errorKind: "unknown",
      cause: "외부 사이트 화면 구조가 바뀜",
      causeConfidence: "후보",
      jobName: "스토리 스냅샷 수집",
    });
    const msg = formatDigest([resolved], [waiting], 0, NOW);
    expect(msg?.detail.split("\n")).toEqual([
      "정상화 1건",
      "10-18 03:00 네이버 정산 동기화 · 확정 인스타그램 접근 토큰 만료 · 정상화 06:15",
      "조치대기 1건",
      "스토리 스냅샷 수집 · 후보 외부 사이트 화면 구조가 바뀜",
    ]);
  });

  it("C 사고는 줄로 싣지 않는다", () => {
    const c = digestItem({ id: "c1", kind: "C", errorKind: null, normalizedAt: new Date("2026-10-17T21:15:00Z") });
    expect(formatDigest([c], [], 0, NOW)).toBeNull();
  });

  it("15줄을 넘으면 앞 15줄 + 외 N건, 확인 표시는 정상화 사고 전부", () => {
    const resolved = Array.from({ length: 12 }, (_, n) =>
      digestItem({ id: `r${n}`, normalizedAt: new Date("2026-10-17T21:15:00Z") }),
    );
    const waiting = Array.from({ length: 6 }, (_, n) => digestItem({ id: `w${n}` }));
    const msg = formatDigest(resolved, waiting, 0, NOW)!;
    const lines = msg.detail.split("\n");
    const itemLines = lines.filter((l) => l.includes(" · "));
    expect(itemLines).toHaveLength(15);
    expect(lines).toContain("정상화 12건");
    expect(lines).toContain("조치대기 6건");
    expect(lines[lines.length - 1]).toBe("외 3건");
    expect(msg.incidentIds).toEqual(resolved.map((r) => r.id));
  });

  it("긴 줄표를 쓰지 않는다", () => {
    const msg = formatDigest([resolvedOne], [digestItem({ id: "w1" })], 1, NOW)!;
    expect(msg.detail).not.toContain("—");
    expect(msg.title).not.toContain("—");
  });
});
