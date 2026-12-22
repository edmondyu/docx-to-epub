export interface FootnoteCollector {
  /** The XHTML to insert where the body refers to this note. */
  ref(noteId: string): string;
}
