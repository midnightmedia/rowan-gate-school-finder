/* Runs before anything is drawn. */
(function () {
  "use strict";
  // Never work inside someone else's page (stops click-jacking where the host can't send headers).
  if (window.top !== window.self) document.documentElement.hidden = true;
  const config = window.RG_CONFIG;
  if (config && config.url && config.key) document.documentElement.classList.add("online");
})();
