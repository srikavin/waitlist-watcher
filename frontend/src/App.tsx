import {NotificationsScreen} from "./screens/NotificationsScreen/Notifications";
import {useEffect, useState} from 'react'
import './App.css'

import {auth, db, realtime_db} from "./firebase";
import type {User} from "firebase/auth";
import {signInWithCustomToken} from 'firebase/auth';
import {AuthContext} from './context/AuthContext';
import {SemesterContextProvider, SemesterInfo} from "./context/SemesterContext";
import {Navigation} from "./components/Navigation/Navigation";
import {Route, Routes, useLocation, useNavigate, useParams, useSearchParams} from "react-router-dom";
import {LandingPageScreen} from "./screens/LandingPageScreen/LandingPageScreen";
import {CourseListing} from "./components/CourseListing/CourseListing";
import {ProfileScreen} from "./screens/ProfileScreen/ProfileScreen";
import {HistoryScreen} from './screens/HistoryScreen/HistoryScreen';
import {LoginScreen} from "./screens/LoginScreen/LoginScreen";
import {DepartmentsScreen} from "./screens/DepartmentsScreen/DepartmentsScreen";
import {clearIndexedDbPersistence, collection, doc, getDocFromServer} from "firebase/firestore";
import {getDocFromCache} from "@firebase/firestore";
import {useTitle} from "./util/useTitle";
import {onValue, ref} from "firebase/database";
import {methods} from "@/common/notifications";
import {UserSettings, UserSubscriptionsContext} from "./context/UserSubscriptions";
import {OnboardingScreen} from "./screens/OnboardingScreen/OnboardingScreen";
import {FSCourseDataConverter, FSEventsConverter} from "@/common/firestore";
import {CURRENT_SEMESTER_ID, FALLBACK_SEMESTER_ID, SEMESTER_DEFINITIONS} from "@/common/config";
import {StatsScreen} from "./screens/StatsScreen/StatsScreen";

const semesters: Record<string, SemesterInfo> = Object.fromEntries(
    SEMESTER_DEFINITIONS.map((semester) => {
        const suffix = semester.suffix;
        const courseDataCollectionName = `course_data${suffix}`;
        const eventsCollectionName = `events${suffix}`;
        return [
            semester.id,
            {
                name: semester.name,
                id: semester.id,
                courseDataCollection: collection(db, courseDataCollectionName).withConverter(FSCourseDataConverter),
                eventsCollection: collection(db, eventsCollectionName).withConverter(FSEventsConverter),
            },
        ];
    }),
);

function PrefixRenderer() {
    let {prefix} = useParams();
    useTitle(`${prefix} Courses`);

    return <CourseListing prefix={prefix!}/>
}

function HistoryRenderer() {
    let {name} = useParams();

    return <HistoryScreen name={name!}/>
}

function PageRenderer() {
    const {pathname} = useLocation();
    const hasSectionCards = /^\/profile\/?$/.test(pathname) || /^\/(history|department)\/[^/]+\/?$/.test(pathname);
    const isAccountPage = pathname === "/login" || pathname === "/onboarding";
    return (
        <main className={`page-shell${isAccountPage ? " page-shell--account" : ""}${hasSectionCards ? " page-shell--cards" : ""}`}>
            <Routes>
                <Route path="/department/:prefix" element={<PrefixRenderer/>}/>
                <Route path="/departments" element={<DepartmentsScreen/>}/>
                <Route path="/history/:name" element={<HistoryRenderer/>}/>
                <Route path="/notifications" element={<NotificationsScreen/>}/>
                <Route path="/profile" element={<ProfileScreen/>}/>
                <Route path="/login" element={<LoginScreen/>}/>
                <Route path="/onboarding" element={<OnboardingScreen/>}/>
            </Routes>
        </main>
    );
}

