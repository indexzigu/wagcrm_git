/**
 * 구글 앱스 스크립트: 은행DB 탭의 거래를 매일 CRM(`/api/ledger/sheet-sync`)에 보낸다.
 *
 * 시트에 딸린 스크립트가 아니라 **따로 만든 프로젝트**에 넣는다. 딸린 스크립트의 속성은 시트를 편집할 수 있는
 * 사람이 모두 볼 수 있고, 권한이 늘면 이미 돌던 시트 정리 작업이 다시 승인할 때까지 멈춘다.
 *
 * 스크립트 속성: SHEET_ID(시트 주소의 /d/ 뒤), CRM_URL(https://…), LEDGER_SYNC_TOKEN(CRM 서버와 같은 값).
 * 속성을 넣고 `start` 를 한 번 실행하면 바로 한 번 보내고, 매일 10~11시에 도는 예약을 만든다.
 * 실패하면 오류로 끝나므로 구글이 스크립트 주인에게 메일로 알린다.
 */
const BANK_TAB = "은행DB";
const COLUMNS = 9; // 날짜·시간·출금·입금·잔액·거래내용·거래구분·거래점·적요
const MAX_ROWS = 3000; // 이미 넣은 거래는 CRM 이 건너뛴다

function start() {
  sendBankRows();
  ScriptApp.getProjectTriggers()
    .filter((trigger) => trigger.getHandlerFunction() === "sendBankRows")
    .forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger("sendBankRows").timeBased().everyDays(1).atHour(10).inTimezone("Asia/Seoul").create();
}

function sendBankRows() {
  const settings = PropertiesService.getScriptProperties();
  const read = (name) => {
    const value = (settings.getProperty(name) || "").trim();
    if (!value) throw new Error(`스크립트 속성 ${name} 이(가) 비어 있습니다.`);
    return value;
  };

  const sheet = SpreadsheetApp.openById(read("SHEET_ID")).getSheetByName(BANK_TAB);
  if (!sheet) throw new Error(`${BANK_TAB} 탭을 찾지 못했습니다.`);
  const last = sheet.getLastRow();
  if (last < 2) return;
  const first = Math.max(2, last - MAX_ROWS + 1);
  const text = sheet
    .getRange(first, 1, last - first + 1, COLUMNS)
    .getDisplayValues()
    .map((row) => row.map((cell) => cell.replace(/[\t\r\n]+/g, " ")).join("\t"))
    .join("\n");

  const response = UrlFetchApp.fetch(`${read("CRM_URL").replace(/\/+$/, "")}/api/ledger/sheet-sync`, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: `Bearer ${read("LEDGER_SYNC_TOKEN")}` },
    payload: JSON.stringify({ text }),
    followRedirects: false, // 주소가 틀리면 로그인 화면으로 넘어가 성공처럼 보인다
    muteHttpExceptions: true,
  });
  const status = response.getResponseCode();
  if (status !== 200) throw new Error(`CRM 에 넣지 못했습니다 (응답 ${status}).`);

  const result = JSON.parse(response.getContentText());
  console.log(`새 거래 ${result.added}건, 이미 있던 거래 ${result.skipped}건, 자동 분류 ${result.classified}건`);
  if (result.unreadable > 0) throw new Error(`나머지는 넣었지만 ${result.unreadable}줄은 읽지 못했습니다. ${BANK_TAB} 탭의 형식을 확인해 주세요.`);
}
