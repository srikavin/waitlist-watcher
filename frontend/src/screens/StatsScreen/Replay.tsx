import {fetchExportJson} from "../../util/useBucketStats";
import {SEMESTER_DATES_BY_ID} from "@/common/config";
import {useEffect, useMemo, useRef, useState} from "react";
import {ResponsiveContainer, Tooltip, Treemap} from "recharts";

type ReplayData = {
    keys: [string, string, string, number][];
    frames: [number, [number, number, number, number, number][]][];
};
type ReplaySection = {department:string; course:string; section:string; updates:string};

async function loadReplay(semester:string, signal:AbortSignal): Promise<ReplayData> {
    const [row] = await fetchExportJson<{replay:ReplaySection[]}>(
        `stats/replay/${semester}/replay-000000000000.json.gz`, signal
    );
    const keys: ReplayData["keys"] = [];
    const hours = new Map<number,ReplayData["frames"][number][1]>();
    for (const {department,course,section,updates} of row?.replay ?? []) {
        let peak = 0;
        for (const update of updates.split(";")) {
            const [hour,open,total,waiting,holdfile] = update.split(",").map(Number);
            peak = Math.max(peak,total);
            const changes = hours.get(hour) ?? [];
            changes.push([keys.length,open,total,waiting,holdfile]);
            hours.set(hour,changes);
        }
        keys.push([department,course,section,peak]);
    }
    return {keys,frames:Array.from(hours).sort(([a],[b])=>a-b)};
}

type Mode = "filled" | "pressure";
const date = new Intl.DateTimeFormat("en-US", {timeZone:"America/New_York", month:"short", day:"numeric", hour:"numeric"});
const shortDate = new Intl.DateTimeFormat("en-US", {timeZone:"America/New_York", month:"short", day:"numeric"});
const count = new Intl.NumberFormat("en-US");
const labels = ['Priority registration opens','First day of classes','Add/drop deadline'];
const campusDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'});

function heatColor(score:number) {
    const channel = (low:number,high:number)=>Math.round(low+(high-low)*score);
    return `rgb(${channel(226,127)}, ${channel(232,29)}, ${channel(240,29)})`;
}

function timeline({keys, frames}: ReplayData, path: string[]) {
    const groups = new Map<string, number>();
    const layout: {name:string, size:number}[] = [];
    const ids = keys.map(key => {
        if (!path.every((part,i) => key[i] === part)) return -1;
        const name = String(key[path.length]);
        if (!groups.has(name)) {
            groups.set(name,layout.length);
            layout.push({name,size:0});
        }
        const id = groups.get(name)!;
        layout[id].size += Math.max(1,key[3]);
        return id;
    });
    const empty = {total:0, filled:0, open:0, waiting:0, holdfile:0, pressure:0, full:0};
    const prior = keys.map(() => empty);
    const values = layout.map(() => empty);
    return frames.map(([hour,updates]) => {
        for (const [i,open,total,waiting,holdfile] of updates) {
            const id = ids[i];
            if (id < 0) continue;
            const next = {total, open, filled:Math.max(0,total-open), waiting, holdfile, pressure:Math.max(0,waiting-open), full:Number(total>0 && open===0)};
            const sum = {...values[id]};
            for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += next[k]-prior[i][k];
            values[id] = sum;
            prior[i] = next;
        }
        const totals = {...empty};
        for (const value of values) {
            for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += value[key];
        }
        const percent = totals.total ? 100 * totals.filled / totals.total : null;
        return {hour,values:values.slice(),layout,stats:{...totals,percent}};
    });
}

const counters = [
    ['percent','Seats filled'], ['filled','Occupied seats'], ['open','Open seats'],
    ['full','Full sections'], ['waiting','Waitlist entries'], ['holdfile','Holdfile entries'],
] as const;
type Metric = typeof counters[number][0];
type Frames = ReturnType<typeof timeline>;

