(function () {
  var pref = "light";
  try {
    var stored = localStorage.getItem("hostpanel-theme");
    if (stored === "dark" || stored === "system" || stored === "light") {
      pref = stored;
    }
  } catch (e) {}
  var resolved =
    pref === "dark"
      ? "dark"
      : pref === "system"
        ? window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light"
        : "light";
  var root = document.documentElement;
  root.classList.remove("dark", "light");
  root.classList.add(resolved);
  var bg = resolved === "dark" ? "#0E1110" : "#F2F4F2";
  root.style.backgroundColor = bg;
  if (location.pathname === "/") {
    var preload = document.createElement("link");
    preload.rel = "preload";
    preload.as = "image";
    preload.type = "image/webp";
    preload.href =
      resolved === "dark"
        ? "/assets/landing-hero-dark.webp"
        : "/assets/landing-hero-light.webp";
    preload.fetchPriority = "high";
    document.head.appendChild(preload);
  }
  var scheme = document.querySelector('meta[name="color-scheme"]');
  if (scheme) scheme.setAttribute("content", pref === "system" ? "light dark" : resolved);
  var tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.setAttribute("content", bg);
})();
