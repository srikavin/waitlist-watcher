import {useContext, useEffect, useRef, useState} from "react";
import {Link, useLocation} from "react-router-dom";
import {ChevronDownIcon, ErrorIcon, NotificationsIcon} from "evergreen-ui";
import {AuthContext} from "../../context/AuthContext";
import {useSemesterContext} from "../../context/SemesterContext";
import {useTitle} from "../../util/useTitle";
import {attemptRetentionDays, failureLimit, Delivery, Method, methods, Result} from "@/common/notifications";
import {describe, FeedRow, Filter, labels, useBadge, useClear, useFeed, useValue} from "./inbox";
import styles from "./Notifications.module.css";

type Props = {uid: string};

const deliveryStates: Record<Delivery["state"], string> = {
    sending: "Sending", accepted: "Accepted", retry: "Retry scheduled", failed: "Failed", internal: "Delivery error", skipped: "Skipped"
};

const pushErrors: Record<number, string> = {
    401: "Authentication failed", 403: "Access denied", 404: "Subscription missing",
    410: "Subscription expired", 413: "Message too large", 429: "Rate limited"
};

function attemptLabel(method: Method, result: Result) {
    if ("error" in result) {
        return {timeout: "Timed out", network: "Network error", blocked: "Blocked destination",
            internal: "Delivery error"}[result.error];
    }
    const {status} = result;
    if (method !== "web_push") return status;
    if (status >= 200 && status < 300) return "Accepted";
    return pushErrors[status] ?? `Push service error (${status})`;
}

function DeliveryDetails({uid, id, method, created}: Props & {id: string; method: Method; created: number}) {
    const records = useValue<Delivery>(`attempts/${uid}/${id}`);
    if (!records) return <p>{records === null ? "Unable to load attempts" : "Loading…"}</p>;
    const {state, history} = records;
    const missing = Date.now() - created > attemptRetentionDays * 86400000 ? "History expired" : "Queued";
    return <div className={styles.delivery}>
        <strong>{labels[method]}</strong> · {state ? deliveryStates[state] : missing}
        {Object.entries(history ?? {}).map(([key, attempt]) => <div key={key} className={styles.attempt}>
            <time>{new Date(attempt.started).toLocaleTimeString()}</time>
            <span>{attemptLabel(method, attempt)}</span>
            <span>{attempt.duration} ms</span>
        </div>)}
    </div>;
}

function NotificationRow({uid, row, compact, clear}: Props & {
    row: FeedRow;
    compact: boolean;
    clear: (key: string) => void;
}) {
    const {semester, semesters, setSemester} = useSemesterContext();
    const [expanded, setExpanded] = useState(false);
    const {item, pending, key} = row;
    const {title, historyId, detail} = describe(item);
    const event = "event" in item ? item.event : undefined;
    const disabled = "disabled" in item && item.disabled;
    const term = event && event.type !== "test_notification" ? semesters[event.semester] : undefined;
    const url = term && historyId ? `/history/${historyId}?semester=${term.id}` : `/profile?semester=${semester.id}#notifications`;
    const date = new Date(item.created);
    const deliveries = "deliveries" in item ? item.deliveries : undefined;
    const channels = methods.flatMap(method => {
        const id = deliveries?.[method];
        return id ? [{method, id}] : [];
    });

    function open() {
        if (pending) clear(key);
        if (term) setSemester(term.id);
    }

    return <li className={styles.row}>
        <div className={disabled ? `${styles.line} ${styles.error}` : styles.line}>
            {disabled ? <ErrorIcon size={16} marginTop={2} aria-label="Delivery error"/>
                : <span className={pending ? styles.dot : styles.empty} aria-label={pending ? "Uncleared" : undefined}/>}
            <Link className={styles.content} to={url} onClick={open}>
                <strong>{title}</strong>
                {term && <span className={styles.term}>{term.name}</span>}
                <div>{detail}</div>
                {disabled && <span className={styles.action}>Review settings →</span>}
            </Link>
            <div className={styles.right}>
                <time title={date.toLocaleString()}>{date.toLocaleDateString(undefined, {month: "short", day: "numeric"})}
                    <span>{date.toLocaleTimeString(undefined, {hour: "numeric", minute: "2-digit"})}</span>
                </time>
                {pending && <button onClick={() => clear(key)}>Clear</button>}
            </div>
        </div>
        {!compact && channels.length > 0 && <div className={styles.details}>
            <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
                {expanded ? "Hide delivery details" : channels.map(({method}) => labels[method]).join(" · ")}
                {!expanded && <ChevronDownIcon size={13} marginLeft={3}/>}
            </button>
            {expanded && channels.map(({method, id}) => id === "disabled"
                ? <div className={styles.delivery} key={method}>{labels[method]} · Disabled</div>
                : <DeliveryDetails key={method} uid={uid} id={id} method={method} created={item.created}/>)}
        </div>}
    </li>;
}