function formatMetric(metric:Metric, value:number|null) {
    if (value===null) return '—';
    return metric==='percent' ? value.toFixed(1)+'%' : count.format(value);
}

function CounterTrend({frames,metric,index,milestones}: {
    frames:Frames, metric:Metric, index:number, milestones:{label:string, position:number}[]
}) {
    const trend = useMemo(()=>{
        const values = frames.map(f=>f.stats[metric]);
        const peak = Math.max(...values.map(v=>v??0));
        const x = (i:number)=>4+232*i/Math.max(1,frames.length-1);
        const y = (v:number)=>68-62*v/Math.max(1,peak);
        const line = values.map((v,i)=>v===null ? '' :
            (values[i-1]==null?'M':'L')+x(i).toFixed(2)+' '+y(v).toFixed(2)).join(' ');
        return {line,x,y,peak};
    },[frames,metric]);
    const current = frames[index].stats[metric];
    const x = trend.x(index);
    const day = (i:number)=>new Date(frames[i].hour*3600000).toLocaleDateString('en-US',
        {timeZone:'America/New_York',month:'short',day:'numeric'});
    return <>
        <div className="flex justify-between">
            <strong className="text-blue-700">{date.format(frames[index].hour*3600000)} ET</strong>
            <span>Peak {formatMetric(metric,trend.peak)}</span>
        </div>
        <svg viewBox="0 0 240 74" className="my-1 w-full" aria-hidden="true">
            <path d="M4 6H236 M4 37H236 M4 68H236" stroke="#e2e8f0"/>
            {milestones.map(({label,position})=>
                <path key={label} d={`M${trend.x(position)} 2V71`} stroke="#64748b"
                      strokeWidth="1.25" strokeLinecap="round" strokeDasharray="0.5 3"/>
            )}
            <path d={trend.line} fill="none" stroke="#94a3b8" strokeWidth="1.5"/>
            <path d={trend.line} fill="none" stroke="#2563eb" strokeWidth="2"
                  style={{clipPath:`inset(0 ${240-x}px 0 0)`}}/>
            <path d={`M${x} 2V71`} stroke="#2563eb" strokeDasharray="3 3"/>
            {current!==null && <circle cx={x} cy={trend.y(current)} r="3.5" fill="#2563eb" stroke="white"/>}
        </svg>
        <div className="flex justify-between"><span>{day(0)}</span><span>{day(frames.length-1)}</span></div>
    </>;
}

