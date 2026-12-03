// One outstanding wake at a time, even if the paired page is temporarily suspended.
self.onmessage = () => { setTimeout(() => self.postMessage('tick'), 2000); };
export {};
