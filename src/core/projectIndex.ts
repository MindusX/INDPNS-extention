/** Index incrémental du projet : exclusions, .gitignore, symboles, frameworks, recherche. Sans dépendance VS Code. */
import * as fs from 'fs';
import * as path from 'path';
import { isSensitivePath } from './security';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'out', 'target', 'vendor', '__pycache__',
    '.venv', 'venv', 'env', '.next', '.nuxt', 'coverage', '.cache', '.idea', '.vscode-test', '.pytest_cache']);
const BINARY = /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tar|7z|rar|exe|dll|so|dylib|bin|class|jar|wasm|woff2?|ttf|eot|mp3|mp4|mov|avi|sqlite|db|pyc|vsix|lock)$/i;
export const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES = 5000;

export interface FileInfo { path: string; size: number; mtime: number; symbols: string[]; imports: string[]; }

interface Rule { re: RegExp; negate: boolean; dirOnly: boolean; }

function globToRe(glob: string): string {
    let out = '';
    for (let i = 0; i < glob.length; i++) {
        const c = glob[i];
        if (c === '*' && glob[i + 1] === '*') {
            i++;
            if (glob[i + 1] === '/') { i++; out += '(?:.*/)?'; } else { out += '.*'; }
        } else if (c === '*') { out += '[^/]*'; }
        else if (c === '?') { out += '[^/]'; }
        else { out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&'); }
    }
    return out;
}

export function parseIgnore(text: string, prefix = ''): Rule[] {
    const rules: Rule[] = [];
    for (let line of text.split(/\r?\n/)) {
        line = line.trim();
        if (!line || line.startsWith('#')) { continue; }
        const negate = line.startsWith('!');
        if (negate) { line = line.slice(1); }
        const dirOnly = line.endsWith('/');
        line = line.replace(/\/+$/, '');
        const anchored = line.includes('/');
        line = line.replace(/^\//, '');
        rules.push({ re: new RegExp('^' + globToRe(prefix) + (anchored ? '' : '(?:.*/)?') + globToRe(line) + '$'), negate, dirOnly });
    }
    return rules;
}

export function isIgnored(rel: string, isDir: boolean, rules: Rule[]): boolean {
    let ignored = false;
    for (const r of rules) {
        if (r.dirOnly && !isDir) { continue; }
        if (r.re.test(rel)) { ignored = !r.negate; }
    }
    return ignored;
}

const SYMBOL_RES = [
    /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|def|fn|func|struct|trait)\s+([A-Za-z_]\w*)/gm,
    /^\s*(?:export\s+)?const\s+([A-Za-z_]\w*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_]\w*)\s*=>/gm,
    /^\s*(?:public|private|protected)\s+(?:static\s+)?(?:async\s+)?(?:function\s+)?(?:[\w<>[\]]+\s+)?([A-Za-z_]\w*)\s*\(/gm,
];
const IMPORT_RE = /(?:from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+)))/gm;

export function extractSymbols(text: string): string[] {
    const found = new Set<string>();
    for (const re of SYMBOL_RES) {
        for (const m of text.matchAll(re)) { found.add(m[1]); }
    }
    return [...found].slice(0, 60);
}
export function extractImports(text: string): string[] {
    return [...new Set([...text.matchAll(IMPORT_RE)].map(m => m[1] ?? m[2] ?? m[3] ?? m[4]).filter(Boolean))].slice(0, 40);
}

export class ProjectIndex {
    private files = new Map<string, FileInfo>();
    truncated = false;
    reads = 0;

    constructor(readonly root: string, private readonly extraExcludes: string[] = []) {}

