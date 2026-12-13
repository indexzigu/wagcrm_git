import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 복원 리허설 월 1회 예약 계약 — plist · restore-drill.sh · status.sh 세 파일의 짝을 고정한다.
 * 상태 판정 행위(ok/warn/error/unknown)는 menubar-status.test.ts 가 실행으로 본다.
 */
const INFRA = path.resolve(__dirname, "..", "..", "infra", "selfhost");
const PLIST = readFileSync(path.join(INFRA, "launchd", "kr.ygrd.wagcrm.restore-drill.plist"), "utf8");
const DRILL = readFileSync(path.join(INFRA, "restore-drill.sh"), "utf8");
const STATUS = readFileSync(path.join(INFRA, "status.sh"), "utf8");

const intKey = (key: string) =>
  new RegExp(`<key>${key}</key>\\s*<integer>(\\d+)</integer>`).exec(PLIST)?.[1];

describe("kr.ygrd.wagcrm.restore-drill.plist", () => {
  it("매월 1일 04:30 에 한 번 돈다(StartCalendarInterval)", () => {
    expect(PLIST).toContain("<key>StartCalendarInterval</key>");
    expect([intKey("Day"), intKey("Hour"), intKey("Minute")]).toEqual(["1", "4", "30"]);
  });

  it("KeepAlive 가 없다 — 실패마다 재기동하는 크래시루프 방지", () => {
    expect(PLIST).not.toContain("<key>KeepAlive</key>");
  });

  it("운영 체크아웃의 restore-drill.sh 를 실행한다", () => {
    expect(PLIST).toContain("<string>kr.ygrd.wagcrm.restore-drill</string>");
    expect(PLIST).toContain("<string>/Users/z9/selfhost/wagcrm/infra/selfhost/restore-drill.sh</string>");
  });
});

describe("restore-drill.sh ↔ status.sh 짝", () => {
  it("완료 줄은 PASS 하나다 — 백업 뒤 쓰기로 설명된 차이도 PASS(매달 노랑 거짓 경보 방지)", () => {
    expect(DRILL).toContain('log "완료: $(date \'+%Y%m%d-%H%M%S\') PASS"');
    expect(DRILL).not.toContain('log "완료: $(date \'+%Y%m%d-%H%M%S\') WARN"');
    expect(DRILL).toContain('LOG_FILE="/Users/z9/selfhost/logs/restore-drill.log"');
    expect(STATUS).toMatch(
      /^\s*backup_item restoreDrill "복원 리허설" "\$LOGS_DIR\/restore-drill\.log" restore-drill 840 1080 fail-track$/m,
    );
  });

  it("FAIL·중단은 EXIT 트랩에서 실패 줄을 남기고 원래 종료코드로 나간다", () => {
    expect(DRILL).toContain(`printf '[restore-drill] 실패: %s FAIL\\n'`);
    expect(DRILL).toContain(`trap 'rc=$?; cleanup; mark_failure "$rc"; exit "$rc"' EXIT`);
  });

  it("가드 회귀 — 일회용 컨테이너 정리는 라이브 컨테이너 이름과 다를 때만 rm 한다", () => {
    const fn = /destroy_throwaway\(\) \{[\s\S]*?\n\}/.exec(DRILL)?.[0];
    expect(fn, "destroy_throwaway 를 찾지 못했다(앵커 함정)").toBeTruthy();
    expect(fn).toContain('[ "$THROWAWAY_NAME" = "$DB_CONTAINER" ]');
    expect(fn).toContain("return 0");
    // 라이브 컨테이너에 대한 파괴적 docker 호출이 생기면 안 된다.
    expect(DRILL).not.toMatch(/docker\s+(rm|stop|kill)[^\n]*\$DB_CONTAINER/);
  });
});

/**
 * 백업 뒤 쓰기 판정(written_after_explained)을 가짜 psql 응답으로 실제 실행한다.
 * 백업 시각 = 2026-12-13 04:00:01 KST(epoch 1797102001). 복원본 전체 행 수 THROWAWAY_N=100.
 */
describe("written_after_explained — 라이브 > 복원 차이를 백업 뒤 쓰기로 설명하는가", () => {
  const fn = /written_after_explained\(\) \{[\s\S]*?\n\}/.exec(DRILL)?.[0] ?? "";
  type Db = { cols: Record<string, string>; before?: string; liveDay?: string; throwDay?: string };
  const run = (db: Db) => {
    const answer = (sql: string, side: "live" | "throw") => {
      const col = /column_name='(\w+)'/.exec(sql)?.[1];
      if (col) return db.cols[col] ?? "";
      if (sql.includes('"day" <')) return (side === "live" ? db.liveDay : db.throwDay) ?? "";
      return db.before ?? "";
    };
    const stub = (side: "live" | "throw") =>
      `psql_${side === "live" ? "live" : "throwaway"}() { case "$1" in ${["createdAt", "calledAt", "day"]
        .map((c) => `*"column_name='${c}'"*) echo '${answer(`column_name='${c}'`, side)}' ;;`)
        .join(" ")} *'"day" <'*) echo '${answer('"day" <', side)}' ;; *) echo '${answer("", side)}' ;; esac; }`;
    const script = [stub("live"), stub("throw"), "BACKUP_EPOCH=1797102001", "THROWAWAY_N=100", fn,
      'written_after_explained "T"; echo "rc=$?"'].join("\n");
    return spawnSync("bash", ["-c", script], { encoding: "utf8" }).stdout.trim();
  };

  it("함수를 찾는다(앵커 함정)", () => expect(fn).toContain("for col in createdAt calledAt"));
  it("createdAt 이전 행 수 = 복원본 행 수면 설명됨", () =>
    expect(run({ cols: { createdAt: "timestamp without time zone" }, before: "100" })).toBe("rc=0"));
  it("calledAt(ApiCallLog) 도 생성 시각으로 쓴다", () =>
    expect(run({ cols: { calledAt: "timestamp without time zone" }, before: "100" })).toBe("rc=0"));
  it("생성 시각으로 다시 세도 모자라면 설명 안 됨", () =>
    expect(run({ cols: { createdAt: "timestamp without time zone" }, before: "99" })).toBe("rc=1"));
  it("day(일별 집계)는 백업 날짜 이전 행 수가 양쪽 같으면 설명됨", () =>
    expect(run({ cols: { day: "text" }, liveDay: "921", throwDay: "921" })).toBe("rc=0"));
  it("day 이전 행 수가 다르면 설명 안 됨", () =>
    expect(run({ cols: { day: "text" }, liveDay: "921", throwDay: "920" })).toBe("rc=1"));
  it("기준 열이 하나도 없으면 설명 안 됨(FAIL 유지)", () => expect(run({ cols: {} })).toBe("rc=1"));
});
