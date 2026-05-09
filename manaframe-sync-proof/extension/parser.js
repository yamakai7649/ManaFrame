/**
 * parser.js
 * HTML解析系のユーティリティ関数をまとめたファイル。
 * background.js の先頭で importScripts('parser.js') として読み込む。
 *
 * 重要: このファイルは document や window.location.href に直接依存しない。
 *   content.js (表示中のDOMを操作するスクリプト) と異なり、
 *   Service Workerの中で動かすため window が存在しない。
 *   すべての関数は「外から渡された doc と baseUrl」を使う。
 *
 *   ❌ 悪い例: document.querySelector(...)
 *   ✅ 良い例: doc.querySelector(...)
 *
 *   ❌ 悪い例: new URL(href, window.location.href)
 *   ✅ 良い例: new URL(href, baseUrl)
 */

var DAY_LABELS = ["月", "火", "水", "木", "金", "土"];

// =============================================================================
// courseIdFromHref
// =============================================================================

/**
 * URLからmanabaのコースIDを抽出する。
 *
 * content.js では href が "course_12345" という相対URLの形だったが、
 * fetchしたHTMLでは "/ct/course_12345" や
 * "https://room.chuo-u.ac.jp/ct/course_12345" の形も混在する可能性がある。
 * そのため、文字列全体ではなく部分マッチで courseId を探す。
 *
 * 対応形式:
 *   - course_12345
 *   - /ct/course_12345
 *   - https://room.chuo-u.ac.jp/ct/course_12345
 *
 * @param {string} href
 * @returns {string|null} courseId (数字部分) or null
 */
function courseIdFromHref(href) {
  if (!href) return null;
  // "course_" の後に続く数字列をキャプチャする（前後の文字は問わない）
  var m = href.match(/course_(\d+)/);
  return m ? m[1] : null;
}

// =============================================================================
// statusFromContainer
// =============================================================================

/**
 * コースのコンテナ要素（カード・行など）内の画像srcを見て、
 * 未読・未提出・未読スレッドの状態を判定する。
 *
 * manabaはステータスをアイコン画像で表現しており、
 * 画像のsrc属性のファイル名でどのステータスかを識別できる。
 *
 * @param {Element} container
 * @returns {{ hasUnreadNews: boolean, hasUnsubmitted: boolean, hasUnreadThread: boolean }}
 */
function statusFromContainer(container) {
  return {
    hasUnreadNews:    !!container.querySelector('img[src*="icon_coursenews_on"]'),
    hasUnsubmitted:   !!container.querySelector('img[src*="coursedeadline-on"]'),
    hasUnreadThread:  !!container.querySelector('img[src*="coursethread_on"]'),
  };
}

// =============================================================================
// guessLinkType
// =============================================================================

/**
 * リンクのテキストとURLから、リンクの種類をざっくり推定する。
 * 本番では manaba の URL パターン（/ct/course_XXXXX_report など）を
 * より正確にマッチさせるが、今回は検証なのでキーワードベースで判定する。
 *
 * @param {string} text  リンクのテキスト
 * @param {string} href  リンクのURL
 * @returns {string} "assignment" | "material" | "announcement" | "discussion" |
 *                   "quiz" | "survey" | "attendance" | "unknown"
 */
function guessLinkType(text, href) {
  var combined = ((text || "") + " " + (href || "")).toLowerCase();

  if (/課題|レポート|assignment|report/.test(combined))          return "assignment";
  if (/教材|資料|コンテンツ|material|content/.test(combined))   return "material";
  if (/お知らせ|ニュース|news|announcement/.test(combined))       return "announcement";
  if (/掲示板|スレッド|thread|forum|discussion/.test(combined))  return "discussion";
  if (/小テスト|quiz|test/.test(combined))                        return "quiz";
  if (/アンケート|survey|questionnaire/.test(combined))           return "survey";
  if (/出席|attendance/.test(combined))                           return "attendance";

  return "unknown";
}

