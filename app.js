// ==========================================
// GOOGLE APPS SCRIPT URL
// ==========================================

// الشيت الأساسي (الموقع المنشور)
const PRODUCTION_URL =
    "https://script.google.com/macros/s/AKfycbznubRIu9KdLvHykJ4UNmd3o273xWATgviW2t4RK33EV9TOXJuLTtlOzL-rljfVnzop/exec";

// نسخة من الشيت الأصلي، للتجربة على الجهاز من غير ما نلمس الشيت الأساسي
const TEST_URL =
    "https://script.google.com/macros/s/AKfycbzkblHUBccUDdwcUW8_S7fImxCyw65hGg1899l6kuAYBNt--9sIyG96AFdXS4nSPrbBbA/exec";

// الشيت الأساسي بيتكلم بس من الموقع المنشور الأصلي:
//   https://jumanasedhom.github.io/Attendance-Registration/
// أي مكان تاني (جهازك أو أي لينك تاني) بيكلم نسخة الشيت
const PRODUCTION_HOST = "jumanasedhom.github.io";
const PRODUCTION_PATH = "/Attendance-Registration";

const IS_TEST_MODE = !(
    location.protocol === "https:"
    &&
    location.hostname === PRODUCTION_HOST
    &&
    (
        location.pathname === PRODUCTION_PATH
        ||
        location.pathname.startsWith(PRODUCTION_PATH + "/")
    )
);

const APPS_SCRIPT_URL =
    IS_TEST_MODE
        ? TEST_URL
        : PRODUCTION_URL;

// لو الشيت مردّش في الوقت ده نعتبر الطلب فشل
// (الحضور بيفضل محفوظ على الموبايل ويتبعت تاني)
const REQUEST_TIMEOUT_MS = 15000;

// إنهاء الحضور بيكتب الغياب ويحسب النسب لكل الصفوف، فبياخد وقت أطول
const CLOSE_DAY_TIMEOUT_MS = 120000;

// كل قد إيه يحاول يرفع الحضور المستني
const RETRY_INTERVAL_MS = 20000;



// ==========================================
// LOCAL DATA
// ==========================================

function loadList(key) {

    try {

        const value = JSON.parse(localStorage.getItem(key));
        return Array.isArray(value) ? value : [];

    } catch (error) {

        return [];
    }
}


let students = loadList("students");

// كل الحضور اللي التطبيق يعرفه (من الشيت + اللي اتسجل على الموبايل)
let attendance = loadList("attendance");

// اللي اتعمل على الموبايل ولسه الشيت مأكدش إنه استلمه:
// تسجيل حضور، أو حذف حضور (action: "remove")
// لكل طفل في اليوم عملية واحدة بس، وهي آخر حاجة اتعملت
// مفيش حاجة بتتشال من هنا غير لما الشيت يرد إنه استلمها
let pendingAttendance = loadList("pendingAttendance");

let selectedGrade = "Grade 3";

// الأكواد اللي بتتبعت للشيت دلوقتي
const inFlight = new Set();



// ==========================================
// ELEMENTS
// ==========================================

const codeInput = document.getElementById("studentCode");
const nameSuggestions = document.getElementById("nameSuggestions");
const attendanceButton = document.getElementById("attendanceButton");
const removeAttendanceButton = document.getElementById("removeAttendanceButton");
const closeDayButton = document.getElementById("closeDayButton");
const message = document.getElementById("message");
const syncStatus = document.getElementById("syncStatus");

const todayGradeCounts = {
    "Grade 3": document.getElementById("todayGrade3Count"),
    "Grade 4": document.getElementById("todayGrade4Count"),
    "Grade 5": document.getElementById("todayGrade5Count"),
    "Grade 6": document.getElementById("todayGrade6Count")
};

const totalStudents = document.getElementById("totalStudents");
const presentStudents = document.getElementById("presentStudents");
const absentStudents = document.getElementById("absentStudents");
const gradeButtons = document.querySelectorAll(".grade-button");



