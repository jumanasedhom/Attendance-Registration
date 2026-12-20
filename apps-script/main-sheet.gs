const SHEET_MAP = {
  "3": "Grade 3 Attendance",
  "4": "Grade 4 Attendance",
  "5": "Grade 5 Attendance",
  "6": "Grade 6 Attendance"
};

// =========================
// التعديلات عن النسخة القديمة (باختصار):
// - التسجيل والحذف بيكتبوا الخانة بس. النسب وتلوين الغياب المتكرر
//   بيتحسبوا مرة واحدة لما اليوم يتقفل (الزرار أو trigger الساعة 11)
// - الحذف وقفل اليوم بيقفلوا الشيت وهما بيكتبوا (زي التسجيل)
// - حذف طفل مش حاضر أصلًا بيرد success (مش خطأ)
// - الرد بيفرق بين "الشيت مشغول جرب تاني" (retry) و"الكود غلط" (permanent)
// - أمر جديد closeDay بيعمل نفس شغل trigger الساعة 11 لتاريخ معين
// - كتابة الغياب بقت دفعة واحدة بدل خانة خانة
// - تابة Log: كل تسجيل أو حذف أو إنهاء حضور بيتكتب فيها صف
// =========================

// =========================
// API
// =========================
function doGet(e) {
  const params = (e && e.parameter) || {};
  const callback = params.callback || "";

  try {
    const action = params.action || "snapshot";

    if (action === "snapshot") {
      return respond_({ success: true, ...getSnapshot_(params.date) }, callback);
    }

    if (action === "register") {
      const result = registerAttendance_(params.code, params.date);
      writeLog_("تسجيل", params.code, params.date, result);
      return respond_(result, callback);
    }

    if (action === "remove") {
      const result = removeAttendance_(params.code, params.date);
      writeLog_("حذف", params.code, params.date, result);
      return respond_(result, callback);
    }

    if (action === "closeDay") {
      const result = closeDay_(params.date);
      writeLog_("إنهاء الحضور", "", params.date, result);
      return respond_(result, callback);
    }

    return respond_({ success: false, permanent: true, message: "Unknown action" }, callback);
  } catch (error) {
    // أي خطأ مش متوقع: نخلي التطبيق يحاول تاني بدل ما يرمي الحضور
    const result = { success: false, retry: true, message: error.message };
    writeLog_(params.action || "", params.code || "", params.date || "", result);
    return respond_(result, callback);
  }
}

// =========================
// LOCK
// =========================
const BUSY_RESPONSE_ = {
  success: false,
  retry: true,
  message: "الشيت مشغول دلوقتي، هيتبعت تاني لوحده"
};

// بيقفل الشيت وينفذ fn، ولو الشيت مشغول أكتر من timeoutMs يرجع BUSY_RESPONSE_
function withLock_(timeoutMs, fn) {
  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(timeoutMs);
  } catch (error) {
    return BUSY_RESPONSE_;
  }

  try {
    const result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function permanentError_(message) {
  return { success: false, permanent: true, message };
}

// =========================
// LOG (تابة السجل)
// =========================
const LOG_SHEET_NAME = "Log";

const LOG_HEADERS = [
  "الوقت", "اليوم", "التاريخ", "جمعة الحضور",
  "العملية", "الكود", "الاسم", "السنة", "النتيجة"
];

const LOG_WEEKDAYS = {
  "1": "الاثنين", "2": "الثلاثاء", "3": "الأربعاء", "4": "الخميس",
  "5": "الجمعة", "6": "السبت", "7": "الأحد"
};

const LOG_GRADES = { "3": "تالتة", "4": "رابعة", "5": "خامسة", "6": "سادسة" };

function getLogSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(LOG_SHEET_NAME);

  if (!sheet) {
    try {
      sheet = ss.insertSheet(LOG_SHEET_NAME);
      sheet.setRightToLeft(true);
      sheet.getRange(1, 1, 1, LOG_HEADERS.length)
        .setValues([LOG_HEADERS])
        .setFontWeight("bold")
        .setBackground("#d9ead3")
        .setHorizontalAlignment("center");
      sheet.setFrozenRows(1);
    } catch (error) {
      // طلب تاني عمل التابة في نفس اللحظة
      sheet = ss.getSheetByName(LOG_SHEET_NAME);
    }
  }

  return sheet;
}

