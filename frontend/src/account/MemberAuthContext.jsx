import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, memberTokenStore } from "../api/client";

// Remembers the logged-in member (their own account, not the admin).
const MemberAuthContext = createContext(null);

// Why the server refused the member: debarred, or their access was disabled by the admin.
// { title, message } for the login page, or null for other errors.
const NOTICE_TITLES = { DEBARRED: "Membership Debarred", ACCESS_DISABLED: "Access Disabled" };
export const loginNotice = (code, message) => (NOTICE_TITLES[code] ? { title: NOTICE_TITLES[code], message } : null);

// The account part of a login / switch reply (everything but the token).
const accountOf = ({ member, renewal, rekyc, onlinePayments, plans }) => ({ member, renewal, rekyc: rekyc || null, onlinePayments, plans: plans || [] });

export function MemberAuthProvider({ children }) {
  // status: "checking" | "in" | "out"
  const [status, setStatus] = useState(() => (memberTokenStore.get() ? "checking" : "out"));
  const [account, setAccount] = useState(null); // { member, renewal, rekyc, onlinePayments, plans }
  // Just logged in with an email that holds several plans: the page asks which one to open.
  const [choosingPlan, setChoosingPlan] = useState(false);
  // Why the member cannot log in (e.g. their membership was debarred), shown on the login page.
  const [debarredNotice, setDebarredNotice] = useState(null); // see loginNotice

  useEffect(() => {
    if (status !== "checking") return;
    api("/account/me", { auth: "member" })
      .then((data) => {
        setAccount(data);
        setStatus("in");
      })
      .catch((e) => {
        memberTokenStore.clear();
        const notice = loginNotice(e.code, e.message);
        if (notice) setDebarredNotice(notice);
        setStatus("out");
      });
  }, [status]);

  useEffect(() => {
    const end = (e) => {
      const notice = loginNotice(e.detail?.code, e.detail?.message);
      if (notice) setDebarredNotice(notice);
      setAccount(null);
      setStatus("out");
    };
    window.addEventListener("mp:member-session-ended", end);
    return () => window.removeEventListener("mp:member-session-ended", end);
  }, []);

  const requestCode = useCallback((email) => api("/account/otp", { method: "POST", json: { email }, auth: false }), []);

  const verifyCode = useCallback(async (email, code) => {
    const data = await api("/account/verify", { method: "POST", json: { email, code }, auth: false });
    memberTokenStore.set(data.token);
    setAccount(accountOf(data));
    setChoosingPlan((data.plans || []).length > 1);
    setStatus("in");
  }, []);

  // Open another plan of the same person (a new session for that membership record).
  const switchPlan = useCallback(async (memberId) => {
    const data = await api("/account/switch", { method: "POST", json: { memberId }, auth: "member" });
    memberTokenStore.set(data.token);
    setAccount(accountOf(data));
    setChoosingPlan(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api("/account/logout", { method: "POST", auth: "member" });
    } catch {
      /* already logged out */
    }
    memberTokenStore.clear();
    setAccount(null);
    setChoosingPlan(false);
    setStatus("out");
  }, []);

  const value = useMemo(
    () => ({ status, account, setAccount, requestCode, verifyCode, logout, switchPlan, choosingPlan, setChoosingPlan, debarredNotice, setDebarredNotice }),
    [status, account, requestCode, verifyCode, logout, switchPlan, choosingPlan, debarredNotice]
  );
  return <MemberAuthContext.Provider value={value}>{children}</MemberAuthContext.Provider>;
}

export function useMemberAuth() {
  return useContext(MemberAuthContext);
}
