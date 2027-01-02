import { PhoneLoading } from "@/components/crm/phone-loading";

// 이 화면은 휴대폰 전용이다. PC 로 열면 페이지가 캘린더로 보낸다.
export default function ScheduleLoading() {
  return <PhoneLoading />;
}
