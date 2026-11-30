
import { useState, useEffect, createContext, useContext } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { browserAblage } from '@/utils/uebergabeEntwurf';
import { offeneUebergabeVergessen } from '@/utils/uebergabeSitzung';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Set up auth state listener FIRST
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session);
        setUser(session?.user ?? null);
        setLoading(false);
      }
    );

    // THEN check for existing session
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (error) console.error('[useAuth] getSession fehlgeschlagen:', error);
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const signOut = async () => {
    // Auf einem geteilten Gerät soll der Nächste nicht in der offenen Übergabe des Vorgängers landen
    // (utils/uebergabeSitzung.ts, Review 30.11.2026). Entwürfe bleiben, wie bisher, unter
    // „Angefangen auf diesem Gerät“.
    offeneUebergabeVergessen(browserAblage());
    setLoading(true);
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error('[useAuth] signOut fehlgeschlagen:', error);
    } else {
      setUser(null);
      setSession(null);
    }
    setLoading(false);
  };

  const value = {
    user,
    session,
    loading,
    signOut,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};
