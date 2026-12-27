import { describe, expect, it } from "vitest";
import { parseRole } from "./auth-roles";

describe("parseRole", () => {
  it("알려진 역할만 통과시킨다", () => {
    expect(parseRole("admin")).toBe("admin");
    expect(parseRole("operator")).toBe("operator");
  });

  it("모르는 값은 null — 임의 문자열이 역할로 승격되지 않는다", () => {
    // 대소문자 변형·오타·주입 시도가 조용히 admin 이 되면 안 된다(호출부가 폴백을 적용한다).
    for (const value of ["Admin", "ADMIN", "superuser", "", " admin", 1, null, undefined, {}]) {
      expect(parseRole(value)).toBeNull();
    }
  });
});
