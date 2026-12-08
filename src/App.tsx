import React, { useState, useEffect } from 'react';
import { Navbar } from './components/Navbar';
import { RepoInput } from './components/RepoInput';
import { RepoSummaryCard } from './components/RepoSummaryCard';
import { ReadmeEditor } from './components/ReadmeEditor';
import { PricingModal } from './components/PricingModal';
import { ExtensionModal } from './components/ExtensionModal';
import { SuccessBanner } from './components/SuccessBanner';
import { AuthModal } from './components/AuthModal';
import { authFetch, getEmail, clearSession, isSignedIn } from './lib/auth';
import {
  UserSubscription,
  PlanTier,
  PlanTierId,
  RepoAnalysis,
  ReadmeGenerationResult
} from './types';
import { Sparkles, Terminal, Shield, Zap, AlertCircle, ArrowRight, Github } from 'lucide-react';

const DEFAULT_TIER: PlanTier = {
  id: 'trial',
  name: 'Trial',
  priceDisplay: 'Free',
  priceNumeric: 0,
  interval: 'one-time',
  buildsAllowance: 1,
  rewritesAllowance: 0,
  description: 'One-time test build to experience AI README generation.',
  features: ['1 full README build', 'Shields.io dynamic badges', 'Auto-detected tech stack'],
};

const DEFAULT_SUB: UserSubscription = {
  planId: 'trial',
  status: 'trial',
  buildsUsed: 0,
  buildsAllowance: 1,
  rewritesUsed: 0,
  rewritesAllowance: 0,
  currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  autoRegenOnPush: false,
};

