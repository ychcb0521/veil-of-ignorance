/**
 * Auth Context — Supabase Auth integration
 * Provides user session, profile, and auth state to the entire app.
 */

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { isAuthRetryableFetchError, type User, type Session } from '@supabase/supabase-js';
import { setActiveSyncUser } from '@/lib/simStateSync';
import { boundedAuthAction, AuthActionTimeout, PASSWORD_SIGN_IN_TIMEOUT_MS } from '@/lib/authTransport';
import { authErrorText } from '@/lib/authErrorText';
import { ensureCriticalStorageHeadroom, restoreAuthStorageReserve, type StorageHeadroom } from '@/lib/persistedStateStorage';
import {
  AUTH_BOOT_TIMEOUT_MS, authBootReason, claimAuthBootAutoReload, classifyAuthBootError,
  collectAuthBootDiagnostics, reloadPage, storageUsageBreakdown, type AuthBootIssue, type AuthBootIssueKind,
} from '@/lib/authBootRecovery';

interface Profile {
  id: string;
  user_id: string;
  initial_capital: number;
  is_initialized: boolean;
  display_name: string | null;
}

interface AuthState {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  /** 登录态没能恢复出来的原因；有值时 loading 可能一直为 true，界面不能只转圈。 */
  bootIssue: AuthBootIssue | null;
  retryBoot: () => void;
  signUp: (email: string, password: string) => Promise<{ error: string | null; requiresReload?: boolean }>;
  signIn: (email: string, password: string) => Promise<{ error: string | null; requiresReload?: boolean }>;
  signOut: () => Promise<void>;
  initializeAccount: (capital: number) => Promise<boolean>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootIssue, setBootIssue] = useState<AuthBootIssue | null>(null);
  const retryBootRef = useRef<(() => void) | null>(null);
  const retryBoot = useCallback(() => retryBootRef.current?.(), []);
  const currentUser=useRef<string|null>(null);
  const owner = session?.user.id;
  const expiresAt = session?.expires_at;
  const lifetime = session?.expires_in;

  useEffect(() => {
    if (!owner || !expiresAt || !lifetime || !navigator.locks) return;
    // Leave the final two minutes to the SDK's normal refresh and recovery.
    const sdkWindow = 120_000;
    const lead = Math.min(15 * 60_000, lifetime * 1000 / 4);
    if (lead <= sdkWindow) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const remaining = () => expiresAt * 1000 - Date.now();
    const renew = async () => {
      if (disposed || remaining() <= sdkWindow) return;
      let retry = false;
      try {
        await navigator.locks.request('veil-auth-renew:' + owner, { ifAvailable: true }, async lock => {
          if (!lock) { retry = true; return; }
          // Another tab may have renewed or signed out while this tab was asleep.
          const { data, error } = await supabase.auth.getSession();
          if (disposed || remaining() <= sdkWindow) return;
          if (error) { retry = isAuthRetryableFetchError(error); return; }
          if (data.session?.user.id !== owner || data.session.expires_at !== expiresAt) return;
          const result = await supabase.auth.refreshSession();
          retry = isAuthRetryableFetchError(result.error);
        });
      } catch (error) {
        retry = isAuthRetryableFetchError(error);
      }
      if (retry && !disposed && remaining() > sdkWindow) timer = setTimeout(renew, 60_000);
    };
    timer = setTimeout(renew, Math.max(0, remaining() - lead));
    return () => { disposed = true; clearTimeout(timer); };
  }, [owner, expiresAt, lifetime]);

  const fetchProfile = useCallback(async (userId: string) => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('user_id', userId)
      .single();

    if (data && !error && currentUser.current===userId) {
      setProfile(data as Profile);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (user) await fetchProfile(user.id);
  }, [user, fetchProfile]);

  // Set up auth listener BEFORE getSession
  useEffect(() => {
    let active=true,settled=false,authRevision=0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryDelay = 5000;
    const watchdog=setTimeout(()=>{if(!settled)void report('timeout');},AUTH_BOOT_TIMEOUT_MS);
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if(!active)return;
        // The SDK also emits INITIAL_SESSION with null when token refresh fails.
        // getSession distinguishes a temporary backend error from a signed-out session.
        if (event === 'INITIAL_SESSION' && !session) return;
        authRevision++;settled=true;clearTimeout(watchdog);clearTimeout(retryTimer);
        currentUser.current=session?.user?.id??null;
        setLoading(false);setBootIssue(null);
        restoreAuthStorageReserve();
        setSession(session);
        setUser(session?.user ?? null);

        if (session?.user) {
          // Use setTimeout to avoid Supabase deadlock
          setTimeout(() => fetchProfile(session.user.id), 0);
        } else {
          setProfile(null);
        }
      }
    );

    /**
     * getSession() 不保证返回：登录锁被别的标签页抢走、本地存储写满时它直接报错，
     * 刷新令牌的请求卡住时它一直不返回。三种都不能表现为无限的「加载中...」。
     */
    const report = async (kind: AuthBootIssueKind, error?: unknown, knownHeadroom?: StorageHeadroom) => {
      const revision = authRevision;
      const { diagnostics, headroom } = await collectAuthBootDiagnostics(error, Date.now(), knownHeadroom);
      // 读现场要等一拍：这期间登录态可能已经恢复，迟到的超时提示不能再盖上去。
      if (!active || revision !== authRevision || (kind === 'timeout' && settled)) return;
      const verification = kind === 'service-unavailable' && error instanceof Error && error.message.includes('本站安全验证尚未完成');
      const reason = verification ? '本站需要完成安全验证。请在新标签页打开本站完成验证，此页会自动重试。' : authBootReason(kind, headroom);
      setBootIssue({ kind, reason, diagnostics });
    };

    // Then get initial session
    const retryAfterFailure = (error: unknown) => {
      void report('service-unavailable', error);
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        if (active && authRevision === 0) void restore();
      }, retryDelay);
      retryDelay = Math.min(60_000, retryDelay * 2);
    };
    const restore = () => supabase.auth.getSession().then(({ data: { session }, error }) => {
      if(!active||authRevision>0)return;
      settled = true;
      clearTimeout(watchdog);
      if (isAuthRetryableFetchError(error)) {
        retryAfterFailure(error);
        return;
      }
      authRevision++;
      setBootIssue(null);
      setSession(session);
      currentUser.current=session?.user?.id??null;
      setUser(session?.user ?? null);
      if (session?.user) {
        fetchProfile(session.user.id);
      }
      setLoading(false);
      // 令牌已经落盘（或确认没有登录）：把给令牌留的位置占回去，赶在交易界面挂载、交易数据开始写入之前
      restoreAuthStorageReserve();
    }, (error: unknown) => {
      if(!active||authRevision>0)return;
      settled = true;
      clearTimeout(watchdog);
      if (isAuthRetryableFetchError(error)) { retryAfterFailure(error); return; }
      const kind = classifyAuthBootError(error);
      // 锁被抢之后这个客户端此后每次取登录态都会失败，只有重载才换得到新的客户端；
      // 存储写满则要先腾出位置，否则重载后令牌照样存不进去。各自动重载一次，再不行就摆出原因。
      const headroom = kind === 'storage-full' ? ensureCriticalStorageHeadroom() : undefined;
      const recoverable = kind === 'lock-stolen' || (kind === 'storage-full' && headroom !== 'full');
      if (recoverable && claimAuthBootAutoReload()) {
        reloadPage();
        return;
      }
      void report(kind, error, headroom);
    });

    const onOnline = () => {
      if (retryTimer === undefined) return;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      if (active && authRevision === 0) void restore();
    };
    retryBootRef.current = onOnline;
    void restore();
    window.addEventListener('online', onOnline);
    return () => {
      retryBootRef.current = null;
      window.removeEventListener('online', onOnline);
      clearTimeout(retryTimer);
      active = false;
      clearTimeout(watchdog);
      subscription.unsubscribe();
    };
  }, [fetchProfile]);

  const signUp = useCallback(async (email: string, password: string) => {
    try { const { error } = await boundedAuthAction(()=>supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: window.location.origin },
    }));
    return { error: error ? authErrorText(error) : null };
    } catch(error) { return {error:authErrorText(error),...(error instanceof AuthActionTimeout?{requiresReload:true}:{})}; }
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const attempt = async () => {
      const {error}=await boundedAuthAction(()=>supabase.auth.signInWithPassword({ email:email.trim(), password }), PASSWORD_SIGN_IN_TIMEOUT_MS);
      const failure = error ? authErrorText(error) : null;
      // 登录成功、令牌已落盘：把给令牌留的位置占回去
      if (failure === null) restoreAuthStorageReserve();
      return failure;
    };
    const storageFull = () => `浏览器给本站的本地存储已写满，登录令牌存不进去。占用最大的是：${storageUsageBreakdown()}`;
    // 登录前先把位置腾好（放出令牌预留、清可重建缓存与消息记录），省得白签一枚存不下的令牌
    ensureCriticalStorageHeadroom();
    try {
      return { error: await attempt() };
    } catch (error) {
      if(error instanceof AuthActionTimeout)return {error:error.message,requiresReload:true};
      // 令牌签发了却存不进本地存储时登录库直接抛错：不接住的话登录按钮会一直转圈。
      if (classifyAuthBootError(error) !== 'storage-full') return { error: authErrorText(error) };
      // 腾出多少算多少，一定再试一次：令牌只要约 3 KB，未必需要腾满
      ensureCriticalStorageHeadroom();
      try {
        return { error: await attempt() };
      } catch (again) {
        if(again instanceof AuthActionTimeout)return {error:again.message,requiresReload:true};
        return { error: classifyAuthBootError(again) === 'storage-full' ? storageFull() : authErrorText(again) };
      }
    }
  }, []);

  const signOut = useCallback(async () => {
    /**
     * 先把这个账号名下积压的云端推送冲刷干净、再解除归属。
     * 不解除的话，同一标签页换个账号登录时，页面隐藏 / 关闭那两个冲刷监听器
     * 仍会按**上一个人的 id** 推送——新账号的持仓与成交历史会覆盖掉旧账号的云端存档。
     */
    setActiveSyncUser(null);
    await supabase.auth.signOut();
    currentUser.current=null;
    setUser(null);
    setSession(null);
    setProfile(null);
    // 令牌删掉了，位置空出来：趁现在把给下一次登录留的位置占好
    restoreAuthStorageReserve();
  }, []);

  const initializeAccount = useCallback(async (capital: number) => {
    if (!user) return false;
    const { error } = await supabase
      .from('profiles')
      .update({ initial_capital: capital, is_initialized: true })
      .eq('user_id', user.id);
    if (!error) {
      setProfile(prev => prev ? { ...prev, initial_capital: capital, is_initialized: true } : prev);
      return true;
    }
    return false;
  }, [user]);

  return (
    <AuthContext.Provider value={{
      user, session, profile, loading, bootIssue, retryBoot,
      signUp, signIn, signOut,
      initializeAccount, refreshProfile,
    }}>
      {children}
    </AuthContext.Provider>
  );
}
