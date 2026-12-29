import React, { useState } from 'react';
import { X, Loader2, Lock } from 'lucide-react';
import { setSession } from '../lib/auth';
import { UserSubscription, PlanTier } from '../types';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSignedIn: (email: string, sub: UserSubscription, tier: PlanTier) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose, onSignedIn }) => {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sign-in failed');
      setSession(data.token, data.user.email);
      onSignedIn(data.user.email, data.subscription, data.tier);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-slate-900 border border-slate-800 p-6 relative">
        <button onClick={onClose} className="absolute top-3 right-3 text-slate-400 hover:text-white" aria-label="Close">
          <X className="w-5 h-5" />
        </button>
        <h2 className="text-lg font-bold text-white flex items-center gap-2">
          <Lock className="w-5 h-5 text-indigo-400" />
          {mode === 'register' ? 'Create your account' : 'Sign in'}
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          Your trial build and paid plan are tied to your account. After registering, verify your email from the link we send — verified email is required to claim QR payments.
        </p>
        <form onSubmit={submit} className="mt-4 space-y-3">
          <input
            type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder="Email" autoComplete="email"
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-white"
          />
          <input
            type="password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (10+ characters)"
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-white"
          />
          {error && <p className="text-xs text-rose-300">{error}</p>}
          <button
            type="submit" disabled={loading}
            className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3 py-2 text-sm font-semibold text-white flex items-center justify-center gap-2"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === 'register' ? 'Create account & start trial' : 'Sign in'}
          </button>
        </form>
        <button
          onClick={() => { setMode(mode === 'register' ? 'login' : 'register'); setError(null); }}
          className="mt-3 text-xs text-indigo-300 hover:text-indigo-200"
        >
          {mode === 'register' ? 'Already have an account? Sign in' : 'New here? Create an account'}
        </button>
      </div>
    </div>
  );
};