function logResultText_(action, result) {
  if (!result) return "";

  if (result.success) {
    if (action === "تسجيل") {
      return result.alreadyRegistered ? "كان متسجل حاضر قبل كده" : "اتسجل حاضر";
    }
    if (action === "حذف") {
      return result.notRegistered ? "مكانش متسجل حاضر" : "اتحذف الحضور";
    }
    if ("presentCount" in result) {
      return `حاضر ${result.presentCount} · غائب ${result.absentCount}`;
    }
    return "تم";
  }

  if (result.retry) {
    return "الشيت كان مشغول، التطبيق هيبعته تاني" +
      (result === BUSY_RESPONSE_ ? "" : ` (${result.message})`);
  }

  return result.message || "خطأ";
}

// صف واحد لكل عملية. لو الكتابة في السجل فشلت، العملية نفسها مش بتتأثر
function writeLog_(action, code, dateString, result) {
  try {
    const timeZone = Session.getScriptTimeZone();
    const now = new Date();
    code = String(code || "").trim();

    const weekLabel =
      (result && result.date) ||
      (/^\d{4}-\d{2}-\d{2}$/.test(String(dateString || "")) ? getDateLabel_(dateString) : "");

    // الـ ' في الأول عشان الشيت ميحولهاش لتاريخ أو رقم
    getLogSheet_().appendRow([
      "'" + Utilities.formatDate(now, timeZone, "h:mm:ss") +
        (Utilities.formatDate(now, timeZone, "a") === "PM" ? " م" : " ص"),
      LOG_WEEKDAYS[Utilities.formatDate(now, timeZone, "u")] || "",
      "'" + Utilities.formatDate(now, timeZone, "d/M/yyyy"),
      weekLabel ? "'" + weekLabel : "",
      action,
      code ? "'" + code : "",
      (result && result.name) || "",
      LOG_GRADES[code.charAt(0)] || "",
      logResultText_(action, result)
    ]);
  } catch (error) {
    console.error("Log failed: " + error.message);
  }
}

// =========================
// SNAPSHOT
// =========================
function getSnapshot_(dateString) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const dateLabel = getDateLabel_(dateString);
  const students = [];

  Object.entries(SHEET_MAP).forEach(([gradeNumber, sheetName]) => {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return;

    const studentLastRow = getStudentLastRow_(sheet);
    if (studentLastRow < 2) return;

    const rowCount = studentLastRow - 1;
    const studentData = sheet.getRange(2, 1, rowCount, 2).getDisplayValues();
    const dateColumn = findDateColumn_(sheet, dateLabel);

    const attendance = dateColumn
      ? sheet.getRange(2, dateColumn, rowCount, 1).getDisplayValues()
      : Array.from({ length: rowCount }, () => [""]);

    studentData.forEach((row, index) => {
      const code = String(row[0]).trim();
      const name = String(row[1]).trim();
      if (!isValidStudentCode_(code) || !name) return;

      const value = String(attendance[index][0]).trim();
      students.push({
        code,
        name,
        grade: `Grade ${gradeNumber}`,
        present: value === "حاضر" || value === "+"
      });
    });
  });

  return { date: dateLabel, students };
}

// =========================
// REGISTER
// =========================
function registerAttendance_(code, dateString) {
  code = String(code || "").trim();
  if (!isValidStudentCode_(code)) {
    return permanentError_("الكود غير صحيح");
  }

  const gradeNumber = code.charAt(0);
  const sheetName = SHEET_MAP[gradeNumber];
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);

  if (!sheet) {
    return permanentError_(`${sheetName} does not exist`);
  }

  return withLock_(10000, () => {
    const studentLastRow = getStudentLastRow_(sheet);
    const studentRow = findStudentRowByCode_(sheet, code, studentLastRow);

    if (!studentRow) {
      return permanentError_("الكود غير موجود");
    }

    const studentName = sheet.getRange(studentRow, 2).getDisplayValue().trim();
    const dateLabel = getDateLabel_(dateString);
    let dateColumn = findDateColumn_(sheet, dateLabel);

    if (!dateColumn) {
      dateColumn = createDateColumn_(sheet, dateLabel);
    }

    const cell = sheet.getRange(studentRow, dateColumn);
    const currentValue = cell.getDisplayValue().trim();

    if (currentValue === "حاضر" || currentValue === "+") {
      return {
        success: true,
        alreadyRegistered: true,
        code,
        name: studentName,
        grade: `Grade ${gradeNumber}`,
        date: dateLabel
      };
    }

    // حتى لو كانت "غائب" (بعد قفل اليوم) تتحول لحاضر
    stylePresentCell_(cell);

    return {
      success: true,
      alreadyRegistered: false,
      code,
      name: studentName,
      grade: `Grade ${gradeNumber}`,
      date: dateLabel
    };
  });
}

