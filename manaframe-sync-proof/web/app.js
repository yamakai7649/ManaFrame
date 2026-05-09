/**
 * app.js
 * ManaFrame Sync Proof の Webアプリ側スクリプト
 *
 * このファイルの役割:
 *   1. ユーザーがChrome拡張IDを入力する
 *   2. 同期ボタンを押すと chrome.runtime.sendMessage でChrome拡張を呼ぶ
 *   3. 拡張から返ってきた結果を画面に表示する
 *
 * なぜWebアプリ単体ではmanabaをfetchしないのか？
 * ─────────────────────────────────────────────────────────────────────────────
 * 理由1 — CORS (Cross-Origin Resource Sharing):
 *   このWebアプリは localhost で動いており、
 *   manaba (https://room.chuo-u.ac.jp/) は別オリジン。
 *   ブラウザの Same-Origin Policy により、
 *   スクリプトから別オリジンへの fetch は原則ブロックされる。
 *   manabaサーバー側がCORSヘッダを返さない限り、fetch は失敗する。
 *
 * 理由2 — Cookieへのアクセス:
 *   manabaのセッション情報はブラウザのCookie (httpOnly) に保存されているが、
 *   別ドメインのWebアプリのJavaScriptからは読み取れない。
 *   Chrome拡張は manifest.json の host_permissions によって
 *   指定ドメインへの credentials: "include" な fetch が可能になる。
 *
 * そのため、fetch の実処理をChrome拡張のService Workerに委譲し、
 * Webアプリはchromechrome.runtime.sendMessage() で結果だけを受け取る。
 * ─────────────────────────────────────────────────────────────────────────────
 */

