/** Exécution de processus avec délai, annulation et sortie bornée. */
import { spawn, execFile } from 'child_process';

export interface RunResult { code: number | null; output: string; timedOut: boolean; cancelled: boolean; }

export function runShell(command: string, cwd: string, timeoutMs: number, signal?: AbortSignal, onData?: (s: string) => void): Promise<RunResult> {
    return new Promise(resolve => {
        if (signal?.aborted) { resolve({ code: null, output: '', timedOut: false, cancelled: true }); return; }
        const posix = process.platform !== 'win32';
        const child = spawn(command, { cwd, shell: true, detached: posix, windowsHide: true, env: { ...process.env, CI: '1' } });
        let output = '', timedOut = false, cancelled = false;
        const add = (d: Buffer) => {
            const s = d.toString('utf8');
            output = (output + s).slice(-20000);
            onData?.(s);
        };
        const kill = () => {
            if (!child.pid) { return; }
            try {
                if (posix) { process.kill(-child.pid, 'SIGKILL'); }
                else { execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => undefined); }
            } catch { /* déjà terminé */ }
        };
        const onAbort = () => { cancelled = true; kill(); };
        const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
        signal?.addEventListener('abort', onAbort);
        child.stdout?.on('data', add);
        child.stderr?.on('data', add);
        child.stdin?.end();
        const end = (code: number | null) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve({ code, output, timedOut, cancelled });
        };
        child.on('error', e => { output += e.message; end(null); });
        child.on('close', code => end(code));
    });
}

/** Git sans shell : les arguments ne sont jamais interprétés. */
export function git(cwd: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile('git', ['-c', 'core.quotepath=false', ...args], { cwd, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
            (err, stdout, stderr) => err ? reject(new Error(stderr.trim() || err.message)) : resolve(stdout));
    });
}