// ==========================================
// DATE (آخر يوم جمعة)
// ==========================================

function getToday() {

    const now = new Date();
    const daysSinceFriday = (now.getDay() - 5 + 7) % 7;

    const friday = new Date(now);
    friday.setDate(now.getDate() - daysSinceFriday);

    const year = friday.getFullYear();
    const month = String(friday.getMonth() + 1).padStart(2, "0");
    const day = String(friday.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
}



// ==========================================
// GRADE
// ==========================================

function getGradeFromCode(code) {

    const grades = {
        "3": "Grade 3",
        "4": "Grade 4",
        "5": "Grade 5",
        "6": "Grade 6"
    };

    return grades[String(code).charAt(0)] || null;
}


function gradeOfRecord(record) {
    return record.grade || getGradeFromCode(record.code);
}


function sameRecord(a, b) {
    return String(a.code) === String(b.code) && a.date === b.date;
}


function isRemoval(record) {
    return record.action === "remove";
}



// ==========================================
// SAVE
// ==========================================

function saveLocalData() {

    localStorage.setItem("students", JSON.stringify(students));
    localStorage.setItem("attendance", JSON.stringify(attendance));
    localStorage.setItem("pendingAttendance", JSON.stringify(pendingAttendance));
}


// نطلب من المتصفح ميمسحش بيانات التطبيق لوحده
if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
}



// ==========================================
// JSONP REQUEST
// ==========================================

function jsonpRequest(params, timeoutMs = REQUEST_TIMEOUT_MS) {

    return new Promise((resolve, reject) => {

        if (!APPS_SCRIPT_URL) {

            reject(new Error("لينك نسخة الشيت لسه متحطش في TEST_URL"));
            return;
        }

        const callbackName =
            "__attendanceCallback_" + Date.now() + "_" + Math.floor(Math.random() * 100000);

        const script = document.createElement("script");
        const url = new URL(APPS_SCRIPT_URL);

        Object.entries(params).forEach(([key, value]) => {
            url.searchParams.set(key, value);
        });

        url.searchParams.set("callback", callbackName);

        const timeout = setTimeout(() => {

            cleanup();
            reject(new Error("Request timeout"));

        }, timeoutMs);

        function cleanup() {

            clearTimeout(timeout);

            // لو الرد وصل متأخر بعد الـ timeout ميعملش error
            window[callbackName] = function() {
                delete window[callbackName];
            };

            if (script.parentNode) {
                script.parentNode.removeChild(script);
            }
        }

        window[callbackName] = function(data) {

            cleanup();
            resolve(data || {});
        };

        script.onerror = function() {

            cleanup();
            reject(new Error("Network error"));
        };

        script.src = url.toString();
        document.head.appendChild(script);
    });
}



// ==========================================
// MESSAGES & STATUS
// ==========================================

// type: success | error | warning | info
function showMessage(lines, type = "info") {

    message.replaceChildren();

    const box = document.createElement("div");
    box.className = type;

    [].concat(lines).forEach((line, index) => {

        if (index > 0) {
            box.appendChild(document.createElement("br"));
        }

        box.appendChild(document.createTextNode(line));
    });

    message.appendChild(box);
}


function showError(text) {
    showMessage(text, "error");
}


function setSyncStatus(text, type = "") {

    syncStatus.textContent = text;
    syncStatus.className = "sync-status " + type;
}


let lastSyncOk = false;

function updateSyncStatus() {

    const count = pendingAttendance.length;

    if (count > 0) {

        setSyncStatus(
            `${count} حضور محفوظ على الموبايل ومستني يترفع`,
            "pending"
        );

    } else if (!navigator.onLine) {

        setSyncStatus("No internet connection", "offline");

    } else if (lastSyncOk) {

        setSyncStatus("Synced", "online");

    } else {

        setSyncStatus("بيحاول يتصل بالشيت...", "syncing");
    }
}


function clearInput() {

    codeInput.value = "";
    hideNameChoices();
    codeInput.focus();
}



