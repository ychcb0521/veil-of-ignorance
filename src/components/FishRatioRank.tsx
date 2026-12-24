import {BSS_DEF,DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF} from '@/lib/deepDig/features';
import {STRENGTH_ID,initialRanking} from '@/lib/fish/strengthDefinition';
import type {FishSniffRole} from '@/lib/fish/sniffRoles';

const choices=[['原版',DIRECTIONAL_TWO_ADX_DEF],['自制',TWO_ADX_RETURN_DEF],['BSS',BSS_DEF]] as const;
export function FishRatioRank({role,locked,full,onAdd}:{
  role:FishSniffRole;locked:boolean;full:boolean;onAdd:(role:FishSniffRole)=>void;
}){
  const cards=role.evidence?.cards??[];
  const conflict=cards.length>0&&role.evidence?.mode!=='and';
  return <div className="flex flex-wrap items-center gap-2 px-2 py-1.5 text-[11px]">
    <span className="font-medium">正负累积比排名</span>
    {choices.map(([name,source])=>{
      const add=()=>{
        const ranking=initialRanking();
        ranking.percentile.value='90';
        const strength={source,metric:source.id===BSS_DEF.id?'BSS':source.chartCore!,mode:'positiveRatio' as const,hours:'12',compareHours:'6',ranking};
        onAdd({...role,evidence:{mode:'and',cards:[...cards,{
          id:crypto.randomUUID(),enabled:true,featureId:STRENGTH_ID,
          pref:{time:{strength},statistic:'STRENGTH_PERCENTILE',direction:'>',threshold:'[90,]',constraints:[]},
        }]}});
      };
      return <button key={name} type="button" disabled={locked||full||conflict} onClick={add}
        className="rounded border px-2 py-1 hover:bg-muted disabled:opacity-50">+ {name}前10%</button>;
    })}
    <span className="text-muted-foreground">{conflict?'请先在趋势证据+ 将该角色设为全部满足。':full?'证据数量已达上限。':
      '原版或自制 ADX、BSS · 5 分钟原值 · 12 小时 · 信号时百分位 ≥ 90，含并列。添加到趋势证据+ 后可调。'}</span>
  </div>;
}
