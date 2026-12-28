"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { FIRST_LEDGER_YEAR } from "@/lib/ledger-year";
import { toast } from "@/lib/toast";

/** 은행에서 받은 거래를 붙여 넣는다. 이미 있는 거래는 서버가 건너뛴다. */
export function BankImportDialog({ month }: { month: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const response = await fetch("/api/ledger/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }).catch(() => null);
    const result = await response?.json().catch(() => null);
    setSaving(false);
    if (!response?.ok || !result) {
      toast.error(result?.error ?? "넣지 못했습니다. 다시 시도해주세요.");
      return;
    }
    const otherYears = result.years.filter((item: number) => item !== Number(month.slice(0, 4)));
    const summary = [
      `새 거래 ${result.added}건을 넣었습니다. 이미 있는 ${result.skipped}건은 건너뛰었습니다.`,
      result.overlapped > 0 && `은행DB와 거래내역 탭에서 날짜가 겹치는 ${result.overlapped}건은 한 번만 두었습니다.`,
      result.classified > 0 && `${result.classified}건은 자동으로 분류했습니다.`,
      result.aiFailed && "처음 보는 가게는 AI가 답하지 않아 비워 두었습니다. 다음에 넣을 때 다시 분류합니다.",
      result.tooOld > 0 && `${FIRST_LEDGER_YEAR}년 전 거래 ${result.tooOld}건은 넣지 않았습니다.`,
      otherYears.length > 0 && `${otherYears.join("·")}년 거래는 그 해의 달에서 볼 수 있습니다.`,
    ]
      .filter(Boolean)
      .join(" ");
    router.refresh();
    if (result.unreadable.length > 0) {
      // 읽지 못한 줄은 남겨 둔다 — 개수만 알리고 닫으면 어느 거래가 빠졌는지 알 수 없다.
      toast.error(`${summary} 읽지 못한 ${result.unreadable.length}줄은 창에 남겼습니다.`);
      setText(result.unreadable.join("\n"));
      return;
    }
    toast.success(summary);
    setText("");
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-9 text-xs">
          통장 내역 넣기
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>통장 내역 넣기</DialogTitle>
          <DialogDescription>은행DB 탭이나 거래내역 탭의 내용을 복사해 붙여 넣으세요. 이미 넣은 거래는 건너뜁니다.</DialogDescription>
        </DialogHeader>
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label="통장 내역"
          className="h-56 resize-none overflow-auto font-mono text-xs whitespace-pre [field-sizing:fixed]"
        />
        <DialogFooter>
          <Button type="button" disabled={saving || text.trim() === ""} onClick={save}>
            넣기
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