// ==========================================
// DOWNLOAD SHEET DATA
// ==========================================

async function syncFromSheet() {

    const today = getToday();

    const response = await jsonpRequest({
        action: "snapshot",
        date: today
    });

    if (!response.success) {
        throw new Error(response.message || "snapshot failed");
    }

    students = response.students.map(student => ({
        code: String(student.code),
        name: student.name,
        grade: student.grade
    }));

    const sheetToday = response.students
        .filter(student => student.present)
        .map(student => ({
            code: String(student.code),
            name: student.name,
            grade: student.grade,
            date: today
        }));

    // نقرا الـ pending بعد ما الرد يوصل
    // عشان أي حضور اتسجل وإحنا مستنيين ميضيعش من العرض
    const attendanceMap = new Map();

    const pendingToday =
        pendingAttendance.filter(record => record.date === today);

    [
        ...sheetToday,
        ...pendingToday.filter(record => !isRemoval(record))
    ].forEach(record => {
        attendanceMap.set(String(record.code), record);
    });

    // اللي اتحذف على الموبايل ولسه الحذف موصلش الشيت
    pendingToday
        .filter(isRemoval)
        .forEach(record => attendanceMap.delete(String(record.code)));

    attendance = [
        ...attendance.filter(record => record.date !== today),
        ...attendanceMap.values()
    ];

    saveLocalData();
    refreshUI();
}



// ==========================================
// UPLOAD PENDING ATTENDANCE
// ==========================================

let syncPromise = null;
let syncAgain = false;

// مزامنة واحدة بس في نفس الوقت
// لو حد طلب مزامنة وهي شغالة، بتتعمل تاني بعد ما تخلص
function runSync() {

    if (syncPromise) {

        syncAgain = true;
        return syncPromise;
    }

    syncPromise = (async () => {

        try {

            do {

                syncAgain = false;
                await uploadPending();

                try {

                    await syncFromSheet();
                    lastSyncOk = true;

                } catch (error) {

                    console.error(error);
                    lastSyncOk = false;
                }

            } while (syncAgain);

        } finally {

            syncPromise = null;
            updateSyncStatus();
        }
    })();

    return syncPromise;
}


async function uploadPending() {

    // ناخد نسخة من القايمة، ونشيل من القايمة الأصلية
    // الحضور اللي اترفع بس (من غير ما نكتب فوق أي حاجة اتضافت في النص)
    const queue = pendingAttendance.slice();

    for (const record of queue) {

        if (!pendingAttendance.some(pending => sameRecord(pending, record))) {
            continue; // اتشال (اتحذف) وإحنا شغالين
        }

        const result = await uploadRecord(record);

        if (result.networkError) {
            return; // النت مش شغال، نحاول تاني بعدين
        }
    }
}


// بيبعت عملية واحدة للشيت (تسجيل أو حذف)
// بيرجع: { ok, alreadyRegistered } أو { networkError } أو { rejected, message } أو { permanentError, message } أو { skipped }
async function uploadRecord(record) {

    const key = String(record.code) + "|" + record.date;

    if (inFlight.has(key)) {
        return { skipped: true }; // بيترفع بالفعل من مكان تاني
    }

    inFlight.add(key);

    try {

        const response = await jsonpRequest({
            action: isRemoval(record) ? "remove" : "register",
            code: record.code,
            date: record.date,
            grade: record.grade || ""
        });

        if (!response.success) {

            // الشيت رفض نهائيًا (مثلًا الكود مش موجود): متحاولش تاني
            if (response.permanent) {

                pendingAttendance = pendingAttendance.filter(
                    pending => !(sameRecord(pending, record) && isRemoval(pending) === isRemoval(record))
                );

                if (!isRemoval(record)) {
                    attendance = attendance.filter(existing => !sameRecord(existing, record));
                }

                saveLocalData();
                refreshUI();
                updateSyncStatus();

                showError(`${record.name || record.code}: ${response.message || "الشيت رفض العملية"}`);

                return { permanentError: true, message: response.message };
            }

            // الشيت مشغول أو حصلت مشكلة مؤقتة: نسيبه ونحاول تاني
            console.error(response.message);
            return { rejected: true, message: response.message };
        }

        pendingAttendance = pendingAttendance.filter(
            pending => !(sameRecord(pending, record) && isRemoval(pending) === isRemoval(record))
        );
        saveLocalData();
        updateSyncStatus();

        return { ok: true, alreadyRegistered: !!response.alreadyRegistered };

    } catch (error) {

        console.error(error);
        return { networkError: true };

    } finally {

        inFlight.delete(key);
    }
}