function App() {
    const [user, setUser] = useState<User>();
    const [courseListing, setCourseListing] = useState([]);
    const [loadedListingSemester, setLoadedListingSemester] = useState<string>();
    const location = useLocation();
    const navigate = useNavigate();
    let [searchParams, _] = useSearchParams({semester: CURRENT_SEMESTER_ID});
    const [semester, setSemester] = useState(searchParams.get("semester")!);
    const [account, setAccount] = useState<{uid: string; settings: UserSettings | null}>();
    const uid = user?.uid;
    const settings = account?.uid === uid ? account?.settings : undefined;
    const subscriptionsBySemester = settings?.subscriptions ?? {};
    const subscriptionMethods = methods.filter(method => settings?.[method]);

    useEffect(() => {
        if (!localStorage.customToken) return;

        signInWithCustomToken(auth, localStorage.getItem("customToken")!)
            .then((e) => {
                setUser(e.user);
            })
            .catch(() => {
                // reauth
            });
    }, []);

    useEffect(() => {
        return auth.onAuthStateChanged(() => {
            if (!!auth.currentUser) {
                setUser(auth.currentUser!);
            } else {
                setUser(undefined);
            }
        });
    }, [setUser]);

    useEffect(() => {
        if (!(semester in semesters)) {
            setSemester(FALLBACK_SEMESTER_ID);
            navigate(location.pathname + "?" + new URLSearchParams({semester: FALLBACK_SEMESTER_ID}), {replace: true});
        } else if (new URLSearchParams(location.search).get("semester") !== semester)
            navigate(location.pathname + "?" + new URLSearchParams({semester}), {replace: true});
    }, [semester, location])

    useEffect(() => {
        if (!(semester in semesters)) {
            return;
        }
        let cancelled = false;
        const semesterDoc = doc(db, `course_listing/${semester}`);
        getDocFromCache(semesterDoc).catch(() => getDocFromServer(semesterDoc)).then((e) => {
            const listing = e.get("courses");
            if (listing) {
                if (!cancelled) setCourseListing(listing);
            } else {
                return clearIndexedDbPersistence(db).then(() => getDocFromCache(semesterDoc)).then(e => {
                    if (!cancelled) setCourseListing(e.get("courses") ?? []);
                });
            }
        }).catch(error => {
            console.error('Course listing failed', error);
            if (!cancelled) setCourseListing([]);
        }).finally(() => {
            if (!cancelled) setLoadedListingSemester(semester);
        });
        return () => { cancelled = true; };
    }, [semester])

    useEffect(() => {
        if (!uid) {
            setAccount(undefined);
            return;
        }
        return onValue(ref(realtime_db, "user_settings/" + uid), snapshot => {
            setAccount({uid, settings: snapshot.val() ?? {}});
        }, () => setAccount({uid, settings: null}));
    }, [uid]);

    const authCtx = {
        isAuthed: !!user,
        getUser: () => user as User,
        isPro: settings?.paid_plan?.[semester] === "pro",
        logout: () => {
            auth.signOut();
            localStorage.removeItem("customToken");
        }
    };

    const semesterCtx = {
        semester: semesters[semester],
        semesters,
        setSemester: setSemester,
        courseListing: loadedListingSemester === semester ? courseListing : [],
        courseListingLoading: loadedListingSemester !== semester,
    }

    if (!(semester in semesters)) {
        return null;
    }

    return (
        <AuthContext.Provider value={authCtx}>
            <SemesterContextProvider value={semesterCtx}>
                <UserSubscriptionsContext.Provider value={{subscriptionsBySemester, subscriptionMethods, settings}}>
                    <Navigation/>
                    <Routes>
                        <Route path="/" element={<LandingPageScreen/>}/>
                        <Route path="/stats" element={<StatsScreen/>}/>
                        <Route path="*" element={<PageRenderer/>}/>
                    </Routes>
                </UserSubscriptionsContext.Provider>
            </SemesterContextProvider>
        </AuthContext.Provider>
    )
}

export default App