export default function App() {
  const [subscription, setSubscription] = useState<UserSubscription>(DEFAULT_SUB);
  const [tier, setTier] = useState<PlanTier>(DEFAULT_TIER);
  const [plans, setPlans] = useState<Record<PlanTierId, PlanTier>>({ trial: DEFAULT_TIER } as any);
  const [isPayPalConfigured, setIsPayPalConfigured] = useState<boolean>(false);
  const [paypalMode, setPaypalMode] = useState<string>('sandbox');
  const [appUrl, setAppUrl] = useState<string>('');

  // Modals & UI States
  const [isPricingOpen, setIsPricingOpen] = useState<boolean>(false);
  const [isAuthOpen, setIsAuthOpen] = useState<boolean>(false);
  const [userEmail, setUserEmail] = useState<string | null>(getEmail());
  const [isExtensionOpen, setIsExtensionOpen] = useState<boolean>(false);
  const [showSuccessBanner, setShowSuccessBanner] = useState<boolean>(false);
  const [justUpgradedTier, setJustUpgradedTier] = useState<PlanTier | null>(null);

  // Workflow State
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [analysis, setAnalysis] = useState<RepoAnalysis | null>(null);
  const [generation, setGeneration] = useState<ReadmeGenerationResult | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  // 1. Initial Load: Fetch Server Configuration & User Subscription
  useEffect(() => {
    async function loadConfig() {
      try {
        const configRes = await fetch('/api/config');
        if (configRes.ok) {
          const configData = await configRes.json();
          setIsPayPalConfigured(Boolean(configData.paypalConfigured));
          setPaypalMode(configData.paypalMode || 'sandbox');
          setPlans(configData.plans);
          setAppUrl(configData.appUrl || window.location.origin);
        }

        const subRes = isSignedIn() ? await authFetch('/api/user/subscription') : null;
        if (subRes && subRes.ok) {
          const subData = await subRes.json();
          setSubscription(subData.subscription);
          setTier(subData.tier);
        }
      } catch (err) {
        console.error('Failed to load initial configuration:', err);
      }
    }

    loadConfig();
  }, []);

  // 2. Checkout Redirect Handling (?checkout=success or ?checkout=paypal_success)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkoutStatus = params.get('checkout');
    const sessionId = params.get('session_id') || params.get('order_id');
    const planParam = params.get('plan');
    const providerParam = params.get('provider') || (checkoutStatus === 'paypal_success' ? 'paypal' : undefined);
    const repoParam = params.get('repo');

    if (checkoutStatus === 'paypal_success' && sessionId && planParam) {
      // Verify session with server
      const verifyQuery = new URLSearchParams({
        session_id: sessionId,
        plan: planParam,
      });
      if (providerParam) {
        verifyQuery.set('provider', providerParam);
      }

      authFetch(`/api/checkout/verify-session?${verifyQuery.toString()}`)
        .then((res) => res.json())
        .then((data) => {
          if (data.verified) {
            setSubscription(data.subscription);
            setTier(data.tier);
            setJustUpgradedTier(data.tier);
            setShowSuccessBanner(true);
            // Clean URL
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        })
        .catch((err) => console.error('Error verifying checkout return:', err));
    }

    // Auto-analyze if repo parameter was passed (e.g. from Chrome Extension)
    if (repoParam) {
      handleAnalyzeAndGenerate(repoParam);
    }
  }, []);

  // 3. Workflow: Analyze Repo & Generate Turnkey README
  const handleAnalyzeAndGenerate = async (
    repoUrl: string,
    githubToken?: string,
    tone = 'modern-engineering',
    customInstructions?: string
  ) => {
    if (!isSignedIn()) {
      setIsAuthOpen(true);
      setErrorNotice('Sign in (free) so your trial build is tied to your account.');
      return;
    }
    setIsAnalyzing(true);
    setErrorNotice(null);

    try {
      // Step A: Analyze repository
      const analyzeRes = await fetch('/api/github/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl, githubToken }),
      });

      const analyzeData = await analyzeRes.json();
      if (!analyzeRes.ok) {
        throw new Error(analyzeData.error || 'Failed to analyze repository');
      }

      setAnalysis(analyzeData.analysis);

      // Step B: Generate README via Gemini AI
      const genRes = await authFetch('/api/generate/readme', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          analysis: analyzeData.analysis,
          tone,
          customInstructions,
        }),
      });

      const genData = await genRes.json();
      if (!genRes.ok) {
        if (genData.code === 'LIMIT_REACHED') {
          setIsPricingOpen(true);
          throw new Error(`Build limit reached for your current ${tier.name} tier (${subscription.buildsUsed}/${subscription.buildsAllowance}). Please upgrade to generate more READMEs.`);
        }
        throw new Error(genData.error || 'Failed to generate README');
      }

      setGeneration(genData.result);
      if (genData.subscription) {
        setSubscription(genData.subscription);
      }
      if (genData.tier) {
        setTier(genData.tier);
      }
    } catch (err: any) {
      console.error('Generation error:', err);
      setErrorNotice(err.message || 'An error occurred during README generation.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const canBuild = subscription.buildsUsed < subscription.buildsAllowance;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Navbar */}
      <Navbar
        subscription={subscription}
        tier={tier}
        onOpenPricing={() => setIsPricingOpen(true)}
        onOpenExtension={() => setIsExtensionOpen(true)}
        userEmail={userEmail}
        onSignIn={() => setIsAuthOpen(true)}
        onSignOut={() => { clearSession(); setUserEmail(null); setSubscription(DEFAULT_SUB); setTier(DEFAULT_TIER); }}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        {/* Success Banner upon returning from Checkout */}
        {showSuccessBanner && justUpgradedTier && (
          <SuccessBanner
            tier={justUpgradedTier}
            subscription={subscription}
            onDismiss={() => setShowSuccessBanner(false)}
          />
        )}

        {/* Hero Section */}
        <div className="text-center max-w-3xl mx-auto mb-8 sm:mb-12">
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 text-xs font-semibold mb-4">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
            <span>Turn-key Production Documentation Engine</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-tight">
            One Click: Repo In, <br className="hidden sm:inline" />
            <span className="bg-gradient-to-r from-indigo-400 via-violet-300 to-amber-200 bg-clip-text text-transparent">
              README & API Docs Out
            </span>
          </h1>
          <p className="mt-3 text-sm sm:text-base text-slate-400 max-w-2xl mx-auto leading-relaxed">
            Auto-detects frameworks, dependencies, and entrypoints. Generates dynamic Shields.io badges, installation tabs, runnable usage examples, and architecture diagrams in seconds.
          </p>
        </div>

        {/* Error Notice */}
        {errorNotice && (
          <div className="max-w-3xl mx-auto mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs sm:text-sm flex items-start justify-between gap-3">
            <div className="flex items-start space-x-2.5">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0 text-rose-400" />
              <span>{errorNotice}</span>
            </div>
            {!canBuild && (
              <button
                onClick={() => setIsPricingOpen(true)}
                className="flex-shrink-0 px-3 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-semibold transition-colors"
              >
                Upgrade Plan
              </button>
            )}
          </div>
        )}

        {/* Repo Input Box */}
        <div className="max-w-4xl mx-auto mb-8">
          <RepoInput
            onAnalyze={handleAnalyzeAndGenerate}
            isLoading={isAnalyzing}
            canBuild={canBuild}
            onOpenPricing={() => setIsPricingOpen(true)}
          />
        </div>

        {/* Repository Summary Card */}
        {analysis && (
          <div className="max-w-5xl mx-auto">
            <RepoSummaryCard analysis={analysis} />
          </div>
        )}

        {/* README Editor, Live GitHub Preview & Section Rewriter */}
        {generation && analysis && (
          <div className="max-w-5xl mx-auto mb-12">
            <ReadmeEditor
              generation={generation}
              analysis={analysis}
              subscription={subscription}
              tier={tier}
              onOpenPricing={() => setIsPricingOpen(true)}
              onUpdateGeneration={(newRes) => setGeneration(newRes)}
              onUpdateSubscription={(newSub) => setSubscription(newSub)}
            />
          </div>
        )}

        {/* Feature Highlights Grid */}
        {!generation && (
          <div className="max-w-5xl mx-auto mt-12 grid grid-cols-1 md:grid-cols-3 gap-6 pt-12 border-t border-slate-800/80">
            <div className="p-6 rounded-2xl bg-slate-900/50 border border-slate-800">
              <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center mb-4">
                <Shield className="w-5 h-5 text-indigo-400" />
              </div>
              <h3 className="text-base font-bold text-white mb-1.5">Dynamic Shields & Badges</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Live GitHub stars, forks, license, versioning, and detected tech stack badges ready to drop into GitHub.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-slate-900/50 border border-slate-800">
              <div className="w-10 h-10 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center mb-4">
                <Terminal className="w-5 h-5 text-violet-400" />
              </div>
              <h3 className="text-base font-bold text-white mb-1.5">API & Endpoint Extraction</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Automatically parses routes, exported functions, and CLI options into clean tables with runnable code snippets.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-slate-900/50 border border-slate-800">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mb-4">
                <Zap className="w-5 h-5 text-amber-300" />
              </div>
              <h3 className="text-base font-bold text-white mb-1.5">Modular AI Section Rewrites</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Need more install steps or an architecture diagram? Re-generate individual sections without losing your edits.
              </p>
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="w-full border-t border-slate-800/80 py-8 bg-slate-950 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center space-x-2">
            <span className="font-semibold text-slate-400">Readme App</span>
            <span>•</span>
            <span>Production Turnkey Architecture</span>
          </div>

          <div className="flex items-center space-x-4">
            <button
              onClick={() => setIsPricingOpen(true)}
              className="hover:text-slate-300 transition-colors"
            >
              Pricing Spec (Starter $2.99 / Pro $9.99 / Pro Annual $93.99)
            </button>
            <span>•</span>
            <button
              onClick={() => setIsExtensionOpen(true)}
              className="hover:text-slate-300 transition-colors"
            >
              Chrome Extension
            </button>
          </div>
        </div>
      </footer>

      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onSignedIn={(email, sub, t) => { setUserEmail(email); setSubscription(sub); setTier(t); }}
      />

      {/* Pricing & PayPal Checkout Modal */}
      <PricingModal
        isOpen={isPricingOpen}
        onClose={() => setIsPricingOpen(false)}
        currentSubscription={subscription}
        plans={plans}
        isPayPalConfigured={isPayPalConfigured}
        paypalMode={paypalMode}
        onSubscriptionUpdated={(newSub, newTier) => {
          setSubscription(newSub);
          setTier(newTier);
          setJustUpgradedTier(newTier);
          setShowSuccessBanner(true);
        }}
      />

      {/* Chrome Extension Companion Modal */}
      <ExtensionModal
        isOpen={isExtensionOpen}
        onClose={() => setIsExtensionOpen(false)}
        appUrl={appUrl}
      />
    </div>
  );
}