// ==========================================
// FIND CHILD
// ==========================================

function normalizeSearchText(value) {

    return String(value || "")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();
}


function findChildFromInput() {

    const value = codeInput.value.trim();

    if (!value) {
        return { error: "اكتب الكود أو الاسم" };
    }

    // بالكود
    if (/^\d+$/.test(value)) {

        const child = students.find(child => String(child.code) === value);

        if (child) {
            return { child: child };
        }

        // أول مرة التطبيق يتفتح على الموبايل ومفيش نت:
        // نقبل أي كود صحيح ونسجله، والشيت هيتأكد منه لما النت يرجع
        if (students.length === 0 && /^[3456]\d{3}$/.test(value)) {

            return {
                child: {
                    code: value,
                    name: "كود " + value,
                    grade: getGradeFromCode(value)
                }
            };
        }

        return { error: "الكود غير موجود" };
    }

    // بالاسم: بيتسجل على طول بس لو الاسم مكتوب كامل ومطابق لطفل واحد
    const searchName = normalizeSearchText(value);

    const exactMatches = students.filter(
        child => normalizeSearchText(child.name) === searchName
    );

    if (exactMatches.length === 1) {
        return { child: exactMatches[0] };
    }

    // غير كده: نعرض الأطفال اللي ينفعوا، واللي بيسجل يختار بإيده
    const matches = findNameMatches(value);

    if (matches.length === 0) {
        return { error: "الاسم أو الكود غير موجود" };
    }

    return { choices: matches };
}


// كل الأطفال اللي اسمهم فيه الكلام اللي اتكتب
// اللي اسمه بيبدأ بيه الأول، وبعده اللي فيه كلمة بتبدأ بيه، وبعده الباقي
function findNameMatches(value) {

    const searchName = normalizeSearchText(value);

    if (!searchName) {
        return [];
    }

    const rank = name => {

        if (name.startsWith(searchName)) return 0;
        if (name.includes(" " + searchName)) return 1;
        return 2;
    };

    return students
        .map(child => ({ child, name: normalizeSearchText(child.name) }))
        .filter(item => item.name.includes(searchName))
        .sort((a, b) =>
            rank(a.name) - rank(b.name)
            ||
            a.child.name.localeCompare(b.child.name, "ar")
        )
        .map(item => item.child);
}



// ==========================================
// NAME CHOICES (قايمة الأطفال اللي بتظهر تحت الخانة)
// ==========================================

const MAX_NAME_CHOICES = 8;

const GRADE_LABELS = {
    "Grade 3": "الصف الثالث",
    "Grade 4": "الصف الرابع",
    "Grade 5": "الصف الخامس",
    "Grade 6": "الصف السادس"
};

function isPresentToday(child) {
    return attendance.some(record => sameRecord(record, { code: child.code, date: getToday() }));
}

function hideNameChoices() {

    nameSuggestions.hidden = true;
    nameSuggestions.replaceChildren();
}

