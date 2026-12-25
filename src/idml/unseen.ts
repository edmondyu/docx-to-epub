/** Marks where InDesign counts a note or stands for an anchored object, which no reader sees. */
// eslint-disable-next-line no-control-regex -- InDesign's own control characters.
export const UNSEEN = /[\ufeff\ufffc\u00ad\u0000-\u0008\u000e-\u001f]/g;
