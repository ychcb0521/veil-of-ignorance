import { legacyPreEntryStore } from './preEntryLegacyStore';

// Isolate v3 execution from v2 pages, which cannot interpret the zero-trade waiting rule.
export const {
  blob: preEntryV3AccountBlob,
  load: loadPreEntryLibraryV3,
  save: savePreEntryLibraryV3,
} = legacyPreEntryStore(3);
