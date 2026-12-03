import { createElement, lazy, type ComponentType } from 'react';

let generation = 0;
export function retryFailedRoutes() { generation++; }

/** React.lazy retains a rejection. Replace only rejected route types on an explicit repair. */
export function retryableRoute<P extends object>(load: () => Promise<{default:ComponentType<P>}>) {
  let failed = false, seen = generation;
  const make = () => lazy(async () => {
    try { return await load(); } catch (error) { failed = true; throw error; }
  });
  let Page = make();
  return function Route(props: P) {
    if (failed && seen !== generation) { failed = false; seen = generation; Page = make(); }
    return createElement(Page as ComponentType<P>,props);
  };
}
