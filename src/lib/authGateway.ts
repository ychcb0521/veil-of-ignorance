/** Keep the SDK's backend URL/storage key intact; route only auth HTTP traffic. */
export const AUTH_BACKEND_ORIGIN='https://elynuzxnvjzypjgzkemc.supabase.co';
export const INSTANT_CAMPAIGN_HEADER = 'x-veil-instant-campaign';
export const INSTANT_SNAPSHOT_SYNC = 'snapshot-sync';
// Only these two account reads use the production site's private rewrite.
// Do not extend the auth, order or snapshot routes to additional origins.
export function settingsReadGatewayUrl(target: URL, siteOrigin?: string): string | null {
  if (siteOrigin !== 'https://www.veilofignorance.tech' && siteOrigin !== 'https://veil-of-ignorance-ten.vercel.app') return null;
  if (target.origin !== AUTH_BACKEND_ORIGIN || target.pathname !== '/rest/v1/user_sim_state') return null;
  const query = target.searchParams;
  if (!query.get('user_id')?.match(/^eq\.[a-zA-Z0-9_-]+$/) || query.get('select') !== 'key,value,updated_at') return null;
  const filters = query.getAll('key');
  // The first filter excludes IDB rows. The second names the requested keys.
  const selected = filters.find(item => item.startsWith('in.(') && item.endsWith(')'));
  if (!selected) return null;
  const keys = selected.slice(4, -1).split(',').map(key => key.replace(/^"|"$/g, ''));
  // Match the complete versioned monitor read only. Never forward unrelated keys.
  const monitor = [2,10,11].includes(keys.length) && Array.from({length:keys.length},(_,i)=>
    'fish-instant-monitor-settings.v'+(i+1)).every(key=>keys.includes(key));
  const account = keys.includes('fish-account-settings.v1') && keys.includes('fish_notify_v1') && keys.includes('fish_mail_transport_v1');
  return monitor || account ? siteOrigin + '/instant-campaign-api' + target.search : null;
}
export function instantCampaignGatewayUrl(url: string, siteOrigin?: string): string | null {
  if (!siteOrigin) return null;
  const target = new URL(url), site = new URL(siteOrigin);
  if (!authGatewayUrl(target.origin + '/auth/v1/user', siteOrigin) || target.pathname !== '/rest/v1/user_sim_state') return null;
  return site.origin + '/instant-campaign-api' + target.search;
}
export function authGatewayUrl(url:string,siteOrigin?:string):string|null {
 if(!siteOrigin)return null;
 const target=new URL(url),site=new URL(siteOrigin);
 const hosted=site.hostname==='veil-of-ignorance-ten.vercel.app'||site.hostname.startsWith('veil-of-ignorance-')&&site.hostname.endsWith('.vercel.app');
 if(site.protocol!=='https:'||!hosted||target.origin!==AUTH_BACKEND_ORIGIN||!target.pathname.startsWith('/auth/v1/'))return null;
 return site.origin+'/auth-api'+target.pathname.slice('/auth/v1'.length)+target.search;
}
export function productionAuthOrigin():string|undefined {
 return import.meta.env.PROD&&typeof window!=='undefined'?window.location.origin:undefined;
}
