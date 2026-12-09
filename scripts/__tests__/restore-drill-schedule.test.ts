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
  it("완료 줄을 PASS·WARN 두 갈래에서 쓰고, status.sh 가 같은 태그·로그를 읽는다", () => {
    expect(DRILL).toContain('log "완료: $(date \'+%Y%m%d-%H%M%S\') PASS"');
    expect(DRILL).toContain('log "완료: $(date \'+%Y%m%d-%H%M%S\') WARN"');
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