// =========================
// REMOVE ATTENDANCE
// =========================
function removeAttendance_(code, dateString) {
  code = String(code || "").trim();
  if (!isValidStudentCode_(code)) {
    return permanentError_("الكود غير صحيح");
  }

  const gradeNumber = code.charAt(0);
  const sheetName = SHEET_MAP[gradeNumber];
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);

  if (!sheet) {
    return permanentError_(`${sheetName} does not exist`);
  }

  return withLock_(10000, () => {
    const studentLastRow = getStudentLastRow_(sheet);
    const studentRow = findStudentRowByCode_(sheet, code, studentLastRow);

    if (!studentRow) {
      return permanentError_("الكود غير موجود");
    }

    const studentName = sheet.getRange(studentRow, 2).getDisplayValue().trim();
    const dateLabel = getDateLabel_(dateString);
    const dateColumn = findDateColumn_(sheet, dateLabel);

    const result = {
      success: true,
      code,
      name: studentName,
      grade: `Grade ${gradeNumber}`,
      date: dateLabel
    };

    // مفيش عمود للأسبوع ده، أو الطفل مش حاضر أصلًا: مفيش حاجة تتحذف
    if (!dateColumn) {
      return { ...result, notRegistered: true };
    }

    const cell = sheet.getRange(studentRow, dateColumn);
    const currentValue = cell.getDisplayValue().trim();

    if (currentValue !== "حاضر" && currentValue !== "+") {
      return { ...result, notRegistered: true };
    }

    cell.clearContent()
      .setBackground("#ffffff")
      .setFontColor("#222222")
      .setFontWeight("normal")
      .setHorizontalAlignment("center");

    return result;
  });
}

// =========================
// WEEK DATE = LAST FRIDAY
// =========================
function getDateLabel_(dateString) {
  let date;

  if (dateString && /^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    const [y, m, d] = dateString.split("-").map(Number);
    date = new Date(y, m - 1, d);
  } else {
    date = new Date();
  }

  const daysSinceFriday = (date.getDay() - 5 + 7) % 7;
  date.setDate(date.getDate() - daysSinceFriday);

  return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;
}

// =========================
// DATE COLUMNS
// =========================
function findDateColumn_(sheet, dateLabel) {
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < 3) return 0;

  const headers = sheet.getRange(1, 3, 1, lastColumn - 2).getDisplayValues()[0];
  for (let i = 0; i < headers.length; i++) {
    if (String(headers[i]).trim() === dateLabel) return i + 3;
  }
  return 0;
}

function createDateColumn_(sheet, dateLabel) {
  const dateColumn = findFirstEmptyAttendanceColumn_(sheet);

  sheet.getRange(1, dateColumn)
    .setValue(dateLabel)
    .setFontWeight("bold")
    .setHorizontalAlignment("center")
    .setBackground("#fff200");

  return dateColumn;
}

function findFirstEmptyAttendanceColumn_(sheet) {
  const lastColumn = Math.max(sheet.getLastColumn(), 2);

  for (let column = 3; column <= lastColumn; column++) {
    const header = String(sheet.getRange(1, column).getDisplayValue()).trim();
    if (!header) return column;
  }

  return lastColumn + 1;
}

// =========================
// FINALIZE WEEK (trigger الساعة 11 + زرار إنهاء الحضور)
// =========================

// بيشتغل من trigger الجمعة الساعة 11 بالليل
function finalizeCurrentWeek() {
  const result = withLock_(300000, () => finalizeWeek_(getDateLabel_()));
  writeLog_("إنهاء الحضور (تلقائي الساعة 11)", "", "", result);

  if (!result.success) {
    throw new Error(result.message);
  }
}