// =============================================================================
// extractCoursesFromTimetable
// =============================================================================

/**
 * 時間割表示形式のページからコース一覧を取得する。
 *
 * manabaホームの「時間割」タブ表示では、
 * #courselistweekly 内の table.stdlist に曜日×時限のグリッドがある。
 * 各セルに "td.course" クラスがあり、その中にリンクが含まれる。
 *
 * @param {Document} doc      DOMParserで作ったdocumentオブジェクト
 * @param {string}   baseUrl  相対URLを絶対URLに変換するためのベースURL
 * @param {string}   scrapedAt  スクレイピング日時のISO文字列
 * @returns {Array}
 */
function extractCoursesFromTimetable(doc, baseUrl, scrapedAt) {
  var courses = [];
  var table = doc.querySelector("#courselistweekly table.stdlist");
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

      var url;
      try {
        url = new URL(href, baseUrl).toString();
      } catch (_) {
        url = href;
      }

      courses.push(Object.assign({
        courseId: courseId,
        title:    title,
        url:      url,
        day:      DAY_LABELS[dayIndex] || null,
        period:   period,
        teacher:  null,
        year:     null,
        scrapedAt: scrapedAt,
      }, statusFromContainer(cell)));
    });
  });

  console.log("[ManaFrame parser] timetable: " + courses.length + " courses");
  return courses;
}

// =============================================================================
// extractCoursesFromThumbnail
// =============================================================================

/**
 * サムネイル/カード表示形式のページからコース一覧を取得する。
 *
 * manabaホームのサムネイル表示では "div.coursecard-c" クラスのカードが並ぶ。
 * 各カード内の "div.course-card-title a[href]" にコースのリンクがある。
 *
 * @param {Document} doc
 * @param {string}   baseUrl
 * @param {string}   scrapedAt
 * @returns {Array}
 */
function extractCoursesFromThumbnail(doc, baseUrl, scrapedAt) {
  var courses = [];
  var cards = Array.from(doc.querySelectorAll("div.coursecard-c"));

  cards.forEach(function (card) {
    var anchor = card.querySelector("div.course-card-title a[href]");
    if (!anchor) return;
    var href = anchor.getAttribute("href");
    var courseId = courseIdFromHref(href);
    if (!courseId) return;

    var title = anchor.textContent.trim();
    if (!title) return;

    var url;
    try {
      url = new URL(href, baseUrl).toString();
    } catch (_) {
      url = href;
    }

    var yearEl    = card.querySelector(".courseitemdetail-date");
    var year      = yearEl ? yearEl.textContent.trim().split(/\s/)[0] : null;
    var teacherEl = card.querySelector(".courseitemdetail:not(.courseitemdetail-date)");
    var teacher   = teacherEl ? teacherEl.textContent.trim() : null;

    courses.push(Object.assign({
      courseId: courseId,
      title:    title,
      url:      url,
      day:      null,
      period:   null,
      teacher:  teacher,
      year:     year,
      scrapedAt: scrapedAt,
    }, statusFromContainer(card)));
  });

  console.log("[ManaFrame parser] thumbnail: " + courses.length + " courses");
  return courses;
}

// =============================================================================
// extractCoursesFromList
// =============================================================================

/**
 * リスト表示形式のページからコース一覧を取得する。
 *
 * manabaホームのリスト表示では "tr.courselist-c" という行が並ぶ。
 * 各行の ".courselist-title a[href]" にコースリンクがある。
 *
 * @param {Document} doc
 * @param {string}   baseUrl
 * @param {string}   scrapedAt
 * @returns {Array}
 */