// mode: "register" (الطفل اللي هيتختار يتسجل) أو "remove" (يتحذف حضوره)
function showNameChoices(children, mode) {

    nameSuggestions.replaceChildren();

    const header = document.createElement("div");
    header.className = "name-suggestions-header";

    if (children.length === 0) {

        header.textContent = "مفيش طفل بالاسم ده";
        nameSuggestions.appendChild(header);
        nameSuggestions.hidden = false;
        return;
    }

    header.textContent =
        mode === "remove"
            ? "اختار الطفل اللي عايز تحذف حضوره:"
            : "اختار الطفل:";

    nameSuggestions.appendChild(header);

    children.slice(0, MAX_NAME_CHOICES).forEach(child => {

        const present = isPresentToday(child);

        const item = document.createElement("button");
        item.type = "button";
        item.className = "name-choice";

        const name = document.createElement("span");
        name.className = "name-choice-name";
        name.textContent = child.name;

        const details = document.createElement("span");
        details.className = "name-choice-details";
        details.textContent =
            `كود ${child.code}` +
            (GRADE_LABELS[child.grade] ? ` · ${GRADE_LABELS[child.grade]}` : "");

        item.append(name, details);

        if (present) {

            const tag = document.createElement("span");
            tag.className = "name-choice-tag";
            tag.textContent = "حاضر";
            item.appendChild(tag);
        }

        // في الحذف، اللي مش حاضر ملوش لازمة يتختار
        if (mode === "remove" && !present) {
            item.disabled = true;
        }

        item.addEventListener("click", function() {

            hideNameChoices();

            if (mode === "remove") {
                removeAttendance(child);
            } else {
                registerAttendance(child);
            }
        });

        nameSuggestions.appendChild(item);
    });

    if (children.length > MAX_NAME_CHOICES) {

        const more = document.createElement("div");
        more.className = "name-suggestions-more";
        more.textContent =
            `و ${children.length - MAX_NAME_CHOICES} كمان، اكتب جزء أكبر من الاسم`;
        nameSuggestions.appendChild(more);
    }

    nameSuggestions.hidden = false;
}

// القايمة تظهر وهو بيكتب، بس بعد أول حرف من الاسم التاني (زي "يوسف ع")
function updateNameChoicesWhileTyping() {

    const value = codeInput.value.trim();

    if (!value || /^\d+$/.test(value) || !/\S\s+\S/.test(value)) {
        hideNameChoices();
        return;
    }

    showNameChoices(findNameMatches(value), "register");
}



// ==========================================
// REGISTER ATTENDANCE
// ==========================================

async function registerAttendance(chosenChild) {

    let student = chosenChild;

    if (!student) {

        const result = findChildFromInput();

        if (result.error) {

            showError(result.error);
            return;
        }

        if (result.choices) {

            message.replaceChildren();
            showNameChoices(result.choices, "register");
            return;
        }

        student = result.child;
    }

    const code = String(student.code);
    const today = getToday();

    const record = {
        code: code,
        name: student.name,
        grade: student.grade || getGradeFromCode(code),
        date: today
    };

    if (attendance.some(existing => sameRecord(existing, record))) {

        showError(`${student.name} - تم تسجيل الحضور بالفعل`);
        clearInput();
        return;
    }

    if (inFlight.has(code + "|" + today)) {

        showError("الطفل ده بيترفع على الشيت دلوقتي، استنى ثواني وجرب تاني");
        return;
    }

    // 1) نحفظ على الموبايل الأول، قبل أي حاجة
    // (لو كان في حذف مستني لنفس الطفل، التسجيل ياخد مكانه)
    attendance.push(record);
    pendingAttendance = pendingAttendance.filter(pending => !sameRecord(pending, record));
    pendingAttendance.push(record);
    saveLocalData();

    clearInput();
    refreshUI();
    updateSyncStatus();

    showMessage([student.name, "تم تسجيل الحضور"], "success");

    // 2) نحاول نرفعه على طول (من غير ما نوقف اللي بيسجل)
    const upload = await uploadRecord(record);

    const stillShowingThisChild =
        message.textContent.includes(student.name);

    if (upload.ok) {

        if (stillShowingThisChild) {

            showMessage(
                upload.alreadyRegistered
                    ? [student.name, "كان متسجل حاضر بالفعل"]
                    : [student.name, "تم تسجيل الحضور"],
                "success"
            );
        }

        lastSyncOk = true;
        updateSyncStatus();
        return;
    }

    if (upload.skipped || upload.permanentError) {
        return; // بيترفع دلوقتي، أو الشيت رفضه ورسالة الخطأ ظهرت
    }

    // 3) مترفعش: هو لسه محفوظ على الموبايل وهيترفع لوحده
    if (stillShowingThisChild) {

        // محفوظ على الموبايل وهيترفع لوحده أول ما النت يرجع
        showMessage([student.name, "تم تسجيل الحضور"], "warning");
    }

    updateSyncStatus();
}



