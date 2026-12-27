function listRules(permissions) {
  return Object.entries(permissions || {}).flatMap(([key, origins]) =>
    Object.entries(origins).flatMap(([origin, rules]) =>
      Object.entries(rules).map(([name, value]) => ({ key, origin, name, value }))));
}

function removeRule(permissions, { key, origin, name }) {
  const rules = permissions?.[key]?.[origin];
  if (!rules) return;
  delete rules[name];
  if (!Object.keys(rules).length) delete permissions[key][origin];
  if (!Object.keys(permissions[key]).length) delete permissions[key];
}

module.exports = { listRules, removeRule };
