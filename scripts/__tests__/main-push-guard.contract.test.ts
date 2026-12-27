import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, it, expect } from "vitest";

/**
 * T-069 — GitHub 브랜치 보호 소실의 로컬 대체 방어 2문을 고정한다.
 *
 * 2026-08-26 비공개 전환으로 GitHub 무료 플랜이 rulesets/branch protection 을
 * 정지시켰다(실측: rulesets API 403 · PR #501 은 검사 시작 16분 전에 머지됨).
 * 서버가 더는 막지 않으므로 방어선이 이 맥으로 내려왔다:
 *   문① `.githooks/pre-push`  — main 직접 push(force·삭제 포함)를 push 직전 거부
 *   문② `deploy.sh` 안전장치 ⑦ — 나가는 커밋마다 원 PR 의 required 3종
 *        (guard·preflight·test) success 를 배포 직전 확인, 연결 PR 없으면 거부
 * 어느 한쪽이 조용히 빠지면 「검증 안 된 코드가 프로덕션으로」 경로가 다시 열리는데
 * 아무것도 실패하지 않아 사람이 알아차릴 계기가 없다 — 그래서 계약으로 고정한다.
 * 배경·노출 범위 실측: docs/agents/deployment.md 「Main Push Guard」.
 *
 * 🪤 **이 계약은 레포 안의 파일만 본다 — 「훅이 실제로 도는가」는 검증하지 못한다.**
 * 워크트리·메인 레포의 core.hooksPath 는 절대경로라 git 이 실행하는 것은 메인 레포
 * 작업트리의 사본이고, 그 갱신은 기계 상태(사람 몫)라 CI 러너에서 볼 수 없다.
 * 초록을 「훅이 발효했다」로 읽지 말 것 — 실제로 이 테스트 12개가 전부 통과하는
 * 상태에서 `git push <remote> HEAD:main` 이 그냥 성공한 실측이 있다(2026-08-27).
 * 발효 확인·절차는 P6 「Main Push Guard & Deploy CI Gate」 문① 항목.
 */

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const HOOK = path.join(REPO_ROOT, ".githooks", "pre-push");
const DEPLOY = path.join(REPO_ROOT, "infra", "selfhost", "deploy.sh");

/** 워크플로를 잡 이름 → 그 잡의 본문으로 쪼갠다(잡 헤더는 2칸, 내부 키는 4칸 이상). */
function readJobBlocks(workflow: string): Map<string, string> {
  const blocks = new Map<string, string>();
  const headers = [...workflow.matchAll(/^ {2}([A-Za-z0-9_-]+):[ \t]*$/gm)];
  headers.forEach((header, index) => {
    const start = header.index + header[0].length;
    const end = index + 1 < headers.length ? headers[index + 1].index : workflow.length;
    blocks.set(header[1], workflow.slice(start, end));
  });
  return blocks;
}

/**
 * 워크플로에서 잡의 `needs` 를 읽는다. 표기 세 가지(`needs: a` · `needs: [a, b]` · 블록 목록)를
 * 모두 받는다 — 표기 하나를 문자열로 못 박으면 아래 🪤 의 브리틀함이 그대로 돌아온다.
 */
function readJobNeeds(workflow: string, job: string): string[] {
  const block = readJobBlocks(workflow).get(job);
  if (!block) return [];

  const inline = /^ {4}needs:[ \t]*(.+)$/m.exec(block);
  if (inline) {
    return inline[1]
      .split("#")[0]
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
  }
  const listed = /^ {4}needs:[ \t]*\n((?: {6}- .+\n)+)/m.exec(block);
  if (listed) {
    return [...listed[1].matchAll(/^ {6}- (.+)$/gm)].map((m) => m[1].split("#")[0].trim());
  }
  return [];
}