// ==========================================
// REMOVE ATTENDANCE
// ==========================================

async function removeAttendance(chosenChild) {

    let student = chosenChild;

    if (!student) {

        const result = findChildFromInput();

        if (result.error) {

            showError(result.error);
            return;
        }

        if (result.choices) {

            message.replaceChildren();
            showNameChoices(result.choices, "remove");
            return;
        }

        student = result.child;
    }

    const code = String(student.code);
    const today = getToday();
    const target = { code: code, date: today };

    if (!attendance.some(record => sameRecord(record, target))) {

        showError(`${student.name} مش متسجل حاضر النهارده`);
        clearInput();
        return;
    }

    if (inFlight.has(code + "|" + today)) {

        showError("الحضور ده بيترفع دلوقتي، استنى ثواني وجرب تاني");
        return;
    }

    if (!confirm(`حذف حضور النهارده لـ ${student.name}؟`)) {
        return;
    }

    const pendingOp =
        pendingAttendance.find(record => sameRecord(record, target));

    // التسجيل لسه مترفعش على الشيت: نشيله من الموبايل وخلاص
    if (pendingOp && !isRemoval(pendingOp)) {

        pendingAttendance = pendingAttendance.filter(record => !sameRecord(record, target));
        attendance = attendance.filter(record => !sameRecord(record, target));
        saveLocalData();

        showMessage([student.name, "تم حذف الحضور"], "success");
        clearInput();
        refreshUI();
        updateSyncStatus();
        return;
    }

    // الحضور مترفع على الشيت: نحفظ الحذف على الموبايل الأول، وبعدين نبعته
    const removal = {
        code: code,
        name: student.name,
        grade: student.grade || getGradeFromCode(code),
        date: today,
        action: "remove"
    };

    pendingAttendance = pendingAttendance.filter(record => !sameRecord(record, target));
    pendingAttendance.push(removal);
    attendance = attendance.filter(record => !sameRecord(record, target));
    saveLocalData();

    clearInput();
    refreshUI();
    updateSyncStatus();

    showMessage([student.name, "تم حذف الحضور"], "success");

    const upload = await uploadRecord(removal);

    const stillShowingThisChild =
        message.textContent.includes(student.name);

    if (upload.ok) {

        if (stillShowingThisChild) {
            showMessage([student.name, "تم حذف الحضور"], "success");
        }

        lastSyncOk = true;
        updateSyncStatus();
        return;
    }

    if (upload.skipped || upload.permanentError) {
        return;
    }

    // مفيش نت: الحذف محفوظ على الموبايل وهيتنفذ لوحده
    if (stillShowingThisChild) {

        // محفوظ على الموبايل وهيتحذف من الشيت لوحده أول ما النت يرجع
        showMessage([student.name, "تم حذف الحضور"], "warning");
    }

    updateSyncStatus();
}



// ==========================================
// CLOSE DAY (أي حد مش حاضر يبقى غائب)
// ==========================================

