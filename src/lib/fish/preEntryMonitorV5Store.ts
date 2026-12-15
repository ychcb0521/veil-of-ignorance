import { legacyPreEntryStore } from './preEntryLegacyStore';

// Isolate entry exclusions from v1/v2/v3/v4 pages; only the new library is written.
export const {
  blob: preEntryV5AccountBlob,
  load: loadPreEntryLibraryV5,
  save: savePreEntryLibraryV5,
} = legacyPreEntryStore(5);