// بيشتغل من زرار "إنهاء الحضور" في التطبيق
function closeDay_(dateString) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateString || ""))) {
    return permanentError_("التاريخ غير صحيح");
  }

  return withLock_(30000, () => finalizeWeek_(getDateLabel_(dateString)));
}

// أي طفل مش حاضر يبقى غائب، وبعدين نحسب النسب وتلوين الغياب المتكرر
function finalizeWeek_(dateLabel) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let presentCount = 0;
  let absentCount = 0;

  Object.values(SHEET_MAP).forEach(sheetName => {
    const sheet = spreadsheet.getSheetByName(sheetName);
    if (!sheet) return;

    const studentLastRow = getStudentLastRow_(sheet);
    if (studentLastRow < 2) return;

    let dateColumn = findDateColumn_(sheet, dateLabel);
    if (!dateColumn) {
      dateColumn = createDateColumn_(sheet, dateLabel);
    }

    const rowCount = studentLastRow - 1;
    const codes = sheet.getRange(2, 1, rowCount, 1).getDisplayValues().flat();
    const values = sheet.getRange(2, dateColumn, rowCount, 1).getDisplayValues().flat();
    const letter = columnToLetter_(dateColumn);

    // بنجمع الخانات حسب اللي هيتعمل فيها، ونكتب كل مجموعة مرة واحدة
    const toAbsent = [];
    const toPresent = [];
    const toClear = [];

    codes.forEach((code, index) => {
      const a1 = letter + (index + 2);
      const value = String(values[index]).trim();

      // لو الصف مش طفل حقيقي، متكتبش حاضر أو غائب
      if (!isValidStudentCode_(code)) {
        if (value === "حاضر" || value === "غائب" || value === "+") {
          toClear.push(a1);
        }
        return;
      }

      // الطفل ما اتسجلش، أو مكتوب غائب
      if (!value || value === "غائب") {
        toAbsent.push(a1);
        absentCount++;
        return;
      }

      // حاضر، أو + القديمة
      if (value === "حاضر" || value === "+") {
        toPresent.push(a1);
        presentCount++;
      }
    });

    if (toAbsent.length) {
      sheet.getRangeList(toAbsent)
        .setValue("غائب")
        .setHorizontalAlignment("center")
        .setFontWeight("bold")
        .setFontColor("#9c0006")
        .setBackground("#ffc7ce");
    }

    if (toPresent.length) {
      sheet.getRangeList(toPresent)
        .setValue("حاضر")
        .setHorizontalAlignment("center")
        .setFontWeight("bold")
        .setFontColor("#222222")
        .setBackground("#ffffff");
    }

    if (toClear.length) {
      sheet.getRangeList(toClear)
        .clearContent()
        .setBackground(null)
        .setFontColor(null)
        .setFontWeight("normal");
    }

    updateAttendancePercentages_(sheet, studentLastRow);
  });

  return {
    success: true,
    date: dateLabel,
    presentCount,
    absentCount
  };
}

// =========================
// PERCENTAGES
// =========================
function updateAttendancePercentages_(
  sheet,
  studentLastRow
) {

  const lastColumn =
    sheet.getLastColumn();


  if (lastColumn < 3) {
    return;
  }


  const codes =
    sheet
      .getRange(
        2,
        1,
        studentLastRow - 1,
        1
      )
      .getDisplayValues()
      .flat();


  const totalStudents =
    codes.filter(
      code =>
        isValidStudentCode_(code)
    ).length;


  if (totalStudents === 0) {
    return;
  }


  const presentRow =
    studentLastRow + 2;

  const absentRow =
    studentLastRow + 3;


  // امسح النسب القديمة
  sheet
    .getRange(
      presentRow,
      2,
      2,
      lastColumn - 1
    )
    .clearContent()
    .setBackground(null);


  sheet
    .getRange(
      presentRow,
      2
    )
    .setValue("نسبة الحضور")
    .setFontWeight("bold")
    .setBackground("#d9ead3");


  sheet
    .getRange(
      absentRow,
      2
    )
    .setValue("نسبة الغياب")
    .setFontWeight("bold")
    .setBackground("#f4cccc");


  for (
    let column = 3;
    column <= lastColumn;
    column++
  ) {

    const header =
      String(
        sheet
          .getRange(
            1,
            column
          )
          .getDisplayValue()
      ).trim();


    // مش عمود تاريخ
    if (
      !/^\d{1,2}\/\d{1,2}\/\d{4}$/
        .test(header)
    ) {
      continue;
    }


    const letter =
      columnToLetter_(column);


    // نسبة الحضور
    sheet
      .getRange(
        presentRow,
        column
      )
      .setFormula(
        `=IFERROR((COUNTIF(${letter}2:${letter}${studentLastRow},"حاضر")+COUNTIF(${letter}2:${letter}${studentLastRow},"+"))/${totalStudents},0)`
      )
      .setNumberFormat("0.0%")
      .setHorizontalAlignment("center")
      .setBackground("#d9ead3");


    // نسبة الغياب
    sheet
      .getRange(
        absentRow,
        column
      )
      .setFormula(
        `=IFERROR(COUNTIF(${letter}2:${letter}${studentLastRow},"غائب")/${totalStudents},0)`
      )
      .setNumberFormat("0.0%")
      .setHorizontalAlignment("center")
      .setBackground("#f4cccc");

  }
  updateConsecutiveAbsences_(sheet, studentLastRow);

}

