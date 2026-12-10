import { deleteFishPreference, readFishPreferenceEntries, writeFishPreference } from './fishPreferencesDb';
const prefix=(owner:string)=>'live-only-record-v1:'+owner+':';
export const rememberLiveOnly=(owner:string,id:string,recordId:string)=>writeFishPreference(prefix(owner)+id,recordId);
export const forgetLiveOnly=(owner:string,id:string)=>deleteFishPreference(prefix(owner)+id);
export async function liveOnlyRecords(owner:string){
  return (await readFishPreferenceEntries<string>(prefix(owner))).map(([,id])=>id);
}
