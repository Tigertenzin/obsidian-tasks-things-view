// Copies the built plugin into a vault:  npm run install-plugin -- /path/to/vault
// Defaults to ./test-vault. Only touches .obsidian/plugins/obsidian-tasks-things-view/.
import { copyFileSync, existsSync, mkdirSync } from 'fs';
import { join, resolve } from 'path';

const vault = resolve(process.argv[2] ?? 'test-vault');
if (!existsSync(join(vault, '.obsidian'))) {
    console.error(`${vault} does not look like a vault (no .obsidian folder).`);
    process.exit(1);
}
const target = join(vault, '.obsidian', 'plugins', 'obsidian-tasks-things-view');
mkdirSync(target, { recursive: true });
for (const f of ['main.js', 'manifest.json', 'styles.css']) {
    if (!existsSync(f)) {
        console.error(`Missing ${f}. Run "npm run build" first.`);
        process.exit(1);
    }
    copyFileSync(f, join(target, f));
}
console.log(`Installed into ${target}`);
console.log('In Obsidian: Settings → Community plugins → reload/enable "Tasks Things View".');
