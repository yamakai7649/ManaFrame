/**
 * background.js
 * Chrome拡張のService Worker (Manifest V3)
 *
 * なぜChrome拡張が必要なのか？
 * ─────────────────────────────────────────────────────────────────────────────
 * 通常のWebアプリ (localhost で動く JavaScript) から
 * https://room.chuo-u.ac.jp/ へ fetch しようとすると、
 * ブラウザの Same-Origin Policy (同一オリジンポリシー) により
 * ブロックされる。
 *
 * さらに、manabaのセッションはブラウザのCookie (httpOnly属性付き) で
 * 管理されており、外部WebアプリのJavaScriptからは読み取れない。
 *
 * Chrome拡張は manifest.json の host_permissions に
 * "https://room.chuo-u.ac.jp/*" を指定することで、
 * CORS制限を超えてそのドメインへアクセスでき、
 * ブラウザに保存済みのCookieも fetch に含めることができる。
 * ─────────────────────────────────────────────────────────────────────────────
 */

// parser.js の関数群を読み込む。
// importScripts はService WorkerのClassicモード (type=module でない場合) で使える
// 同期的なスクリプト読み込み手段。
// これにより parser.js 内で定義した
// extractCoursesFromDocument / guessLinkType などがこのスコープで使えるようになる。
importScripts("parser.js");

var MANABA_HOME_URL = "https://room.chuo-u.ac.jp/ct/home";

// =============================================================================
// 外部WebアプリからのメッセージをListen
// =============================================================================

/**
 * chrome.runtime.onMessageExternal
 *
 * externally_connectable に列挙されたURLから送られた
 * chrome.runtime.sendMessage() を受け取るリスナー。
 *
 * 内部のコンテンツスクリプト等からの chrome.runtime.onMessage とは異なり、
 * 「外部Webアプリ → Chrome拡張」という通信専用のチャネル。
 */
chrome.runtime.onMessageExternal.addListener(function (message, sender, sendResponse) {
  console.log("[ManaFrame] onMessageExternal受信:", message, "from:", sender.url);

  if (!message || message.type !== "SYNC_MANABA_PROOF") {
    // 知らないメッセージタイプは無視する
    return false;
  }

  // 非同期で処理するため、先に return true を返す。
  // これをしないと sendResponse を後から呼んだときに
  // "The message channel closed before a response was received" エラーになる。
  syncManabaProof()
    .then(function (result) {
      console.log("[ManaFrame] 同期完了:", result);
      sendResponse({ ok: true, result: result });
    })
    .catch(function (err) {
      console.error("[ManaFrame] 同期エラー:", err);
      sendResponse({ ok: false, error: err.message || "Unknown error" });
    });

  return true; // ← 非同期レスポンスを可能にするために必須
});

// =============================================================================
// syncManabaProof
// =============================================================================

/**
 * manabaホームと最初の1コースをfetchしてHTML解析する。
 *
 * なぜPOSTしないのか？
 * ─────────────────────────────────────────────────────────────────────────────
 * 今回の目的は「情報を読む（Read-only）」だけ。
 * 課題提出・出席登録・アンケート回答などは
 * HTTPのPOSTメソッドで行われるため、
 * GETだけに限定することでそれらを誤って実行するリスクをゼロにする。
 * セキュリティ上の安全策として、この検証ではGETのみを使う。
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @returns {Promise<object>}
 */
