const STATES = { progressing: "загружается", completed: "готово", cancelled: "отменено", interrupted: "прервано" };

function describeDownload({ name, received, total, state, paused }) {
  const percent = total > 0 ? ` ${Math.floor((received / total) * 100)}%` : "";
  const status = paused ? "пауза" : (STATES[state] || state);
  return `${name} — ${status}${state === "progressing" ? percent : ""}`;
}

module.exports = { describeDownload };
