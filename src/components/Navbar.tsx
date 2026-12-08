import React from 'react';
import { Sparkles, Terminal, CreditCard, Puzzle, CheckCircle2, Zap } from 'lucide-react';
import { PlanTier, UserSubscription } from '../types';

interface NavbarProps {
  subscription: UserSubscription;
  tier: PlanTier;
  onOpenPricing: () => void;
  onOpenExtension: () => void;
  userEmail?: string | null;
  onSignIn?: () => void;
  onSignOut?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  subscription,
  tier,
  onOpenPricing,
  onOpenExtension,
  userEmail,
  onSignIn,
  onSignOut,
}) => {
  const isTrial = subscription.planId === 'trial';
  const buildsRemaining = Math.max(0, subscription.buildsAllowance - subscription.buildsUsed);

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-800/80 bg-slate-950/80 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* Brand */}
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 p-0.5 shadow-lg shadow-indigo-500/20 flex items-center justify-center">
            <div className="w-full h-full bg-slate-950 rounded-[10px] flex items-center justify-center">
              <Terminal className="w-5 h-5 text-indigo-400" />
            </div>
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="font-bold text-lg tracking-tight text-white">Readme App</span>
              <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                v2 Engine
              </span>
            </div>
            <p className="text-xs text-slate-400 hidden sm:block">AI-generated READMEs & API docs for GitHub</p>
          </div>
        </div>

        {/* Right side controls */}
        <div className="flex items-center space-x-3">
          {/* Subscription Quota Status Badge */}
          <div
            className="hidden md:flex items-center space-x-2 bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-300"
            title={
              subscription.monthlyResetDate
                ? `Next monthly quota reset: ${new Date(subscription.monthlyResetDate).toLocaleDateString()} (Unused writes do not roll over)`
                : undefined
            }
          >
            <div className="flex items-center space-x-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="font-medium text-white">{tier.name}</span>
            </div>
            <span className="text-slate-600">|</span>
            <span>
              Builds: <strong className="text-white">{subscription.buildsUsed}</strong>/{subscription.buildsAllowance}
            </span>
            {subscription.rewritesAllowance > 0 && (
              <>
                <span className="text-slate-600">|</span>
                <span>
                  Rewrites: <strong className="text-white">{subscription.rewritesUsed}</strong>/{subscription.rewritesAllowance}
                </span>
              </>
            )}
            {subscription.monthlyResetDate && (
              <span className="text-[10px] text-amber-300/80 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20 hidden lg:inline">
                No Rollover
              </span>
            )}
          </div>

          {userEmail ? (
            <button onClick={onSignOut} title={userEmail}
              className="text-xs font-medium text-slate-300 hover:text-white px-3 py-2 rounded-lg border border-slate-800 hover:border-slate-700 bg-slate-900/60 transition-colors">
              Sign out
            </button>
          ) : (
            <button onClick={onSignIn}
              className="text-xs font-semibold text-white px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 transition-colors">
              Sign in
            </button>
          )}

          {/* Chrome Extension Modal Button */}
          <button
            id="open-extension-modal-btn"
            onClick={onOpenExtension}
            className="hidden sm:inline-flex items-center space-x-1.5 text-xs font-medium text-slate-300 hover:text-white px-3 py-2 rounded-lg border border-slate-800 hover:border-slate-700 bg-slate-900/60 transition-colors"
          >
            <Puzzle className="w-3.5 h-3.5 text-violet-400" />
            <span>Chrome Extension</span>
          </button>

          {/* Pricing / Upgrade Button */}
          <button
            id="open-pricing-modal-btn"
            onClick={onOpenPricing}
            className={`inline-flex items-center space-x-2 text-xs font-semibold px-3.5 py-2 rounded-lg shadow-sm transition-all ${
              isTrial
                ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white hover:from-indigo-500 hover:to-violet-500 shadow-indigo-500/25'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
            }`}
          >
            {isTrial ? (
              <>
                <Zap className="w-3.5 h-3.5 text-amber-300" />
                <span>Upgrade ({buildsRemaining} left)</span>
              </>
            ) : (
              <>
                <CreditCard className="w-3.5 h-3.5 text-indigo-400" />
                <span>Plans & Billing</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
