import { toast } from "@/lib/toast";

/** 거래내역을 고치고 결과를 돌려준다. 실패하면 알리고 null 이다. */
export async function patchLedger(url: string, body: unknown): Promise<{ updated: number; followed?: number } | null> {
  const response = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (response?.ok) return response.json();
  toast.error("저장하지 못했습니다. 다시 시도해주세요.");
  return null;
}
