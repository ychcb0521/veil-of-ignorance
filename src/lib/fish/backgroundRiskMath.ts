/** 所有数值按收盘时刻生成，不使用未来时刻拟合的分布参数。 */
export function interpolate(sorted:readonly number[], q:number):number {
  const i = (sorted.length-1)*q, j = Math.floor(i);
  return sorted[j] + (sorted[Math.ceil(i)] - sorted[j]) * (i-j);
}

/** 在各个有序观测的概率质量中点之间线性插值；两端保持端点值。 */
export function weightedQuantile(values:readonly {value:number;weight:number}[], q:number) {
  const items=values.slice().sort((a,b)=>a.value-b.value);
  let c=0, previous=0, value=items[0].value;
  for (const item of items) {
    const mid=c+item.weight/2;
    if (q<=mid) return mid===previous ? value : value+(item.value-value)*(q-previous)/(mid-previous);
    previous=mid; c+=item.weight; value=item.value;
  }
  return value;
}

export interface TailFit {u:number; n:number; k:number; xi:number|null; sigma:number|null}
export function fitTail(wicks:number[], threshold:number):TailFit {
  wicks.sort((a,b)=>a-b);
  const n=wicks.length, u=interpolate(wicks,threshold);
  let start=Math.floor((n-1)*threshold);
  while (start<n && wicks[start]<=u) start++;
  const k=n-start;
  if (n<288 || k<20) return {u,n,k,xi:null,sigma:null};
  let a0=0,a1=0;
  for (let i=start;i<n;i++) {
    const y=wicks[i]-u;
    a0+=y;
    a1+=y*(1-(i-start+1-0.35)/k);
  }
  a0/=k; a1/=k;
  const diff=a0-2*a1;
  const xi=diff>1e-6 ? Math.min(.85,Math.max(-.5,2-a0/diff)) : .85;
  const sigma=Math.max(1e-4,a0*(1-xi));
  return {u,n,k,xi,sigma};
}
export function gpdRisk(fit:TailFit|undefined, q:number):{var:number;es:number}|null {
  if (!fit || fit.xi===null || fit.sigma===null) return null;
  const {u,n,k,xi,sigma}=fit;
  const log=Math.log(n/k*(1-q));
  const value=u+(Math.abs(xi)<1e-4 ? -sigma*log : sigma/xi*Math.expm1(-xi*log));
  return {var:value,es:(value+sigma-xi*u)/(1-xi)};
}

export interface StatePoint {
  index:number; z:number[]; oiZ?:number; fundingZ?:number; close:number; atr:number;
  openTime:number; mae:number; mfe:number;
}
export interface Factor {mean:number[]; lower:Float64Array; variance:Float64Array; dimension:number}
export function covarianceFactor(rows:readonly StatePoint[], shrinkage:number, dimension:number):Factor {
  const n=rows.length;
  const mean=Array<number>(dimension).fill(0);
  const lower=new Float64Array(dimension*dimension), variance=new Float64Array(dimension);
  for (const {z} of rows) for (let j=0;j<dimension;j++) mean[j]+=z[j]/n;
  for (const {z} of rows) for (let j=0;j<dimension;j++) {
    const x=z[j]-mean[j];
    for (let k=0;k<=j;k++) lower[j*dimension+k]+=x*(z[k]-mean[k]);
  }
  // Σ 的下三角原位改写为 L，不形成逆矩阵。
  for (let j=0;j<dimension;j++) for (let k=0;k<=j;k++) {
    const offset=j*dimension+k;
    let v=lower[offset]/Math.max(1,n-1);
    if (j===k) variance[j]=v+=1e-6;
    else v*=1-shrinkage;
    for (let h=0;h<k;h++) v-=lower[j*dimension+h]*lower[k*dimension+h];
    lower[offset]=j===k?Math.sqrt(v):v/lower[k*dimension+k];
  }
  return {mean,lower,variance,dimension};
}