async function closeDay() {

    const today = getToday();

    closeDayButton.disabled = true;
    showMessage("بيرفع الحضور المستني الأول...");

    try {

        await runSync();

        if (pendingAttendance.length > 0) {

            showError(
                `في ${pendingAttendance.length} حضور على الموبايل ده لسه مترفعش. ` +
                "لازم يترفعوا الأول، اتأكد إن النت شغال وجرب تاني"
            );
            return;
        }

        const [year, month, day] = today.split("-");

        const confirmed = confirm(
            `إنهاء حضور يوم ${Number(day)}/${Number(month)}/${year}؟\n\n` +
            "أي طفل مش متسجل حاضر هيتكتب غائب في الشيت.\n" +
            "(لو حد اتسجل بعد كده هيتحول لحاضر عادي)"
        );

        if (!confirmed) {

            message.replaceChildren();
            return;
        }

        showMessage("جاري تسجيل الغياب...");

        const response = await jsonpRequest({
            action: "closeDay",
            date: today
        }, CLOSE_DAY_TIMEOUT_MS);

        if (!response.success) {
            throw new Error(response.message || "حصلت مشكلة");
        }

        showMessage(
            [
                "تم إنهاء الحضور",
                `حاضر: ${response.presentCount ?? "-"}  |  غائب: ${response.absentCount ?? "-"}`
            ],
            "success"
        );

        runSync();

    } catch (error) {

        console.error(error);

        showError(
            error.message === "Request timeout" || error.message === "Network error"
                ? "إنهاء الحضور محتاج نت، جرب تاني"
                : error.message
        );

    } finally {

        closeDayButton.disabled = false;
    }
}



// ==========================================
// UI
// ==========================================

function displayAttendanceCount() {

    const today = getToday();
    const todayAttendance = attendance.filter(record => record.date === today);

    Object.entries(todayGradeCounts).forEach(([gradeName, element]) => {

        const codes = new Set(
            todayAttendance
                .filter(record => gradeOfRecord(record) === gradeName)
                .map(record => String(record.code))
        );

        element.textContent = codes.size;
    });
}


function displayGradeAttendance() {

    const today = getToday();

    const total = students.filter(student => student.grade === selectedGrade).length;

    const present = new Set(
        attendance
            .filter(record => record.date === today && gradeOfRecord(record) === selectedGrade)
            .map(record => String(record.code))
    ).size;

    totalStudents.textContent = total;
    presentStudents.textContent = present;
    absentStudents.textContent = Math.max(total - present, 0);
}


function refreshUI() {

    displayAttendanceCount();
    displayGradeAttendance();
}


gradeButtons.forEach(button => {

    button.addEventListener("click", function() {

        selectedGrade = button.dataset.grade;

        gradeButtons.forEach(btn => btn.classList.remove("active"));
        button.classList.add("active");

        displayGradeAttendance();
    });
});



// ==========================================
// EVENTS
// ==========================================

attendanceButton.addEventListener("click", () => registerAttendance());
removeAttendanceButton.addEventListener("click", () => removeAttendance());
codeInput.addEventListener("input", updateNameChoicesWhileTyping);
closeDayButton.addEventListener("click", closeDay);

codeInput.addEventListener("keydown", function(event) {

    if (event.key === "Enter") {
        registerAttendance();
    }
});

// النت رجع
window.addEventListener("online", runSync);

// النت قطع
window.addEventListener("offline", updateSyncStatus);

// التطبيق اتفتح تاني
document.addEventListener("visibilitychange", function() {

    if (!document.hidden) {
        runSync();
    }
});

// كل شوية نحاول نرفع الحضور المستني
setInterval(function() {

    if (pendingAttendance.length > 0) {
        runSync();
    }

}, RETRY_INTERVAL_MS);

// تحذير لو حد بيقفل الصفحة وفي حضور لسه مترفعش
window.addEventListener("beforeunload", function(event) {

    if (pendingAttendance.length > 0) {

        event.preventDefault();
        event.returnValue = "";
    }
});



// ==========================================
// START
// ==========================================

// نعرض المحفوظ على الموبايل على طول، وبعدين نحدّث من الشيت
refreshUI();
updateSyncStatus();
runSync();



// ==========================================
// INSTALL BANNER (تثبيت التطبيق على الشاشة الرئيسية)
// ==========================================
// بيظهر على الموبايل بس، ولو التطبيق مش متثبت
// "مش دلوقتي" بتخفيه لحد ما التطبيق يتفتح من جديد

