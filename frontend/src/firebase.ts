import {notificationsUrl} from "@/common/notifications";
import {collection, enableIndexedDbPersistence, initializeFirestore} from "firebase/firestore";
import {initializeApp} from "firebase/app";
import {browserLocalPersistence, getAuth, setPersistence} from "firebase/auth";
import {getDatabase} from "firebase/database";
import {getFunctions, httpsCallable} from "firebase/functions";
import {getAnalytics} from "firebase/analytics";


const firebaseConfig = {
    apiKey: "AIzaSyCEOk5uM6dXkaedaGKrayqBGEjHz818hOY",
    authDomain: "waitlist-watcher.firebaseapp.com",
    databaseURL: "https://waitlist-watcher-default-rtdb.firebaseio.com",
    projectId: "waitlist-watcher",
    storageBucket: "waitlist-watcher.appspot.com",
    messagingSenderId: "315630446423",
    appId: "1:315630446423:web:f5ba6e6dc335eeac6a0012",
    measurementId: "G-ZQYQSYHS90"
};

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = initializeFirestore(firebaseApp, {experimentalForceLongPolling: true});
export const realtime_db = getDatabase(firebaseApp);
const liveStreamDbUrl = "https://waitlist-watcher-live-events.firebaseio.com";
export const live_realtime_db = getDatabase(firebaseApp, liveStreamDbUrl);
export const functions = getFunctions(firebaseApp, "us-east4");
getAnalytics(firebaseApp);

export const testNotifyFunction = httpsCallable(functions, 'test_notification');
export const countWatchersFunction = httpsCallable<
    {course: string; semester: string; section: string},
    {success: true; count: number; sectionCounts?: Record<string, number>} | {success: false}
>(functions, 'count_watchers');
export const mostWatchedCoursesFunction = httpsCallable(functions, 'most_watched_courses');

setPersistence(auth, browserLocalPersistence);
enableIndexedDbPersistence(db).catch(console.error);

export const notificationsDb = getDatabase(firebaseApp, notificationsUrl);
