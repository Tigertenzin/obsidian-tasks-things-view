// Builds a throwaway vault for screenshots: made-up tasks dated from today, plus the theme,
// snippets and appearance settings copied from a real vault (no notes are copied).
// usage: node make-vault.mjs <out dir> <repo> <vault to copy the look from>
import fs from "node:fs"; import path from "node:path";
const [,, out, repo, realVault] = process.argv;
const today = new Date(); today.setHours(12,0,0,0);
const d = (n) => { const t = new Date(today); t.setDate(t.getDate()+n); return t.toISOString().slice(0,10); };
const dow = (n) => { const t = new Date(today); t.setDate(t.getDate()+n); return t.toLocaleDateString("en-US",{weekday:"short"}); };
fs.rmSync(out, { recursive: true, force: true });
const w = (p, s) => { fs.mkdirSync(path.dirname(path.join(out,p)), {recursive:true}); fs.writeFileSync(path.join(out,p), s.trimStart()); };
const cp = (from, to) => fs.cpSync(from, path.join(out,to), {recursive:true});

w("Inbox.md", `


- [ ] Call the dentist to reschedule #task 📅 ${d(0)}
- [ ] Reply to Sam about the weekend #task ⏳ ${d(0)}
- [ ] Look into a new bike light #task
- [ ] Try that ramen place downtown #task #food
`);
w(`01 - Daily/${d(0)} ${dow(0)}.md`, `


## Tasks
- [ ] Pick up the dry cleaning #task ⏳ ${d(0)}
`);
w("02 - Projects/Website redesign.md", `


## Launch
- [ ] Write the about page #task #writing 🔺 📅 ${d(0)}
- [ ] Compress the hero images #task ⏳ ${d(0)}
- [/] Pick a font pairing #task #design 📅 ${d(1)}
- [ ] Set up the RSS feed #task 📅 ${d(3)}
- [ ] Ask a friend to proofread #task 🛫 ${d(5)} 📅 ${d(9)}
- [x] Buy the domain #task ✅ ${d(-2)}
- [x] Sketch the new layout #task #design ✅ ${d(-4)}

## Later
- [ ] Add a dark mode toggle #task 🔽
- [ ] Write a post about the redesign #task #writing
`);
w("02 - Projects/Garden.md", `


- [ ] Repot the monstera #task ⏫ 📅 ${d(-1)}
- [ ] Order seeds for spring #task 🔽 📅 ${d(24)}
- [ ] Build a compost bin #task #diy
- [x] Plant the garlic #task ✅ ${d(-6)}
`);
w("03 - Home/Chores.md", `


- [ ] Water the plants #task 🔁 every 3 days 📅 ${d(0)}
- [ ] Take out the recycling #task 🔁 every week 📅 ${d(2)}
- [ ] Renew the car registration #task ⏫ 📅 ${d(6)}
- [ ] Fix the squeaky door #task #diy
- [ ] Clean out the garage #task 🔽
- [x] Vacuum the stairs #task ✅ ${d(-1)}
- [x] Change the bed sheets #task ✅ ${d(-3)}
`);
w("03 - Home/Reading.md", `


- [ ] Return the library books #task 📅 ${d(4)}
- [ ] Finish The Left Hand of Darkness #task #books 📅 ${d(13)}
- [ ] Start a book club list #task #books
- [x] Finish Piranesi #task #books ✅ ${d(-5)}
`);
w("04 - Health/Running.md", `


- [ ] Sign up for the spring 10K #task ⏫ 📅 ${d(1)}
- [ ] Buy new running shoes #task 📅 ${d(8)}
- [x] Long run, 12 km #task ✅ ${d(-1)}
`);

// .obsidian: app settings, appearance, daily notes, plugins, theme, snippets
const ob = (p, o) => w(`.obsidian/${p}`, JSON.stringify(o, null, 2));
ob("app.json", { spellcheck: false, showViewHeader: true, alwaysUpdateLinks: true, promptDelete: false });
ob("daily-notes.json", { folder: "01 - Daily", format: "YYYY-MM-DD ddd" });
ob("core-plugins.json", { "file-explorer": true, "daily-notes": true, "command-palette": true, "editor-status": true });
const appearance = JSON.parse(fs.readFileSync(path.join(realVault, ".obsidian/appearance.json"), "utf8"));
ob("appearance.json", { ...appearance, theme: process.env.THEME || "obsidian",
  enabledCssSnippets: ["Colored Sidebar Items", "bold-italic-accent"] });
cp(path.join(realVault, ".obsidian/themes/Primary-new"), ".obsidian/themes/Primary-new");
for (const s of ["Colored Sidebar Items", "bold-italic-accent"])
  cp(path.join(realVault, `.obsidian/snippets/${s}.css`), `.obsidian/snippets/${s}.css`);
cp(path.join(repo, "test-vault/.obsidian/plugins/obsidian-tasks-plugin"), ".obsidian/plugins/obsidian-tasks-plugin");
cp(path.join(repo, "test-vault/.obsidian/plugins/obsidian-tasks-things-view"), ".obsidian/plugins/obsidian-tasks-things-view");
fs.rmSync(path.join(out, ".obsidian/plugins/obsidian-tasks-things-view/data.json"), { force: true });
ob("community-plugins.json", ["obsidian-tasks-plugin", "obsidian-tasks-things-view"]);
console.log("vault at", out, "today", d(0));
