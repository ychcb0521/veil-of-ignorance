import {expect,it} from 'vitest';
import {calendarBodies,pinnedBodies} from '../fish/pinnedReplay';

it('keeps January 2 calendars separate and opens the requested account first',()=>{
  const latest=[
    'recent-v1-20593c2ccb1c0eeb45ec05ca98623d0fc18bb6abebd96c2427c014ed74b84873',
    'recent-v1-957c1a362472e21d1acf243f4387d5866cd3a5d156bb30a2c31abe1a507fa2c4',
    'recent-v1-2d5438294f3cbe54768b636a16f44a957afcbbd695251a79c08eeff1b8097dbd',
  ];
  expect(pinnedBodies.slice(0,3)).toEqual(latest);
  for(const id of latest) expect(calendarBodies(id)).toEqual([id,...latest.filter(x=>x!==id)]);
  const prior=calendarBodies('recent-v1-ce4ecefbccd3ff67e611790e04ea94e9a104f4971725db673dd246c07b3bd3e6');
  expect(prior).toHaveLength(3);
  expect(prior.some(id=>latest.includes(id))).toBe(false);
  expect(calendarBodies('unknown')).toEqual([]);
});
