/** Turn notes into one message for a developer, grouped by page. */
import type { NoteItem } from './types';

export function noteLink(n: Pick<NoteItem, 'id' | 'pageUrl'>): string {
  return `${window.location.origin}${n.pageUrl}#note-${n.id}`;
}

export function groupByPage(notes: NoteItem[]): Array<{ pageUrl: string; pageTitle: string; notes: NoteItem[] }> {
  const groups = new Map<string, { pageUrl: string; pageTitle: string; notes: NoteItem[] }>();
  for (const n of [...notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const g = groups.get(n.pageUrl) ?? { pageUrl: n.pageUrl, pageTitle: n.pageTitle, notes: [] };
    g.notes.push(n);
    groups.set(n.pageUrl, g);
  }
  // Groups in the order of their oldest note.
  return [...groups.values()];
}

export function buildExport(notes: NoteItem[], format: 'md' | 'txt'): string {
  const groups = groupByPage(notes);
  const date = new Date().toLocaleString();
  const site = window.location.origin;
  const lines: string[] = [];
  if (format === 'md') {
    lines.push(`# Open notes — ${site}`, '', `${notes.length} note${notes.length === 1 ? '' : 's'} · exported ${date}`, '');
    for (const g of groups) {
      lines.push(`## ${g.pageTitle || g.pageUrl} — ${site}${g.pageUrl}`, '');
      g.notes.forEach((n, i) => {
        lines.push(`${i + 1}. ${n.text.replace(/\n/g, '\n   ')}`);
        lines.push(`   - Element: ${n.label ?? 'Whole page'}`);
        lines.push(`   - Viewport: ${n.viewportW}×${n.viewportH}`);
        lines.push(`   - Link: ${noteLink(n)}`);
      });
      lines.push('');
    }
  } else {
    lines.push(`OPEN NOTES — ${site}`, `${notes.length} note${notes.length === 1 ? '' : 's'} · exported ${date}`, '');
    for (const g of groups) {
      lines.push(`=== ${g.pageTitle || g.pageUrl} (${site}${g.pageUrl}) ===`, '');
      g.notes.forEach((n, i) => {
        lines.push(`${i + 1}) ${n.text}`);
        lines.push(`   Element:  ${n.label ?? 'Whole page'}`);
        lines.push(`   Viewport: ${n.viewportW}x${n.viewportH}`);
        lines.push(`   Link:     ${noteLink(n)}`);
        lines.push('');
      });
    }
  }
  return lines.join('\n').trimEnd() + '\n';
}

export function downloadText(filename: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
