import React from 'react';
import { CheckCircle2, Sparkles, X, ArrowRight, ShieldCheck } from 'lucide-react';
import { PlanTier, UserSubscription } from '../types';

interface SuccessBannerProps {
  tier: PlanTier;
  subscription?: UserSubscription;
  onDismiss: () => void;
}

export const SuccessBanner: React.FC<SuccessBannerProps> = ({ tier, subscription, onDismiss }) => {
  const isPayPal = subscription?.paymentProvider === 'paypal' || Boolean(subscription?.paypalOrderId);

  return (
    <div className="relative w-full bg-gradient-to-r from-emerald-950/90 via-indigo-950/80 to-slate-900 border border-emerald-500/30 rounded-2xl p-5 mb-8 shadow-xl overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start space-x-3.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center flex-shrink-0 mt-0.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h3 className="text-base font-bold text-white">Payment Confirmed — Welcome to {tier.name}!</h3>
              <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                Active Subscription
              </span>
              {isPayPal && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-400/20 text-amber-300 border border-amber-400/30">
                  PayPal Checkout Verified
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 mt-1">
              Your tier allowance has been unlocked:{' '}
              <strong className="text-white">{tier.buildsAllowance} full builds</strong> +{' '}
              <strong className="text-white">{tier.rewritesAllowance} section rewrites</strong> per month.
              <span className="block mt-0.5 text-amber-300/90 font-medium text-[11px]">
                Policy: Unused writes do not roll over and reset automatically every 30 days.
              </span>
              {subscription?.paypalOrderId && (
                <span className="block mt-0.5 text-slate-400 font-mono text-[11px]">
                  Transaction ID: {subscription.paypalOrderId}
                </span>
              )}
            </p>
          </div>
        </div>

        <button
          onClick={onDismiss}
          className="self-end sm:self-center px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow transition-colors flex items-center space-x-1"
        >
          <span>Start Generating</span>
          <ArrowRight className="w-3 h-3 ml-1" />
        </button>
      </div>
    </div>
  );
};