async function syncManabaProof() {

  // ── Step 1: manabaホームをfetchする ───────────────────────────────────────

  /**
   * fetch(url, { credentials: "include" }) の意味:
   *
   * credentials: "include" を指定することで、ブラウザに保存済みの
   * Cookieをリクエストヘッダに含めて送る。
   * manabaはCookieベースのセッション認証を使っているため、
   * これを省略するとログイン画面が返る。
   *
   * "same-origin" (デフォルト) では異なるオリジンにCookieが送られないが、
   * "include" にすると host_permissions で許可した別オリジンにも送られる。
   * Chrome拡張の Service Worker だからこそ可能な設定。
   */
  console.log("[ManaFrame] Step 1: manabaホームをfetchします →", MANABA_HOME_URL);
  var homeResponse = await fetch(MANABA_HOME_URL, { credentials: "include" });
  var homeStatus   = homeResponse.status;
  console.log("[ManaFrame] homeStatus:", homeStatus);

  // HTMLテキストを取得する
  var homeHtml = await homeResponse.text();

  // 先頭500文字だけをプレビューとして保存する（デバッグ確認用）
  var homeHtmlPreview = homeHtml.slice(0, 500);

  // ── Step 2: ログイン画面かどうかを簡易チェック ───────────────────────────

  var looksLikeLogin = /login|ログイン|password|パスワード/i.test(homeHtml);
  if (looksLikeLogin) {
    throw new Error(
      "ログイン画面が返されました。\n" +
      "Chrome拡張の Service Worker はブラウザと同じCookieを使うため、" +
      "まずChromeでmanaba (https://room.chuo-u.ac.jp/ct/home) に" +
      "ログインしてからお試しください。\n" +
      "HTMLプレビュー: " + homeHtmlPreview
    );
  }

  // ── Step 3: DOMParserでHTML文字列をdocumentに変換する ───────────────────

  /**
   * DOMParserの意味:
   *
   * fetch で取得した homeHtml は単なる「文字列」。
   * そのままでは querySelector() などのDOM APIは使えない。
   * DOMParser().parseFromString() を呼ぶことで、
   * 文字列からメモリ上のdocumentオブジェクト（仮想DOM）を生成し、
   * querySelectorAll などでHTML要素を操作できるようになる。
   *
   * Service Worker内では window.document は存在しないが、
   * DOMParser自体はService Workerでも使える。
   */
  var homeDoc = new DOMParser().parseFromString(homeHtml, "text/html");

  // ── Step 4: コース一覧を抽出する ─────────────────────────────────────────

  // parser.js で定義した extractCoursesFromDocument を呼ぶ
  // baseUrl として MANABA_HOME_URL を渡し、相対URL → 絶対URLの変換に使わせる
  var courses = extractCoursesFromDocument(homeDoc, MANABA_HOME_URL);

  if (courses.length === 0) {
    throw new Error(
      "コース一覧を抽出できませんでした。\n" +
      "HTMLは取得できたものの、想定するDOM構造が見つかりませんでした。\n" +
      "manabaの表示形式が変わっているか、ホームURLが変更された可能性があります。\n" +
      "HTMLプレビュー: " + homeHtmlPreview
    );
  }

  console.log("[ManaFrame] " + courses.length + "件のコースを抽出しました");

  // ── Step 5: 最初の1コースだけをfetchする ─────────────────────────────────

  /**
   * なぜ最初の1コースだけ検証するのか？
   *
   * この検証MVPの目的は「技術的に成立するか確認すること」。
   * 全コースをfetchすると、多数のHTTPリクエストが発生し、
   * ・サーバーへの負荷
   * ・実行時間の長期化
   * ・エラー原因の特定の難しさ
   * が増える。
   * 「1コースでfetchとDOM解析が動く」ことが確認できれば、
   * 全コース対応は本番実装時に拡張するだけでよい。
   */
  var firstCourse = courses[0];
  console.log("[ManaFrame] Step 5: 最初のコースをfetchします →", firstCourse.url);

  var firstCourseResponse    = await fetch(firstCourse.url, { credentials: "include" });
  var firstCourseStatus      = firstCourseResponse.status;
  var firstCourseHtml        = await firstCourseResponse.text();
  var firstCourseHtmlPreview = firstCourseHtml.slice(0, 500);

  // ── Step 6: コースページのリンク一覧を抽出する ───────────────────────────

  var firstCourseDoc = new DOMParser().parseFromString(firstCourseHtml, "text/html");
  var allAnchors     = Array.from(firstCourseDoc.querySelectorAll("a[href]"));

  var firstCourseLinks = allAnchors
    .map(function (a) {
      var text    = a.textContent.trim();
      var hrefRaw = a.getAttribute("href");

      // 相対URLを絶対URLに変換する（ベースURLはコースページのURL）
      var href;
      try {
        href = new URL(hrefRaw, firstCourse.url).toString();
      } catch (_) {
        href = hrefRaw; // URL変換に失敗した場合はそのまま使う
      }

      // guessLinkType はparser.jsで定義した関数
      var guessedType = guessLinkType(text, href);

      return { text: text, href: href, guessedType: guessedType };
    })
    // テキストが空のリンク（アイコンだけのリンク等）は除外する
    .filter(function (link) { return link.text.length > 0; });

  // ── Step 7: guessedType ごとの件数を集計する ─────────────────────────────

  var guessedTypeCounts = {};
  firstCourseLinks.forEach(function (link) {
    guessedTypeCounts[link.guessedType] =
      (guessedTypeCounts[link.guessedType] || 0) + 1;
  });

  console.log("[ManaFrame] guessedTypeCounts:", guessedTypeCounts);

  // ── 結果を返す ────────────────────────────────────────────────────────────

  return {
    homeStatus:            homeStatus,
    homeHtmlPreview:       homeHtmlPreview,
    courses:               courses,
    firstCourse:           firstCourse,
    firstCourseStatus:     firstCourseStatus,
    firstCourseHtmlPreview: firstCourseHtmlPreview,
    firstCourseLinks:      firstCourseLinks,
    guessedTypeCounts:     guessedTypeCounts,
  };
}
