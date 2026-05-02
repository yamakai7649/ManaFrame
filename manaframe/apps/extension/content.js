(function () {
  var STORAGE_KEY_COURSES = "manaframe_courses";
  var STORAGE_KEY_LAST_SYNCED = "manaframe_last_synced_at";

  var DAY_LABELS = ["月", "火", "水", "木", "金", "土"];

  function courseIdFromHref(href) {
    var m = href && href.match(/^course_(\d+)$/);
    return m ? m[1] : null;
  }

  function statusFromContainer(container) {
    return {
      hasUnreadNews: !!container.querySelector('img[src*="icon_coursenews_on"]'),
      hasUnsubmitted: !!container.querySelector('img[src*="coursedeadline-on"]'),
      hasUnreadThread: !!container.querySelector('img[src*="coursethread_on"]'),
    };
  }

  function extractCoursesFromTimetable(scrapedAt) {
    var courses = [];
    var table = document.querySelector("#courselistweekly table.stdlist");
    if (!table) return courses;

    var rows = Array.from(table.querySelectorAll("tr"));
    rows.forEach(function (row) {
      var periodCell = row.querySelector("td.period");
      if (!periodCell) return;
      var period = periodCell.textContent.trim();

      var cells = Array.from(row.querySelectorAll("td.course"));
      cells.forEach(function (cell, dayIndex) {
        var anchor = cell.querySelector("a[href]");
        if (!anchor) return;
        var href = anchor.getAttribute("href");
        var courseId = courseIdFromHref(href);
        if (!courseId) return;

        var title = anchor.textContent.trim();
        if (!title) return;

        courses.push(Object.assign({
          courseId: courseId,
          title: title,
          url: new URL(href, window.location.href).toString(),
          day: DAY_LABELS[dayIndex] || null,
          period: period,
          teacher: null,
          year: null,
          scrapedAt: scrapedAt,
        }, statusFromContainer(cell)));
      });
    });

    return courses;
  }

  function extractCoursesFromList(scrapedAt) {
    var courses = [];
    var rows = Array.from(document.querySelectorAll("tr.courselist-c"));

    rows.forEach(function (row) {
      var titleAnchor = row.querySelector(".courselist-title a[href]");
      if (!titleAnchor) return;
      var href = titleAnchor.getAttribute("href");
      var courseId = courseIdFromHref(href);
      if (!courseId) return;

      var title = titleAnchor.textContent.trim();
      if (!title) return;

      var cells = row.querySelectorAll("td");
      var year = cells[1] ? cells[1].textContent.trim() : null;
      var teacher = cells[3] ? cells[3].textContent.trim() : null;

      courses.push(Object.assign({
        courseId: courseId,
        title: title,
        url: new URL(href, window.location.href).toString(),
        day: null,
        period: null,
        teacher: teacher,
        year: year,
        scrapedAt: scrapedAt,
      }, statusFromContainer(row)));
    });

    return courses;
  }

  function extractCoursesGeneric(scrapedAt) {
    var courses = [];
    var seenIds = new Set();

    Array.from(document.querySelectorAll("a[href]")).forEach(function (anchor) {
      var href = anchor.getAttribute("href");
      var courseId = courseIdFromHref(href);
      if (!courseId || seenIds.has(courseId)) return;
      var title = anchor.textContent.trim();
      if (!title) return;
      seenIds.add(courseId);
      var container = anchor.closest("td") || anchor.closest("tr") || anchor.parentElement;
      courses.push(Object.assign({
        courseId: courseId,
        title: title,
        url: new URL(href, window.location.href).toString(),
        day: null, period: null, teacher: null, year: null,
        scrapedAt: scrapedAt,
      }, statusFromContainer(container)));
    });

    return courses;
  }

  function extractCourses() {
    var scrapedAt = new Date().toISOString();
    var timetableCourses = extractCoursesFromTimetable(scrapedAt);
    var listCourses = extractCoursesFromList(scrapedAt);

    var seenIds = new Set(timetableCourses.map(function (c) { return c.courseId; }));
    var uniqueListCourses = listCourses.filter(function (c) { return !seenIds.has(c.courseId); });
    var combined = timetableCourses.concat(uniqueListCourses);

    if (combined.length === 0) {
      console.log("ManaFrame: timetable/list extractors found nothing, trying generic sweep");
      return extractCoursesGeneric(scrapedAt);
    }

    return combined;
  }

  function persistCourses(courses) {
    var lastSyncedAt = new Date().toISOString();

    console.log("ManaFrame: " + courses.length + " courses found");
    console.table(courses);
    return chrome.storage.local.set({
      manaframe_courses: courses,
      manaframe_last_synced_at: lastSyncedAt
    }).then(function () {
      return { courses: courses, lastSyncedAt: lastSyncedAt };
    });
  }

  function scrapeAndStoreCourses() {
    var courses = extractCourses();
    return persistCourses(courses);
  }

  scrapeAndStoreCourses().catch(function (error) {
    console.error("ManaFrame: failed to store courses.", error);
  });

  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message || message.type !== "REFRESH_COURSES") return;

    scrapeAndStoreCourses()
      .then(function (result) {
        sendResponse({ ok: true, courses: result.courses, lastSyncedAt: result.lastSyncedAt });
      })
      .catch(function (error) {
        console.error("ManaFrame: refresh failed.", error);
        sendResponse({ ok: false, error: error && error.message ? error.message : "Unknown error" });
      });

    return true;
  });

  window.extractCourses = extractCourses;
})();
