var STORAGE_KEY_COURSES = "manaframe_courses";
var STORAGE_KEY_LAST_SYNCED = "manaframe_last_synced_at";
var MANABA_HOME_URL_PATTERN = /^https:\/\/room\.chuo-u\.ac\.jp\/ct\/home/i;

var elements = {
  lastSyncedAt: document.getElementById("lastSyncedAt"),
  courseCount: document.getElementById("courseCount"),
  courseList: document.getElementById("courseList"),
  message: document.getElementById("message"),
  refreshButton: document.getElementById("refreshButton"),
  copyButton: document.getElementById("copyButton")
};

function setMessage(text, type) {
  elements.message.textContent = text || "";
  elements.message.className = "message" + (type ? " " + type : "");
}

function formatDateTime(isoString) {
  if (!isoString) {
    return "未同期";
  }

  var date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }

  return date.toLocaleString("ja-JP");
}

function renderCourses(courses, lastSyncedAt) {
  var list = Array.isArray(courses) ? courses : [];

  elements.lastSyncedAt.textContent = formatDateTime(lastSyncedAt);
  elements.courseCount.textContent = String(list.length);
  elements.courseList.innerHTML = "";

  if (!list.length) {
    var emptyItem = document.createElement("li");
    emptyItem.className = "empty-state";
    emptyItem.textContent = "授業がまだ取得されていません。manabaホーム画面で再取得してください。";
    elements.courseList.appendChild(emptyItem);
    return;
  }

  list.forEach(function (course) {
    var item = document.createElement("li");
    item.className = "course-item";

    var link = document.createElement("a");
    link.className = "course-link";
    link.href = course.url;
    link.target = "_blank";
    link.rel = "noreferrer noopener";
    link.textContent = course.title;

    var url = document.createElement("div");
    url.className = "course-url";
    url.textContent = course.url;

    item.appendChild(link);
    item.appendChild(url);
    elements.courseList.appendChild(item);
  });
}

function readStoredCourses() {
  return chrome.storage.local.get([STORAGE_KEY_COURSES, STORAGE_KEY_LAST_SYNCED]).then(function (result) {
    return {
      courses: result[STORAGE_KEY_COURSES] || [],
      lastSyncedAt: result[STORAGE_KEY_LAST_SYNCED] || ""
    };
  });
}

function getActiveTab() {
  return chrome.tabs.query({
    active: true,
    currentWindow: true
  }).then(function (tabs) {
    return tabs[0];
  });
}

function isManabaHomeTab(tab) {
  return Boolean(tab && typeof tab.url === "string" && MANABA_HOME_URL_PATTERN.test(tab.url));
}

function refreshCourses() {
  setMessage("", "");
  elements.refreshButton.disabled = true;

  return getActiveTab()
    .then(function (tab) {
      if (!isManabaHomeTab(tab)) {
        throw new Error("NOT_ON_MANABA_HOME");
      }

      return chrome.tabs.sendMessage(tab.id, {
        type: "REFRESH_COURSES"
      });
    })
    .then(function (response) {
      if (!response || !response.ok) {
        throw new Error("MESSAGE_FAILED");
      }

      renderCourses(response.courses, response.lastSyncedAt);

      if (!response.courses.length) {
        setMessage("授業が1件も取得できませんでした。manabaホーム画面の表示内容を確認してください。", "error");
        return;
      }

      setMessage("授業一覧を更新しました。", "success");
    })
    .catch(function (error) {
      if (error && error.message === "NOT_ON_MANABA_HOME") {
        setMessage("まずmanabaホーム画面を開いてください。", "error");
        return;
      }

      setMessage("再取得に失敗しました。manabaページを再読み込みしてから試してください。", "error");
    })
    .finally(function () {
      elements.refreshButton.disabled = false;
    });
}

function copyCoursesAsJson() {
  setMessage("", "");
  elements.copyButton.disabled = true;

  return readStoredCourses()
    .then(function (result) {
      if (!Array.isArray(result.courses)) {
        throw new Error("STORAGE_READ_FAILED");
      }

      return navigator.clipboard.writeText(JSON.stringify(result.courses, null, 2)).then(function () {
        setMessage("JSONをクリップボードにコピーしました。", "success");
      });
    })
    .catch(function () {
      setMessage("保存済みデータの読み込みまたはコピーに失敗しました。", "error");
    })
    .finally(function () {
      elements.copyButton.disabled = false;
    });
}

function initializePopup() {
  readStoredCourses()
    .then(function (result) {
      renderCourses(result.courses, result.lastSyncedAt);

      if (!result.courses.length) {
        setMessage("授業が1件も取得できていません。manabaホーム画面で再取得してください。", "error");
      }
    })
    .catch(function () {
      renderCourses([], "");
      setMessage("storageからデータを読み込めませんでした。", "error");
    });
}

elements.refreshButton.addEventListener("click", refreshCourses);
elements.copyButton.addEventListener("click", copyCoursesAsJson);

initializePopup();
