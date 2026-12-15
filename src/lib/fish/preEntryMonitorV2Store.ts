import { legacyPreEntryStore } from './preEntryLegacyStore';

// Separate account blob: an older frontend saving its quality study cannot erase this new library.
export const {
  blob: preEntryV2AccountBlob,
  load: loadPreEntryLibraryV2,
  save: savePreEntryLibraryV2,
} = legacyPreEntryStore(2);
