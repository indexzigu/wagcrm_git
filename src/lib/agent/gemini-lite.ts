// 가벼운 Gemini 모델(LITE 티어)에 JSON 을 한 번 묻는 공용 호출 — 키 회전·시간 한도·실패 계측.
// 실패는 던지지 않고 결과 종류로 돌려준다.
import {
  getGeminiApiKeys,
  isRetryableGeminiStatus,
} from "@/lib/agent/gemini-client";
import {
  NO_HTTP_RESPONSE,
  describeGeminiKey,
  recordGeminiFailure,
  truncateGeminiReason,
} from "@/lib/agent/gemini-usage";
import { GEMINI_LITE_MODEL } from "@/lib/gemini-model";

const GEMINI_API_BASE =
  "https://generativelanguage.googleapis.com/v1beta/models";
/** Gemini 키 하나당 요청 시간 제한. 호출부(수집 스캔)가 일괄을 시작할지 가늠하는 단위이기도 하다. */
export const GEMINI_FETCH_TIMEOUT_MS = 20_000;

function responseText(data: unknown): string {
  const parts =
    (
      data as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      }
    )?.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => (typeof p.text === "string" ? p.text : "")).join("");
}

export type GeminiLiteDeps = {
  fetchImpl?: typeof fetch;
  apiKey?: string;
  /**
   * 키 회전 전체에 거는 시간 한도(ms, 호출 시작부터). 키마다 20초씩 새로 주면 키 수 × 20초가 되어 호출부의 시간
   * 예산을 넘는다 — 한도가 지나면 다음 키로 넘어가지 않고 unavailable(일시 장애)로 끝낸다. 없으면 키당 20초만.
   */
  totalTimeoutMs?: number;
};

/**
 * Gemini generateContent 1회(키 회전 포함). 성공이면 모델이 낸 텍스트, 아니면
 * none(다시 물어도 같다)/unavailable(일시 장애). 실패만 계측한다(성공 행 금지).
 */
export async function callGeminiLite(
  prompt: string,
  deps: GeminiLiteDeps,
  logLabel: string,
): Promise<{ kind: "text"; text: string } | { kind: "none" } | { kind: "unavailable" }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const keys = deps.apiKey ? [deps.apiKey] : getGeminiApiKeys();
  const startedAt = Date.now();
  const deadline = deps.totalTimeoutMs === undefined ? Infinity : startedAt + deps.totalTimeoutMs;
  const fail = async (
    kind: "NO_KEYS" | "NETWORK" | "HTTP" | "KEYS_EXHAUSTED",
    statusCode: number,
    keysTried: number,
    lastKey: string | undefined,
    reason: unknown,
  ) => {
    console.error(
      `[${logLabel}] Gemini 호출 실패 (${kind}, status=${statusCode})`,
    );
    await recordGeminiFailure({
      kind,
      model: GEMINI_LITE_MODEL,
      statusCode,
      keysTried,
      lastKeyFingerprint: describeGeminiKey(lastKey),
      elapsedMs: Date.now() - startedAt,
      reason: truncateGeminiReason(reason),
    });
  };

  if (keys.length === 0) {
    await fail(
      "NO_KEYS",
      NO_HTTP_RESPONSE,
      0,
      undefined,
      "GEMINI_API_KEY 미설정",
    );
    return { kind: "none" };
  }

  const body = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: "application/json", temperature: 0 },
  });

  for (let i = 0; i < keys.length; i++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      // 첫 키 전에 이미 한도가 지났다(호출부 예산 계산 실수) — 부르지 않았으니 계측할 실패도 없다.
      console.error(`[${logLabel}] Gemini 호출 시간 한도가 이미 지나 부르지 않음`);
      return { kind: "unavailable" };
    }
    const controller = new AbortController();
    // 이 키에 준 시간이 남은 한도 전부면(키당 20초보다 짧게 잘렸으면) 이 시도가 끝나는 순간 한도도 끝난 것이다.
    // 시계로 다시 재지 않는다 — 타이머는 1ms 쯤 일찍 깰 수 있어 `Date.now() < deadline` 이 되면 1~2ms 짜리 시도로
    // 다음 키를 또 부르고 헛 실패를 계측한다.
    const slice = Math.min(GEMINI_FETCH_TIMEOUT_MS, remaining);
    const deadlineSlice = slice === remaining;
    const timer = setTimeout(() => controller.abort(), slice);
    const isLastAttempt = () => i === keys.length - 1 || deadlineSlice || Date.now() >= deadline;
    let res: Response;
    let text: string;
    try {
      res = await fetchImpl(
        `${GEMINI_API_BASE}/${GEMINI_LITE_MODEL}:generateContent?key=${keys[i]}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: controller.signal,
        },
      );
      text = await res.text();
    } catch (err) {
      if (isLastAttempt()) {
        await fail("NETWORK", NO_HTTP_RESPONSE, i + 1, keys[i], err);
        return { kind: "unavailable" };
      }
      continue;
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const retryable = isRetryableGeminiStatus(res.status);
      if (retryable && !isLastAttempt()) continue;
      await fail(
        i > 0 && retryable ? "KEYS_EXHAUSTED" : "HTTP",
        res.status,
        i + 1,
        keys[i],
        text,
      );
      // 429/5xx(키 하나여도)는 일시 장애 — 다음 회차에 다시 묻는다. 그 밖의 HTTP 오류는 다시 물어도 같다.
      return retryable ? { kind: "unavailable" } : { kind: "none" };
    }

    try {
      return { kind: "text", text: responseText(JSON.parse(text)) };
    } catch {
      console.error(
        `[${logLabel}] Gemini 응답 봉투가 JSON 이 아닙니다`,
      );
      return { kind: "none" };
    }
  }
  return { kind: "none" };
}
