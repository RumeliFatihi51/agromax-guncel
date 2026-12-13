const operationalZone="Europe/Istanbul";
const parts=new Intl.DateTimeFormat("en-CA",{timeZone:operationalZone,year:"numeric",month:"2-digit",
  day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});

export function fieldClock(utc:string) {
  const slots=Object.fromEntries(parts.formatToParts(new Date(utc)).map(item=>[item.type,item.value]));
  return {date:slots.year+"-"+slots.month+"-"+slots.day,minute:Number(slots.hour)*60+Number(slots.minute),timeZone:operationalZone};
}
