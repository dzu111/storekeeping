import React, { useState, useEffect, useRef } from 'react';
import { View, ActivityIndicator } from 'react-native';
import { Session } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import { supabase } from './lib/supabase';

import LoginScreen from './screens/LoginScreen';
import SignUpScreen from './screens/SignUpScreen';
import UpdatePasswordScreen from './screens/UpdatePasswordScreen';
import MainLayout from './screens/MainLayout';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [authScreen, setAuthScreen] = useState<'Login' | 'SignUp' | 'UpdatePassword'>('Login');
  const recoveryInProgressRef = useRef(false);

  useEffect(() => {
    const handleUrl = async (event: { url: string }) => {
      if (!event.url) return;
      try {
        const parsed = new URL(event.url);
        const queryParams = parsed.searchParams;
        const hashParams = new URLSearchParams(parsed.hash ? parsed.hash.slice(1) : '');

        const type = queryParams.get('type') || hashParams.get('type');
        const isRecoveryLink =
          type === 'recovery' || event.url.toLowerCase().includes('reset-password');

        const code = queryParams.get('code');
        if (code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (!error && isRecoveryLink) {
            recoveryInProgressRef.current = true;
            setAuthScreen('UpdatePassword');
          }
          return;
        }

        const tokenHash = queryParams.get('token_hash') || hashParams.get('token_hash');
        if (tokenHash && type === 'recovery') {
          const { error } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: 'recovery',
          });
          if (!error) {
            recoveryInProgressRef.current = true;
            setAuthScreen('UpdatePassword');
          }
          return;
        }

        const access_token = hashParams.get('access_token') || queryParams.get('access_token');
        const refresh_token = hashParams.get('refresh_token') || queryParams.get('refresh_token');
        if (access_token && refresh_token) {
          const { error } = await supabase.auth.setSession({ access_token, refresh_token });
          if (!error && isRecoveryLink) {
            recoveryInProgressRef.current = true;
            setAuthScreen('UpdatePassword');
          }
        }
      } catch {
        // Ignore malformed deep links
      }
    };

    Linking.getInitialURL().then((url) => {
      if (url) handleUrl({ url });
    });

    const urlSubscription = Linking.addEventListener('url', handleUrl);

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setLoading(false);
    });

    const { data: authSubscription } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      if (event === 'PASSWORD_RECOVERY') {
        recoveryInProgressRef.current = true;
        setAuthScreen('UpdatePassword');
      } else if (event === 'SIGNED_IN') {
        if (!recoveryInProgressRef.current) {
          setAuthScreen('Login');
        }
      } else if (event === 'SIGNED_OUT') {
        recoveryInProgressRef.current = false;
        setAuthScreen('Login');
      }
    });

    return () => {
      urlSubscription.remove();
      authSubscription.subscription.unsubscribe();
    };
  }, []);

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f4effc' }}>
        <ActivityIndicator size="large" color="#5138a1" />
      </View>
    );
  }

  if (!session || authScreen === 'UpdatePassword') {
    if (authScreen === 'UpdatePassword') {
      return (
        <UpdatePasswordScreen
          onComplete={() => {
            recoveryInProgressRef.current = false;
            setAuthScreen('Login');
          }}
        />
      );
    }
    if (authScreen === 'SignUp') {
      return <SignUpScreen onBack={() => setAuthScreen('Login')} />;
    }
    return (
      <LoginScreen
        onNavigateToSignUp={() => setAuthScreen('SignUp')}
        onRecoveryStarting={() => {
          recoveryInProgressRef.current = true;
        }}
        onRecoveryFailed={() => {
          recoveryInProgressRef.current = false;
        }}
        onRecoveryVerified={() => {
          recoveryInProgressRef.current = true;
          setAuthScreen('UpdatePassword');
        }}
      />
    );
  }

  return <MainLayout />;
}