document.addEventListener("DOMContentLoaded", function () {
  var syncBtn    = document.getElementById("sync-btn");
  var extIdInput = document.getElementById("extension-id");
  var statusDiv  = document.getElementById("status");
  var resultDiv  = document.getElementById("result");

  // ローカルストレージから前回入力したIDを復元する（利便性のため）
  var savedId = localStorage.getItem("manaframe_extension_id");
  if (savedId) extIdInput.value = savedId;

  // ── 同期ボタンのクリックハンドラ ────────────────────────────────────────

  syncBtn.addEventListener("click", function () {

    // chrome.runtime が存在するかチェックする。
    // chrome.runtime は以下がすべて満たされる場合のみ使える:
    //   - Chromeブラウザで開いている
    //   - 対象拡張がインストールされている
    //   - このページのURLが拡張の externally_connectable.matches に含まれている
    if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) {
      showStatus("error",
        "chrome.runtime が使えません。\n" +
        "以下を確認してください:\n" +
        "  ① このページを Google Chrome で開いているか\n" +
        "  ② ManaFrame Sync Proof 拡張がインストールされているか\n" +
        "  ③ このページのURL (http://localhost:...) が\n" +
        "     拡張の externally_connectable.matches に含まれているか\n" +
        "  ④ file:// ではなく http://localhost で開いているか"
      );
      return;
    }

    var extensionId = extIdInput.value.trim();
    if (!extensionId) {
      showStatus("error", "Chrome拡張IDを入力してください。");
      return;
    }

    // 入力値を保存しておく
    localStorage.setItem("manaframe_extension_id", extensionId);

    showStatus("loading", "同期中... Chrome拡張を呼び出しています...");
    resultDiv.hidden = true;

    /**
     * chrome.runtime.sendMessage(extensionId, message, callback)
     *
     * 外部WebアプリからChrome拡張のService Workerにメッセージを送る。
     * これが "externally_connectable" の機能を使った通信。
     *
     * 拡張側では chrome.runtime.onMessageExternal.addListener で受け取り、
     * callback に sendResponse した内容が response として届く。
     */
    chrome.runtime.sendMessage(
      extensionId,
      { type: "SYNC_MANABA_PROOF" },
      function (response) {

        // Chrome拡張との通信レベルのエラーを確認する
        // （拡張が見つからない・停止中・IDが間違い など）
        if (chrome.runtime.lastError) {
          showStatus("error",
            "Chrome拡張との通信に失敗しました:\n" +
            chrome.runtime.lastError.message + "\n\n" +
            "確認事項:\n" +
            "  - 拡張IDが正しいか (chrome://extensions で確認)\n" +
            "  - 拡張が「有効」になっているか\n" +
            "  - manifest.json の externally_connectable にこのURLが含まれているか"
          );
          return;
        }

        if (!response) {
          showStatus("error", "Chrome拡張からの応答がありませんでした。\n拡張のService Workerが動いているか確認してください。");
          return;
        }

        if (!response.ok) {
          showStatus("error", "同期エラー:\n" + response.error);
          return;
        }

        // 成功
        showStatus("success", "同期成功！ 結果を下に表示します。");
        renderResult(response.result);
      }
    );
  });

  // ── ステータス表示ヘルパー ───────────────────────────────────────────────

  function showStatus(type, message) {
    statusDiv.className = "status " + type;
    statusDiv.textContent = message;
  }

  // ── 結果レンダリング ─────────────────────────────────────────────────────

  function renderResult(r) {
    resultDiv.hidden = false;

    // コース一覧のHTMLを生成する
    var coursesHtml = r.courses.map(function (c) {
      var badges = "";
      if (c.hasUnreadNews)   badges += '<span class="badge badge-news">お知らせ</span>';
      if (c.hasUnsubmitted)  badges += '<span class="badge badge-assignment">未提出</span>';
      if (c.hasUnreadThread) badges += '<span class="badge badge-thread">スレッド</span>';
      return (
        '<li>' +
          '<span class="course-title">' + esc(c.title) + '</span>' +
          ' <span class="course-id">ID:' + esc(c.courseId) + '</span>' +
          (c.year    ? ' <span class="course-meta">' + esc(c.year) + '</span>' : '') +
          (c.teacher ? ' <span class="course-meta">' + esc(c.teacher) + '</span>' : '') +
          badges +
        '</li>'
      );
    }).join("");

    // guessedTypeCounts のHTMLを生成する
    var typeCountHtml = Object.entries(r.guessedTypeCounts)
      .sort(function (a, b) { return b[1] - a[1]; })
      .map(function (entry) {
        return (
          '<li class="type-count type-' + esc(entry[0]) + '">' +
            '<span class="type-label">' + esc(entry[0]) + '</span>' +
            '<span class="type-num">' + entry[1] + '件</span>' +
          '</li>'
        );
      }).join("");

    // リンク一覧のHTMLを生成する（最大100件表示）
    var linksToShow = r.firstCourseLinks.slice(0, 100);
    var linksHtml = linksToShow.map(function (link) {
      return (
        '<li class="link-item link-type-' + esc(link.guessedType) + '">' +
          '<span class="link-type">[' + esc(link.guessedType) + ']</span> ' +
          esc(link.text) +
        '</li>'
      );
    }).join("");
    if (r.firstCourseLinks.length > 100) {
      linksHtml += '<li class="link-item">... 他 ' + (r.firstCourseLinks.length - 100) + ' 件</li>';
    }

    resultDiv.innerHTML =
      '<h2>同期結果</h2>' +

      // manabaホーム
      '<section class="result-section">' +
        '<h3>manabaホーム</h3>' +
        '<p><strong>HTTPステータス:</strong> ' +
          '<span class="status-code status-' + (r.homeStatus === 200 ? 'ok' : 'ng') + '">' +
            r.homeStatus +
          '</span>' +
        '</p>' +
        '<p><strong>HTMLプレビュー (先頭500文字):</strong></p>' +
        '<pre class="code-preview">' + esc(r.homeHtmlPreview) + '</pre>' +
      '</section>' +

      // コース一覧
      '<section class="result-section">' +
        '<h3>コース一覧 <span class="count">' + r.courses.length + '件</span></h3>' +
        '<ul class="course-list">' + coursesHtml + '</ul>' +
      '</section>' +

      // 最初のコース
      '<section class="result-section">' +
        '<h3>最初のコース</h3>' +
        '<p><strong>タイトル:</strong> ' + esc(r.firstCourse.title) + '</p>' +
        '<p><strong>URL:</strong> <code>' + esc(r.firstCourse.url) + '</code></p>' +
        '<p><strong>HTTPステータス:</strong> ' +
          '<span class="status-code status-' + (r.firstCourseStatus === 200 ? 'ok' : 'ng') + '">' +
            r.firstCourseStatus +
          '</span>' +
        '</p>' +
        '<p><strong>HTMLプレビュー (先頭500文字):</strong></p>' +
        '<pre class="code-preview">' + esc(r.firstCourseHtmlPreview) + '</pre>' +
      '</section>' +

      // リンク種別集計
      '<section class="result-section">' +
        '<h3>リンク種別の集計</h3>' +
        '<ul class="type-count-list">' + typeCountHtml + '</ul>' +
      '</section>' +

      // リンク一覧
      '<section class="result-section">' +
        '<h3>コース内リンク一覧 <span class="count">' + r.firstCourseLinks.length + '件</span></h3>' +
        '<ul class="link-list">' + linksHtml + '</ul>' +
      '</section>';
  }

  // XSS対策: 文字列をHTMLエスケープする
  function esc(str) {
    if (str == null) return "";
    return String(str)
      .replace(/&/g,  "&amp;")
      .replace(/</g,  "&lt;")
      .replace(/>/g,  "&gt;")
      .replace(/"/g,  "&quot;")
      .replace(/'/g,  "&#039;");
  }
});
