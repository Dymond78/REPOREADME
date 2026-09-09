export type PlanTierId = 'trial' | 'starter' | 'pro' | 'pro_annual';

export interface PlanTier {
  id: PlanTierId;
  name: string;
  priceDisplay: string;
  priceNumeric: number;
  interval: 'one-time' | 'month' | 'year';
  stripePriceId?: string;
  buildsAllowance: number;
  rewritesAllowance: number;
  description: string;
  popular?: boolean;
  features: string[];
  qrCodeUrl?: string;
  qrCodeImage?: string;
}

export interface UserSubscription {
  planId: PlanTierId;
  status: 'active' | 'trial' | 'expired' | 'past_due';
  buildsUsed: number;
  buildsAllowance: number;
  rewritesUsed: number;
  rewritesAllowance: number;
  currentPeriodEnd: string;
  monthlyResetDate?: string;
  lastResetDate?: string;
  rolloverPolicy?: 'no_rollover';
  customerEmail?: string;
  paymentProvider?: 'paypal' | 'stripe';
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  paypalOrderId?: string;
  paypalCaptureId?: string;
  autoRegenOnPush: boolean;
}

export interface PayPalConfig {
  configured: boolean;
  clientId?: string;
  mode: 'sandbox' | 'live';
}

export interface RepoAnalysis {
  url: string;
  owner: string;
  repo: string;
  fullName: string;
  description: string;
  stars: number;
  forks: number;
  openIssues: number;
  defaultBranch: string;
  primaryLanguage: string;
  license: string;
  topics: string[];
  fileTree: string[];
  packageManifest?: {
    name?: string;
    description?: string;
    version?: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  detectedStack: string[];
  existingReadme?: string;
}

export interface GeneratedReadmeSection {
  id: string;
  title: string;
  content: string;
}

export interface ReadmeGenerationResult {
  markdown: string;
  sections: GeneratedReadmeSection[];
  badges: string[];
  stats: {
    words: number;
    headings: number;
    codeBlocks: number;
  };
  generatedAt: string;
}
