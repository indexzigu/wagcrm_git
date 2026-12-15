import { describe, expect, it, vi } from 'vitest';
import { postSlackNotification } from '../slack-notify';

const env = { SLACK_NOTIFY_BOT_TOKEN: 'tok', SLACK_NOTIFY_CHANNEL: 'U00TEST' };

describe('postSlackNotification', () => {
  it('설정이 없으면 보내지 않는다', async () => {
    const fetchImpl = vi.fn();
    expect(await postSlackNotification('x', { env: {}, fetchImpl })).toEqual({ sent: false, reason: 'not_configured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('슬랙이 ok:false 면 오류 코드만 돌려준다(토큰 없음)', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'channel_not_found' })));
    const out = await postSlackNotification('x', { env, fetchImpl });
    expect(out).toEqual({ sent: false, reason: 'channel_not_found' });
    expect(JSON.stringify(out)).not.toContain('tok');
  });

  it('성공하면 sent:true', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
    expect(await postSlackNotification('hello', { env, fetchImpl })).toEqual({ sent: true });
  });
});
