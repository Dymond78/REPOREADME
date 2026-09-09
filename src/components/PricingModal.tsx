import React, { useState } from 'react';
import {
  X,
  Check,
  Zap,
  Sparkles,
  Shield,
  AlertCircle,
  ArrowRight,
  Loader2,
  CreditCard,
  Lock,
  Wallet,
  CheckCircle2,
  ExternalLink,
  QrCode,
  Copy,
  Calendar,
  RefreshCw,
} from 'lucide-react';
import { PlanTier, PlanTierId, UserSubscription } from '../types';

interface PricingModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentSubscription: UserSubscription;
  plans: Record<PlanTierId, PlanTier>;
  isStripeConfigured: boolean;
  isPayPalConfigured?: boolean;
  paypalMode?: string;
  onSubscriptionUpdated: (sub: UserSubscription, tier: PlanTier) => void;
}

export const PricingModal: React.FC<PricingModalProps> = ({
  isOpen,
  onClose,
  currentSubscription,
  plans,
  isStripeConfigured,
  isPayPalConfigured = false,
  paypalMode = 'sandbox',
  onSubscriptionUpdated,
}) => {
  const [paymentMethod, setPaymentMethod] = useState<'paypal_qr' | 'paypal' | 'stripe'>('paypal_qr');
  const [loadingTier, setLoadingTier] = useState<PlanTierId | null>(null);
  const [userEmail, setUserEmail] = useState<string>('mattdymond78@gmail.com');
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [selectedQrTier, setSelectedQrTier] = useState<PlanTier | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [isSimulatingCycle, setIsSimulatingCycle] = useState<boolean>(false);
  const [cycleNotice, setCycleNotice] = useState<string | null>(null);

  // PayPal active order state
  const [activePayPalOrder, setActivePayPalOrder] = useState<{
    tier: PlanTier;
    orderId: string;
    approvalUrl?: string;
    mode: string;
  } | null>(null);
  const [isCapturingPayPal, setIsCapturingPayPal] = useState<boolean>(false);

  if (!isOpen) return null;

  // Handle Stripe Checkout
  const handleStripeCheckout = async (tierId: PlanTierId) => {
    if (tierId === 'trial') return;
    setLoadingTier(tierId);
    setCheckoutError(null);

    try {
      const res = await fetch('/api/checkout/create-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tierId,
          userEmail,
          userId: 'default-user',
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to initiate Stripe checkout');
      }

      if (data.checkoutUrl) {
        if (data.checkoutUrl.startsWith('https://checkout.stripe.com')) {
          window.location.href = data.checkoutUrl;
          return;
        }

        // Local / simulated session
        const verifyRes = await fetch(
          `/api/checkout/verify-session?session_id=${data.sessionId}&plan=${tierId}&userId=default-user&simulated=true`
        );
        const verifyData = await verifyRes.json();
        if (verifyData.verified) {
          onSubscriptionUpdated(verifyData.subscription, verifyData.tier);
          onClose();
        } else {
          window.location.href = data.checkoutUrl;
        }
      }
    } catch (err: any) {
      console.error('Stripe checkout error:', err);
      setCheckoutError(err.message || 'An error occurred while creating checkout session');
    } finally {
      setLoadingTier(null);
    }
  };

  // Handle PayPal Order Initiation
  const handlePayPalStart = async (tier: PlanTier) => {
    if (tier.id === 'trial') return;
    setLoadingTier(tier.id);
    setCheckoutError(null);

    try {
      const res = await fetch('/api/paypal/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tierId: tier.id,
          userEmail,
          userId: 'default-user',
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create PayPal order');
      }

      setActivePayPalOrder({
        tier,
        orderId: data.orderId,
        approvalUrl: data.approvalUrl,
        mode: data.mode || 'paypal_sandbox',
      });
    } catch (err: any) {
      console.error('PayPal initiation error:', err);
      setCheckoutError(err.message || 'Failed to initialize PayPal order');
    } finally {
      setLoadingTier(null);
    }
  };

  // Handle PayPal Capture & Subscription Activation
  const handlePayPalCapture = async () => {
    if (!activePayPalOrder) return;
    setIsCapturingPayPal(true);
    setCheckoutError(null);

    try {
      const res = await fetch('/api/paypal/capture-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: activePayPalOrder.orderId,
          tierId: activePayPalOrder.tier.id,
          userId: 'default-user',
          userEmail,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.verified) {
        throw new Error(data.error || 'PayPal capture failed');
      }

      onSubscriptionUpdated(data.subscription, data.tier);
      setActivePayPalOrder(null);
      onClose();
    } catch (err: any) {
      console.error('PayPal capture error:', err);
      setCheckoutError(err.message || 'Failed to capture PayPal payment');
    } finally {
      setIsCapturingPayPal(false);
    }
  };

  // Immediate QR Payment Activation
  const handleActivateFromQr = async (tier: PlanTier) => {
    setLoadingTier(tier.id);
    setCheckoutError(null);

    try {
      const res = await fetch('/api/user/subscription/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: 'default-user',
          planId: tier.id,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to activate plan');
      }

      onSubscriptionUpdated(data.subscription, data.tier);
      setSelectedQrTier(null);
      onClose();
    } catch (err: any) {
      console.error('Activation error:', err);
      setCheckoutError(err.message || 'Failed to activate plan');
    } finally {
      setLoadingTier(null);
    }
  };

  // Simulate 30-day Quota Cycle Turnover
  const handleSimulateRollover = async () => {
    setIsSimulatingCycle(true);
    setCycleNotice(null);
    try {
      const res = await fetch('/api/user/subscription/simulate-month-rollover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'default-user' }),
      });
      const data = await res.json();
      if (res.ok) {
        onSubscriptionUpdated(data.subscription, data.tier);
        setCycleNotice('Cycle reset applied! Builds and rewrites reset to fresh monthly allowance with zero rollover.');
      }
    } catch (err: any) {
      console.error('Cycle simulation error:', err);
    } finally {
      setIsSimulatingCycle(false);
    }
  };

  const copyQrLink = (url: string) => {
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  // Helper for QR code image path
  const getQrImage = (tierId: PlanTierId) => {
    if (tierId === 'starter') return '/RepoReadme-qrcode.png';
    if (tierId === 'pro') return '/RepoReadme-mth-qrcode.png';
    if (tierId === 'pro_annual') return '/RepoReadme-yearly-qrcode (1).png';
    return '';
  };

  // Helper for QR link
  const getQrUrl = (tierId: PlanTierId) => {
    if (tierId === 'starter') return 'https://www.paypal.com/ncp/payment/VN39XMVC4PL2E';
    if (tierId === 'pro') return 'https://www.paypal.com/ncp/payment/2JMH8JEG4EQ3L';
    if (tierId === 'pro_annual') return 'https://www.paypal.com/ncp/payment/QZMZWCRHSJTPQ';
    return '';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
      <div className="relative w-full max-w-5xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-8">
        {/* Header */}
        <div className="relative px-6 py-6 sm:px-8 sm:py-8 border-b border-slate-800 bg-gradient-to-b from-slate-800/40 to-slate-900">
          <button
            id="close-pricing-modal"
            onClick={onClose}
            className="absolute top-6 right-6 text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="max-w-2xl">
            <span className="inline-flex items-center space-x-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 mb-3">
              <Sparkles className="w-3 h-3" />
              <span>Turnkey Production Checkout</span>
            </span>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Straightforward Plans for Open Source & Teams
            </h2>
            <p className="mt-2 text-sm text-slate-400 leading-relaxed">
              Scan with your phone or checkout online. Yearly subscribers receive <strong>20 full README writes & 15 rewrites every month</strong> (strictly no rollover).
            </p>
          </div>

          {/* Payment Method Selector & Gateway Status */}
          <div className="mt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-800/80">
            {/* Toggle Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800 self-start">
              <button
                id="select-paypal-qr-tab"
                onClick={() => setPaymentMethod('paypal_qr')}
                className={`flex items-center space-x-2 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  paymentMethod === 'paypal_qr'
                    ? 'bg-[#ffc439] text-[#003087] shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>PayPal QR Code</span>
                <span className="text-[10px] uppercase font-extrabold px-1.5 py-0.2 rounded bg-[#003087]/15 text-[#003087]">
                  Scan to Pay
                </span>
              </button>

              <button
                id="select-paypal-tab"
                onClick={() => setPaymentMethod('paypal')}
                className={`flex items-center space-x-2 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  paymentMethod === 'paypal'
                    ? 'bg-[#003087] text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Wallet className="w-3.5 h-3.5 text-[#ffc439]" />
                <span>PayPal Checkout</span>
              </button>

              <button
                id="select-stripe-tab"
                onClick={() => setPaymentMethod('stripe')}
                className={`flex items-center space-x-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  paymentMethod === 'stripe'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>Credit / Debit Card</span>
              </button>
            </div>

            {/* Live Gateway Status Badge */}
            <div className="flex items-center space-x-2 text-xs text-slate-400">
              {paymentMethod === 'paypal_qr' ? (
                <div className="flex items-center space-x-1.5 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-md text-emerald-300">
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Official PayPal QR Codes Ready</span>
                </div>
              ) : paymentMethod === 'paypal' ? (
                <div className="flex items-center space-x-1.5 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-md text-amber-300">
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    PayPal Gateway: {isPayPalConfigured ? `Live (${paypalMode})` : 'Turnkey Ready (Sandbox/Test Active)'}
                  </span>
                </div>
              ) : (
                <div className="flex items-center space-x-1.5 bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-1 rounded-md text-indigo-300">
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>
                    Stripe Gateway: {isStripeConfigured ? 'Live Checkout' : 'Turnkey Ready (Test Active)'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {checkoutError && (
            <div className="mt-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{checkoutError}</span>
            </div>
          )}

          {cycleNotice && (
            <div className="mt-4 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              <span>{cycleNotice}</span>
            </div>
          )}
        </div>

        {/* Current Subscription & Rollover Policy Status Banner */}
        {currentSubscription.status === 'active' && (
          <div className="px-6 py-3 bg-slate-950/80 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center space-x-2 text-slate-300">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>Current Plan: <strong className="text-white">{plans[currentSubscription.planId]?.name || currentSubscription.planId}</strong></span>
              <span className="text-slate-600">•</span>
              <span>Builds: <strong className="text-white">{currentSubscription.buildsUsed}</strong> / {currentSubscription.buildsAllowance}</span>
              <span className="text-slate-600">•</span>
              <span>Rewrites: <strong className="text-white">{currentSubscription.rewritesUsed}</strong> / {currentSubscription.rewritesAllowance}</span>
            </div>

            <div className="flex items-center space-x-3 text-slate-400">
              {currentSubscription.monthlyResetDate && (
                <div className="flex items-center space-x-1 text-amber-300/90">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>
                    Quota Resets: {new Date(currentSubscription.monthlyResetDate).toLocaleDateString()} <strong>(Strictly No Rollover)</strong>
                  </span>
                </div>
              )}

              <button
                onClick={handleSimulateRollover}
                disabled={isSimulatingCycle}
                className="inline-flex items-center space-x-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer border border-slate-700"
                title="Test and verify that unused writes do not carry over to the new monthly cycle"
              >
                <RefreshCw className={`w-3 h-3 ${isSimulatingCycle ? 'animate-spin' : ''}`} />
                <span>Simulate Monthly Reset</span>
              </button>
            </div>
          </div>
        )}

        {/* Pricing Cards Grid */}
        <div className="p-6 sm:p-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {/* 1. Trial */}
          <div
            className={`rounded-xl p-5 border flex flex-col justify-between ${
              currentSubscription.planId === 'trial'
                ? 'border-indigo-500/50 bg-indigo-950/10'
                : 'border-slate-800 bg-slate-900/50'
            }`}
          >
            <div>
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-white text-base">Trial</h3>
                {currentSubscription.planId === 'trial' && (
                  <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    Current
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-1 min-h-[32px]">
                One-time trial to experience AI README generation.
              </p>
              <div className="mt-4 flex items-baseline">
                <span className="text-2xl font-bold text-white">Free</span>
                <span className="text-xs text-slate-400 ml-1">/ one-time</span>
              </div>
              <div className="mt-2 text-xs font-medium text-indigo-300 bg-indigo-500/10 px-2 py-1 rounded">
                1 full build
              </div>

              <ul className="mt-5 space-y-2.5 text-xs text-slate-300">
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span>1 complete README build</span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span>Dynamic Shields.io badges</span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span>Auto-detected tech stack</span>
                </li>
              </ul>
            </div>

            <button
              disabled
              className="mt-6 w-full py-2.5 px-3 rounded-lg text-xs font-semibold bg-slate-800 text-slate-400 cursor-not-allowed text-center"
            >
              {currentSubscription.planId === 'trial' ? 'Current Plan' : 'Free Trial'}
            </button>
          </div>

          {/* 2. Starter ($2.99/mo) */}
          <div
            className={`rounded-xl p-5 border flex flex-col justify-between ${
              currentSubscription.planId === 'starter'
                ? 'border-indigo-500/50 bg-indigo-950/20'
                : 'border-slate-800 bg-slate-900/50'
            }`}
          >
            <div>
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-white text-base">Starter</h3>
                {currentSubscription.planId === 'starter' && (
                  <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                    Active
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-1 min-h-[32px]">
                Indie devs maintaining a handful of repositories.
              </p>
              <div className="mt-4 flex items-baseline">
                <span className="text-2xl font-bold text-white">$2.99</span>
                <span className="text-xs text-slate-400 ml-1">/ month</span>
              </div>
              <div className="mt-2 text-xs font-medium text-indigo-300 bg-indigo-500/10 px-2 py-1 rounded">
                5 full + 3 rewrites / mo
              </div>

              {/* QR Code Preview in QR mode */}
              {paymentMethod === 'paypal_qr' && (
                <div className="mt-4 p-3 bg-white rounded-xl border border-slate-700 flex flex-col items-center text-center shadow-inner">
                  <img
                    src="/RepoReadme-qrcode.png"
                    alt="Starter QR Code"
                    className="w-28 h-28 object-contain"
                  />
                  <span className="text-[10px] font-bold text-slate-900 mt-1">Scan with PayPal / Camera</span>
                </div>
              )}

              <ul className="mt-4 space-y-2 text-xs text-slate-300">
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span><strong>5 full README builds</strong> / mo</span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span><strong>3 section rewrites</strong> / mo</span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span>No rollover of unused writes</span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span>API-doc endpoint extractor</span>
                </li>
              </ul>
            </div>

            <div className="mt-5 space-y-2">
              {paymentMethod === 'paypal_qr' ? (
                <>
                  <button
                    onClick={() => setSelectedQrTier(plans.starter || { id: 'starter', name: 'Starter', priceNumeric: 2.99, priceDisplay: '$2.99', interval: 'month', buildsAllowance: 5, rewritesAllowance: 3, description: '', features: [], qrCodeUrl: getQrUrl('starter'), qrCodeImage: getQrImage('starter') })}
                    className="w-full py-2.5 px-3 rounded-lg text-xs font-bold bg-[#ffc439] hover:bg-[#f4b628] text-[#003087] shadow-sm flex items-center justify-center space-x-1.5 transition-all cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>View QR & Checkout</span>
                  </button>
                  <a
                    href={getQrUrl('starter')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-1.5 px-2 rounded-lg text-[11px] font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 flex items-center justify-center space-x-1 transition-colors"
                  >
                    <span>Direct PayPal Link</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </>
              ) : paymentMethod === 'paypal' ? (
                <button
                  id="checkout-starter-paypal-btn"
                  onClick={() => handlePayPalStart(plans.starter || { id: 'starter', name: 'Starter', priceNumeric: 2.99, priceDisplay: '$2.99', interval: 'month', buildsAllowance: 5, rewritesAllowance: 3, description: '', features: [] })}
                  disabled={loadingTier === 'starter' || currentSubscription.planId === 'starter'}
                  className="w-full py-2.5 px-3 rounded-lg text-xs font-bold bg-[#ffc439] hover:bg-[#f4b628] text-[#003087] shadow-sm flex items-center justify-center space-x-1 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {loadingTier === 'starter' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : currentSubscription.planId === 'starter' ? (
                    <span>Current Plan</span>
                  ) : (
                    <>
                      <span>Pay with</span>
                      <span className="font-extrabold tracking-tight">PayPal</span>
                      <ArrowRight className="w-3 h-3 ml-1" />
                    </>
                  )}
                </button>
              ) : (
                <button
                  id="checkout-starter-btn"
                  onClick={() => handleStripeCheckout('starter')}
                  disabled={loadingTier === 'starter' || currentSubscription.planId === 'starter'}
                  className="w-full py-2.5 px-3 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 flex items-center justify-center space-x-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {loadingTier === 'starter' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : currentSubscription.planId === 'starter' ? (
                    <span>Current Plan</span>
                  ) : (
                    <>
                      <CreditCard className="w-3 h-3" />
                      <span>Select Starter</span>
                      <ArrowRight className="w-3 h-3 ml-1" />
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* 3. Pro ($9.99/mo) - POPULAR */}
          <div className="relative rounded-xl p-5 border border-indigo-500/70 bg-gradient-to-b from-indigo-950/40 to-slate-900 flex flex-col justify-between shadow-lg shadow-indigo-950/50">
            <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 bg-gradient-to-r from-indigo-500 to-violet-500 text-white text-[10px] font-bold uppercase tracking-wider rounded-full shadow">
              Most Popular
            </div>

            <div>
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-white text-base">Pro</h3>
                {currentSubscription.planId === 'pro' && (
                  <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                    Active
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-1 min-h-[32px]">
                Active open-source maintainers and fast shipping teams.
              </p>
              <div className="mt-4 flex items-baseline">
                <span className="text-2xl font-bold text-white">$9.99</span>
                <span className="text-xs text-slate-400 ml-1">/ month</span>
              </div>
              <div className="mt-2 text-xs font-semibold text-indigo-200 bg-indigo-500/20 px-2 py-1 rounded">
                15 full + 10 rewrites / mo
              </div>

              {/* QR Code Preview in QR mode */}
              {paymentMethod === 'paypal_qr' && (
                <div className="mt-4 p-3 bg-white rounded-xl border border-indigo-400 flex flex-col items-center text-center shadow-inner">
                  <img
                    src="/RepoReadme-mth-qrcode.png"
                    alt="Pro Monthly QR Code"
                    className="w-28 h-28 object-contain"
                  />
                  <span className="text-[10px] font-bold text-slate-900 mt-1">Scan with PayPal / Camera</span>
                </div>
              )}

              <ul className="mt-4 space-y-2 text-xs text-slate-200">
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span>
                    <strong>15 full builds</strong> / mo
                  </span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span>
                    <strong>10 rewrites</strong> / mo (no rollover)
                  </span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span>
                    <strong>Re-generation on push</strong> (GitHub App)
                  </span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-indigo-400 mt-0.5 flex-shrink-0" />
                  <span>Mermaid Architecture diagrams</span>
                </li>
              </ul>
            </div>

            <div className="mt-5 space-y-2">
              {paymentMethod === 'paypal_qr' ? (
                <>
                  <button
                    onClick={() => setSelectedQrTier(plans.pro || { id: 'pro', name: 'Pro', priceNumeric: 9.99, priceDisplay: '$9.99', interval: 'month', buildsAllowance: 15, rewritesAllowance: 10, description: '', features: [], qrCodeUrl: getQrUrl('pro'), qrCodeImage: getQrImage('pro') })}
                    className="w-full py-2.5 px-3 rounded-lg text-xs font-bold bg-[#ffc439] hover:bg-[#f4b628] text-[#003087] shadow-md flex items-center justify-center space-x-1.5 transition-all cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>View QR & Checkout</span>
                  </button>
                  <a
                    href={getQrUrl('pro')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-1.5 px-2 rounded-lg text-[11px] font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 flex items-center justify-center space-x-1 transition-colors"
                  >
                    <span>Direct PayPal Link</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </>
              ) : paymentMethod === 'paypal' ? (
                <button
                  id="checkout-pro-paypal-btn"
                  onClick={() => handlePayPalStart(plans.pro || { id: 'pro', name: 'Pro', priceNumeric: 9.99, priceDisplay: '$9.99', interval: 'month', buildsAllowance: 15, rewritesAllowance: 10, description: '', features: [] })}
                  disabled={loadingTier === 'pro' || currentSubscription.planId === 'pro'}
                  className="w-full py-2.5 px-3 rounded-lg text-xs font-bold bg-[#ffc439] hover:bg-[#f4b628] text-[#003087] shadow-lg shadow-amber-500/20 flex items-center justify-center space-x-1 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {loadingTier === 'pro' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : currentSubscription.planId === 'pro' ? (
                    <span>Current Plan</span>
                  ) : (
                    <>
                      <Zap className="w-3 h-3 text-[#003087]" />
                      <span>Upgrade with</span>
                      <span className="font-extrabold tracking-tight">PayPal</span>
                      <ArrowRight className="w-3 h-3 ml-1" />
                    </>
                  )}
                </button>
              ) : (
                <button
                  id="checkout-pro-btn"
                  onClick={() => handleStripeCheckout('pro')}
                  disabled={loadingTier === 'pro' || currentSubscription.planId === 'pro'}
                  className="w-full py-2.5 px-3 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white shadow-md shadow-indigo-600/30 flex items-center justify-center space-x-1.5 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {loadingTier === 'pro' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : currentSubscription.planId === 'pro' ? (
                    <span>Current Plan</span>
                  ) : (
                    <>
                      <Zap className="w-3 h-3 text-amber-300" />
                      <span>Upgrade to Pro</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* 4. Pro Annual ($93.99/yr) - 20 full writes & 15 rewrites / mo (no rollover) */}
          <div
            className={`relative rounded-xl p-5 border flex flex-col justify-between ${
              currentSubscription.planId === 'pro_annual'
                ? 'border-amber-500/80 bg-amber-950/20 shadow-lg shadow-amber-950/30'
                : 'border-slate-800 bg-slate-900/50 hover:border-amber-500/40'
            }`}
          >
            <div className="absolute -top-3 right-4 px-2.5 py-0.5 bg-amber-500 text-slate-950 text-[10px] font-extrabold uppercase tracking-wider rounded-full shadow">
              Strictly No Rollover
            </div>

            <div>
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-white text-base">Pro Annual</h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                  Save 21%
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 min-h-[32px]">
                High capacity: 20 full writes & 15 rewrites each month.
              </p>
              <div className="mt-4 flex items-baseline">
                <span className="text-2xl font-bold text-white">$93.99</span>
                <span className="text-xs text-slate-400 ml-1">/ year</span>
              </div>
              <div className="mt-2 text-xs font-bold text-amber-300 bg-amber-500/15 border border-amber-500/30 px-2 py-1 rounded">
                20 full writes + 15 rewrites / mo
              </div>

              {/* QR Code Preview in QR mode */}
              {paymentMethod === 'paypal_qr' && (
                <div className="mt-4 p-3 bg-white rounded-xl border border-amber-400 flex flex-col items-center text-center shadow-inner">
                  <img
                    src="/RepoReadme-yearly-qrcode (1).png"
                    alt="Pro Annual QR Code"
                    className="w-28 h-28 object-contain"
                  />
                  <span className="text-[10px] font-bold text-slate-900 mt-1">Scan with PayPal / Camera</span>
                </div>
              )}

              <ul className="mt-4 space-y-2 text-xs text-slate-300">
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-amber-400 mt-0.5 flex-shrink-0" />
                  <span>
                    <strong className="text-white">20 full writes</strong> / month
                  </span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-amber-400 mt-0.5 flex-shrink-0" />
                  <span>
                    <strong className="text-white">15 rewrites</strong> / month
                  </span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-amber-400 mt-0.5 flex-shrink-0" />
                  <span className="text-amber-200">
                    <strong>Zero rollover:</strong> resets every month
                  </span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-amber-400 mt-0.5 flex-shrink-0" />
                  <span>Re-generation on push included</span>
                </li>
                <li className="flex items-start space-x-2">
                  <Check className="w-3.5 h-3.5 text-amber-400 mt-0.5 flex-shrink-0" />
                  <span>Billed once annually ($7.83/mo)</span>
                </li>
              </ul>
            </div>

            <div className="mt-5 space-y-2">
              {paymentMethod === 'paypal_qr' ? (
                <>
                  <button
                    onClick={() => setSelectedQrTier(plans.pro_annual || { id: 'pro_annual', name: 'Pro Annual', priceNumeric: 93.99, priceDisplay: '$93.99', interval: 'year', buildsAllowance: 20, rewritesAllowance: 15, description: '', features: [], qrCodeUrl: getQrUrl('pro_annual'), qrCodeImage: getQrImage('pro_annual') })}
                    className="w-full py-2.5 px-3 rounded-lg text-xs font-bold bg-[#ffc439] hover:bg-[#f4b628] text-[#003087] shadow-md flex items-center justify-center space-x-1.5 transition-all cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>View QR & Checkout</span>
                  </button>
                  <a
                    href={getQrUrl('pro_annual')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-1.5 px-2 rounded-lg text-[11px] font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 flex items-center justify-center space-x-1 transition-colors"
                  >
                    <span>Direct PayPal Link</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </>
              ) : paymentMethod === 'paypal' ? (
                <button
                  id="checkout-pro-annual-paypal-btn"
                  onClick={() => handlePayPalStart(plans.pro_annual || { id: 'pro_annual', name: 'Pro Annual', priceNumeric: 93.99, priceDisplay: '$93.99', interval: 'year', buildsAllowance: 20, rewritesAllowance: 15, description: '', features: [] })}
                  disabled={loadingTier === 'pro_annual' || currentSubscription.planId === 'pro_annual'}
                  className="w-full py-2.5 px-3 rounded-lg text-xs font-bold bg-[#ffc439] hover:bg-[#f4b628] text-[#003087] shadow-sm flex items-center justify-center space-x-1 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {loadingTier === 'pro_annual' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : currentSubscription.planId === 'pro_annual' ? (
                    <span>Current Plan</span>
                  ) : (
                    <>
                      <span>Pay Annual with</span>
                      <span className="font-extrabold tracking-tight">PayPal</span>
                      <ArrowRight className="w-3 h-3 ml-1" />
                    </>
                  )}
                </button>
              ) : (
                <button
                  id="checkout-pro-annual-btn"
                  onClick={() => handleStripeCheckout('pro_annual')}
                  disabled={loadingTier === 'pro_annual' || currentSubscription.planId === 'pro_annual'}
                  className="w-full py-2.5 px-3 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 flex items-center justify-center space-x-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {loadingTier === 'pro_annual' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : currentSubscription.planId === 'pro_annual' ? (
                    <span>Current Plan</span>
                  ) : (
                    <>
                      <CreditCard className="w-3 h-3" />
                      <span>Select Annual</span>
                      <ArrowRight className="w-3 h-3 ml-1" />
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Spec Architecture Note Footer */}
        <div className="px-6 py-4 bg-slate-950/60 border-t border-slate-800 text-xs text-slate-400 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center space-x-2">
            <Shield className="w-4 h-4 text-emerald-400" />
            <span>Secure 256-bit encrypted checkout via PayPal & Stripe. Cancel or change plans anytime.</span>
          </div>
          <div className="text-slate-500 text-[11px]">
            Billing Account: <span className="font-mono text-slate-300">{userEmail}</span>
          </div>
        </div>
      </div>

      {/* Dedicated Standalone QR Code Modal */}
      {selectedQrTier && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
            {/* Top Bar */}
            <div className="bg-[#003087] px-6 py-4 text-white flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <div className="w-7 h-7 rounded-lg bg-white/10 flex items-center justify-center">
                  <QrCode className="w-4 h-4 text-[#ffc439]" />
                </div>
                <div>
                  <span className="text-sm font-black tracking-tight text-white">PayPal</span>
                  <span className="text-xs font-semibold text-[#ffc439] ml-1.5">Scan to Pay</span>
                </div>
              </div>
              <button
                onClick={() => setSelectedQrTier(null)}
                className="text-white/80 hover:text-white p-1 rounded-md hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* QR Content */}
            <div className="p-6 space-y-4">
              <div className="text-center">
                <h4 className="text-base font-bold text-white">RepoReadme {selectedQrTier.name}</h4>
                <div className="text-2xl font-extrabold text-white mt-0.5">
                  {selectedQrTier.priceDisplay}
                  <span className="text-xs font-normal text-slate-400 ml-1">
                    / {selectedQrTier.interval === 'year' ? 'year' : 'month'}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  {selectedQrTier.id === 'pro_annual' ? (
                    <span className="text-amber-300 font-semibold">
                      Includes 20 full writes & 15 rewrites / month (strictly no rollover)
                    </span>
                  ) : (
                    <span>{selectedQrTier.buildsAllowance} full builds + {selectedQrTier.rewritesAllowance} rewrites / month</span>
                  )}
                </p>
              </div>

              {/* QR Image Box */}
              <div className="bg-white p-4 rounded-2xl border-2 border-slate-300 flex flex-col items-center justify-center shadow-lg mx-auto max-w-[240px]">
                <img
                  src={getQrImage(selectedQrTier.id)}
                  alt={`${selectedQrTier.name} PayPal QR Code`}
                  className="w-48 h-48 object-contain"
                />
                <span className="text-[11px] font-bold text-slate-800 mt-2">
                  Scan with Camera or PayPal App
                </span>
              </div>

              {/* Direct Link & Copy */}
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 flex items-center justify-between text-xs">
                <span className="font-mono text-[11px] text-slate-400 truncate max-w-[240px]">
                  {getQrUrl(selectedQrTier.id)}
                </span>
                <button
                  onClick={() => copyQrLink(getQrUrl(selectedQrTier.id))}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center space-x-1 cursor-pointer transition-colors"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedLink ? 'Copied!' : 'Copy'}</span>
                </button>
              </div>

              {/* Buttons */}
              <div className="space-y-2 pt-2">
                <a
                  href={getQrUrl(selectedQrTier.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-[#ffc439] hover:bg-[#f4b628] text-[#003087] shadow flex items-center justify-center space-x-1.5 transition-all"
                >
                  <span>Open Checkout in PayPal</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>

                <button
                  onClick={() => handleActivateFromQr(selectedQrTier)}
                  disabled={loadingTier === selectedQrTier.id}
                  className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow flex items-center justify-center space-x-1.5 transition-all cursor-pointer disabled:opacity-50"
                >
                  {loadingTier === selectedQrTier.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>I Have Completed Payment / Activate Now</span>
                    </>
                  )}
                </button>

                <button
                  onClick={() => setSelectedQrTier(null)}
                  className="w-full py-1 text-xs text-slate-400 hover:text-slate-300 transition-colors text-center cursor-pointer"
                >
                  Back to Plans
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PayPal Active Authorization Overlay Modal */}
      {activePayPalOrder && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
            {/* PayPal Header */}
            <div className="bg-[#003087] px-6 py-4 text-white flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <div className="w-7 h-7 rounded-lg bg-white/10 flex items-center justify-center">
                  <Lock className="w-4 h-4 text-white" />
                </div>
                <div>
                  <span className="text-sm font-black tracking-tight text-white">PayPal</span>
                  <span className="text-xs font-semibold text-[#0079c1] ml-1">Checkout</span>
                </div>
              </div>
              <button
                onClick={() => setActivePayPalOrder(null)}
                className="text-white/80 hover:text-white p-1 rounded-md hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Order Content */}
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <div>
                  <h4 className="text-sm font-bold text-white">RepoReadme {activePayPalOrder.tier.name} Plan</h4>
                  <p className="text-xs text-slate-400">
                    {activePayPalOrder.tier.interval === 'year' ? 'Billed Annually' : 'Billed Monthly'}
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-xl font-bold text-white">{activePayPalOrder.tier.priceDisplay}</div>
                  <span className="text-[10px] text-slate-400">USD</span>
                </div>
              </div>

              {/* Order Info */}
              <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 text-xs space-y-1.5">
                <div className="flex justify-between text-slate-400">
                  <span>PayPal Order ID:</span>
                  <span className="font-mono text-slate-300 font-semibold">{activePayPalOrder.orderId}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Buyer Account:</span>
                  <span className="font-mono text-slate-300">{userEmail}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Status:</span>
                  <span className="text-emerald-400 font-semibold">Payment Authorized</span>
                </div>
              </div>

              <div className="text-[11px] text-slate-400 leading-relaxed">
                Click below to complete authorization and activate your{' '}
                <strong className="text-white">{activePayPalOrder.tier.name}</strong> subscription instantly.
              </div>

              {checkoutError && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center space-x-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{checkoutError}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="space-y-2 pt-2">
                <button
                  id="confirm-paypal-capture-btn"
                  onClick={handlePayPalCapture}
                  disabled={isCapturingPayPal}
                  className="w-full py-3 px-4 rounded-xl text-sm font-bold bg-[#ffc439] hover:bg-[#f4b628] text-[#003087] shadow-lg flex items-center justify-center space-x-2 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {isCapturingPayPal ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#003087]" />
                      <span>Capturing PayPal Payment...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[#003087]" />
                      <span>Confirm & Complete Purchase</span>
                    </>
                  )}
                </button>

                {activePayPalOrder.approvalUrl && activePayPalOrder.approvalUrl.startsWith('https://') && (
                  <a
                    href={activePayPalOrder.approvalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2 px-3 rounded-lg text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 flex items-center justify-center space-x-1.5 transition-colors"
                  >
                    <span>Open in PayPal Window</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}

                <button
                  onClick={() => setActivePayPalOrder(null)}
                  disabled={isCapturingPayPal}
                  className="w-full py-1.5 text-xs text-slate-400 hover:text-slate-300 transition-colors text-center cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