const userAgent = navigator.userAgent || "";

const IS_IOS =
    /iPhone|iPad|iPod/i.test(userAgent)
    ||
    (/Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1);

const IS_ANDROID = /Android/i.test(userAgent);

function isInstalled() {

    return (
        (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)
        ||
        navigator.standalone === true
    );
}

let installPromptEvent = null;

// كلام عربي ومعاه أسامي أزرار بالإنجليزي، من غير ما الإنجليزي يتقطع أو يتلخبط
function setMixedText(element, parts) {

    element.replaceChildren(...parts.map(part => {

        if (typeof part === "string") {
            return document.createTextNode(part);
        }

        const english = document.createElement("bdi");
        english.className = "install-banner-en";
        english.textContent = part.en;
        return english;
    }));
}
let installBanner = null;

function hideInstallBanner(remember) {

    if (remember) {
        try { sessionStorage.setItem("installBannerDismissed", "1"); } catch (error) {}
    }

    if (installBanner) {
        installBanner.remove();
        installBanner = null;
    }
}

function showInstallBanner() {

    if (!(IS_IOS || IS_ANDROID) || isInstalled()) {
        return;
    }

    try {
        if (sessionStorage.getItem("installBannerDismissed")) {
            return;
        }
    } catch (error) {}

    hideInstallBanner(false);

    installBanner = document.createElement("div");
    installBanner.className = "install-banner";

    const title = document.createElement("strong");
    title.textContent = "ثبّت التطبيق على الشاشة الرئيسية";

    const text = document.createElement("div");
    text.className = "install-banner-text";

    const actions = document.createElement("div");
    actions.className = "install-banner-actions";

    if (IS_ANDROID && installPromptEvent) {

        const installButton = document.createElement("button");
        installButton.className = "install-banner-button";
        installButton.textContent = "تثبيت";

        installButton.addEventListener("click", async function() {

            const promptEvent = installPromptEvent;
            installPromptEvent = null;

            try {

                promptEvent.prompt();
                const choice = await promptEvent.userChoice;

                if (choice && choice.outcome === "accepted") {
                    hideInstallBanner(false);
                    return;
                }

            } catch (error) {
                console.error(error);
            }

            showInstallBanner();
        });

        actions.appendChild(installButton);

    } else if (IS_IOS) {

        setMixedText(text, [
            "اضغط زرار المشاركة ⬆️ تحت، وبعدين اختار ",
            { en: "Add to Home Screen" },
            " (إضافة إلى الشاشة الرئيسية)، وافتح التطبيق من الأيقونة دايمًا"
        ]);

    } else {

        setMixedText(text, [
            "من النقط التلاتة ⋮ فوق، اختار ",
            { en: "Add to Home screen" },
            " أو ",
            { en: "Install app" },
            "، وافتح التطبيق من الأيقونة دايمًا"
        ]);
    }

    const laterButton = document.createElement("button");
    laterButton.className = "install-banner-later";
    laterButton.textContent = "مش دلوقتي";
    laterButton.addEventListener("click", () => hideInstallBanner(true));

    actions.appendChild(laterButton);

    if (text.childNodes.length) {
        installBanner.append(title, text, actions);
    } else {
        installBanner.append(title, actions);
    }

    document.body.prepend(installBanner);
}

// كروم على أندرويد بيبعت ده لما التطبيق يبقى قابل للتثبيت
window.addEventListener("beforeinstallprompt", function(event) {

    event.preventDefault();
    installPromptEvent = event;
    showInstallBanner();
});

window.addEventListener("appinstalled", function() {

    installPromptEvent = null;
    hideInstallBanner(false);
});

showInstallBanner();



// ==========================================
// SERVICE WORKER
// ==========================================

if ("serviceWorker" in navigator) {

    window.addEventListener("load", function() {
        navigator.serviceWorker.register("./service-worker.js");
    });
}
