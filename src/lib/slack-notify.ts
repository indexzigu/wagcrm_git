/**
 * 오너 슬랙 알림 — CRM 서버가 직접 슬랙에 한 통 보낸다(`chat.postMessage`).
 *
 * 설정(운영 `.env`, 레포 밖): `SLACK_NOTIFY_BOT_TOKEN`(봇 토큰) · `SLACK_NOTIFY_CHANNEL`(채널 id 또는 사용자 id —
 * 사용자 id 면 봇과의 DM 으로 간다). 둘 중 하나라도 없으면 **보내지 않고** `not_configured` 를 돌려준다 —
 * 알림은 부가 기능이라 설정이 없다고 본 작업을 실패로 만들지 않는다.
 *
 * ⛔ 토큰 값을 로그·오류 문구에 넣지 말 것 — 오류에는 슬랙 오류 코드만 싣는다(`slack-source.ts` 와 같은 규율).
 * ⛔ 새 npm 의존성 없이 전역 `fetch` 만 쓴다. 호출마다 시간 제한을 건다.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type SlackNotifyResult = { sent: true } | { sent: false; reason: string };

export const SLACK_NOTIFY_TIMEOUT_MS = 8_000;

export function readSlackNotifyConfig(env: Record<string, string | undefined> = process.env): {
  token: string;
  channel: string;
} | null {
  const token = env.SLACK_NOTIFY_BOT_TOKEN?.trim();
  const channel = env.SLACK_NOTIFY_CHANNEL?.trim();
  return token && channel ? { token, channel } : null;
}

export async function postSlackNotification(
  text: string,
  deps: { fetchImpl?: FetchLike; env?: Record<string, string | undefined> } = {},
): Promise<SlackNotifyResult> {
  const config = readSlackNotifyConfig(deps.env);
  if (!config) return { sent: false, reason: 'not_configured' };
  const fetchImpl = deps.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ channel: config.channel, text, unfurl_links: false }),
      signal: AbortSignal.timeout(SLACK_NOTIFY_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    return { sent: false, reason: `fetch_${error instanceof Error ? error.name : 'unknown'}` };
  }
  if (!response.ok) return { sent: false, reason: `http_${response.status}` };
  let body: { ok?: unknown; error?: unknown };
  try {
    body = (await response.json()) as { ok?: unknown; error?: unknown };
  } catch {
    return { sent: false, reason: 'invalid_json' };
  }
  if (body?.ok !== true) return { sent: false, reason: typeof body?.error === 'string' ? body.error.slice(0, 64) : 'not_ok' };
  return { sent: true };
}