function updateAllPercentages() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  Object.values(SHEET_MAP).forEach(sheetName => {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return;

    const studentLastRow = getStudentLastRow_(sheet);
    if (studentLastRow >= 2) {
      updateAttendancePercentages_(sheet, studentLastRow);
    }
  });
}

function clearExistingPercentageRows_(sheet) {
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (lastRow < 2) return;

  const labels = sheet.getRange(2, 2, lastRow - 1, 1).getDisplayValues().flat();

  labels.forEach((value, index) => {
    const label = String(value).trim();
    if (label === "نسبة الحضور" || label === "نسبة الغياب") {
      sheet.getRange(index + 2, 1, 1, lastColumn)
        .clearContent()
        .setBackground(null)
        .setFontColor(null)
        .setFontWeight("normal");
    }
  });
}

// =========================
// REPAIR / CLEANUP
// =========================
function repairAttendanceSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  Object.values(SHEET_MAP).forEach(sheetName => {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return;

    const studentLastRow = getStudentLastRow_(sheet);
    if (studentLastRow < 2) return;

    clearExistingPercentageRows_(sheet);

    const lastRow = sheet.getLastRow();
    const lastColumn = sheet.getLastColumn();

    // Remove accidental attendance values below the last real child.
    if (lastRow > studentLastRow && lastColumn >= 3) {
      sheet.getRange(
        studentLastRow + 1,
        3,
        lastRow - studentLastRow,
        lastColumn - 2
      )
        .clearContent()
        .setBackground(null)
        .setFontColor(null)
        .setFontWeight("normal");
    }

    removeLeadingEmptyAttendanceColumns_(sheet);
    normalizeAttendanceStyles_(sheet, studentLastRow);
    updateAttendancePercentages_(sheet, studentLastRow);
  });
}

function removeLeadingEmptyAttendanceColumns_(sheet) {
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < 3) return;

  let emptyColumns = 0;

  for (let column = 3; column <= lastColumn; column++) {
    const header = String(sheet.getRange(1, column).getDisplayValue()).trim();
    if (!header) emptyColumns++;
    else break;
  }

  if (emptyColumns > 0) {
    sheet.deleteColumns(3, emptyColumns);
  }
}

function normalizeAttendanceStyles_(sheet, studentLastRow) {
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < 3) return;

  for (let column = 3; column <= lastColumn; column++) {
    const header = String(sheet.getRange(1, column).getDisplayValue()).trim();
    if (!header) continue;

    const codes = sheet.getRange(2, 1, studentLastRow - 1, 1).getDisplayValues().flat();
    const values = sheet.getRange(2, column, studentLastRow - 1, 1).getDisplayValues();

    for (let i = 0; i < values.length; i++) {
      if (!isValidStudentCode_(String(codes[i]).trim())) continue;

      const value = String(values[i][0]).trim();
      const cell = sheet.getRange(i + 2, column);

      if (value === "+" || value === "حاضر") {
        stylePresentCell_(cell);
      } else if (value === "غائب") {
        styleAbsentCell_(cell);
      }
    }
  }
}

