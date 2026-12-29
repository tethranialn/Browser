(function attachTabBehavior(root, factory) {
  const behavior = factory();
  if (typeof module === "object" && module.exports) module.exports = behavior;
  else root.PSBTabBehavior = behavior;
})(typeof globalThis !== "undefined" ? globalThis : window, function createTabBehavior() {
  "use strict";

  function cleanPageTitle(value) {
    return String(value || "").trim().replace(/\s+/g, " ").slice(0, 80);
  }

  function fallbackTabTitle(url) {
    try { return new URL(String(url)).hostname.replace(/^www\./i, "").slice(0, 80); }
    catch { return ""; }
  }

  function updateAutomaticTabTitle(tab, groupType, title) {
    if (!tab || groupType !== "normal-browser" || tab.nameManuallySet) return false;
    const clean = cleanPageTitle(title);
    if (!clean || clean === "about:blank" || tab.name === clean) return false;
    tab.name = clean;
    return true;
  }

  function resolveTabColor(tab, account, group) {
    if (account?.color) return account.color;
    if (tab?.color && tab.color !== "#64748b") return tab.color;
    return group?.color || "#64748b";
  }

  function requiresTabDeletionConfirmation(group) {
    return group?.confirmTabDeletion !== false;
  }

  return {
    cleanPageTitle,
    fallbackTabTitle,
    updateAutomaticTabTitle,
    resolveTabColor,
    requiresTabDeletionConfirmation
  };
});
