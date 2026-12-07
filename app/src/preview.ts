/**
 * Pull request previews (`npm run site -- --preview <n> --label "…"`): the app of a pull request served next to the
 * main site (…/logbuch/pr/<n>/). A preview keeps its own browser storage – recent logs, settings and the viewer's
 * remembered state live under their own names – so testing a pull request never changes the data of the real app,
 * and it registers no service worker. The build sets `LOGBUCH_PREVIEW`; the normal app has none.
 */
declare const LOGBUCH_PREVIEW: { id: string; label: string; url?: string } | undefined;

export const PREVIEW = typeof LOGBUCH_PREVIEW === 'object' && LOGBUCH_PREVIEW ? LOGBUCH_PREVIEW : null;

/** Prefix of every storage name of this build: '' for the app, `pr-3:` for the preview of pull request 3. */
export const STORAGE_NS = PREVIEW ? `pr-${PREVIEW.id}:` : '';

/** The page title, marked with the pull request in a preview (so its tab is not taken for the app). */
export const pageTitle = (title: string): string => (PREVIEW ? `PR #${PREVIEW.id} · ${title}` : title);
