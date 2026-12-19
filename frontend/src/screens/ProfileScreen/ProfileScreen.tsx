import {Link as RouterLink, useLocation} from "react-router-dom";
import {DeliveryHealth} from "../NotificationsScreen/Notifications";
import {AuthContext} from "../../context/AuthContext";
import {discordWebhook, vapidPublicKey} from "@/common/notifications";
import {useContext, useEffect, useState} from "react";
import {
    Alert,
    Button,
    Card,
    EmptyState,
    FormField,
    FormFieldDescription,
    Heading,
    Pane,
    SearchTemplateIcon,
    Text,
    TextInputField
} from "evergreen-ui";
import {auth, notificationsDb, realtime_db, testNotifyFunction} from "../../firebase";
import {ref, remove, update} from "firebase/database";
import {notifWorker} from "../../main";
import {WatchButton, WatchCourseButton, WatchDepartmentButton, WatchEverythingButton} from "../../components/CourseListing/CourseListing";
import {useTitle} from "../../util/useTitle";
import {UserSubscriptionsContext} from "../../context/UserSubscriptions";
import {useSemesterContext} from "../../context/SemesterContext";

type Webhooks = {discord?: string; web_hook?: string};

async function saveDestinations(uid: string, changes: Webhooks & {web_push?: PushSubscriptionJSON | null}) {
    await update(ref(realtime_db, "user_settings/" + uid), changes);
    const resets = Object.fromEntries(Object.keys(changes).map(method => [method, null]));
    await update(ref(notificationsDb, "health/" + uid), resets);
}

function PushSettings({uid, enabled}: {uid: string; enabled: boolean}) {
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(false);
    const supported = "Notification" in window && "PushManager" in window && !!notifWorker;

    async function toggle() {
        setSaving(true);
        setError(false);
        try {
            if (enabled) {
                await saveDestinations(uid, {web_push: null});
                return;
            }
            const registration = await notifWorker;
            if (!registration || await Notification.requestPermission() !== "granted") {
                setError(true);
                return;
            }
            const subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: vapidPublicKey
            });
            await saveDestinations(uid, {web_push: subscription.toJSON()});
        } catch {
            setError(true);
        } finally {
            setSaving(false);
        }
    }

    return <FormField label="Web Push Notifications" description="Receive notifications through your browser">
        {error && <Alert intent="danger">Could not update browser notifications.</Alert>}
        {!supported && <Text>This browser doesn’t support push notifications.</Text>}
        {(enabled || supported) && <Button isLoading={saving} onClick={toggle}>
            {enabled ? "Disable notifications" : "Enable notifications"}
        </Button>}
    </FormField>;
}

function CurrentSubscriptions() {
    const {subscriptionsBySemester: allSubscriptionsBySemester} = useContext(UserSubscriptionsContext);
    const {semesters} = useSemesterContext();
    const semesterRows = Object.entries(allSubscriptionsBySemester)
        .map(([semesterId, subscriptions]) => ({
            semester: semesterId,
            title: semesters[semesterId]?.name ?? semesterId,
            entries: Object.entries(subscriptions),
        }))
        .filter((group) => group.entries.length > 0)
        .sort((a, b) => Number(b.semester) - Number(a.semester));

    if (semesterRows.length === 0) {
        return (
            <EmptyState
                title="You have no subscriptions"
                icon={<SearchTemplateIcon/>}
                iconBgColor="#EDEFF5"
                description="Try watching a course to get notified about updates"
            />
        );
    }

    return (
        <Pane display="flex" flexDirection="column">
            {semesterRows.map((group) => (
                <Pane key={group.semester} marginBottom={12}>
                    <Heading size={500} marginBottom={6}>{group.title}</Heading>
                    {group.entries.map(([k]) => (
                        <Pane key={`${group.semester}-${k}`} display="flex" gap={10} marginY={5}>
                            <Text>{k}</Text>
                            {k.includes('-') ? (
                                <WatchButton
                                    courseName={k.split('-')[0]}
                                    sectionName={k.split('-')[1]}
                                    semesterId={group.semester}
                                    label={"Edit"}
                                />
                            ) : k === "everything" ? (
                                <WatchEverythingButton
                                    semesterId={group.semester}
                                    label={"Edit"}
                                />
                            ) : /^[A-Z]+$/.test(k) ? (
                                <WatchDepartmentButton
                                    departmentName={k}
                                    semesterId={group.semester}
                                    label={"Edit"}
                                />
                            ) : (
                                <WatchCourseButton
                                    courseName={k}
                                    semesterId={group.semester}
                                    label={"Edit"}
                                />
                            )}
                        </Pane>
                    ))}
                </Pane>
            ))}
        </Pane>
    )
}