export function distanceSquared(a:number[], b:number[], factor:Factor, scratch=new Float64Array(6), limit=Infinity) {
  const {lower,dimension:d}=factor;
  let dist=0;
  for (let j=0;j<d;j++) {
    let x=a[j]-b[j];
    for (let k=0;k<j;k++) x-=lower[d*j+k]*scratch[k];
    const y=scratch[j]=x/lower[d*j+j];
    dist+=y*y;
    if (dist>limit) break;
  }
  return dist;
}

interface Node {
  point:StatePoint; left?:Node; right?:Node; axis:number;
}
function tree(points:StatePoint[], depth=0):Node|undefined {
  if (!points.length) return;
  // 只在一定存在的五维建索引。第六维参与精确距离，不影响剪枝的下界。
  const axis=depth%5;
  points.sort((a,b)=>a.z[axis]-b.z[axis]);
  const mid=points.length>>1;
  return {point:points[mid],axis,left:tree(points.slice(0,mid),depth+1),right:tree(points.slice(mid+1),depth+1)};
}

interface Match {point:StatePoint; d2:number}
const ordered=(a:Match,b:Match)=>a.d2-b.d2 || b.point.index-a.point.index;

/** 分块静态 k-d 树加增量尾部，固定内存。按正定二次型的坐标下界
 * d² >= (x_j-y_j)²/Σ_jj 安全剪枝。并列时优先较新样本。 */
export class NeighborIndex {
  private blocks:{root:Node;last:number}[]=[];
  private pending:StatePoint[]=[];
  private scratch=new Float64Array(6);
  push(point:StatePoint, min:number) {
    this.pending.push(point);
    if (this.pending.length>=512) {
      this.blocks.push({root:tree(this.pending)!,last:point.index});
      this.pending=[];
    }
    while (this.blocks.length && this.blocks[0].last<min) this.blocks.shift();
  }
  nearest(z:number[], factor:Factor, min:number, count:number, embargo:number) {
    const cutoff=factor.dimension===6?10.645:9.236;
    const matches:Match[]=[];
    const selected:Match[]=[];
    // 先检索 K 个最近点；如果去聚集后仍不够，扩大检索范围并重算。
    let limit=Math.max(2*count,64);
    for (;;) {
      let radius=cutoff;
      const consider=(point:StatePoint)=>{
        if (point.index<min || point.z.length<factor.dimension) return;
        const d2=distanceSquared(z,point.z,factor,this.scratch,radius);
        if (d2>radius) return;
        const item={point,d2};
        if (matches.length===limit && ordered(matches[0],item)<=0) return;
        // 大根堆，根节点为当前第 limit 名。
        if (matches.length<limit) {
          let i=matches.length;
          while (i>0) {
            const parent=(i-1)>>1;
            if (ordered(matches[parent],item)>=0) break;
            matches[i]=matches[parent]; i=parent;
          }
          matches[i]=item;
        } else {
          let i=0;
          while (i*2+1<limit) {
            let child=i*2+1;
            if (child+1<limit && ordered(matches[child],matches[child+1])<0) child++;
            if (ordered(item,matches[child])>=0) break;
            matches[i]=matches[child]; i=child;
          }
          matches[i]=item;
        }
        if (matches.length===limit) radius=matches[0].d2;
      };
      const visit=(node:Node)=>{
        const delta=z[node.axis]-node.point.z[node.axis];
        const near=delta<0?node.left:node.right, far=delta<0?node.right:node.left;
        if (near) visit(near);
        consider(node.point);
        if (far && delta*delta<=radius*factor.variance[node.axis]+1e-12) visit(far);
      };
      for (let i=this.pending.length-1;i>=0;i--) consider(this.pending[i]);
      for (let i=this.blocks.length-1;i>=0;i--) visit(this.blocks[i].root);
      matches.sort(ordered);
      for (const item of matches) {
        if (selected.every(m=>Math.abs(item.point.index-m.point.index)>=embargo)) selected.push(item);
        if (selected.length===count) return selected;
      }
      if (matches.length<limit) return selected;
      matches.length=0; selected.length=0; limit*=2;
    }
  }
}
