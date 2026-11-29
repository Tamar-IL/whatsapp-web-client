export interface NoteItem {
  id: string;
  text: string;
  pageUrl: string;
  pageTitle: string;
  selector: string | null;
  textHint: string | null;
  label: string | null;
  viewportW: number;
  viewportH: number;
  status: 'open' | 'fixed';
  createdAt: string;
  updatedAt: string;
}

export interface NoteHistoryItem {
  id: string;
  action: 'created' | 'edited' | 'fixed' | 'reopened' | 'deleted';
  snapshot: Partial<NoteItem>;
  at: string;
}