export function NotificationSettingsBody() {
    const user = useContext(AuthContext).getUser();
    const {settings} = useContext(UserSubscriptionsContext);
    const [changes, setChanges] = useState<Webhooks>({});
    const [status, setStatus] = useState("");
    const [saving, setSaving] = useState(false);

    if (settings === null) return <Alert intent="danger">Could not load notification settings.</Alert>;
    if (!user || !settings) return <Text>Loading notification settings…</Text>;

    const discord = changes.discord ?? settings.discord ?? "";
    const webhook = changes.web_hook ?? settings.web_hook ?? "";
    const invalidDiscord = !!discord && !discordWebhook.test(discord);
    const invalidWebhook = webhook !== "" && !/^https?:\/\//.test(webhook);
    const disabled = invalidDiscord || invalidWebhook || saving;
    const modified = Object.keys(changes).length > 0;
    const {uid} = user;

    async function save(test: boolean) {
        setSaving(true);
        setStatus("");
        try {
            if (modified) await saveDestinations(uid, changes);
            setChanges({});
            if (test) await testNotifyFunction();
            setStatus(test ? "Test queued." : "Saved!");
        } catch {
            setStatus(test ? "Could not save and queue the test." : "Failed to save.");
        } finally {
            setSaving(false);
        }
    }

    return <>
        <DeliveryHealth uid={uid}/>
        <Pane marginY={20}><PushSettings uid={uid} enabled={!!settings.web_push}/></Pane>
        <TextInputField
            label="Discord Webhook URL"
            description={<FormFieldDescription>Receive notifications on a Discord server <a
                href="https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks">(more details)</a>
            </FormFieldDescription>}
            placeholder="https://discord.com/api/webhooks/…"
            value={discord}
            disabled={saving}
            isInvalid={invalidDiscord}
            validationMessage={invalidDiscord ? "Enter a Discord webhook URL." : null}
            onChange={e => setChanges({...changes, discord: e.target.value})}
        />
        <TextInputField
            label="Webhook URL"
            description="Receive notifications at a custom webhook URL"
            placeholder="https://example.com/course_changed"
            value={webhook}
            disabled={saving}
            isInvalid={invalidWebhook}
            validationMessage={invalidWebhook ? "A webhook URL must start with http:// or https://" : null}
            onChange={e => setChanges({...changes, web_hook: e.target.value})}
        />
        <TextInputField label="Email Notifications (Currently disabled)" disabled
                        placeholder={user.email ?? "Email"} value={settings.email ?? ""}/>
        <div className="flex flex-wrap items-center gap-3">
            <Button disabled={disabled || !modified} onClick={() => save(false)} appearance="primary">Save</Button>
            <Button disabled={disabled} onClick={() => save(true)}>Save and send test</Button>
            <span role="status" className="text-sm">{status}</span>
        </div>
    </>;
}

function NotificationSettings() {
    const location = useLocation();
    useEffect(() => {
        if (location.hash === "#notifications") document.getElementById("notifications")?.focus();
    }, [location]);

    return (
        <section id="notifications" tabIndex={-1} className="scroll-mt-6">
            <Heading size={800}>Notification Settings</Heading>
            <Text>Course alerts always appear in your <RouterLink to="/notifications">inbox</RouterLink>. External delivery is optional.</Text>

            <NotificationSettingsBody/>
        </section>
    );
}

function DeleteAccount() {
    const {getUser} = useContext(AuthContext);
    const [isLoading, setIsLoading] = useState(false);

    const deleteAccount = () => {
        if (!confirm("Are you sure you want to delete your account?")) {
            return;
        }
        setIsLoading(true);
        (async () => {
            const userSettingsRef = ref(realtime_db, "user_settings/" + getUser()!.uid + "/");
            try {
                console.log(auth.currentUser)
                await remove(userSettingsRef);
                await auth.currentUser!.delete();
            } catch (e) {
                alert("Deletion failed. Try again after signing out and signing back in. Check console for more details.");
                console.error(e);
            }
        })();
    };

    return (
        <>
            <Heading size={800}>Delete Account</Heading>
            <Text>Permanently delete your account and all associated subscriptions.</Text>

            <Pane marginTop={10}>
                <Button isLoading={isLoading} intent="danger" onClick={deleteAccount}>Delete account</Button>
            </Pane>
        </>
    );
}

export function ProfileScreen() {
    const {isAuthed, getUser} = useContext(AuthContext);
    useTitle("User Settings");

    if (!isAuthed) {
        return <Text>Need to be logged in.</Text>;
    }

    return (
        <>
            <Heading size={900} marginBottom={15}>Settings</Heading>
            <Pane display="flex" gap={10} flexDirection="column" marginBottom={80}>
                <Card border="1px solid #c1c4d6" paddingY={20} paddingX={15}>
                    <Heading size={800}>Login Settings</Heading>

                    <Pane marginY={20}>
                        <TextInputField
                            label="Email"
                            disabled
                            description="Used only for login purposes"
                            value={getUser()?.email ?? ""}
                        />
                    </Pane>

                    <Button>Save</Button>
                </Card>

                <Card border="1px solid #c1c4d6" paddingY={20} paddingX={15}>
                    <NotificationSettings/>
                </Card>

                <Card border="1px solid #c1c4d6" paddingY={20} paddingX={15}>
                    <Heading size={800}>Your subscriptions</Heading>
                    <Text>Edit and delete your subscriptions. Removing all subscription categories will unsubscribe
                        you.</Text>

                    <Pane marginTop={10}>
                        <CurrentSubscriptions/>
                    </Pane>
                </Card>


                <Card border="1px solid #c1c4d6" paddingY={20} paddingX={15}>
                    <DeleteAccount/>
                </Card>
            </Pane>
        </>
    );
}