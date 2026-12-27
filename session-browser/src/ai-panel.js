const $ = id => document.getElementById(id);
const add = (text, me) => { const d = Object.assign(document.createElement("div"), { className: me ? "msg me" : "msg", textContent: text }); $("log").append(d); d.scrollIntoView(); return d; };
const fill = s => { for (const id of ["provider", "model", "baseUrl"]) $(id).value = s[id]; $("enabled").checked = s.enabled; $("key").value = ""; $("key").placeholder = s.hasKey ? "Ключ сохранён" : "API-ключ"; };
ai.call("status").then(s => { fill(s); $("settings").hidden = s.enabled && s.hasKey; });
$("gear").onclick = () => { $("settings").hidden = !$("settings").hidden; };
$("close").onclick = () => ai.call("close");
const listChats = async () => {
  const chats = await ai.call("chats");
  $("chats").replaceChildren(new Option("История чатов…", ""), ...chats.map(c => new Option(c.title, c.id)));
};
const clearLog = () => { $("log").replaceChildren(); $("confirm").hidden = true; };
$("reset").onclick = () => { ai.call("reset"); clearLog(); listChats(); };
$("chats").onchange = async () => {
  if (!$("chats").value) return;
  const log = await ai.call("open", $("chats").value);
  clearLog(); for (const item of log) add(item.text, item.me);
};
$("remove").onclick = async () => { await ai.call("delete"); clearLog(); listChats(); };
listChats().catch(error => add(error.message));
$("settings").onsubmit = async e => {
  e.preventDefault();
  try {
    fill(await ai.call("save", Object.fromEntries([["enabled", $("enabled").checked], ...["provider", "key", "model", "baseUrl"].map(id => [id, $(id).value])])));
    $("settings").hidden = true;
  } catch (error) { add(error.message); }
};
let busy = false;
$("chat").onsubmit = async e => {
  e.preventDefault();
  const text = $("prompt").value.trim();
  if (!text || busy) return;
  busy = true; $("prompt").value = ""; add(text, true);
  const wait = add("…");
  try { wait.textContent = await ai.call("send", text); } catch (error) { wait.textContent = error.message; }
  busy = false; $("confirm").hidden = true; listChats();
};
ai.onConfirm(text => { $("confirm").querySelector("p").textContent = text; $("confirm").hidden = false; });
for (const [id, ok] of [["yes", true], ["no", false]]) $(id).onclick = () => { $("confirm").hidden = true; ai.call("answer", ok); };