const tabs = [["all", "All"], ["course", "Course alerts"], ["system", "System"]] as const;

function Feed({uid, compact = false}: Props & {compact?: boolean}) {
    const [limit, setLimit] = useState(compact ? 5 : 30);
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState<Filter>("all");
    const [onlyPending, setOnlyPending] = useState(!compact);
    const items = useFeed(uid, compact ? limit : limit + 1, filter, onlyPending);
    const {clear, failed} = useClear(uid);
    const keyword = search.trim().toLowerCase();

    function renderRows() {
        if (items === null) return <p role="alert">Couldn’t load notifications.</p>;
        if (!items) return <p role="status">Loading notifications…</p>;
        if (!items.length) return <p>{onlyPending ? "No uncleared notifications." : "No notifications yet."}</p>;

        const rows = items.slice(0, limit).filter(row => describe(row.item).title.toLowerCase().includes(keyword));
        if (!rows.length) return <p>No matches in loaded notifications.</p>;
        return <ul>{rows.map(row =>
            <NotificationRow key={row.key} row={row} uid={uid} compact={compact} clear={clear}/>
        )}</ul>;
    }

    return <div className={styles.feed}>
        <div className={styles.heading}>
            {compact ? <strong>Notifications</strong> : <h1>Notifications</h1>}
            <button onClick={() => clear()}>Clear all</button>
        </div>
        {!compact && <div className={styles.tools}>
            <div className={styles.tabs}>
                {tabs.map(([key, name]) =>
                    <button key={key} onClick={() => setFilter(key)} aria-pressed={filter === key}>{name}</button>)}
            </div>
            <label><input type="checkbox" checked={onlyPending} onChange={e => setOnlyPending(e.target.checked)}/> Uncleared</label>
            <input type="search" aria-label="Search notifications" placeholder="Search course or section" value={search}
                   onChange={e => setSearch(e.target.value)}/>
        </div>}
        {failed && <p role="alert">Couldn’t clear notifications. Try again.</p>}
        {renderRows()}
        {compact && <Link className={styles.more} to="/notifications">View all notifications →</Link>}
        {!compact && items && items.length > limit &&
            <button className={styles.more} onClick={() => setLimit(limit + 30)}>Load older notifications</button>}
    </div>;
}

export function NotificationBell({uid}: Props) {
    const [open, setOpen] = useState(false);
    const location = useLocation();
    const button = useRef<HTMLButtonElement>(null);
    const container = useRef<HTMLDivElement>(null);
    const badge = useBadge(uid);
    useEffect(() => setOpen(false), [location]);
    useEffect(() => {
        if (!open) return;
        function close(e: PointerEvent) {
            if (!container.current?.contains(e.target as Node)) setOpen(false);
        }
        document.addEventListener("pointerdown", close);
        return () => document.removeEventListener("pointerdown", close);
    }, [open]);
    return <div ref={container} className={styles.bell} onKeyDown={e => {
        if (e.key === "Escape") { setOpen(false); button.current?.focus(); }
    }}>
        <button ref={button} onClick={() => setOpen(!open)} aria-expanded={open}
                aria-label={badge !== undefined ? `Notifications, ${badge} uncleared` : "Notifications"}>
            <NotificationsIcon size={19}/>{!!badge && <span>{badge}</span>}
        </button>
        {open && <div className={styles.popover}><Feed uid={uid} compact/></div>}
    </div>;
}

export function NotificationsScreen() {
    useTitle("Notifications");
    const uid = useContext(AuthContext).getUser()?.uid;
    const {semester} = useSemesterContext();
    if (uid) return <Feed uid={uid} key={uid}/>;
    return <div className={styles.feed}>
        <h1>Notifications</h1>
        <Link to={`/login?semester=${semester.id}`} state={{fromInbox: true}}>Sign in to view notifications</Link>
    </div>;
}

export function DeliveryHealth({uid}: Props) {
    const health = useValue<Partial<Record<Method, {disabled: boolean}>>>("health/" + uid);
    const disabled = methods.filter(key => health?.[key]?.disabled);
    if (!disabled.length) return null;
    return <div className={styles.warning} role="alert">
        <strong>{disabled.map(key => labels[key]).join(", ")} disabled after {failureLimit} consecutive failures.</strong>
        <p>Re-save the destination or send a successful test to restore delivery.</p>
        <Link to="/notifications">View delivery history →</Link>
    </div>;
}
