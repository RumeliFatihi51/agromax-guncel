function lerp(a,b,f) { return a + (b-a)*f; }

// Render newly arrived packets over the observed polling interval. Never extrapolate
// beyond the last recorded sample or blend backward into a different run.
export function liveFlightClock() {
  let previousRows, arrival, start, end, duration, displayed;
  return (rows, now, enabled) => {
    if (!enabled || !rows.length) {
      previousRows=undefined;
      return null;
    }
    if (rows!==previousRows) {
      const next=rows.at(-1).t;
      const follows=previousRows && next>=end && rows[0].t===previousRows[0].t;
      duration=follows?Math.max(200,Math.min(800,now-arrival)):0;
      start=follows?Math.max(displayed,next-1.5):next;
      end=next;arrival=now;previousRows=rows;
    }
    displayed=duration?lerp(start,end,Math.min(1,Math.max(0,(now-arrival)/duration))):end;
    return displayed;
  };
}
function turn(a,b,f) { const arc=((b-a)%360+540)%360-180;return a+arc*f; }
export function sampleFlight(rows,time,limit=1.5) {
  if(!rows?.length)return null;
  if(time==null||time>=rows.at(-1).t)return rows.at(-1);
  if(time<=rows[0].t)return rows[0];
  let lo=0,hi=rows.length-1;
  while(hi-lo>1){
    const mid=(hi+lo)>>1;
    if(rows[mid].t<=time)lo=mid;else hi=mid;
  }
  const a=rows[lo],b=rows[hi];
  const range=b.t-a.t;
  if(!(range>0)||range>limit)return a;
  if(time===a.t)return a;
  const f=(time-a.t)/range;
  return {...a,t:time,
    lat:lerp(a.lat,b.lat,f),lon:lerp(a.lon,b.lon,f),
    relativeM:lerp(a.relativeM,b.relativeM,f),mslM:lerp(a.mslM,b.mslM,f),
    speedMps:lerp(a.speedMps,b.speedMps,f),yaw:turn(a.yaw,b.yaw,f),
    roll:turn(a.roll,b.roll,f),pitch:turn(a.pitch,b.pitch,f)};
}
