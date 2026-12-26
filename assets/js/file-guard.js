// 直接雙擊 HTML（file://）開啟時，瀏覽器會封鎖 ES 模組與 JSON 讀取，頁面無法載入資料。
// 這支「一般腳本」（非模組）在 file:// 下仍會執行，負責顯示明確說明，避免頁面永遠停在「載入中…」。
(function () {
  if (location.protocol !== "file:") return;
  document.addEventListener("DOMContentLoaded", function () {
    var main = document.getElementById("main") || document.body;
    var d = document.createElement("div");
    d.className = "notice err";
    d.setAttribute("role", "alert");
    d.textContent = "此網站需透過本機伺服器開啟：直接雙擊 HTML 檔時，瀏覽器會封鎖資料讀取，因此本頁不會顯示任何數據。" +
      "請在網站資料夾執行 serve.bat，再以瀏覽器開啟 http://127.0.0.1:8000/ 。";
    main.insertBefore(d, main.firstChild);
    var ld = document.querySelectorAll(".loading");
    for (var i = 0; i < ld.length; i++) ld[i].textContent = "未載入（請改用本機伺服器開啟）";
  });
})();