function extractCoursesFromList(doc, baseUrl, scrapedAt) {
  var courses = [];
  var rows = Array.from(doc.querySelectorAll("tr.courselist-c"));

  rows.forEach(function (row) {
    var anchor = row.querySelector(".courselist-title a[href]");
    if (!anchor) return;
    var href = anchor.getAttribute("href");
    var courseId = courseIdFromHref(href);
    if (!courseId) return;

    var title = anchor.textContent.trim();
    if (!title) return;

    var url;
    try {
      url = new URL(href, baseUrl).toString();
    } catch (_) {
      url = href;
    }

    var cells   = row.querySelectorAll("td");
    var year    = cells[1] ? cells[1].textContent.trim() : null;
    var teacher = cells[3] ? cells[3].textContent.trim() : null;

    courses.push(Object.assign({
      courseId: courseId,
      title:    title,
      url:      url,
      day:      null,
      period:   null,
      teacher:  teacher,
      year:     year,
      scrapedAt: scrapedAt,
    }, statusFromContainer(row)));
  });

  console.log("[ManaFrame parser] list: " + courses.length + " courses");
  return courses;
}

// =============================================================================
// extractCoursesGeneric
// =============================================================================

/**
 * 上記3形式のどれにも当てはまらない場合の汎用フォールバック。
 * ページ内のすべての a[href] を舐めて、course_XXXXX 形式のリンクを集める。
 *
 * @param {Document} doc
 * @param {string}   baseUrl
 * @param {string}   scrapedAt
 * @returns {Array}
 */
function extractCoursesGeneric(doc, baseUrl, scrapedAt) {
  var courses = [];
  var seenIds = new Set();

  Array.from(doc.querySelectorAll("a[href]")).forEach(function (anchor) {
    var href = anchor.getAttribute("href");
    var courseId = courseIdFromHref(href);
    if (!courseId || seenIds.has(courseId)) return;

    var title = anchor.textContent.trim();
    if (!title) return;

    seenIds.add(courseId);

    var url;
    try {
      url = new URL(href, baseUrl).toString();
    } catch (_) {
      url = href;
    }

    var container = anchor.closest("td") || anchor.closest("tr") || anchor.parentElement;
    courses.push(Object.assign({
      courseId:  courseId,
      title:     title,
      url:       url,
      day:       null,
      period:    null,
      teacher:   null,
      year:      null,
      scrapedAt: scrapedAt,
    }, statusFromContainer(container || anchor)));
  });

  console.log("[ManaFrame parser] generic: " + courses.length + " courses");
  return courses;
}

// =============================================================================
// extractCoursesFromDocument  (メイン関数)
// =============================================================================

/**
 * HTMLドキュメントからコース一覧を抽出するメイン関数。
 *
 * 優先順位:
 *   1. サムネイル + 時間割 + リストを合算（重複はcourseIdで排除）
 *   2. 何も取れなければ汎用フォールバック
 *
 * content.js と同じロジックだが、doc と baseUrl を引数で受け取る形に変更している。
 *
 * @param {Document} doc      DOMParserで生成したdocumentオブジェクト
 * @param {string}   baseUrl  fetchしたページのURL（相対URL解決に使う）
 * @returns {Array}
 */
function extractCoursesFromDocument(doc, baseUrl) {
  var scrapedAt = new Date().toISOString();

  var fromThumbnail = extractCoursesFromThumbnail(doc, baseUrl, scrapedAt);
  var fromTimetable = extractCoursesFromTimetable(doc, baseUrl, scrapedAt);
  var fromList      = extractCoursesFromList(doc, baseUrl, scrapedAt);

  var seenIds  = new Set();
  var combined = [];

  fromThumbnail.concat(fromTimetable).concat(fromList).forEach(function (c) {
    if (!seenIds.has(c.courseId)) {
      seenIds.add(c.courseId);
      combined.push(c);
    }
  });

  if (combined.length === 0) {
    console.log("[ManaFrame parser] 専用形式で0件 → 汎用フォールバックを試みます");
    return extractCoursesGeneric(doc, baseUrl, scrapedAt);
  }

  return combined;
}
