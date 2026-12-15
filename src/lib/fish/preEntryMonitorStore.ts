import { legacyPreEntryStore } from './preEntryLegacyStore';

// Separate account blob: an older frontend saving its quality study cannot erase this new library.
export const {
  blob: preEntryAccountBlob,
  load: loadPreEntryLibrary,
  save: savePreEntryLibrary,
} = legacyPreEntryStore(1);