export function Replay({semester,mode}: {semester:string,mode:Mode}) {
    const [data,setData] = useState<ReplayData>();
    const [error,setError] = useState(false);
    const [path,setPath] = useState<string[]>([]);
    const [index,setIndex] = useState(0);
    const [active,setActive] = useState<Metric>();
    const [pinned,setPinned] = useState<Metric>();
    useEffect(()=>{
        function dismiss(event:KeyboardEvent) {
            if (event.key==='Escape') {
                setPinned(undefined);
                setActive(undefined);
            }
        }
        document.addEventListener('keydown',dismiss);
        return ()=>document.removeEventListener('keydown',dismiss);
    },[]);
    const [speed,setSpeed] = useState(1);
    const [sizeBy,setSizeBy] = useState('capacity');
    const [playing,setPlaying] = useState(true);
    useEffect(() => {
        const abort = new AbortController();
        loadReplay(semester,abort.signal).then(replay=>{
            if (abort.signal.aborted) return;
            if (!replay.frames?.length) setError(true);
            else setData(replay);
        })
            .catch(()=>{if(!abort.signal.aborted) setError(true)});
        return ()=>abort.abort();
    },[semester]);
    const frames = useMemo(()=>data ? timeline(data,path) : [],[data,path]);
    const courses = useMemo(()=>data && path.length ? Array.from(new Set(
        data.keys.filter(([dept])=>dept===path[0]).map(([,course])=>course)
    )) : [],[data,path]);
    const departments = useMemo(()=>Array.from(new Set(data?.keys.map(([dept])=>dept))),[data]);
    const last = frames.length-1;
    const track = useRef<HTMLDivElement>(null);
    const [trackWidth,setTrackWidth] = useState(0);
    useEffect(()=>{
        if (!track.current) return;
        const observer = new ResizeObserver(([entry])=>setTrackWidth(entry.contentRect.width));
        observer.observe(track.current);
        return ()=>observer.disconnect();
    },[data]);
    const milestones = useMemo(()=>{
        const days = frames.map(f=>campusDay.format(f.hour*3600000));
        const dates = SEMESTER_DATES_BY_ID[semester];
        return [dates.priority_registration, dates.first_day_of_classes, dates.add_drop_deadline].flatMap((day,i)=>day===null ? [] : [{
            label:labels[i],
            date:new Date(day).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'}),
            position:day<days[0] ? -1 : days.findIndex(d=>d>=day),
            exact:days.includes(day),
            event:i,
        }]).filter(m=>m.position>=0);
    },[frames,semester]);
    useEffect(()=>{
        if (!playing || last<1) return;
        const timer = setInterval(()=>setIndex(i=>Math.min(last,i+Math.max(1,Math.round(last/400))*speed)),100);
        return ()=>clearInterval(timer);
    },[last,playing,speed]);
    useEffect(()=>{if(index===last) setPlaying(false)},[index,last]);
    const frame = frames[index];
    if (!frame) return <div className="py-12 text-center">{error?'Replay unavailable':'Loading replay…'}</div>;
    const tiles = frame.layout.map((item,i)=>{
        const v=frame.values[i];
        const score = !v.total ? 0 : mode==='filled' ? v.filled/v.total : Math.sqrt(v.pressure/v.total/0.15);
        const t=Math.min(1,score);
        const size = sizeBy==='queue' ? v.waiting+v.holdfile
            : sizeBy==='fixed' ? item.size : Math.max(1,sizeBy==='capacity' ? v.total : v.filled);
        return {...item,...v, size, t, color:heatColor(t)};
    }).filter(tile=>tile.size>0);
    const stacked = milestones.some(m=>m.event===2) && milestones.some(m=>m.event===1);
    const progress = 100*index/Math.max(1,last);
    const stamp = (i:number)=>shortDate.format(frames[i].hour*3600000);
    return <div className="space-y-2 sm:space-y-3">
        {semester==='202605' && frames[0].hour*3600000 >= Date.UTC(2026,10,1) && <p className="text-sm text-slate-600">Only post-term snapshots were recorded for Summer 2026 (Nov 16–20).</p>}
        <div className="grid grid-cols-2 gap-2 sm:hidden">
            <select aria-label="Department" className="min-w-0 rounded-md border bg-white p-2 text-base"
                value={path[0]??''} onChange={e=>setPath(e.target.value?[e.target.value]:[])}>
                <option value="">All departments</option>
                {departments.map(d=><option key={d}>{d}</option>)}
            </select>
            <select aria-label="Course" className="min-w-0 rounded-md border bg-white p-2 text-base disabled:text-slate-400"
                disabled={!path.length} value={path[1]??''} onChange={e=>setPath(e.target.value?[path[0],e.target.value]:[path[0]])}>
                <option value="">All courses</option>
                {courses.map(c=><option key={c}>{c}</option>)}
            </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="hidden sm:block">{['All departments',...path].map((part,i)=><button key={i} className="mr-2 text-blue-600 disabled:text-slate-700" disabled={i===path.length} onClick={()=>setPath(path.slice(0,i))}>{i?' / ':''}{part}</button>)}</div>
            <label className="flex w-full items-center justify-between sm:w-auto sm:ml-auto text-slate-600">Tile size
                <select className="ml-2 rounded-md border border-slate-200 bg-white p-2 text-base sm:p-1.5 sm:text-sm" value={sizeBy} onChange={e=>setSizeBy(e.target.value)}>
                    <option value="capacity">Current capacity</option>
                    <option value="filled">Filled seats</option>
                    <option value="queue">Waitlist + holdfile</option>
                    <option value="fixed">Peak capacity (fixed)</option>
                </select>
            </label>
        </div>
        <dl className="grid grid-cols-3 gap-y-1 rounded-lg bg-slate-50 p-2 tabular-nums sm:grid-cols-6 sm:p-3">
                {counters.map(([metric,label],i)=><div key={metric}
                    onMouseEnter={()=>setActive(metric)} onMouseLeave={()=>setActive(undefined)}
                    className={`relative min-h-[44px] rounded text-center hover:bg-blue-50 ${pinned===metric?'bg-blue-50 ring-1 ring-blue-300':''}`}>
                    <dt className="text-[11px] sm:text-xs text-slate-500">
                        <button type="button" aria-pressed={pinned===metric}
                            className="after:absolute after:inset-0 after:rounded focus-visible:after:ring-2 focus-visible:after:ring-blue-500"
                            onFocus={()=>setActive(metric)} onBlur={()=>setActive(undefined)}
                            onClick={()=>{
                                setActive(undefined);
                                setPinned(pinned===metric ? undefined : metric);
                            }}>{label}</button>
                    </dt>
                    <dd className="font-semibold text-slate-900">
                        {formatMetric(metric,frame.stats[metric])}
                        {(pinned??active)===metric && <div role="tooltip" className={`pointer-events-none absolute bottom-full z-30 mb-2 w-64 max-w-[75vw] rounded-xl border border-slate-200 bg-white p-3 text-xs font-normal text-slate-500 shadow-lg
                            ${i>=3?'max-sm:mb-14':''} ${i%3===0?'left-0':i%3===2?'right-0':'left-1/2 -translate-x-1/2'}`}>
                            <CounterTrend frames={frames} metric={metric} index={index} milestones={milestones}/>
                        </div>}
                    </dd>
                </div>)}
        </dl>
        <div className="h-[clamp(230px,36svh,330px)] sm:h-[380px]">
        {tiles.length===0 ? <div className="flex h-full items-center justify-center text-sm text-slate-500">
            No waitlist or holdfile entries at this time.
        </div> : <ResponsiveContainer width="100%" height="100%">
            <Treemap key={path.join("/") + sizeBy} data={tiles} dataKey="size" isAnimationActive={false}
                content={<Tile canDrill={path.length<2} onSelect={(name:string)=>setPath([...path,name])}/>}>
                <Tooltip content={({payload})=>{
                    const v=payload?.[0]?.payload;
                    return v?<div className="rounded-lg bg-white p-3 text-sm shadow-lg"><b>{v.name}</b><br/>{v.filled} / {v.total} seats filled<br/>{v.waiting} waitlist entries<br/>{v.holdfile} holdfile entries</div>:null;
                }}/>
            </Treemap>
        </ResponsiveContainer>}
        </div>
        <div className="relative flex flex-wrap items-center justify-between gap-3">
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-2 text-xs text-slate-500">
                0% <span className="h-2 w-20 rounded-full bg-gradient-to-r from-slate-200 to-red-900"/>
                {mode==='filled'?'100% filled':'15%+ pressure'}
            </div>
            <button type="button" className="inline-flex w-24 items-center justify-center gap-2 rounded-md bg-blue-600 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                    onClick={()=>{if(index===last)setIndex(0);setPlaying(!playing)}}>
                <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                    {playing ? <>
                        <rect x="3" y="2" width="3.5" height="12" rx="1"/>
                        <rect x="9.5" y="2" width="3.5" height="12" rx="1"/>
                    </> : index===last ?
                        <path d="M2 3v4h4M2 7a6 6 0 1 1 1 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/> :
                        <path d="M3 1.5L14 8 3 14.5Z"/>}
                </svg>
                {playing?'Pause':index===last?'Replay':'Play'}
            </button>
            <div className={`relative order-first w-full sm:order-none sm:w-auto sm:flex-1 mt-9 ${stacked ? "mb-[68px] sm:mb-11" : milestones.length ? "mb-9 sm:mb-6" : "mb-0"}`}>
                <input aria-label="Replay time" aria-valuetext={stamp(index)} type="range" className="block h-8 sm:h-4 w-full touch-pan-y accent-blue-600" min={0} max={last} value={index} onChange={e=>{setPlaying(false);setIndex(+e.target.value)}}/>
                <div ref={track} className="pointer-events-none absolute inset-y-0 inset-x-2">
                    <div className="absolute bottom-1/2 mb-3 w-14 -translate-x-1/2 rounded-md bg-slate-800 py-1 text-center text-xs font-medium tabular-nums text-white"
                         style={{left:`clamp(1.25rem, ${progress}%, 100% - 1.25rem)`}}>
                        {stamp(index)}
                    </div>
                    <span className="absolute bottom-1/2 mb-2 h-2 w-2 -translate-x-1/2 rotate-45 bg-slate-800"
                          style={{left:progress+'%'}}/>
                    {milestones.map(m=>
                        <button key={m.label} aria-label={'Jump to '+m.label}
                            title={m.exact ? undefined : 'Next recorded update · '+stamp(m.position)}
                            onClick={()=>{setPlaying(false);setIndex(m.position)}}
                            className={`pointer-events-auto absolute flex whitespace-nowrap text-[11px] leading-tight text-slate-600 hover:underline
                                top-full flex-col
                                ${m.position>last/2 ? '-translate-x-full items-end' : 'items-start'}`}
                            style={{left:(100*m.position/last)+'%'}}>
                            <span className={`w-px bg-slate-300 ${stacked && m.event===2 ? 'h-10 sm:h-7' : 'h-2'}`}/>
                            <span className={m.position>last/2?'text-right':'text-left'}>
                                <strong className="block sm:inline">{m.date}</strong>
                                <span className="hidden sm:inline"> · </span>{m.label}
                            </span>
                        </button>
                    )}
                </div>
                <div className="pointer-events-none absolute inset-x-2 bottom-1/2 mb-2 flex justify-between text-[11px] leading-tight text-slate-500 tabular-nums">
                    {[0,last].map((position,i)=>{
                        const distance = trackWidth * (i ? 100-progress : progress) / 100;
                        return <button key={i} type="button" aria-label={i?'Jump to replay end':'Jump to replay start'}
                            className={`transition-opacity duration-75 hover:underline focus-visible:opacity-100 ${distance<68?'opacity-0':'pointer-events-auto'}`}
                            onClick={()=>{setPlaying(false);setIndex(position)}}>
                            {stamp(position)}
                            <span className={`block h-1.5 w-px bg-slate-400 ${i?'ml-auto':''}`}/>
                        </button>
                    })}
                </div>
            </div>
            <button className="min-w-[44px] rounded-md border px-3 py-2 text-sm" onClick={()=>setSpeed(speed===4?1:speed*2)}>{speed}×</button>
        </div>
    </div>;
}

function Tile(p:any) {
    const {canDrill,onSelect}=p;
    return p.depth!==1?null:<g className={canDrill?'cursor-pointer':''}
                    onClick={()=>{if(canDrill) onSelect(p.name)}}>
                    <rect x={p.x} y={p.y} width={p.width} height={p.height} fill={p.color} stroke="white" style={{transition:'fill 150ms'}}/>
                    {p.width>p.name.length*8+4 && p.height>17 && <text x={p.x+p.width/2} y={p.y+p.height/2} textAnchor="middle" dominantBaseline="middle" fontSize={12} fontWeight={600} fill={p.t>.62?'white':'#0f172a'}>{p.name}</text>}
                </g>;
}
