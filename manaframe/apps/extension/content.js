(function () {
  var STORAGE_KEY_COURSES = "manaframe_courses";
  var STORAGE_KEY_LAST_SYNCED = "manaframe_last_synced_at";

  function extractCourses() {
    var anchors = Array.from(document.querySelectorAll("a"));
    var seenUrls = new Set();
    var scrapedAt = new Date().toISOString();

    return anchors.reduce(function (courses, anchor) {
      var href = anchor.getAttribute("href");

      if (!href || href.indexOf("/ct/course_") === -1) {
        return courses;
      }

      var title = (anchor.textContent || "").trim();
      if (!title) {
        return courses;
      }

      var absoluteUrl;
      try {
        absoluteUrl = new URL(href, window.location.href).toString();
      } catch (error) {
        return courses;
      }

      if (seenUrls.has(absoluteUrl)) {
        return courses;
      }

      seenUrls.add(absoluteUrl);
      courses.push({
        title: title,
        url: absoluteUrl,
        scrapedAt: scrapedAt
      });

      return courses;
    }, []);
  }

  function persistCourses(courses) {
    var lastSyncedAt = new Date().toISOString();

    console.table(courses);

    return chrome.storage.local.set({
      manaframe_courses: courses,
      manaframe_last_synced_at: lastSyncedAt
    }).then(function () {
      return {
        courses: courses,
        lastSyncedAt: lastSyncedAt
      };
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
    if (!message || message.type !== "REFRESH_COURSES") {
      return;
    }

    scrapeAndStoreCourses()
      .then(function (result) {
        sendResponse({
          ok: true,
          courses: result.courses,
          lastSyncedAt: result.lastSyncedAt
        });
      })
      .catch(function (error) {
        console.error("ManaFrame: refresh failed.", error);
        sendResponse({
          ok: false,
          error: error && error.message ? error.message : "Unknown error"
        });
      });

    return true;
  });

  window.extractCourses = extractCourses;
})();