function runHook(stdinLine: string, env: Record<string, string> = {}) {
  const r = spawnSync("/bin/bash", [HOOK, "origin"], {
    input: `${stdinLine}\n`,
    env: { PATH: "/usr/bin:/bin", ...env },
    encoding: "utf8",
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe("문① pre-push 훅 — main 직접 push 차단", () => {
  it("실행 가능한 파일로 존재한다", () => {
    const mode = statSync(HOOK).mode;
    expect(mode & 0o111, "pre-push 에 실행 비트가 없으면 git 이 조용히 무시한다").not.toBe(0);
  });

  it("main 으로의 push 를 거부한다(exit 1)", () => {
    const r = runHook("refs/heads/feat abc refs/heads/main def");
    expect(r.status).toBe(1);
    expect(r.out).toContain("차단");
  });

  it("main 삭제 push(zero sha)도 거부한다", () => {
    const zeros = "0".repeat(40);
    const r = runHook(`(delete) ${zeros} refs/heads/main def`);
    expect(r.status).toBe(1);
  });

  it("작업 브랜치 push 는 통과한다(exit 0) — 양성 프로브", () => {
    const r = runHook("refs/heads/feat abc refs/heads/claude/some-branch def");
    expect(r.status).toBe(0);
  });

  it("승격 refspec(main:release)은 통과한다 — 롤백 창구를 막으면 안 된다", () => {
    const r = runHook("refs/heads/main abc refs/heads/release def");
    expect(r.status).toBe(0);
  });

  it("ALLOW_MAIN_PUSH=1 비상 우회는 경고를 남기고 통과한다", () => {
    const r = runHook("refs/heads/feat abc refs/heads/main def", { ALLOW_MAIN_PUSH: "1" });
    expect(r.status).toBe(0);
    expect(r.out).toContain("ALLOW_MAIN_PUSH");
  });
});

describe("문② deploy.sh 배포 직전 CI 게이트(안전장치 ⑦)", () => {
  const src = readFileSync(DEPLOY, "utf8");

  it("게이트 블록이 존재하고 프로덕션 레인 전용이다", () => {
    const gateAt = src.indexOf("배포 직전 CI 게이트");
    expect(gateAt, "게이트 블록이 사라졌다").toBeGreaterThan(-1);
    // 게이트는 프로덕션 라벨 분기 안에 있어야 한다 — 프리뷰는 PR 없는 기능
    // 브랜치를 띄우므로 걸면 배포가 전부 죽는다.
    const gateBlock = src.slice(gateAt, src.indexOf('git checkout "$TRACK_BRANCH"', gateAt));
    expect(gateBlock).toContain('"$APP_LAUNCHD_LABEL" = "kr.ygrd.wagcrm.app"');
  });

  it("required 3종을 전부 요구하고, 그 이름을 **워크플로에서 파생**한다", () => {
    // 이름 목록이 워크플로와 어긋나면 게이트가 영구 실패(또는 영구 통과)한다.
    //
    // 🪤 **종전 이 단언은 `for GATE_NAME in guard preflight test` 를 문자열로 박아
    // 뒀는데, 그것이 막으려던 사고를 그대로 겪었다**(2026-08-28). 테스트를 4분할하자
    // 체크 이름이 `test (1)`…`test (4)` 가 됐고, 정확 일치로 `test` 를 찾던 게이트가
    // 그것을 영영 못 찾아 **모든 배포가 막혔다**. 문자열을 고정하면 워크플로가 바뀔 때
    // 테스트가 함께 갱신되지 않고, 오히려 올바른 수정을 되돌리라고 압박한다.
    // ⇒ 이름을 **워크플로 파일에서 읽어** 게이트가 그것을 덮는지 본다.
    const wf = readFileSync(
      path.join(process.cwd(), ".github", "workflows", "release-preflight.yml"),
      "utf8",
    );
    expect(src).toContain("=success");
    expect(src).toContain("for GATE_NAME in guard preflight");
    // `test` 를 판정한다는 사실은 구현 방식과 무관하게 남아야 한다.
    expect(src).toMatch(/startswith\("test"\)|\.name == "test"/);

    // **핵심 계약: 분할하더라도 `test` 라는 체크 이름은 유지돼야 한다.**
    // 분할은 구현 세부이고, `test` 는 소비자 셋(이 게이트·브랜치 보호·이 테스트)이
    // 의존하는 인터페이스다. 조각을 `test (N)` 으로 그대로 노출하면 그 셋이 동시에
    // 깨진다 — 2026-08-28 에 실제로 그렇게 배포가 세 번 막혔다. 조각은 다른 이름으로
    // 돌리고 집계 잡이 `test` 를 보고한다.
    const isSharded = /matrix:\s*\n\s*shard:\s*\[/.test(wf);
    if (isSharded) {
      expect(wf, "분할 잡이 `test` 라는 이름을 직접 쓰면 체크가 `test (N)` 이 된다").toMatch(
        /^ {2}test-shard:/m,
      );
      expect(wf, "조각을 모아 `test` 로 보고하는 집계 잡이 없다").toMatch(/^ {2}test:\s*$/m);
      // 🪤 **여기서도 문자열을 박지 않는다 — 위 주석의 교훈이 이 줄에 그대로 적용된다.**
      // 종전 `toContain("needs: test-shard")` 는 테스트를 돌리는 잡이 하나 늘어 `needs` 가
      // 리스트가 되는 순간(정당한 변경) 깨졌다. 지킬 불변식은 표기가 아니라
      // **"테스트를 돌리는 잡이 하나도 빠짐없이 집계 뒤에 선다"** 이다 — 빠진 잡은 required
      // 가 아니라서 빨개져도 머지·배포가 그대로 나간다(체크 이름 `test` 가 인터페이스인 것과
      // 같은 축). 새 테스트 잡을 집계에 안 물리는 것이 이 계약이 막는 회귀다.
      // 🪤 **잡을 이름(`test-*`)으로 찾지 않는다.** 이름 규약을 벗어난 새 테스트 잡은 그
      // 방식이 **아예 발견하지 못해** 루프가 조용히 통과한다(리뷰 교차검증에서 실측 —
      // `test-realpg` 를 `realpg-audit` 으로 개명하니 14건 전부 초록이었다). 스캐너가 못 보는
      // 것은 지켜지지 않는 것과 같으므로, 판정 근거를 이름이 아니라 **그 잡이 테스트를
      // 실제로 돌리는가**(테스트 명령의 존재)로 옮긴다.
      const aggregated = readJobNeeds(wf, "test");
      const testJobs = [...readJobBlocks(wf)]
        .filter(([name, body]) => name !== "test" && /npm run test:ci\b/.test(body))
        .map(([name]) => name);
      // 양성 대조군 — 스캐너가 고장 나면 목록이 비어 아래 루프가 공허하게 통과한다.
      expect(testJobs, "테스트를 돌리는 잡을 하나도 찾지 못했다(스캐너 고장)").toContain(
        "test-shard",
      );
      for (const job of testJobs) {
        expect(aggregated, `집계 잡이 \`${job}\` 결과를 기다리지 않는다`).toContain(job);
      }
      expect(
        wf,
        "집계 잡에 always() 가 없으면 조각 실패 시 아예 안 돌아 체크가 pending 으로 남는다",
      ).toContain("if: always() && github.event_name != 'push'");
    }
  });

  it("연결 PR 없는 커밋(main 직접 push)을 거부한다", () => {
    expect(src).toContain("머지된 PR 로 들어온 커밋이 아닙니다");
  });

  // 머지 직후 GitHub 의 커밋→PR 연결이 잠깐 비어 보여 확장 실행기가 두 번 정지했다(11-26·12-15).
  // 실제 deploy.sh 의 재시도 구간을 잘라 가짜 gh 로 돌린다 — 늦게 보이는 연결은 통과, 끝까지 비면 그대로 빈 값.
  describe("연결 PR 조회 재시도", () => {
    const loop = () => {
      const start = src.indexOf('GATE_LINK_TRIES="${CI_GATE_LINK_TRIES:-4}"');
      const end = src.indexOf('if [ -z "$GATE_PR" ]; then', start);
      expect(start).toBeGreaterThan(0);
      expect(end).toBeGreaterThan(start);
      return src.slice(start, end);
    };
    const runLoop = (emptyAnswers: number) => {
      const script = [
        "set -euo pipefail",
        // gh 는 $(…) 안에서 불리므로(하위 셸) 호출 수는 파일로 센다.
        'cnt=$(mktemp); echo 0 > "$cnt"',
        `gh() { n=$(( $(cat "$cnt") + 1 )); echo "$n" > "$cnt"; if [ "$n" -le ${emptyAnswers} ]; then echo ""; else echo "377 abc"; fi; }`,
        "GATE_REPO=o/r; GATE_SHA=3ab9cfc30c86f1a60c0bfb9141a6a1fb25d76692",
        loop(),
        'echo "PR=[$GATE_PR] calls=$(cat "$cnt")"',
      ].join("\n");
      return spawnSync("/bin/bash", ["-c", script], {
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", CI_GATE_LINK_SLEEP_S: "0" },
      });
    };
    it("처음 몇 번 빈 답이어도 연결이 보이면 그 PR 로 판정한다", () => {
      const r = runLoop(2);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("PR=[377 abc] calls=3");
    });
    it("끝까지 비면 4번 묻고 빈 값으로 남긴다(뒤의 「직접 push」 판정이 그대로 멈춘다)", () => {
      const r = runLoop(99);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("PR=[] calls=4");
    });
    it("첫 답에 연결이 있으면 다시 묻지 않는다", () => {
      expect(runLoop(0).stdout).toContain("PR=[377 abc] calls=1");
    });
  });

  // 클라우드에서 만들어 웹에서 머지한 복잡한 PR 은 이 맥의 PR 관문을 거치지 않는다. 배포 직전에 GPT 검토
  // 기록을 한 번 더 본다. 실제 deploy.sh 에서 두 구간(우회 판정, PR 별 확인~종료)을 잘라 가짜 확인 스크립트로 돌린다.
  describe("GPT 검토 기록 확인", () => {
    const cut = (from: string, to: string) => {
      const start = src.indexOf(from);
      const end = src.indexOf(to, start);
      expect(start, from).toBeGreaterThan(-1);
      expect(end, to).toBeGreaterThan(start);
      return src.slice(start, end);
    };
    // 확인 스크립트는 HOME 아래 고정 위치에서만 찾는다 — 가짜 HOME 의 그 자리에 시스템 bash 를 잇는다.
    // 첫 인자 `check` 가 작업 폴더의 같은 이름 본문(데이터 파일)을 읽으므로 새 실행파일이 생기지 않는다.
    const homes: string[] = [];
    afterAll(() => homes.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
    const run = (check: string | null, env: Record<string, string> = {}, gate = "on") => {
      const home = mkdtempSync(path.join(tmpdir(), "gpt-gate-"));
      homes.push(home);
      if (check !== null) {
        mkdirSync(path.join(home, ".gemini/config/hooks"), { recursive: true });
        symlinkSync("/bin/bash", path.join(home, ".gemini/config/hooks/pr-gpt-review.sh"));
        writeFileSync(path.join(home, "check"), check);
      }
      return spawnSync(
        "/bin/bash",
        [
          "-c",
          [
            "set -euo pipefail",
            `GPT_GATE=${gate}`,
            cut('if [ "${SKIP_GPT_GATE:-0}" = "1" ]; then', "    for GATE_SHA in"),
            "for GATE_PR_NUM in 7 8; do GATE_HEAD_SHA=headsha; GATE_SHA=mergesha",
            cut('if [ "$GPT_GATE" = "on" ]; then', '\ngit checkout "$TRACK_BRANCH"').replace(/\n  fi\nfi\s*$/, "\n"),
            "echo REACHED",
          ].join("\n"),
        ],
        { cwd: home, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: home, ...env } },
      );
    };

    it("통과하면 PR 번호·head·머지 커밋을 넘기고 계속한다", () => {
      const r = run('echo "check ${@/#$HOME/HOME}"', { GPT_REVIEW_NOTES_REPO: "/elsewhere" });
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("[deploy] check --notes-repo HOME/Projects/wag-crm 7 headsha mergesha");
      expect(r.stdout).toContain("REACHED");
    });
    it("막히면 걸린 PR 을 모두 알리고 배포를 멈춘다", () => {
      const r = run("exit 3");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("#7 #8");
      expect(r.stdout).not.toContain("REACHED");
    });
    it("확인 스크립트가 없으면 통과가 아니라 멈춘다", () => {
      const r = run(null);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("GPT 검토 확인 스크립트가 없습니다");
    });
    it("우회는 로그에 남는다", () => {
      const r = run("exit 3", { SKIP_GPT_GATE: "1" });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("SKIP_GPT_GATE=1");
    });
    it("환경변수로 기준·기록 위치·스크립트를 바꿀 수 없다", () => {
      const r = run('[ -n "${PR_REVIEW_GPT_MIN_LINES:-}${PR_REVIEW_NOTES_REF:-}" ] || exit 3', {
        GPT_REVIEW_CHECK: "/usr/bin/true",
        PR_REVIEW_GPT_MIN_LINES: "99999",
        PR_REVIEW_NOTES_REF: "refs/notes/x",
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("#7 #8");
    });
    it("끄는 곳은 마커 유실과 명시 우회 둘뿐이고, 막힌 목록은 한 번만 비운다", () => {
      expect(src.match(/GPT_GATE=off/g)).toHaveLength(2);
      expect(src.match(/GPT_BLOCKED=""/g)).toHaveLength(1);
    });
    it("마커가 있을 때만 확인하고, 유실됐을 때는 미검증이라고 말한다", () => {
      const known = cut('GATE_COMMITS="$(git rev-list --first-parent "$MARKER_SHA..$LATEST")"', "    else");
      const lost = cut("GATE_FALLBACK_MAX=20", "GATE_COMMITS=");
      expect(known).toContain("GPT_GATE=on");
      expect(lost).toContain("GPT_GATE=off");
      expect(lost).toContain("미검증");
      expect(run("exit 3", {}, "off").status).toBe(0);
    });
  });

  it("확장 실행기는 배포를 부를 때 자기 연결 확인과 같은 GitHub 신원(GH_TOKEN)을 넘긴다", () => {
    const mjs = readFileSync(path.resolve(__dirname, "../../infra/selfhost/expansion-merge.mjs"), "utf8");
    expect(mjs).toMatch(/const env = \{ \.\.\.baseEnv, GH_TOKEN: token\(\)/);
  });

  it("우회는 SKIP_CI_GATE=1 명시뿐이고, 판정 불능은 fail-closed 다", () => {
    expect(src).toContain("SKIP_CI_GATE");
    expect(src).toContain("fail-closed");
  });

  it("나가는 커밋을 --first-parent 로 센다 — merge commit 이력에서 폭주하지 않게", () => {
    expect(src).toContain('git rev-list --first-parent "$MARKER_SHA..$LATEST"');
  });

  it("마커 판정 불가 시 상한 있는 창으로 훑고, 잘린 범위를 말한다 — 조용한 절단 금지", () => {
    // 초판은 1커밋만 봐서, 마커 유실 사이에 쌓인 커밋을 조용히 통과시켰다.
    expect(src).toContain("GATE_FALLBACK_MAX=20");
    expect(src).toContain('--max-count="$GATE_FALLBACK_MAX"');
    expect(src).toContain("미검증으로 남습니다");
    expect(src, "마커 유실만으로 배포를 영구 차단하면 SKIP_CI_GATE 가 습관이 된다")
      .not.toContain("마커가 없어 배포를 중단");
  });

  it("게이트는 체크아웃 갱신(git checkout)보다 앞에 있다", () => {
    const gateAt = src.indexOf("배포 직전 CI 게이트");
    const checkoutAt = src.indexOf('git checkout "$TRACK_BRANCH"');
    expect(checkoutAt).toBeGreaterThan(-1);
    expect(gateAt).toBeLessThan(checkoutAt);
  });

  it("bash 문법이 성립한다(bash -n)", () => {
    const r = spawnSync("/bin/bash", ["-n", DEPLOY], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
  });
});
