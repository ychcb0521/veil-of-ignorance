import { legacyPreEntryStore } from './preEntryLegacyStore';

// Isolate entry exclusions from v1/v2/v3 pages; only the new library is written.
export const {
  blob: preEntryV4AccountBlob,
  load: loadPreEntryLibraryV4,
  save: savePreEntryLibraryV4,
} = legacyPreEntryStore(4);
