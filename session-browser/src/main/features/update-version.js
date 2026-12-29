function isNewer(latest, current) {
  const parts = value => String(value).replace(/^v/, "").split(".").map(Number);
  const [a, b] = [parts(latest), parts(current)];
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}

module.exports = { isNewer };
