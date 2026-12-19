import {useCallback, useContext, useEffect, useState} from "react";
import {Alert, Button, Card, Heading, Pane, Tab, Tablist, Text, TextInputField} from "evergreen-ui";
import {auth} from "../../firebase";
import {LoginWithUMD} from "../../components/LoginWithUMD/LoginWithUMD";
import {createUserWithEmailAndPassword, signInWithEmailAndPassword} from "firebase/auth";
import {useLocation, useNavigate} from "react-router-dom";
import {AuthContext} from "../../context/AuthContext";
import {useTitle} from "../../util/useTitle";
import {UserSubscriptionsContext} from "../../context/UserSubscriptions";


export function LoginScreen() {
    const [selected, setSelected] = useState("Login")
    const [tabs] = useState(['Login', 'Register'])

    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');

    const navigate = useNavigate();
    useTitle(`Login/Sign up`);

    const {isAuthed} = useContext(AuthContext);
    const {settings, subscriptionMethods} = useContext(UserSubscriptionsContext);
    const configured = subscriptionMethods.some(method => method !== "email");
    const fromInbox = useLocation().state?.fromInbox === true;

    const loginCallback = useCallback(() => {
        setLoading(true);
        setError('');

        signInWithEmailAndPassword(auth, email, password)
            .then(() => {
                // do nothing
            })
            .catch((error) => {
                const errorMessage = error.message;
                console.error(error);
                setError(errorMessage);
            })
            .finally(() => setLoading(false));

    }, [setError, setLoading, email, password]);

    const registerCallback = useCallback(() => {
        setLoading(true);
        setError('');

        createUserWithEmailAndPassword(auth, email, password)
            .then(() => {
                // do nothing
            })
            .catch((error) => {
                const errorMessage = error.message;
                console.error(error);
                setError(errorMessage);
            })
            .finally(() => setLoading(false));
    }, [setError, setLoading, email, password]);


    useEffect(() => {
        if (!isAuthed) return;
        if (fromInbox) navigate("/notifications", {replace: true});
        else if (settings !== undefined) navigate(!settings || configured ? "/profile" : "/onboarding");
    }, [isAuthed, fromInbox, settings, configured, navigate]);

    if (isAuthed) {
        return <>Logged in...</>;
    }

    return (
        <Pane>
            <Tablist marginBottom={16} flexBasis={2000} marginRight={24}>
                {tabs.map((tab, index) => (
                    <Tab
                        key={tab}
                        id={tab}
                        onSelect={() => {
                            setError('');
                            setSelected(tabs[index])
                        }}
                        isSelected={tabs[index] === selected}
                        aria-controls={`panel-${tab}`}
                    >
                        {tab}
                    </Tab>
                ))}
            </Tablist>

            <Card paddingY={12}>
                {error ? (
                    <Alert marginBottom={20} intent="danger"
                           title={`Failed to ${selected.toLowerCase()}:`}>{error}</Alert>
                ) : null}

                <Heading size={900}>{selected}</Heading>

                <Pane marginY={20}>
                    <TextInputField
                        label="Email"
                        placeholder="person@email.com"
                        value={email}
                        required
                        onChange={(e: any) => setEmail(e.target.value)}
                        type="email"
                    />
                    <TextInputField
                        label="Password"
                        placeholder="*********"
                        required
                        value={password}
                        onChange={(e: any) => setPassword(e.target.value)}
                        type="password"
                    />
                </Pane>

                <Pane display="flex" flexDirection="column" textAlign="center" gap={10}>
                    <Button isLoading={loading}
                            onClick={selected === "Login" ? loginCallback : registerCallback}>{selected}</Button>

                    <Text fontWeight="bold" size={500}>OR</Text>

                    <LoginWithUMD/>
                </Pane>
            </Card>
        </Pane>
    )
}