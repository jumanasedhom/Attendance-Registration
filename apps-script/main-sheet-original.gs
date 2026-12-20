const SHEET_MAP = {
  "3": "Grade 3 Attendance",
  "4": "Grade 4 Attendance",
  "5": "Grade 5 Attendance",
  "6": "Grade 6 Attendance"
};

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
      return respond_(registerAttendance_(params.code, params.date), callback);
    }

    if (action === "remove") {
      return respond_(removeAttendance_(params.code, params.date), callback);
    }

    return respond_({ success: false, message: "Unknown action" }, callback);
  } catch (error) {
    return respond_({ success: false, message: error.message }, callback);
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
    return { success: false, message: "الكود غير صحيح" };
  }

  const gradeNumber = code.charAt(0);
  const sheetName = SHEET_MAP[gradeNumber];
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);

  if (!sheet) {
    return { success: false, message: `${sheetName} does not exist` };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const studentLastRow = getStudentLastRow_(sheet);
    const studentRow = findStudentRowByCode_(sheet, code, studentLastRow);

    if (!studentRow) {
      return { success: false, message: "الكود غير موجود" };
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

    stylePresentCell_(cell);
    updateAttendancePercentages_(sheet, studentLastRow);

    return {
      success: true,
      alreadyRegistered: false,
      code,
      name: studentName,
      grade: `Grade ${gradeNumber}`,
      date: dateLabel
    };
  } finally {
    lock.releaseLock();
  }
}

// =========================
// REMOVE ATTENDANCE
// =========================
function removeAttendance_(code, dateString) {
  code = String(code || "").trim();
  if (!isValidStudentCode_(code)) {
    return { success: false, message: "الكود غير صحيح" };
  }

  const gradeNumber = code.charAt(0);
  const sheetName = SHEET_MAP[gradeNumber];
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);

  if (!sheet) {
    return { success: false, message: `${sheetName} does not exist` };
  }

  const studentLastRow = getStudentLastRow_(sheet);
  const studentRow = findStudentRowByCode_(sheet, code, studentLastRow);

  if (!studentRow) {
    return { success: false, message: "الكود غير موجود" };
  }

  const studentName = sheet.getRange(studentRow, 2).getDisplayValue().trim();
  const dateLabel = getDateLabel_(dateString);
  const dateColumn = findDateColumn_(sheet, dateLabel);

  if (!dateColumn) {
    return { success: false, message: "لا يوجد عمود حضور لهذا الأسبوع" };
  }

  const cell = sheet.getRange(studentRow, dateColumn);
  const currentValue = cell.getDisplayValue().trim();

  if (currentValue !== "حاضر" && currentValue !== "+") {
    return { success: false, message: `${studentName} غير مسجل حاضر` };
  }

  cell.clearContent()
    .setBackground("#ffffff")
    .setFontColor("#222222")
    .setFontWeight("normal")
    .setHorizontalAlignment("center");

  updateAttendancePercentages_(sheet, studentLastRow);

  return {
    success: true,
    code,
    name: studentName,
    grade: `Grade ${gradeNumber}`,
    date: dateLabel
  };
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
// FINALIZE WEEK ON FRIDAY NIGHT
// =========================
function finalizeCurrentWeek() {

  const spreadsheet =
    SpreadsheetApp.getActiveSpreadsheet();

  const dateLabel =
    getDateLabel_();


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

      if (studentLastRow < 2) {
        return;
      }


      let dateColumn =
        findDateColumn_(
          sheet,
          dateLabel
        );


      if (!dateColumn) {

        dateColumn =
          createDateColumn_(
            sheet,
            dateLabel
          );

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


      const values =
        sheet
          .getRange(
            2,
            dateColumn,
            studentLastRow - 1,
            1
          )
          .getDisplayValues()
          .flat();


      codes.forEach(
        (code, index) => {

          const row =
            index + 2;

          const cell =
            sheet.getRange(
              row,
              dateColumn
            );

          const value =
            String(
              values[index]
            ).trim();


          // لو الصف مش طفل حقيقي
          // متكتبش حاضر أو غائب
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


          // الطفل ما اتسجلش
          if (!value) {

            cell
              .setValue("غائب")
              .setHorizontalAlignment("center")
              .setFontWeight("bold")
              .setFontColor("#9c0006")
              .setBackground("#ffc7ce");

            return;
          }


          // تحويل + القديمة
          if (value === "+") {

            cell
              .setValue("حاضر")
              .setHorizontalAlignment("center")
              .setFontWeight("bold")
              .setFontColor("#222222")
              .setBackground("#ffffff");

            return;
          }


          if (value === "حاضر") {

            cell
              .setHorizontalAlignment("center")
              .setFontWeight("bold")
              .setFontColor("#222222")
              .setBackground("#ffffff");

          }


          if (value === "غائب") {

            cell
              .setHorizontalAlignment("center")
              .setFontWeight("bold")
              .setFontColor("#9c0006")
              .setBackground("#ffc7ce");

          }

        }
      );


      updateAttendancePercentages_(
        sheet,
        studentLastRow
      );

    }
  );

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
function isValidStudentCode_(value) {

  return /^[3456]\d{3}$/.test(
    String(value || "").trim()
  );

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

    const nameCell = sheet.getRange(index + 2, 2);

    if (consecutiveAbsences >= CONSECUTIVE_ABSENCE_LIMIT) {
      nameCell
        .setBackground("#ffc7ce")
        .setFontColor("#9c0006")
        .setFontWeight("bold")
        .setNote(
          "تنبيه: غياب " +
          consecutiveAbsences +
          " جمعات متتالية"
        );
    } else {
      nameCell
        .setBackground("#ffffff")
        .setFontColor("#222222")
        .setFontWeight("normal")
        .clearNote();
    }
  });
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