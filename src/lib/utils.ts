import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// 앱 전용 그림자 이름을 알려 준다 — 모르면 tailwind-merge 가 「그림자 색」으로 읽어 `shadow-none` 과 함께 남긴다.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      shadow: [
        "soft-sm", "soft-md", "soft-lg", "soft-hover", "ambient", "overlay",
        "key", "key-primary", "key-pressed", "well", "thumb",
      ],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
