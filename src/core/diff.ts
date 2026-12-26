/** Comparaison ligne à ligne pour l'aperçu affiché dans le chat (le diff complet reste celui de VS Code). */
export interface DiffLine { t: '+' | '-' | ' ' | '@'; s: string; }
export interface Diff { added: number; removed: number; lines: DiffLine[]; truncated: boolean; }

const MAX_SHOWN = 80;
const MAX_CELLS = 4_000_000;

export function lineDiff(before: string | null, after: string | null): Diff {
    const split = (s: string | null) => s ? s.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : [];
    const a = split(before), b = split(after);
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) { start++; }
    let endA = a.length, endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    const x = a.slice(start, endA), y = b.slice(start, endB);
    const all: DiffLine[] = a.slice(Math.max(0, start - 2), start).map(s => ({ t: ' ', s }));

    if ((x.length + 1) * (y.length + 1) > MAX_CELLS) {
        x.forEach(s => all.push({ t: '-', s }));
        y.forEach(s => all.push({ t: '+', s }));
    } else {
        const w = y.length + 1;
        const lcs = new Uint32Array((x.length + 1) * w);
        for (let i = x.length - 1; i >= 0; i--) {
            for (let j = y.length - 1; j >= 0; j--) {
                lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
            }
        }
        let i = 0, j = 0;
        while (i < x.length || j < y.length) {
            if (i < x.length && j < y.length && x[i] === y[j]) { all.push({ t: ' ', s: x[i] }); i++; j++; }
            else if (i < x.length && (j >= y.length || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) { all.push({ t: '-', s: x[i++] }); }
            else { all.push({ t: '+', s: y[j++] }); }
        }
    }
    a.slice(endA, endA + 2).forEach(s => all.push({ t: ' ', s }));

    const added = all.filter(l => l.t === '+').length, removed = all.filter(l => l.t === '-').length;
    // Ne garde que les abords des changements.
    const lines: DiffLine[] = [];
    let last = -1;
    all.forEach((line, i) => {
        if (!all.slice(Math.max(0, i - 2), i + 3).some(l => l.t !== ' ')) { return; }
        if (last >= 0 && i > last + 1) { lines.push({ t: '@', s: '…' }); }
        lines.push({ t: line.t, s: line.s.slice(0, 300) });
        last = i;
    });
    return { added, removed, lines: lines.slice(0, MAX_SHOWN), truncated: lines.length > MAX_SHOWN };
}