// =========================
// ONE-TIME MIGRATION: + -> حاضر
// =========================
function replaceOldPlusWithPresent() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  Object.values(SHEET_MAP).forEach(sheetName => {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return;

    const studentLastRow = getStudentLastRow_(sheet);
    const lastColumn = sheet.getLastColumn();
    if (studentLastRow < 2 || lastColumn < 3) return;

    sheet.getRange(2, 3, studentLastRow - 1, lastColumn - 2)
      .createTextFinder("+")
      .matchEntireCell(true)
      .replaceAllWith("حاضر");

    normalizeAttendanceStyles_(sheet, studentLastRow);
    updateAttendancePercentages_(sheet, studentLastRow);
  });
}

// =========================
// FRIDAY 11 PM TRIGGER
// =========================
function createWeeklyFinalizationTrigger() {
  ScriptApp.getProjectTriggers().forEach(trigger => {
    if (trigger.getHandlerFunction() === "finalizeCurrentWeek") {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp.newTrigger("finalizeCurrentWeek")
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.FRIDAY)
    .atHour(23)
    .create();
}

// Run this once after replacing the whole Code.gs.
function setupAttendanceSystem() {
  replaceOldPlusWithPresent();
  repairAttendanceSheets();
  createWeeklyFinalizationTrigger();
}

// =========================
// HELPERS
// =========================
function isValidStudentCode_(code) {
  return /^[3456]\d{3}$/.test(String(code).trim());
}

function getStudentLastRow_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 1;

  const codes = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues().flat();
  let studentLastRow = 1;

  codes.forEach((value, index) => {
    if (isValidStudentCode_(value)) {
      studentLastRow = index + 2;
    }
  });

  return studentLastRow;
}

function getValidStudentCount_(sheet, studentLastRow) {
  if (studentLastRow < 2) return 0;

  return sheet.getRange(2, 1, studentLastRow - 1, 1)
    .getDisplayValues()
    .flat()
    .filter(isValidStudentCode_)
    .length;
}

function findStudentRowByCode_(sheet, code, studentLastRow) {
  if (studentLastRow < 2) return 0;

  const codes = sheet.getRange(2, 1, studentLastRow - 1, 1)
    .getDisplayValues()
    .flat()
    .map(value => String(value).trim());

  const index = codes.indexOf(code);
  return index === -1 ? 0 : index + 2;
}

function stylePresentCell_(cell) {
  cell.setValue("حاضر")
    .setHorizontalAlignment("center")
    .setFontWeight("bold")
    .setFontColor("#222222")
    .setBackground("#ffffff");
}

function styleAbsentCell_(cell) {
  cell.setValue("غائب")
    .setHorizontalAlignment("center")
    .setFontWeight("bold")
    .setFontColor("#9c0006")
    .setBackground("#ffc7ce");
}

function columnToLetter_(column) {
  let letter = "";

  while (column > 0) {
    const remainder = (column - 1) % 26;
    letter = String.fromCharCode(65 + remainder) + letter;
    column = Math.floor((column - 1) / 26);
  }

  return letter;
}

function respond_(data, callback) {
  const json = JSON.stringify(data);
  const validCallback = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(callback);

  if (callback && validCallback) {
    return ContentService.createTextOutput(`${callback}(${json});`)
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  return ContentService.createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

function repairOldAttendanceHistory() {

  const spreadsheet =
    SpreadsheetApp.getActiveSpreadsheet();


  Object.values(SHEET_MAP).forEach(
    sheetName => {

      const sheet =
        spreadsheet.getSheetByName(
          sheetName
        );

      if (!sheet) {
        return;
      }


      const studentLastRow =
        getStudentLastRow_(sheet);

      const lastColumn =
        sheet.getLastColumn();


      if (
        studentLastRow < 2 ||
        lastColumn < 3
      ) {
        return;
      }


      const codes =
        sheet
          .getRange(
            2,
            1,
            studentLastRow - 1,
            1
          )
          .getDisplayValues()
          .flat();


      for (
        let column = 3;
        column <= lastColumn;
        column++
      ) {

        const header =
          String(
            sheet
              .getRange(
                1,
                column
              )
              .getDisplayValue()
          ).trim();


        // تجاهل أي عمود مش تاريخ
        if (
          !/^\d{1,2}\/\d{1,2}\/\d{4}$/
            .test(header)
        ) {
          continue;
        }


        const values =
          sheet
            .getRange(
              2,
              column,
              studentLastRow - 1,
              1
            )
            .getDisplayValues()
            .flat();


        codes.forEach(
          (code, index) => {

            const cell =
              sheet.getRange(
                index + 2,
                column
              );


            const value =
              String(
                values[index]
              ).trim();


            // تقسيم أو عنوان
            if (
              !isValidStudentCode_(code)
            ) {

              if (
                value === "حاضر" ||
                value === "غائب" ||
                value === "+"
              ) {

                cell
                  .clearContent()
                  .setBackground(null)
                  .setFontColor(null)
                  .setFontWeight("normal");

              }

              return;
            }


            // طفل وخانته فاضية
            if (!value) {

              cell
                .setValue("غائب")
                .setHorizontalAlignment("center")
                .setFontWeight("bold")
                .setFontColor("#9c0006")
                .setBackground("#ffc7ce");

              return;
            }


            if (value === "+") {

              cell
                .setValue("حاضر")
                .setHorizontalAlignment("center")
                .setFontWeight("bold")
                .setFontColor("#222222")
                .setBackground("#ffffff");

            }

          }
        );

      }


      updateAttendancePercentages_(
        sheet,
        studentLastRow
      );

    }
  );

}

const CONSECUTIVE_ABSENCE_LIMIT = 3;

function updateConsecutiveAbsences_(sheet, studentLastRow) {
  const lastColumn = sheet.getLastColumn();

  if (studentLastRow < 2 || lastColumn < 3) return;

  const rowCount = studentLastRow - 1;

  const headers = sheet
    .getRange(1, 3, 1, lastColumn - 2)
    .getDisplayValues()[0];

  const codes = sheet
    .getRange(2, 1, rowCount, 1)
    .getDisplayValues();

  const attendance = sheet
    .getRange(2, 3, rowCount, lastColumn - 2)
    .getDisplayValues();

  // ترتيب أعمدة الحضور من أحدث تاريخ للأقدم
  const dateColumns = headers
    .map((header, index) => {
      const parts = header.trim().split("/");

      if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(header.trim())) {
        return null;
      }

      return {
        index: index,
        date: Date.UTC(
          Number(parts[2]),
          Number(parts[1]) - 1,
          Number(parts[0])
        )
      };
    })
    .filter(item => item !== null)
    .sort((a, b) => b.date - a.date);

  const weekMs = 7 * 24 * 60 * 60 * 1000;

  // بنجمع الأسامي ونكتبها دفعة واحدة بدل اسم اسم
  const warnRows = [];
  const normalRows = [];
  const nameRange = sheet.getRange(2, 2, rowCount, 1);
  const notes = nameRange.getNotes();

  codes.forEach((row, index) => {
    if (!isValidStudentCode_(row[0])) return;

    let consecutiveAbsences = 0;
    let previousDate = null;
    let started = false;

    for (const column of dateColumns) {
      const value = attendance[index][column.index].trim();

      // تجاهل الأسبوع الذي لم ينته تسجيله
      if (!started && value === "") continue;

      started = true;

      // التأكد أن الجمعات متتالية فعلاً
      if (
        previousDate !== null &&
        previousDate - column.date !== weekMs
      ) {
        break;
      }

      if (value === "غائب") {
        consecutiveAbsences++;
        previousDate = column.date;
      } else {
        break;
      }
    }

    const a1 = "B" + (index + 2);

    if (consecutiveAbsences >= CONSECUTIVE_ABSENCE_LIMIT) {
      warnRows.push(a1);
      notes[index][0] =
        "تنبيه: غياب " +
        consecutiveAbsences +
        " جمعات متتالية";
    } else {
      normalRows.push(a1);
      notes[index][0] = "";
    }
  });

  if (warnRows.length) {
    sheet.getRangeList(warnRows)
      .setBackground("#ffc7ce")
      .setFontColor("#9c0006")
      .setFontWeight("bold");
  }

  if (normalRows.length) {
    sheet.getRangeList(normalRows)
      .setBackground("#ffffff")
      .setFontColor("#222222")
      .setFontWeight("normal");
  }

  nameRange.setNotes(notes);
}

function updateAllAbsenceWarnings() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  Object.values(SHEET_MAP).forEach(sheetName => {
    const sheet = ss.getSheetByName(sheetName);

    if (!sheet) return;

    const studentLastRow = getStudentLastRow_(sheet);

    updateConsecutiveAbsences_(sheet, studentLastRow);
  });
}