    async refresh(signal?: AbortSignal): Promise<void> {
        const next = new Map<string, FileInfo>();
        this.truncated = false;
        const walk = async (dir: string, rules: Rule[]): Promise<void> => {
            if (signal?.aborted) { return; }
            let entries: fs.Dirent[];
            try { entries = await fs.promises.readdir(path.join(this.root, dir), { withFileTypes: true }); } catch { return; }
            if (entries.some(e => e.name === '.gitignore' && e.isFile())) {
                try {
                    const txt = await fs.promises.readFile(path.join(this.root, dir, '.gitignore'), 'utf8');
                    rules = rules.concat(parseIgnore(txt, dir ? dir + '/' : ''));
                } catch { /* ignoré */ }
            }
            entries.sort((a, b) => a.name.localeCompare(b.name));
            for (const e of entries) {
                const rel = dir ? `${dir}/${e.name}` : e.name;
                if (e.isSymbolicLink() || isIgnored(rel, e.isDirectory(), rules)) { continue; }
                if (e.isDirectory()) {
                    if (!SKIP_DIRS.has(e.name)) { await walk(rel, rules); }
                    continue;
                }
                if (!e.isFile() || BINARY.test(e.name) || isSensitivePath(rel)) { continue; }
                if (next.size >= MAX_FILES) { this.truncated = true; return; }
                try {
                    const st = await fs.promises.stat(path.join(this.root, rel));
                    if (st.size > MAX_FILE_BYTES) { continue; }
                    const old = this.files.get(rel);
                    if (old && old.mtime === st.mtimeMs && old.size === st.size) { next.set(rel, old); continue; }
                    const text = await fs.promises.readFile(path.join(this.root, rel), 'utf8');
                    this.reads++;
                    if (text.includes('\0')) { continue; }
                    next.set(rel, { path: rel, size: st.size, mtime: st.mtimeMs, symbols: extractSymbols(text), imports: extractImports(text) });
                } catch { /* fichier disparu */ }
            }
        };
        await walk('', parseIgnore(this.extraExcludes.join('\n')));
        this.files = next;
    }

    list(prefix = ''): FileInfo[] {
        const p = prefix.replace(/^\.?\/?/, '').replace(/\/$/, '');
        return [...this.files.values()].filter(f => !p || f.path === p || f.path.startsWith(p + '/'));
    }
    has(rel: string): boolean { return this.files.has(rel); }

    search(query: string, limit = 20): FileInfo[] {
        const terms = query.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(t => t.length > 2);
        return this.list().map(f => {
            let score = 0;
            const p = f.path.toLowerCase();
            for (const t of terms) {
                if (p.includes(t)) { score += 3; }
                for (const s of f.symbols) {
                    const l = s.toLowerCase();
                    if (l === t) { score += 6; } else if (l.includes(t)) { score += 2; }
                }
                if (f.imports.some(i => i.toLowerCase().includes(t))) { score += 1; }
            }
            return { f, score };
        }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map(x => x.f);
    }

    /** Frameworks déduits des manifestes, sans rien inventer. */
    async frameworks(): Promise<string[]> {
        const out = new Set<string>();
        const read = async (p: string) => { try { return await fs.promises.readFile(path.join(this.root, p), 'utf8'); } catch { return ''; } };
        const known: Record<string, string> = { react: 'React', next: 'Next.js', vue: 'Vue', '@angular/core': 'Angular', express: 'Express',
            '@nestjs/core': 'NestJS', svelte: 'Svelte', typescript: 'TypeScript', vite: 'Vite', tailwindcss: 'Tailwind',
            flask: 'Flask', django: 'Django', fastapi: 'FastAPI', sqlalchemy: 'SQLAlchemy', pytest: 'pytest', jest: 'Jest' };
        for (const f of this.list()) {
            const base = path.posix.basename(f.path);
            if (base === 'package.json') {
                try {
                    const j = JSON.parse(await read(f.path));
                    out.add('Node.js');
                    for (const d of Object.keys({ ...j.dependencies, ...j.devDependencies })) { if (known[d]) { out.add(known[d]); } }
                } catch { out.add('package.json illisible : ' + f.path); }
            } else if (base === 'requirements.txt') {
                out.add('Python');
                for (const l of (await read(f.path)).split(/\r?\n/)) {
                    const n = l.split(/[=<>\[~!; ]/)[0].toLowerCase();
                    if (known[n]) { out.add(known[n]); }
                }
            } else if (base === 'go.mod') { out.add('Go'); }
            else if (base === 'Cargo.toml') { out.add('Rust'); }
            else if (base === 'pom.xml' || base === 'build.gradle') { out.add('Java/JVM'); }
            else if (base === 'composer.json') { out.add('PHP'); }
        }
        return [...out];
    }

    async summary(maxChars: number): Promise<string> {
        const files = this.list().sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
        const head = `Frameworks: ${(await this.frameworks()).join(', ') || 'non détectés'}\nFichiers (${files.length}${this.truncated ? '+' : ''}):\n`;
        let out = head;
        for (const [i, f] of files.entries()) {
            if (out.length + f.path.length + 40 > maxChars) { out += `… ${files.length - i} autres (utiliser list_files ou search)\n`; break; }
            out += f.path + '\n';
        }
        return out.slice(0, maxChars);
    }
}
